from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("projects", "0006_catalog_product_gallery_images"),
    ]

    operations = [
        migrations.AddField(
            model_name="approvalstage",
            name="lock_override",
            field=models.CharField(blank=True, default="", max_length=10),
        ),
        migrations.AddField(
            model_name="approvalstage",
            name="reopen_requested_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="approvalstage",
            name="reopen_request_note",
            field=models.TextField(blank=True, default=""),
        ),
    ]