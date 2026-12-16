from django.db import migrations, models
import django.db.models.deletion


def backfill_colour_finish(apps, schema_editor):
    """Link existing colour-labelled photos to the real ColourFinish they describe."""
    Image = apps.get_model("projects", "CatalogProductImage")
    Finish = apps.get_model("projects", "ColourFinish")
    Variant = apps.get_model("projects", "CatalogProductVariant")

    by_name = {}
    for f in Finish.objects.filter(is_active=True).order_by("sort_order", "id"):
        by_name.setdefault((f.name or "").strip().lower(), f)
        by_name.setdefault((f.slug or "").strip().lower(), f)

    variant_finishes = {}
    for v in Variant.objects.exclude(colour_finish__isnull=True).select_related("colour_finish"):
        variant_finishes.setdefault(v.product_id, {}).setdefault(
            (v.colour_finish.name or "").strip().lower(), v.colour_finish
        )

    for im in Image.objects.filter(colour_finish__isnull=True).exclude(colour_label=""):
        key = (im.colour_label or "").strip().lower()
        if not key:
            continue
        own = variant_finishes.get(im.product_id, {})
        hit = own.get(key) or by_name.get(key)
        if hit is None:  # "Oak" <-> "Natural Oak" (only inside the product's own finishes)
            for name, f in own.items():
                if name and (name in key or key in name):
                    hit = f
                    break
        if hit is not None:
            im.colour_finish_id = hit.pk
            im.save(update_fields=["colour_finish"])


class Migration(migrations.Migration):

    dependencies = [
        ("projects", "0021_projectcontract_gst_rate_override"),
    ]

    operations = [
        migrations.AddField(
            model_name="catalogproductimage",
            name="colour_finish",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="product_images",
                to="projects.colourfinish",
                help_text="The real catalogue colour/finish this photo shows. Used first when swapping photos on colour click.",
            ),
        ),
        migrations.RunPython(backfill_colour_finish, migrations.RunPython.noop),
    ]
