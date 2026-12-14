"""Documents belong to exactly one of the 12 phases — retire the "General" bucket."""
from django.db import migrations, models

PHASE_TO_STAGE = {"sof": "sof_external", "internal": "harvey_norman", "windows": "window_selection"}
STAGE_TO_PHASE = {v: k for k, v in PHASE_TO_STAGE.items()}
CATEGORY_TO_STAGE = {
    "contract": "tender_contract",
    "plan": "tender_contract",
    "sof": "sof_external",
    "selection": "sof_external",
    "approval": "approved_docs",
    "variation": "active_construction",
    "inspection": "active_construction",
    "photo": "active_construction",
    "invoice": "active_construction",
    "other": "onboarding",
}


def file_into_phases(apps, schema_editor):
    Doc = apps.get_model("projects", "ProjectDocument")
    for doc in Doc.objects.filter(stage_key=""):
        stage = PHASE_TO_STAGE.get(doc.phase) or CATEGORY_TO_STAGE.get(doc.category, "onboarding")
        doc.stage_key = stage
        doc.phase = STAGE_TO_PHASE.get(stage, "")
        doc.save(update_fields=["stage_key", "phase"])
    for stage, phase in STAGE_TO_PHASE.items():
        Doc.objects.filter(stage_key=stage).exclude(phase=phase).update(phase=phase)


class Migration(migrations.Migration):

    dependencies = [
        ("projects", "0012_project_invoice"),
    ]

    operations = [
        migrations.AlterField(
            model_name="projectdocument",
            name="stage_key",
            field=models.CharField(
                blank=True, db_index=True, default="", max_length=40,
                help_text="Project phase this document is attached to (one of the 12 stages). "
                "It also appears in every later phase once this phase is approved.",
            ),
        ),
        migrations.AlterField(
            model_name="projectdocument",
            name="phase",
            field=models.CharField(
                blank=True, db_index=True, default="", max_length=20,
                help_text="Mirror of stage_key for the selection phases: sof | internal | windows.",
            ),
        ),
        migrations.RunPython(file_into_phases, migrations.RunPython.noop),
    ]