from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("projects", "0001_initial"),
    ]

    operations = [
        migrations.AddField(
            model_name="catalogproduct",
            name="image",
            field=models.ImageField(blank=True, null=True, upload_to="catalog/%Y/%m/"),
        ),
    ]
