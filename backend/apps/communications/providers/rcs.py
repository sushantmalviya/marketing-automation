import logging
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

logger = logging.getLogger(__name__)

FAST2SMS_WALLET_URL = "https://www.fast2sms.com/dev/wallet"
FAST2SMS_RCS_URL = "https://www.fast2sms.com/dev/rcs"
FAST2SMS_WEBHOOK_RCS_URL = "https://www.fast2sms.com/dev/webhook/v2/rcs"


class Fast2SMSRCSProvider:
    """
    Client for Fast2SMS RCS Messaging API.
    Supports Plain, Rich Card, Media, and Carousel formats.
    """

    def __init__(self, api_key: str = None, bot_id: str = None):
        self.api_key = (api_key or "").strip()
        self.bot_id = (bot_id or "").strip()
        self.session = requests.Session()
        retries = Retry(
            total=3,
            backoff_factor=1,
            status_forcelist=[429, 500, 502, 503, 504],
        )
        self.session.mount("https://", HTTPAdapter(max_retries=retries))

    def _headers(self) -> dict:
        return {
            "authorization": self.api_key,
            "Content-Type": "application/json",
        }

    @classmethod
    def validate_api_key(cls, api_key: str) -> dict:
        """
        Validates the Fast2SMS API key against the wallet endpoint without sending any message.
        """
        if not api_key:
            return {"valid": False, "error": "Fast2SMS API key is required."}

        try:
            headers = {"authorization": api_key.strip()}
            response = requests.post(FAST2SMS_WALLET_URL, headers=headers, timeout=12)
            data = response.json()
            if response.status_code == 200 and data.get("return") is True:
                return {
                    "valid": True,
                    "wallet": data.get("wallet", "0.00"),
                    "sms_count": data.get("sms_count", 0),
                }
            error_msg = data.get("message") or f"Invalid Fast2SMS API key (HTTP {response.status_code})."
            return {"valid": False, "error": error_msg}
        except requests.RequestException as exc:
            logger.exception("Failed to connect to Fast2SMS Wallet API")
            return {"valid": False, "error": f"Failed to connect to Fast2SMS: {str(exc)}"}

    def register_webhook(self, webhook_url: str, name: str = "AutoMarket-RCS-Webhook") -> dict:
        """
        Registers an RCS webhook on Fast2SMS via /dev/webhook/v2/rcs.
        """
        if not self.api_key:
            return {"success": False, "error": "No API key configured."}

        payload = {
            "name": name,
            "url": webhook_url,
            "method": "POST",
            "content_type": "application/json",
            "event": "all",
            "status": "active",
            "payload": {
                "request_id": "{{request_id}}",
                "mobile": "{{mobile}}",
                "status": "{{status}}",
                "status_description": "{{status_description}}",
                "bot_id": "{{bot_id}}",
                "udf1": "{{udf1}}",
                "message": "{{message}}",
                "ts": "{{timestamp}}",
            },
        }

        try:
            response = self.session.post(
                FAST2SMS_WEBHOOK_RCS_URL,
                json=payload,
                headers=self._headers(),
                timeout=15,
            )
            data = response.json()
            if response.ok and data.get("return") is True:
                return {"success": True, "webhook_id": data.get("id")}
            logger.warning(f"Fast2SMS RCS Webhook registration notice: {data.get('message')}")
            return {"success": False, "error": data.get("message", "Webhook registration failed")}
        except Exception as exc:
            logger.warning(f"Fast2SMS RCS Webhook auto-registration encountered an error: {exc}")
            return {"success": False, "error": str(exc)}

    def send(
        self,
        to: str,
        message_type: str = "plain",
        content: dict = None,
        udf1: str = None,
        bot_id: str = None,
    ) -> dict:
        """
        Sends an RCS message through Fast2SMS POST /dev/rcs.
        Supported types: 'plain', 'rich', 'media', 'carousel'.
        """
        content = content or {}
        active_bot_id = (bot_id or self.bot_id or "").strip()
        if not active_bot_id:
            raise ValueError("RCS Bot ID is required to send messages.")
        if not self.api_key:
            raise ValueError("Fast2SMS API Key is required.")

        # Clean recipient mobile: strip '+' and country code if starting with +91 or 91
        clean_to = "".join(filter(str.isdigit, str(to)))
        if len(clean_to) == 12 and clean_to.startswith("91"):
            clean_to = clean_to[2:]
        elif len(clean_to) > 10 and clean_to.startswith("0"):
            clean_to = clean_to[-10:]

        rcs_type = (message_type or "plain").lower()
        if rcs_type not in ["plain", "rich", "media", "carousel"]:
            rcs_type = "plain"

        payload = {
            "bot_id": active_bot_id,
            "to": clean_to,
            "type": rcs_type,
        }

        if udf1:
            payload["udf1"] = str(udf1)

        if rcs_type == "plain":
            payload["message"] = (content.get("message") or content.get("body") or "").strip()[:3000]

        elif rcs_type == "rich":
            title = (content.get("title") or content.get("header") or "").strip()
            if title:
                payload["title"] = title[:100]
            payload["message"] = (content.get("message") or content.get("body") or "").strip()
            media_url = (content.get("media_url") or content.get("mediaUrl") or "").strip()
            if media_url:
                payload["media_url"] = media_url

            # Action button / suggestions
            s_type = content.get("suggestion_type") or content.get("cta_type")
            s_text = content.get("suggestion_text") or content.get("cta_label") or content.get("button_text")
            s_url = content.get("suggestion_url") or content.get("cta_url") or content.get("url")
            s_phone = content.get("suggestion_phone") or content.get("phone")

            if s_type and s_text:
                payload["suggestion_type"] = s_type
                payload["suggestion_text"] = str(s_text)[:25]
                if s_type == "openUrl" and s_url:
                    payload["suggestion_url"] = s_url
                elif s_type == "dial" and s_phone:
                    payload["suggestion_phone"] = s_phone

        elif rcs_type == "media":
            media_url = (content.get("media_url") or content.get("mediaUrl") or "").strip()
            if not media_url:
                raise ValueError("A valid public media URL is required for media-type RCS messages.")
            payload["media_url"] = media_url

        elif rcs_type == "carousel":
            cards = content.get("cards") or []
            if len(cards) < 2 or len(cards) > 10:
                raise ValueError(f"Fast2SMS RCS Carousel requires between 2 and 10 cards (received {len(cards)}).")
            formatted_cards = []
            for card in cards:
                card_obj = {
                    "title": str(card.get("title", ""))[:100],
                    "description": str(card.get("description", "") or card.get("message", ""))[:2000],
                    "media_url": card.get("media_url") or card.get("mediaUrl") or "",
                }
                c_type = card.get("suggestion_type")
                c_text = card.get("suggestion_text") or card.get("button_text")
                if c_type and c_text:
                    card_obj["suggestion_type"] = c_type
                    card_obj["suggestion_text"] = str(c_text)[:25]
                    if c_type == "openUrl" and card.get("suggestion_url"):
                        card_obj["suggestion_url"] = card.get("suggestion_url")
                    elif c_type == "dial" and card.get("suggestion_phone"):
                        card_obj["suggestion_phone"] = card.get("suggestion_phone")
                formatted_cards.append(card_obj)
            payload["cards"] = formatted_cards

        try:
            logger.info(f"Sending Fast2SMS RCS ({rcs_type}) to {clean_to} with bot {active_bot_id}")
            response = self.session.post(
                FAST2SMS_RCS_URL,
                json=payload,
                headers=self._headers(),
                timeout=20,
            )
            data = response.json()
            if response.ok and data.get("return") is True:
                request_id = data.get("request_id", "")
                logger.info(f"Fast2SMS RCS dispatched successfully | request_id={request_id}")
                return {
                    "success": True,
                    "request_id": request_id,
                    "response": data,
                }
            error_msg = data.get("message") or f"Fast2SMS API returned status {response.status_code}"
            logger.error(f"Fast2SMS RCS dispatch failed: {error_msg}")
            raise RuntimeError(f"Fast2SMS RCS Error: {error_msg}")

        except requests.RequestException as exc:
            logger.exception(f"HTTP request to Fast2SMS RCS failed: {exc}")
            raise RuntimeError(f"Fast2SMS RCS request failed: {str(exc)}") from exc

