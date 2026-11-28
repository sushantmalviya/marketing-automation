import json
import logging
from apps.accounts.models import Organization
from apps.common.ownership import get_user_organization
from apps.communications.models import CommunicationEvent, SenderIdentity
from apps.communications.providers.rcs import Fast2SMSRCSProvider
from apps.integrations.utils.crypto import decrypt_token

logger = logging.getLogger(__name__)


def get_rcs_identity(organization=None, user=None):
    """
    Retrieves the active Fast2SMS RCS SenderIdentity scoped to the organization (or user).
    """
    target = organization or user
    if target is None:
        return None

    if isinstance(target, Organization):
        return SenderIdentity.objects.filter(
            organization=target,
            provider="FAST2SMS_RCS",
            status="CONNECTED",
        ).order_by("-updated_at").first()

    org = get_user_organization(target)
    if org is not None:
        return SenderIdentity.objects.filter(
            organization=org,
            provider="FAST2SMS_RCS",
            status="CONNECTED",
        ).order_by("-updated_at").first()

    return SenderIdentity.objects.filter(
        organization__isnull=True,
        user=target,
        provider="FAST2SMS_RCS",
        status="CONNECTED",
    ).order_by("-updated_at").first()


def get_rcs_provider(organization=None, user=None):
    """
    Instantiates Fast2SMSRCSProvider using decrypted credentials.
    """
    identity = get_rcs_identity(organization=organization, user=user)
    if not identity:
        raise ValueError("No active Fast2SMS RCS connection configured for this organization.")

    creds = identity.encrypted_credentials or {}
    raw_key = creds.get("api_key") or creds.get("auth_token", "")
    api_key = ""
    if raw_key:
        try:
            api_key = decrypt_token(raw_key)
        except Exception:
            api_key = raw_key

    bot_id = identity.bot_id or creds.get("bot_id", "")
    return Fast2SMSRCSProvider(api_key=api_key, bot_id=bot_id)


def send_rcs(
    to: str,
    message: str = "",
    template_data: dict = None,
    delivery=None,
    execution=None,
    campaign=None,
    organization=None,
):
    """
    Sends an RCS message through Fast2SMS and records a CommunicationEvent.
    """
    template_data = template_data or {}
    if organization is None:
        if campaign and hasattr(campaign, "created_by") and campaign.created_by:
            organization = campaign.created_by
        elif delivery and hasattr(delivery, "campaign") and delivery.campaign and delivery.campaign.created_by:
            organization = delivery.campaign.created_by
        elif execution and hasattr(execution, "automation") and hasattr(execution.automation, "owner") and execution.automation.owner:
            organization = execution.automation.owner

    provider = get_rcs_provider(organization=organization)

    # Determine message type and payload
    rcs_type = template_data.get("rcs_type") or template_data.get("type")

    # If not explicitly specified, infer from presence of media, buttons, or carousel
    if not rcs_type:
        if template_data.get("cards"):
            rcs_type = "carousel"
        elif template_data.get("media_url") or template_data.get("mediaUrl"):
            if message or template_data.get("title") or template_data.get("suggestion_type") or template_data.get("cta"):
                rcs_type = "rich"
            else:
                rcs_type = "media"
        else:
            rcs_type = "plain"

    content = dict(template_data)
    if message and not content.get("message"):
        content["message"] = message

    # Normalize CTA / buttons to Fast2SMS suggestion fields
    cta = content.get("cta") or {}
    if isinstance(cta, dict) and cta.get("enabled"):
        cta_type = cta.get("type")
        cta_val = cta.get("value")
        cta_label = cta.get("label") or "Click here"
        if cta_type == "URL":
            content["suggestion_type"] = "openUrl"
            content["suggestion_text"] = cta_label[:25]
            content["suggestion_url"] = cta_val
        elif cta_type == "PHONE":
            content["suggestion_type"] = "dial"
            content["suggestion_text"] = cta_label[:25]
            content["suggestion_phone"] = cta_val

    buttons = content.get("buttons") or []
    if buttons and isinstance(buttons, list) and len(buttons) > 0 and not content.get("suggestion_type"):
        btn = buttons[0]
        btn_type = btn.get("type")
        btn_text = btn.get("text") or "Open"
        if btn_type in ["URL", "BOOK_DEMO"] and btn.get("url"):
            content["suggestion_type"] = "openUrl"
            content["suggestion_text"] = btn_text[:25]
            content["suggestion_url"] = btn.get("url")
        elif btn_type == "PHONE_NUMBER" and btn.get("phoneNumber"):
            content["suggestion_type"] = "dial"
            content["suggestion_text"] = btn_text[:25]
            content["suggestion_phone"] = btn.get("phoneNumber")

    udf1_token = str(delivery.id) if delivery and hasattr(delivery, "id") else None

    result = provider.send(
        to=to,
        message_type=rcs_type,
        content=content,
        udf1=udf1_token,
    )

    request_id = result.get("request_id", "")

    CommunicationEvent.objects.create(
        execution=execution,
        campaign=campaign or (delivery.campaign if delivery else None),
        channel="RCS",
        event_name="RCS_SENT",
        recipient=to,
        status="SENT",
        provider_message_id=str(request_id),
        metadata={
            "type": rcs_type,
            "udf1": udf1_token,
            "bot_id": provider.bot_id,
        },
    )

    return {
        "success": True,
        "request_id": request_id,
    }

