from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ("projects", "0011_pricing_colour_package"),
    ]

    operations = [
        migrations.CreateModel(
            name="ProjectInvoice",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("invoice_number", models.CharField(max_length=40, unique=True)),
                ("status", models.CharField(choices=[("draft", "Draft"), ("pending", "Pending payment"), ("partially_paid", "Partially paid"), ("paid", "Paid"), ("void", "Void")], db_index=True, default="pending", max_length=20)),
                ("package_tier", models.CharField(blank=True, default="", max_length=20)),
                ("related_stage_key", models.CharField(blank=True, default="", max_length=40)),
                ("issue_date", models.DateField(blank=True, null=True)),
                ("due_date", models.DateField(blank=True, null=True)),
                ("subtotal_excl_gst", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("gst", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("total_incl_gst", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("amount_paid", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("colour_upgrades_total", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("model_upgrades_total", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("notes", models.TextField(blank=True, default="")),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("created_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="+", to=settings.AUTH_USER_MODEL)),
                ("project", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="invoices", to="projects.reyproproject")),
            ],
            options={"ordering": ["-created_at"], "verbose_name": "Project Invoice", "verbose_name_plural": "Project Invoices"},
        ),
        migrations.CreateModel(
            name="ProjectInvoiceLine",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("line_type", models.CharField(choices=[("colour", "Colour lump sum"), ("model", "Model upgrade"), ("other", "Other")], default="model", max_length=20)),
                ("description", models.CharField(max_length=255)),
                ("location", models.CharField(blank=True, default="", max_length=120)),
                ("quantity", models.DecimalField(decimal_places=2, default=1, max_digits=10)),
                ("unit_price", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("total_incl_gst", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("sort_order", models.PositiveIntegerField(default=0)),
                ("invoice", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="lines", to="projects.projectinvoice")),
            ],
            options={"ordering": ["sort_order", "id"]},
        ),
    ]
