from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ("projects", "0003_catalog_image"),
    ]

    operations = [
        migrations.AddField(
            model_name="projectdocument",
            name="stage_key",
            field=models.CharField(
                blank=True,
                db_index=True,
                default="",
                help_text="Optional pipeline stage this document belongs to (e.g. harvey_norman, window_selection)",
                max_length=40,
            ),
        ),
        migrations.CreateModel(
            name="StageUpdate",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("stage_key", models.CharField(choices=[("onboarding", "Onboarding"), ("tender_contract", "Tender & Contract"), ("sof_external", "SOF (External)"), ("harvey_norman", "Harvey Norman (Internal)"), ("window_selection", "Window Selection"), ("sit", "SIT"), ("approved_docs", "Approved Docs"), ("commencement_letter", "Commencement Letter"), ("noc", "NOC"), ("active_construction", "Active Construction"), ("practical_completion", "Practical Completion"), ("handover", "Handover")], db_index=True, max_length=40)),
                ("title", models.CharField(blank=True, default="", max_length=255)),
                ("body", models.TextField()),
                ("is_client_visible", models.BooleanField(default=False, help_text="When true, this update appears on the client stage view")),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("created_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="stage_updates", to=settings.AUTH_USER_MODEL)),
                ("project", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="stage_updates", to="projects.reyproproject")),
            ],
            options={
                "verbose_name": "Stage Update",
                "verbose_name_plural": "Stage Updates",
                "ordering": ["-created_at"],
            },
        ),
        migrations.AddIndex(
            model_name="stageupdate",
            index=models.Index(fields=["project", "stage_key", "is_client_visible"], name="projects_st_project_3f8e2a_idx"),
        ),
    ]
