import json
import logging
import os
import secrets
import urllib.parse
import urllib.request
from django.conf import settings
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.common.ownership import get_user_organization, scope_queryset_by_org
from apps.communications.models import DomainAuthentication, SenderIdentity, WhatsAppConnection
from apps.communications.providers.sender_abstraction import (
    SMTPEmailSender,
    get_sender_provider,
)
from apps.communications.serializers_sender import (
    AddDomainSerializer,
    ConnectSESSenderSerializer,
    ConnectSMTPSerializer,
    DomainAuthenticationSerializer,
    WhatsAppEmbeddedSignupSerializer,
    ConnectSMSSerializer,
    ConnectRCSSerializer,
    SenderIdentitySerializer,
)
from apps.communications.services.aws_ses import AWSSESService
from apps.communications.services.dns_verifier import verify_domain_dns
from apps.communications.services.meta_api import MetaAPIService
from apps.integrations.utils.crypto import encrypt_token

logger = logging.getLogger(__name__)


def _org_scope_filter(user, user_field="user"):
    org = get_user_organization(user)
    if org is not None:
        return org, {"organization": org}
    return None, {"organization__isnull": True, user_field: user}


def _upsert_scoped(model, scope_filter, lookup_kwargs, defaults, extra_filter=None):
    qs = model.objects.filter(**scope_filter, **lookup_kwargs)
    if extra_filter:
        qs = qs.filter(**extra_filter)
    existing = qs.first()
    if existing:
        for key, value in defaults.items():
            setattr(existing, key, value)
        existing.save()
        return existing, False
    create_kwargs = {**lookup_kwargs, **defaults}
    return model.objects.create(**create_kwargs), True


def validate_user_domain_verified(user, email):
    if not email or "@" not in email:
        return None, "Invalid email address format."
    domain = email.split("@")[-1].strip().lower()
    domain_auth = scope_queryset_by_org(
        DomainAuthentication.objects.filter(domain__iexact=domain, status="VERIFIED"),
        user,
    ).first()
    if not domain_auth:
        return None, f"Domain '{domain}' is not verified. Please verify ownership of '{domain}' via DNS before connecting '{email}'."
    return domain_auth, None


class DomainAuthenticationListCreateView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        domains = scope_queryset_by_org(DomainAuthentication.objects.all(), request.user)
        serializer = DomainAuthenticationSerializer(domains, many=True)
        return Response(serializer.data)

    def post(self, request):
        serializer = AddDomainSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        domain_name = serializer.validated_data["domain"]

        org, scope_filter = _org_scope_filter(request.user)

        # Return existing domain if already registered in this organization
        existing_domain = DomainAuthentication.objects.filter(
            domain__iexact=domain_name, **scope_filter
        ).first()
        if existing_domain:
            return Response(DomainAuthenticationSerializer(existing_domain).data, status=status.HTTP_200_OK)

        # Prevent hijacking domains registered/verified by another organization
        existing_other = DomainAuthentication.objects.filter(domain__iexact=domain_name).first()
        if existing_other:
            return Response(
                {"detail": f"Domain '{domain_name}' is already verified by another account."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Register domain with AWS SES
        ses_service = AWSSESService()
        ses_res = ses_service.create_domain_identity(domain_name)

        token_suffix = secrets.token_hex(8)
        verification_value = f"automarket-verify={token_suffix}"
        dkim_records = ses_res.get("dkim_records", [])
        dkim_status = ses_res.get("dkim_status", "PENDING")
        mail_from_domain = ses_res.get("mail_from_domain", f"bounces.{domain_name}")

        domain_auth = DomainAuthentication.objects.create(
            organization=org,
            user=request.user,
            domain=domain_name,
            verification_token=token_suffix,
            dns_record_type="TXT",
            dns_record_name="@",
            dns_record_value=verification_value,
            dkim_records=dkim_records,
            dkim_status=dkim_status,
            mail_from_domain=mail_from_domain,
            status="PENDING",
        )
        return Response(DomainAuthenticationSerializer(domain_auth).data, status=status.HTTP_201_CREATED)


class DomainAuthenticationVerifyView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        try:
            domain_auth = scope_queryset_by_org(DomainAuthentication.objects.all(), request.user).get(pk=pk)
        except DomainAuthentication.DoesNotExist:
            return Response({"detail": "Domain authentication record not found."}, status=status.HTTP_404_NOT_FOUND)

        # 1. Check AWS SES DKIM Verification Status first
        ses_service = AWSSESService()
        ses_res = ses_service.get_domain_verification_status(domain_auth.domain)

        is_ses_verified = ses_res.get("status") == "VERIFIED" or ses_res.get("dkim_status") == "SUCCESS"
        dkim_records = ses_res.get("dkim_records") or domain_auth.dkim_records

        if dkim_records:
            domain_auth.dkim_records = dkim_records
        if ses_res.get("dkim_status"):
            domain_auth.dkim_status = ses_res.get("dkim_status")

        if is_ses_verified:
            domain_auth.status = "VERIFIED"
            domain_auth.verified_at = timezone.now()
            domain_auth.save(update_fields=["status", "verified_at", "dkim_records", "dkim_status"])
            return Response({
                "success": True,
                "message": f"Domain '{domain_auth.domain}' verified successfully via AWS SES Easy DKIM!",
                "domain": DomainAuthenticationSerializer(domain_auth).data
            })

        # 2. Fallback check via DNS TXT record if SES is pending
        is_txt_verified, msg, found_records = verify_domain_dns(domain_auth.domain, domain_auth.verification_token)
        if is_txt_verified:
            domain_auth.status = "VERIFIED"
            domain_auth.verified_at = timezone.now()
            domain_auth.save(update_fields=["status", "verified_at", "dkim_records", "dkim_status"])
            return Response({
                "success": True,
                "message": msg,
                "domain": DomainAuthenticationSerializer(domain_auth).data
            })

        domain_auth.status = "FAILED"
        domain_auth.save(update_fields=["status", "dkim_records", "dkim_status"])
        return Response({
            "success": False,
            "detail": ses_res.get("detail") or "DKIM CNAME / TXT record verification pending in DNS.",
            "found_records": found_records,
            "domain": DomainAuthenticationSerializer(domain_auth).data
        }, status=status.HTTP_400_BAD_REQUEST)


class DomainAuthenticationDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, pk):
        try:
            domain_auth = scope_queryset_by_org(DomainAuthentication.objects.all(), request.user).get(pk=pk)
            SenderIdentity.objects.filter(domain_auth=domain_auth).update(domain_auth=None)
            AWSSESService().delete_domain_identity(domain_auth.domain)
            domain_auth.delete()
            return Response(status=status.HTTP_204_NO_CONTENT)
        except DomainAuthentication.DoesNotExist:
            return Response({"detail": "Domain record not found."}, status=status.HTTP_404_NOT_FOUND)


class SenderIdentityListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        identities = scope_queryset_by_org(SenderIdentity.objects.all(), request.user)
        serializer = SenderIdentitySerializer(identities, many=True)
        return Response(serializer.data)


class SenderIdentityDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, pk):
        try:
            identity = scope_queryset_by_org(SenderIdentity.objects.all(), request.user).get(pk=pk)
            if identity.provider == "WHATSAPP_CLOUD":
                if identity.organization_id:
                    qs = WhatsAppConnection.objects.filter(organization_id=identity.organization_id)
                elif identity.user_id:
                    qs = WhatsAppConnection.objects.filter(organization__isnull=True, connected_by_id=identity.user_id)
                else:
                    qs = WhatsAppConnection.objects.none()
                if identity.phone_number_id:
                    qs = qs.filter(phone_number_id=identity.phone_number_id)
                qs.update(is_active=False)
            identity.delete()
            return Response(status=status.HTTP_204_NO_CONTENT)
        except SenderIdentity.DoesNotExist:
            return Response({"detail": "Sender identity not found."}, status=status.HTTP_404_NOT_FOUND)


class TestSMTPConnectionView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = ConnectSMTPSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        temp_identity = SenderIdentity(
            user=request.user,
            email=data["email"],
            display_name=data.get("display_name", ""),
            provider=data["provider"],
            connection_type="SMTP",
            encrypted_credentials={
                "host": data["host"],
                "port": data["port"],
                "security": data["security"],
                "username": data["username"],
                "password": encrypt_token(data["password"]),
            }
        )
        sender = SMTPEmailSender(temp_identity)
        ok, msg = sender.test_connection()
        if ok:
            return Response({"success": True, "message": msg})
        return Response({"success": False, "message": msg}, status=status.HTTP_400_BAD_REQUEST)


class ConnectSMTPView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = ConnectSMTPSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        domain_auth, error_msg = validate_user_domain_verified(request.user, data["email"])
        if not domain_auth:
            return Response({"detail": error_msg}, status=status.HTTP_400_BAD_REQUEST)

        encrypted_pwd = encrypt_token(data["password"])
        credentials = {
            "host": data["host"],
            "port": data["port"],
            "security": data["security"],
            "username": data["username"],
            "password": encrypted_pwd,
        }

        # Test first
        temp_identity = SenderIdentity(
            user=request.user,
            domain_auth=domain_auth,
            email=data["email"],
            display_name=data.get("display_name", ""),
            provider=data["provider"],
            connection_type="SMTP",
            encrypted_credentials=credentials
        )
        sender = SMTPEmailSender(temp_identity)
        ok, msg = sender.test_connection()
        if not ok:
            return Response({"success": False, "message": f"SMTP Test Failed: {msg}"}, status=status.HTTP_400_BAD_REQUEST)

        # Update existing or create new scoped to organization
        org, scope_filter = _org_scope_filter(request.user)
        identity, _ = _upsert_scoped(
            SenderIdentity,
            scope_filter,
            {"email": data["email"]},
            {
                "organization": org,
                "user": request.user,
                "domain_auth": domain_auth,
                "display_name": data.get("display_name", ""),
                "provider": data["provider"],
                "connection_type": "SMTP",
                "status": "CONNECTED",
                "encrypted_credentials": credentials,
                "last_verified_at": timezone.now(),
            },
            extra_filter={"provider__in": ["AWS_SES", "CUSTOM_SMTP"]},
        )
        return Response(SenderIdentitySerializer(identity).data, status=status.HTTP_201_CREATED)


class ConnectSESView(APIView):
    """
    Connect a Sender Email address on a verified SES domain.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = ConnectSESSenderSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        domain_auth, error_msg = validate_user_domain_verified(request.user, data["email"])
        if not domain_auth:
            return Response({"detail": error_msg}, status=status.HTTP_400_BAD_REQUEST)

        org, scope_filter = _org_scope_filter(request.user)
        identity, _ = _upsert_scoped(
            SenderIdentity,
            scope_filter,
            {"email": data["email"]},
            {
                "organization": org,
                "user": request.user,
                "domain_auth": domain_auth,
                "display_name": data.get("display_name", ""),
                "provider": "AWS_SES",
                "connection_type": "AWS_SES",
                "status": "CONNECTED",
                "last_verified_at": timezone.now(),
            },
            extra_filter={"provider__in": ["AWS_SES", "CUSTOM_SMTP"]},
        )
        return Response(SenderIdentitySerializer(identity).data, status=status.HTTP_201_CREATED)



class SendTestEmailView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        try:
            identity = scope_queryset_by_org(SenderIdentity.objects.all(), request.user).get(pk=pk)
        except SenderIdentity.DoesNotExist:
            return Response({"detail": "Sender identity not found."}, status=status.HTTP_404_NOT_FOUND)

        recipient = request.data.get("recipient") or request.user.email
        subject = request.data.get("subject", "Test Email from Marketing Automation")
        html_body = "<p>Hello!</p><p>This is a test email sent from your connected sender account: <strong>" + identity.email + "</strong>.</p>"

        sender_provider = get_sender_provider(identity)
        if not sender_provider:
            return Response({"detail": "No sender provider configured for this identity."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            sender_provider.send(subject, html_body, recipient)
            identity.last_verified_at = timezone.now()
            identity.status = "CONNECTED"
            identity.save(update_fields=["last_verified_at", "status"])
            return Response({"success": True, "message": f"Test email sent to {recipient}"})
        except Exception as e:
            logger.error(f"Failed to send test email from {identity.email}: {e}")
            identity.status = "FAILED"
            identity.save(update_fields=["status"])
            return Response({"success": False, "detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)


class WhatsAppPublicConfigView(APIView):
    """
    Returns public Meta App ID, Config ID, and Graph API version needed by frontend for Embedded Signup.
    Does NOT return any secret or sensitive tokens.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        app_id = getattr(settings, "META_APP_ID", "")
        config_id = (
            getattr(settings, "META_CONFIG_ID", "")
            or getattr(settings, "META_EMBEDDED_SIGNUP_CONFIG_ID", "")
            or getattr(settings, "NEXT_PUBLIC_META_CONFIG_ID", "")
        )
        api_version = getattr(settings, "META_GRAPH_API_VERSION", "v19.0")
        return Response({
            "app_id": app_id,
            "config_id": config_id,
            "api_version": api_version,
            "is_configured": bool(app_id and config_id),
        })


class WhatsAppEmbeddedSignupCallbackView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = WhatsAppEmbeddedSignupSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        code = data.get("code")
        waba_id = data.get("waba_id", "").strip()
        phone_number_id = data.get("phone_number_id", "").strip()
        access_token = data.get("access_token", "").strip()

        meta_api = MetaAPIService()

        if code and not access_token:
            try:
                token_data = meta_api.exchange_code_for_token(code)
                access_token = token_data.get("access_token")
            except Exception as exc:
                logger.error(f"Embedded signup token exchange failed for user {request.user.id}: {exc}")
                return Response(
                    {"detail": f"Meta token exchange failed: {str(exc)}"},
                    status=status.HTTP_400_BAD_REQUEST
                )

        if not access_token:
            return Response(
                {"detail": "Access token or authorization code is required for WhatsApp setup."},
                status=status.HTTP_400_BAD_REQUEST
            )

        # Autonomously resolve WABA ID from token if missing
        if not waba_id:
            token_debug = meta_api.debug_token(access_token)
            granular_scopes = token_debug.get("granular_scopes", [])
            for scope_info in granular_scopes:
                target_ids = scope_info.get("target_ids", [])
                if target_ids:
                    waba_id = target_ids[0]
                    break

        # Autonomously resolve phone_number_id from WABA if missing
        if waba_id and not phone_number_id:
            phone_numbers = meta_api.get_waba_phone_numbers(waba_id, access_token)
            if phone_numbers:
                phone_number_id = phone_numbers[0].get("id", "")

        if not phone_number_id:
            return Response(
                {"detail": "WhatsApp Phone Number ID could not be identified. Please select or verify a phone number in Meta Embedded Signup."},
                status=status.HTTP_400_BAD_REQUEST
            )

        is_coexistence = bool(data.get("is_coexistence", False))

        # 1. Auto-subscribe WABA to webhook application (if waba_id is known)
        if waba_id:
            meta_api.subscribe_waba_to_app(waba_id, access_token)

        # 2. Register Phone Number if required (Standard onboarding only; Coexistence numbers are already registered on mobile app)
        if not is_coexistence:
            meta_api.register_phone_number(phone_number_id, access_token)
        else:
            logger.info(
                f"Skipping explicit phone number registration for coexistence phone number {phone_number_id} "
                "(managed natively by WhatsApp Business App)."
            )

        # 3. Fetch phone details & quality rating from Meta Graph API
        phone_info = meta_api.get_phone_number_details(phone_number_id, access_token)
        display_phone = phone_info.get("display_phone_number") or phone_number_id
        verified_name = phone_info.get("verified_name") or ""
        quality_rating = phone_info.get("quality_rating") or "UNKNOWN"
        code_verification_status = phone_info.get("code_verification_status") or "UNKNOWN"
        account_review_status = phone_info.get("account_review_status") or "UNKNOWN"

        encrypted_token_val = encrypt_token(access_token)

        credentials = {
            "phone_number_id": phone_number_id,
            "waba_id": waba_id,
            "access_token": encrypted_token_val,
            "is_coexistence": is_coexistence,
        }

        # 4. Save/Update SenderIdentity scoped to organization (single active WhatsApp number per org)
        org, ident_scope = _org_scope_filter(request.user, user_field="user")
        SenderIdentity.objects.filter(
            provider="WHATSAPP_CLOUD", **ident_scope
        ).exclude(phone_number_id=phone_number_id).delete()

        identity, _ = _upsert_scoped(
            SenderIdentity,
            ident_scope,
            {"phone_number_id": phone_number_id, "provider": "WHATSAPP_CLOUD"},
            {
                "organization": org,
                "user": request.user,
                "email": display_phone,
                "display_name": verified_name or f"WhatsApp ({display_phone})",
                "connection_type": "OAUTH",
                "status": "CONNECTED",
                "waba_id": waba_id,
                "quality_rating": quality_rating,
                "verified_name": verified_name,
                "code_verification_status": code_verification_status,
                "account_review_status": account_review_status,
                "encrypted_credentials": credentials,
                "last_verified_at": timezone.now(),
            },
        )

        # 5. Dual Persistence: Keep single active WhatsAppConnection per organization
        _, conn_scope = _org_scope_filter(request.user, user_field="connected_by")
        WhatsAppConnection.objects.filter(**conn_scope).exclude(phone_number_id=phone_number_id).update(is_active=False)
        _upsert_scoped(
            WhatsAppConnection,
            conn_scope,
            {"phone_number_id": phone_number_id},
            {
                "organization": org,
                "connected_by": request.user,
                "encrypted_access_token": encrypted_token_val,
                "is_active": True,
            },
        )

        return Response(SenderIdentitySerializer(identity).data, status=status.HTTP_201_CREATED)


class ConnectSMSView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = ConnectSMSSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        credentials = {
            "account_sid": data.get("account_sid", ""),
            "auth_token": encrypt_token(data["auth_token"]),
        }

        org, ident_scope = _org_scope_filter(request.user, user_field="user")
        # Only one active SMS sender ID per organization at a time
        SenderIdentity.objects.filter(
            provider__in=["TWILIO_SMS", "CUSTOM_SMS"], **ident_scope
        ).exclude(email=data["phone_number"]).delete()

        identity, _ = _upsert_scoped(
            SenderIdentity,
            ident_scope,
            {"email": data["phone_number"]},
            {
                "organization": org,
                "user": request.user,
                "display_name": data.get("display_name") or f"SMS Sender ({data['phone_number']})",
                "provider": data["provider"],
                "connection_type": "API_KEY",
                "status": "CONNECTED",
                "encrypted_credentials": credentials,
                "last_verified_at": timezone.now(),
            },
            extra_filter={"provider__in": ["TWILIO_SMS", "CUSTOM_SMS"]},
        )
        return Response(SenderIdentitySerializer(identity).data, status=status.HTTP_201_CREATED)


class ConnectRCSView(APIView):
    """
    Connect customer-owned Fast2SMS RCS account with API key and Bot ID.
    Validates API key via Fast2SMS wallet check, registers webhook, and stores encrypted credentials.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        from apps.communications.providers.rcs import Fast2SMSRCSProvider
        from apps.integrations.utils.crypto import encrypt_token

        serializer = ConnectRCSSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        api_key = data["api_key"].strip()
        bot_id = data["bot_id"].strip()
        display_name = data.get("display_name", "").strip() or f"Fast2SMS RCS ({bot_id})"

        # 1. Validate API Key against Fast2SMS Wallet endpoint
        val_result = Fast2SMSRCSProvider.validate_api_key(api_key)
        if not val_result.get("valid"):
            return Response(
                {"detail": val_result.get("error", "Invalid Fast2SMS API Key or unauthorized.")},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # 2. Register Webhook on Fast2SMS programmatically
        provider = Fast2SMSRCSProvider(api_key=api_key, bot_id=bot_id)
        webhook_url = request.build_absolute_uri("/api/communications/webhooks/fast2sms-rcs/")
        # Ensure https scheme for public webhook
        if webhook_url.startswith("http://") and not request.is_secure() and "localhost" not in webhook_url and "127.0.0.1" not in webhook_url:
            webhook_url = "https://" + webhook_url[7:]

        webhook_reg = provider.register_webhook(webhook_url=webhook_url)

        # 3. Store encrypted credentials scoped by Organization
        credentials = {
            "api_key": encrypt_token(api_key),
            "bot_id": bot_id,
            "wallet": val_result.get("wallet", "0.00"),
            "sms_count": val_result.get("sms_count", 0),
            "webhook_id": webhook_reg.get("webhook_id", ""),
            "webhook_url": webhook_url,
        }

        org, ident_scope = _org_scope_filter(request.user, user_field="user")

        # Enforce single active Fast2SMS RCS connection per organization
        SenderIdentity.objects.filter(
            provider="FAST2SMS_RCS", **ident_scope
        ).exclude(bot_id=bot_id).delete()

        identity, _ = _upsert_scoped(
            SenderIdentity,
            ident_scope,
            {"bot_id": bot_id, "provider": "FAST2SMS_RCS"},
            {
                "organization": org,
                "user": request.user,
                "email": bot_id,
                "display_name": display_name,
                "connection_type": "API_KEY",
                "status": "CONNECTED",
                "encrypted_credentials": credentials,
                "last_verified_at": timezone.now(),
            },
            extra_filter={"provider": "FAST2SMS_RCS"},
        )

        return Response(SenderIdentitySerializer(identity).data, status=status.HTTP_201_CREATED)


class TestRCSConnectionView(APIView):
    """
    Sends a test RCS message to a phone number to verify live delivery.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        from apps.communications.services.rcs import send_rcs

        to_number = request.data.get("phone_number", "").strip()
        if not to_number:
            return Response(
                {"detail": "A recipient phone number is required for the test message."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        test_msg = request.data.get("message") or "This is a test RCS message from your Auto Market account."

        try:
            result = send_rcs(
                to=to_number,
                message=test_msg,
                template_data={"rcs_type": "plain"},
                organization=request.user.organization if hasattr(request.user, "organization") else None,
            )
            return Response(
                {
                    "success": True,
                    "message": "Test RCS message dispatched successfully.",
                    "request_id": result.get("request_id"),
                },
                status=status.HTTP_200_OK,
            )
        except Exception as exc:
            return Response(
                {"detail": f"Failed to dispatch test RCS: {str(exc)}"},
                status=status.HTTP_400_BAD_REQUEST,
            )



def os_env(key, default=""):
    import os
    return os.getenv(key, default)

