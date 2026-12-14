from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("projects", "0005_canonical_phases_and_subcategories"),
    ]

    operations = [
        migrations.CreateModel(
            name="CatalogProductImage",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("image", models.ImageField(blank=True, null=True, upload_to="catalog/%Y/%m/")),
                ("image_url", models.URLField(blank=True, default="", max_length=500)),
                (
                    "colour_label",
                    models.CharField(
                        blank=True,
                        default="",
                        help_text="e.g. White Oak, Matte Black — used to swap image on colour click",
                        max_length=80,
                    ),
                ),
                ("is_primary", models.BooleanField(default=False)),
                ("sort_order", models.PositiveIntegerField(default=0)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "product",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="gallery_images",
                        to="projects.catalogproduct",
                    ),
                ),
            ],
            options={
                "verbose_name": "Catalog Product Image",
                "verbose_name_plural": "Catalog Product Images",
                "ordering": ["sort_order", "id"],
            },
        ),
    ]
