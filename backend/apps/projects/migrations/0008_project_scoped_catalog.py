from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("projects", "0007_stage_lock_override_and_reopen_request"),
    ]

    operations = [
        migrations.AddField(
            model_name="selectioncategory",
            name="projects",
            field=models.ManyToManyField(
                blank=True,
                help_text="Leave empty = shown for every project of the brand. Pick projects to show this category ONLY for them.",
                related_name="scoped_categories",
                to="projects.reyproproject",
            ),
        ),
        migrations.AddField(
            model_name="catalogproduct",
            name="projects",
            field=models.ManyToManyField(
                blank=True,
                help_text="Leave empty = available to every project of the brand. Pick projects to offer this product ONLY to them.",
                related_name="scoped_catalog_products",
                to="projects.reyproproject",
            ),
        ),
    ]