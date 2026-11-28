import uuid
from unittest.mock import patch, MagicMock
from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from apps.accounts.models import Organization, MAUser
from apps.analytics.services.metrics import communication_metrics
from apps.campaigns.models import (
    Campaign,
    CampaignDelivery,
    Channel,
    CustomerUpload,
    CustomerRecord,
    Template,
    CampaignTemplate,
)
from apps.campaigns.services.dispatcher import Dispatcher
from apps.communications.models import CommunicationEvent, SenderIdentity
from apps.communications.providers.rcs import Fast2SMSRCSProvider
from apps.communications.services.rcs import get_rcs_identity, send_rcs
from apps.integrations.utils.crypto import decrypt_token

User = get_user_model()


class Fast2SMSRCSTestCase(TestCase):
    def setUp(self):
        self.org_a = Organization.objects.create(
            name="Organization Alpha",
            slug="org-alpha",
            external_company_id="comp-alpha",
        )
        self.user_a1 = User.objects.create_user(
            username="user_a1",
            email="a1@alpha.com",
            password="password123",
            organization=self.org_a,
        )
        MAUser.objects.create(user=self.user_a1, role="ADMIN", organization=self.org_a)

        self.user_a2 = User.objects.create_user(
            username="user_a2",
            email="a2@alpha.com",
            password="password123",
            organization=self.org_a,
        )
        MAUser.objects.create(user=self.user_a2, role="USER", organization=self.org_a)

        self.org_b = Organization.objects.create(
            name="Organization Beta",
            slug="org-beta",
            external_company_id="comp-beta",
        )
        self.user_b = User.objects.create_user(
            username="user_b",
            email="b@beta.com",
            password="password123",
            organization=self.org_b,
        )
        MAUser.objects.create(user=self.user_b, role="ADMIN", organization=self.org_b)

        self.client_a1 = APIClient()
        self.client_a1.force_authenticate(user=self.user_a1)

        self.client_a2 = APIClient()
        self.client_a2.force_authenticate(user=self.user_a2)

        self.client_b = APIClient()
        self.client_b.force_authenticate(user=self.user_b)

        self.rcs_channel, _ = Channel.objects.get_or_create(
            code="RCS",
            defaults={"name": "RCS Messaging", "display_order": 3},
        )

    @patch("apps.communications.providers.rcs.requests.post")
    def test_connect_rcs_success_and_shared_across_org(self, mock_post):
        # Mock Fast2SMS Wallet response
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.ok = True
        mock_response.json.return_value = {
            "return": True,
            "wallet": "150.5000",
            "sms_count": 500,
        }
        mock_post.return_value = mock_response

        # User A1 connects Fast2SMS RCS
        payload = {
            "api_key": "test_fast2sms_api_key_12345",
            "bot_id": "bot_alpha_primary",
            "display_name": "Alpha Brand RCS Bot",
        }
        res = self.client_a1.post("/api/communications/sender-identities/connect-rcs/", payload, format="json")
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res.data["bot_id"], "bot_alpha_primary")
        self.assertEqual(res.data["provider"], "FAST2SMS_RCS")

        # Verify credentials encrypted and organization assigned
        ident = SenderIdentity.objects.get(id=res.data["id"])
        self.assertEqual(ident.organization, self.org_a)
        raw_key = decrypt_token(ident.encrypted_credentials["api_key"])
        self.assertEqual(raw_key, "test_fast2sms_api_key_12345")

        # User A2 in same organization sees the connection
        res_list_a2 = self.client_a2.get("/api/communications/sender-identities/")
        self.assertEqual(res_list_a2.status_code, status.HTTP_200_OK)
        ident_ids = [i["id"] for i in res_list_a2.data]
        self.assertIn(str(ident.id), ident_ids)

        # Organization Beta does NOT see Organization Alpha's RCS connection
        res_list_b = self.client_b.get("/api/communications/sender-identities/")
        self.assertEqual(res_list_b.status_code, status.HTTP_200_OK)
        ident_ids_b = [i["id"] for i in res_list_b.data]
        self.assertNotIn(str(ident.id), ident_ids_b)

    @patch("apps.communications.providers.rcs.requests.post")
    def test_connect_rcs_invalid_api_key_rejected(self, mock_post):
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.ok = False
        mock_response.json.return_value = {
            "return": False,
            "message": "Invalid API Key or authorization header",
        }
        mock_post.return_value = mock_response

        payload = {
            "api_key": "bad_key",
            "bot_id": "bot_invalid",
        }
        res = self.client_a1.post("/api/communications/sender-identities/connect-rcs/", payload, format="json")
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertTrue("Invalid" in res.data["detail"] or "authorization" in res.data["detail"])

    @patch("apps.communications.providers.rcs.requests.Session.post")
    def test_send_rcs_plain_and_rich(self, mock_session_post):
        mock_res = MagicMock()
        mock_res.ok = True
        mock_res.json.return_value = {"return": True, "request_id": "REQ_TEST_9988"}
        mock_session_post.return_value = mock_res

        provider = Fast2SMSRCSProvider(api_key="mock_key", bot_id="bot_123")
        # 1. Plain
        res_plain = provider.send(
            to="9876543210",
            message_type="plain",
            content={"message": "Hello from Auto Market Plain RCS"},
            udf1="deliv_123",
        )
        self.assertTrue(res_plain["success"])
        self.assertEqual(res_plain["request_id"], "REQ_TEST_9988")

        # 2. Rich
        res_rich = provider.send(
            to="9876543210",
            message_type="rich",
            content={
                "title": "Welcome Offer",
                "message": "Enjoy 20% off your purchase!",
                "media_url": "https://example.com/banner.jpg",
                "suggestion_type": "openUrl",
                "suggestion_text": "Shop Now",
                "suggestion_url": "https://example.com/shop",
            },
            udf1="deliv_124",
        )
        self.assertTrue(res_rich["success"])

    @patch("apps.communications.providers.rcs.requests.Session.post")
    def test_dispatcher_rcs_campaign_delivery(self, mock_session_post):
        mock_res = MagicMock()
        mock_res.ok = True
        mock_res.json.return_value = {"return": True, "request_id": "REQ_CAMP_555"}
        mock_session_post.return_value = mock_res

        # Set up active RCS SenderIdentity for Org Alpha
        from apps.integrations.utils.crypto import encrypt_token
        SenderIdentity.objects.create(
            organization=self.org_a,
            user=self.user_a1,
            email="bot_camp_1",
            bot_id="bot_camp_1",
            display_name="Campaign Bot",
            provider="FAST2SMS_RCS",
            connection_type="API_KEY",
            status="CONNECTED",
            encrypted_credentials={
                "api_key": encrypt_token("mock_key_camp"),
                "bot_id": "bot_camp_1",
            },
        )

        upload = CustomerUpload.objects.create(file_name="test.csv", uploaded_by=self.user_a1)
        customer = CustomerRecord.objects.create(
            upload=upload,
            data={"phone": "919999988888", "name": "Rajesh Kumar"},
        )
        campaign = Campaign.objects.create(
            name="Mega Diwali Sale",
            created_by=self.user_a1,
        )
        template = Template.objects.create(
            name="Diwali RCS Template",
            channel=self.rcs_channel,
            created_by=self.user_a1,
            subject='{"rcs_type": "rich", "title": "Diwali Special", "mediaUrl": "https://example.com/sale.jpg"}',
            body="Hi {{name}}, grab your Diwali deal today!",
        )
        CampaignTemplate.objects.create(
            campaign=campaign,
            channel=self.rcs_channel,
            template=template,
        )

        delivery = CampaignDelivery.objects.create(
            campaign=campaign,
            customer=customer,
            channel=self.rcs_channel,
            rendered_message="Hi Rajesh Kumar, grab your Diwali deal today!",
            status="PENDING",
        )

        dispatch_res = Dispatcher.send(delivery=delivery)
        self.assertTrue(dispatch_res["success"])
        self.assertEqual(dispatch_res["provider_message_id"], "REQ_CAMP_555")

        # Communication event created
        event = CommunicationEvent.objects.filter(provider_message_id="REQ_CAMP_555").first()
        self.assertIsNotNone(event)
        self.assertEqual(event.channel, "RCS")
        self.assertEqual(event.status, "SENT")

    def test_rcs_webhook_delivery_reports_and_inbound_replies(self):
        client = APIClient()
        from apps.integrations.utils.crypto import encrypt_token
        SenderIdentity.objects.create(
            organization=self.org_a,
            user=self.user_a1,
            email="bot_webhook_test",
            bot_id="bot_webhook_test",
            provider="FAST2SMS_RCS",
            status="CONNECTED",
            encrypted_credentials={"api_key": encrypt_token("key")},
        )

        upload2 = CustomerUpload.objects.create(file_name="webhook.csv", uploaded_by=self.user_a1)
        customer = CustomerRecord.objects.create(upload=upload2, data={"phone": "9876543210"})
        campaign = Campaign.objects.create(name="Webhook Test Campaign", created_by=self.user_a1)
        delivery = CampaignDelivery.objects.create(
            campaign=campaign,
            customer=customer,
            channel=self.rcs_channel,
            rendered_message="Testing webhooks",
            provider_message_id="REQ_WH_1122",
            status="SENT",
        )
        CommunicationEvent.objects.create(
            campaign=campaign,
            channel="RCS",
            event_name="RCS_SENT",
            recipient="9876543210",
            status="SENT",
            provider_message_id="REQ_WH_1122",
        )

        # 1. Delivered webhook
        wh_payload_delivered = {
            "request_id": "REQ_WH_1122",
            "mobile": "9876543210",
            "status": "delivered",
            "status_description": "Delivered to handset",
            "bot_id": "bot_webhook_test",
            "udf1": str(delivery.id),
        }
        res_deliv = client.post("/api/communications/webhooks/fast2sms-rcs/", wh_payload_delivered, format="json")
        self.assertEqual(res_deliv.status_code, status.HTTP_200_OK)
        delivery.refresh_from_db()
        self.assertEqual(delivery.status, "DELIVERED")

        # 2. Read webhook
        wh_payload_read = {
            "request_id": "REQ_WH_1122",
            "mobile": "9876543210",
            "status": "read",
            "status_description": "Message read by recipient",
            "bot_id": "bot_webhook_test",
            "udf1": str(delivery.id),
        }
        res_read = client.post("/api/communications/webhooks/fast2sms-rcs/", wh_payload_read, format="json")
        self.assertEqual(res_read.status_code, status.HTTP_200_OK)
        delivery.refresh_from_db()
        self.assertEqual(delivery.status, "READ")

        # 3. Inbound Customer Reply webhook (received)
        wh_payload_reply = {
            "request_id": "INBOUND_REPLY_999",
            "mobile": "9876543210",
            "status": "received",
            "message": "Yes, send me more details!",
            "bot_id": "bot_webhook_test",
            "ts": 1718712002,
        }
        res_reply = client.post("/api/communications/webhooks/fast2sms-rcs/", wh_payload_reply, format="json")
        self.assertEqual(res_reply.status_code, status.HTTP_200_OK)

        reply_event = CommunicationEvent.objects.filter(event_name="RCS_REPLIED", recipient="9876543210").first()
        self.assertIsNotNone(reply_event)
        self.assertEqual(reply_event.status, "RECEIVED")
        self.assertEqual(reply_event.metadata["text"], "Yes, send me more details!")

        # 4. Check Analytics calculation includes RCS
        metrics = communication_metrics(user=self.user_a1)
        self.assertIn("rcs", metrics)
        self.assertEqual(metrics["rcs"]["sent"], 1)
        self.assertEqual(metrics["rcs"]["read_rate"], 100.0)
        self.assertEqual(metrics["rcs"]["reply_rate"], 100.0)

