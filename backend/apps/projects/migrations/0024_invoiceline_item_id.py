from django.db import migrations, models


def backfill(apps, schema_editor):
    """Link existing invoice lines to their selection lines by name, location and quantity."""
    Line = apps.get_model("projects", "ProjectInvoiceLine")
    Item = apps.get_model("projects", "SelectionCategoryItem")
    used = set()
    for line in Line.objects.filter(line_type="model").select_related("invoice").exclude(invoice__status="void"):
        for item in Item.objects.filter(project_id=line.invoice.project_id, location=line.location,
                                        quantity=line.quantity, is_approved=True):
            if item.pk not in used and line.description.startswith(item.name):
                used.add(item.pk)
                line.item_id = item.pk
                line.save(update_fields=["item_id"])
                break


class Migration(migrations.Migration):
    dependencies = [("projects", "0023_approvalstage_perf_indexes")]
    operations = [
        migrations.AddField("projectinvoiceline", "item_id", models.PositiveIntegerField(blank=True, null=True)),
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
