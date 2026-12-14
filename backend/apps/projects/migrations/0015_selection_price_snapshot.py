# Generated manually for PART J selection integrity (M2)

from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("projects", "0014_foundation_packages_contracts_workflow"),
    ]

    operations = [
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="price_state",
            field=models.CharField(
                blank=True,
                default="",
                help_text="included | upgrade | unavailable at time of write",
                max_length=20,
            ),
        ),
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="price_source",
            field=models.CharField(
                blank=True,
                default="",
                help_text="exception | package_availability | none",
                max_length=40,
            ),
        ),
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="price_rule_id",
            field=models.PositiveIntegerField(
                blank=True,
                help_text="PackageAvailability.id or ProjectContractException.id",
                null=True,
            ),
        ),
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="contract_version",
            field=models.PositiveIntegerField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="package_code",
            field=models.CharField(blank=True, default="", max_length=40),
        ),
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="unit_price_ex_gst",
            field=models.DecimalField(
                blank=True, decimal_places=2, default=None, max_digits=12, null=True
            ),
        ),
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="unit_gst",
            field=models.DecimalField(
                blank=True, decimal_places=2, default=None, max_digits=12, null=True
            ),
        ),
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="catalog_variant",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="selection_items",
                to="projects.catalogproductvariant",
            ),
        ),
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="colour_finish",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="selection_items",
                to="projects.colourfinish",
            ),
        ),
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="is_custom_item",
            field=models.BooleanField(
                default=False,
                help_text="True for free-text (non-catalogue) lines; quote required, not auto-charged",
            ),
        ),
    ]
