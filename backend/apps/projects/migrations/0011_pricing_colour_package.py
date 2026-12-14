from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("brands", "0001_initial"),
        ("projects", "0010_document_phase"),
    ]

    operations = [
        migrations.AddField(
            model_name="reyproproject",
            name="inclusion_package",
            field=models.CharField(
                choices=[
                    ("essential", "Essential"),
                    ("luxury", "Luxury"),
                    ("premium", "Premium"),
                ],
                db_index=True,
                default="luxury",
                help_text="Contracted inclusion package — drives client-visible prices",
                max_length=20,
            ),
        ),
        migrations.CreateModel(
            name="ColourGroup",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("key", models.SlugField(max_length=40)),
                ("name", models.CharField(max_length=120)),
                ("description", models.TextField(blank=True, default="")),
                ("mandatory_consistency", models.BooleanField(default=True, help_text="If true, client cannot mix finishes within this group")),
                ("allow_mixing", models.BooleanField(default=False, help_text="Office may allow exceptions when True")),
                ("is_active", models.BooleanField(default=True)),
                ("sort_order", models.PositiveIntegerField(default=0)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("brand", models.ForeignKey(blank=True, help_text="Null = global group", null=True, on_delete=django.db.models.deletion.CASCADE, related_name="colour_groups", to="brands.companybrand")),
                ("categories", models.ManyToManyField(blank=True, help_text="Selection categories that enforce this group's colour", related_name="colour_groups", to="projects.selectioncategory")),
                ("linked_groups", models.ManyToManyField(blank=True, help_text="Related groups that share one colour charge", to="projects.colourgroup")),
            ],
            options={
                "verbose_name": "Colour Group",
                "verbose_name_plural": "Colour Groups",
                "ordering": ["sort_order", "name"],
                "unique_together": {("brand", "key")},
            },
        ),
        migrations.CreateModel(
            name="ColourFinish",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("name", models.CharField(max_length=80)),
                ("slug", models.SlugField(max_length=80)),
                ("swatch", models.CharField(blank=True, default="", help_text="Hex colour e.g. #C9A227", max_length=20)),
                ("essential_availability", models.CharField(choices=[("included", "Included"), ("upgrade", "Upgrade"), ("unavailable", "Unavailable")], default="upgrade", max_length=20)),
                ("essential_lump_sum", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("luxury_availability", models.CharField(choices=[("included", "Included"), ("upgrade", "Upgrade"), ("unavailable", "Unavailable")], default="upgrade", max_length=20)),
                ("luxury_lump_sum", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("premium_availability", models.CharField(choices=[("included", "Included"), ("upgrade", "Upgrade"), ("unavailable", "Unavailable")], default="included", max_length=20)),
                ("premium_lump_sum", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("is_active", models.BooleanField(default=True)),
                ("sort_order", models.PositiveIntegerField(default=0)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("group", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="finishes", to="projects.colourgroup")),
            ],
            options={
                "verbose_name": "Colour Finish",
                "verbose_name_plural": "Colour Finishes",
                "ordering": ["sort_order", "name"],
                "unique_together": {("group", "slug")},
            },
        ),
        migrations.CreateModel(
            name="CatalogProductVariant",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("colour_label", models.CharField(blank=True, default="", help_text="Fallback label when not linked to ColourFinish", max_length=80)),
                ("sku", models.CharField(blank=True, default="", max_length=80)),
                ("supplier_cost", models.DecimalField(blank=True, decimal_places=2, max_digits=12, null=True)),
                ("essential_upgrade", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("essential_availability", models.CharField(choices=[("included", "Included"), ("upgrade", "Upgrade"), ("unavailable", "Unavailable")], default="included", max_length=20)),
                ("luxury_upgrade", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("luxury_availability", models.CharField(choices=[("included", "Included"), ("upgrade", "Upgrade"), ("unavailable", "Unavailable")], default="included", max_length=20)),
                ("premium_upgrade", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("premium_availability", models.CharField(choices=[("included", "Included"), ("upgrade", "Upgrade"), ("unavailable", "Unavailable")], default="included", max_length=20)),
                ("stock_status", models.CharField(blank=True, default="in_stock", max_length=40)),
                ("is_active", models.BooleanField(default=True)),
                ("sort_order", models.PositiveIntegerField(default=0)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("colour_finish", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="variants", to="projects.colourfinish")),
                ("product", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="variants", to="projects.catalogproduct")),
            ],
            options={
                "verbose_name": "Product Variant",
                "verbose_name_plural": "Product Variants",
                "ordering": ["sort_order", "sku", "id"],
            },
        ),
        migrations.CreateModel(
            name="ProjectColourSelection",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("package_tier", models.CharField(choices=[("essential", "Essential"), ("luxury", "Luxury"), ("premium", "Premium")], max_length=20)),
                ("lump_sum_charged", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("acknowledged_at", models.DateTimeField(blank=True, null=True)),
                ("is_locked", models.BooleanField(default=False, help_text="True after selection stage approved — changes need formal variation")),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("colour_finish", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="project_selections", to="projects.colourfinish")),
                ("colour_group", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="project_selections", to="projects.colourgroup")),
                ("project", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="colour_selections", to="projects.reyproproject")),
            ],
            options={
                "verbose_name": "Project Colour Selection",
                "verbose_name_plural": "Project Colour Selections",
                "unique_together": {("project", "colour_group")},
            },
        ),
    ]
