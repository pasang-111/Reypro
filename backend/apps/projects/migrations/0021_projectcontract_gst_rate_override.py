from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("projects", "0020_client_contributions"),
    ]

    operations = [
        migrations.AddField(
            model_name="projectcontract",
            name="gst_rate_override",
            field=models.DecimalField(
                blank=True,
                decimal_places=4,
                help_text="Optional project GST rate (e.g. 0.10). Null = use company SystemSetting gst_rate.",
                max_digits=6,
                null=True,
            ),
        ),
    ]
