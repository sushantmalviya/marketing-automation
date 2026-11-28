import json
import logging
from apps.communications.services.email import send_email
from apps.communications.services.sms import send_sms
from apps.communications.services.whatsapp import send_whatsapp
from apps.communications.services.rcs import send_rcs, get_rcs_identity

logger = logging.getLogger(__name__)

class Dispatcher:
    """
    Routes a delivery to the correct communication service.
    """

    @classmethod
    def send(cls, *, delivery, template_config=None):
        channel_code = delivery.channel.code.upper()

        recipient = None

        try:
            cust_data = delivery.customer.data or {}

            if channel_code == "EMAIL":
                recipient = (
                    cust_data.get("email")
                    or cust_data.get("Email")
                    or cust_data.get("email_id")
                    or cust_data.get("Email_Id")
                )
                if not recipient:
                    raise ValueError("Customer email not found.")
                
                send_email(
                    subject=delivery.campaign.name,
                    message=delivery.rendered_message,
                    recipients=[recipient],
                    campaign=delivery.campaign,
                )
            
            elif channel_code in ["RCS", "SMS"]:
                recipient = (
                    cust_data.get("phone")
                    or cust_data.get("phone_no")
                    or cust_data.get("Phone")
                    or cust_data.get("Phone_No")
                    or cust_data.get("mobile")
                    or cust_data.get("Mobile")
                    or cust_data.get("phone_number")
                )
                if not recipient:
                    raise ValueError("Customer phone not found.")

                org = getattr(delivery.campaign, "created_by", None)
                has_rcs = get_rcs_identity(organization=org) is not None

                if channel_code == "RCS" or has_rcs:
                    template_data = {}
                    try:
                        ct = delivery.campaign.campaign_templates.filter(channel=delivery.channel).first()
                        if ct and ct.template:
                            if ct.template.subject and ct.template.subject.strip().startswith("{"):
                                template_data.update(json.loads(ct.template.subject))
                            if ct.template.provider_data and isinstance(ct.template.provider_data, dict):
                                template_data.update(ct.template.provider_data)
                    except Exception as err:
                        logger.debug(f"Could not parse template metadata for RCS delivery: {err}")

                    result = send_rcs(
                        to=recipient,
                        message=delivery.rendered_message,
                        template_data=template_data,
                        delivery=delivery,
                        campaign=delivery.campaign,
                        organization=org,
                    )
                    return {
                        "success": True,
                        "provider_message_id": str(result.get("request_id", "")),
                    }
                else:
                    send_sms(
                        to=recipient,
                        message=delivery.rendered_message,
                        campaign=delivery.campaign,
                        organization=org,
                    )
            
            elif channel_code == "WHATSAPP":
                recipient = (
                    cust_data.get("phone")
                    or cust_data.get("phone_no")
                    or cust_data.get("Phone")
                    or cust_data.get("Phone_No")
                    or cust_data.get("mobile")
                    or cust_data.get("Mobile")
                    or cust_data.get("phone_number")
                )
                if not recipient:
                    raise ValueError("Customer phone not found.")
                
                config = {}
                if template_config:
                    config = {
                        "metadata": {
                            "type": "template",
                            "template": template_config,
                        }
                    }

                result = send_whatsapp(
                    to=recipient,
                    message=delivery.rendered_message,
                    config=config,
                    campaign=delivery.campaign,
                    organization=getattr(delivery.campaign, "created_by", None),
                )
                if isinstance(result, str):
                    provider_msg_id = result
                else:
                    provider_msg_id = ""
                
                return {
                    "success": True,
                    "provider_message_id": provider_msg_id,
                }
            
            else:
                raise ValueError(f"No dispatcher configured for channel {channel_code}")

            return {
                "success": True,
                "provider_message_id": "",
            }


        except Exception as exc:
            logger.exception(
                "Failed to send %s | Campaign=%s Customer=%s",
                channel_code,
                delivery.campaign.id,
                delivery.customer.id,
            )
            return {
                "success": False,
                "error": str(exc),
            }