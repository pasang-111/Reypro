from django.db import migrations

EXTERNAL = ("sof", "windows")


def unlock(apps, schema_editor):
    """Signing SOF used to lock Internal colours too. Release the ones with nothing approved."""
    Pick = apps.get_model("projects", "ProjectColourSelection")
    Line = apps.get_model("projects", "SelectionCategoryItem")
    for pick in Pick.objects.filter(is_locked=True).select_related("colour_group"):
        category = pick.colour_group.categories.order_by("id").first()
        if category and category.phase in EXTERNAL:
            continue
        approved = Line.objects.filter(project_id=pick.project_id, is_approved=True).exclude(phase__in=EXTERNAL)
        if not approved.exists():
            pick.is_locked = False
            pick.save(update_fields=["is_locked"])


class Migration(migrations.Migration):
    dependencies = [("projects", "0025_colourchange")]
    operations = [migrations.RunPython(unlock, migrations.RunPython.noop)]
