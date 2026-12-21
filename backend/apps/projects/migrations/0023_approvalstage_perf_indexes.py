from django.db import migrations, models


class Migration(migrations.Migration):
    """Indexes for dashboard KPI aggregates and stage filters."""

    dependencies = [
        ("projects", "0022_catalogproductimage_colour_finish"),
    ]

    operations = [
        migrations.AddIndex(
            model_name="approvalstage",
            index=models.Index(fields=["status"], name="apprstage_status_idx"),
        ),
        migrations.AddIndex(
            model_name="approvalstage",
            index=models.Index(fields=["stage_key", "status"], name="apprstage_key_status_idx"),
        ),
        migrations.AddIndex(
            model_name="approvalstage",
            index=models.Index(fields=["project", "status"], name="apprstage_proj_status_idx"),
        ),
    ]
