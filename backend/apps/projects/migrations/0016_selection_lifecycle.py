from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("projects", "0015_selection_price_snapshot"),
    ]

    operations = [
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="selection_status",
            field=models.CharField(
                choices=[
                    ("draft", "Draft"),
                    ("submitted", "Submitted"),
                    ("changes_required", "Changes Required"),
                    ("awaiting_signature", "Awaiting Signature"),
                    ("approved", "Approved"),
                    ("invoiced", "Invoiced"),
                    ("awaiting_payment", "Awaiting Payment"),
                    ("partially_paid", "Partially Paid"),
                    ("paid", "Paid"),
                    ("ready_to_order", "Ready to Order"),
                    ("ordered", "Ordered"),
                    ("delivered", "Delivered"),
                    ("installed", "Installed"),
                    ("completed", "Completed"),
                    ("cancelled", "Cancelled"),
                ],
                db_index=True,
                default="draft",
                help_text="Independent of invoice/payment/procurement statuses",
                max_length=30,
            ),
        ),
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="procurement_status",
            field=models.CharField(
                choices=[
                    ("not_required", "Not required"),
                    ("ready_to_order", "Ready to Order"),
                    ("ordered", "Ordered"),
                    ("delivered", "Delivered"),
                    ("installed", "Installed"),
                    ("completed", "Completed"),
                ],
                db_index=True,
                default="not_required",
                max_length=30,
            ),
        ),
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="cancel_reason",
            field=models.CharField(blank=True, default="", max_length=255),
        ),
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="location",
            field=models.CharField(blank=True, default="", max_length=120),
        ),
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="updated_at",
            field=models.DateTimeField(auto_now=True),
        ),
        migrations.CreateModel(
            name="SelectionPhaseRun",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("phase", models.CharField(db_index=True, max_length=20)),
                ("status", models.CharField(
                    choices=[
                        ("draft", "Draft"),
                        ("submitted", "Submitted"),
                        ("changes_required", "Changes Required"),
                        ("awaiting_signature", "Awaiting Signature"),
                        ("approved", "Approved"),
                        ("invoiced", "Invoiced"),
                        ("awaiting_payment", "Awaiting Payment"),
                        ("partially_paid", "Partially Paid"),
                        ("paid", "Paid"),
                        ("ready_to_order", "Ready to Order"),
                        ("ordered", "Ordered"),
                        ("delivered", "Delivered"),
                        ("installed", "Installed"),
                        ("completed", "Completed"),
                        ("cancelled", "Cancelled"),
                    ],
                    db_index=True,
                    default="draft",
                    max_length=30,
                )),
                ("has_upgrades", models.BooleanField(default=False)),
                ("skip_invoice", models.BooleanField(
                    default=False,
                    help_text="True when all lines are included — no variation invoice or payment",
                )),
                ("office_notes", models.TextField(blank=True, default="")),
                ("client_signed_name", models.CharField(blank=True, default="", max_length=120)),
                ("client_signed_at", models.DateTimeField(blank=True, null=True)),
                ("cancel_reason", models.CharField(blank=True, default="", max_length=255)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("invoice", models.ForeignKey(
                    blank=True, null=True,
                    on_delete=django.db.models.deletion.SET_NULL,
                    related_name="selection_phase_runs",
                    to="projects.projectinvoice",
                )),
                ("project", models.ForeignKey(
                    on_delete=django.db.models.deletion.CASCADE,
                    related_name="selection_phase_runs",
                    to="projects.reyproproject",
                )),
            ],
            options={"ordering": ["project", "phase"]},
        ),
        migrations.AlterUniqueTogether(
            name="selectionphaserun",
            unique_together={("project", "phase")},
        ),
        migrations.AddIndex(
            model_name="selectioncategoryitem",
            index=models.Index(fields=["project", "selection_status"], name="projects_se_project_selstat_idx"),
        ),
    ]
