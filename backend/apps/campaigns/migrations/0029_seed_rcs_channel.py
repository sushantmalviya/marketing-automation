from django.db import migrations


def seed_rcs_channel(apps, schema_editor):
    Channel = apps.get_model("campaigns", "Channel")
    Channel.objects.get_or_create(
        code="RCS",
        defaults={
            "name": "RCS Messaging",
            "description": "Rich Communication Services via Fast2SMS",
            "icon": "message-square",
            "display_order": 3,
            "is_active": True,
        },
    )


def reverse_seed(apps, schema_editor):
    Channel = apps.get_model("campaigns", "Channel")
    Channel.objects.filter(code="RCS").delete()


class Migration(migrations.Migration):

    dependencies = [
        ("campaigns", "0028_contact_sub_source_id_contact_sub_source_name_and_more"),
    ]

    operations = [
        migrations.RunPython(seed_rcs_channel, reverse_seed),
    ]

