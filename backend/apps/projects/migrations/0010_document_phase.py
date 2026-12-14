from django.db import migrations, models


def backfill_phase(apps, schema_editor):
    Doc = apps.get_model("projects", "ProjectDocument")
    mapping = {"sof_external": "sof", "harvey_norman": "internal", "window_selection": "windows"}
    for stage, phase in mapping.items():
        Doc.objects.filter(stage_key=stage, phase="").update(phase=phase)


class Migration(migrations.Migration):

    dependencies = [
        ('projects', '0009_alter_selectioncategoryitem_options_and_more'),
    ]

    operations = [
        migrations.AddField(
            model_name='projectdocument',
            name='phase',
            field=models.CharField(blank=True, db_index=True, default='', help_text='Selection phase this attachment belongs to: sof | internal | windows (blank = general)', max_length=20),
        ),
        migrations.RunPython(backfill_phase, migrations.RunPython.noop),
    ]