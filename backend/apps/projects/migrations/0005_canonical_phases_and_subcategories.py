# Generated migration — canonical phases, subcategory parent, item.phase column

from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


PHASE_MAP = {
    "sof_external": "sof",
    "product_selection": "internal",
    "harvey_norman": "internal",
    "other": "internal",
    "window": "windows",
    "window_selection": "windows",
    "sof": "sof",
    "internal": "internal",
    "windows": "windows",
}


def forwards_normalize_phases(apps, schema_editor):
    SelectionCategory = apps.get_model("projects", "SelectionCategory")
    CatalogProduct = apps.get_model("projects", "CatalogProduct")
    SelectionCategoryItem = apps.get_model("projects", "SelectionCategoryItem")

    for Model in (SelectionCategory, CatalogProduct):
        for obj in Model.objects.all():
            raw = (obj.phase or "").strip().lower()
            new = PHASE_MAP.get(raw, raw if raw in ("sof", "internal", "windows") else "internal")
            if obj.phase != new:
                obj.phase = new
                obj.save(update_fields=["phase"])

    for item in SelectionCategoryItem.objects.select_related(
        "selection_category", "catalog_product"
    ).all():
        phase = ""
        if item.selection_category_id and item.selection_category.phase:
            phase = PHASE_MAP.get(item.selection_category.phase, item.selection_category.phase)
        elif item.catalog_product_id and item.catalog_product.phase:
            phase = PHASE_MAP.get(item.catalog_product.phase, item.catalog_product.phase)
        else:
            cat = (item.category or "").lower()
            if cat in ("sof", "sof_external"):
                phase = "sof"
            elif cat in ("windows", "window", "window_selection"):
                phase = "windows"
            else:
                phase = "internal"
        if phase not in ("sof", "internal", "windows"):
            phase = "internal"
        if getattr(item, "phase", None) != phase:
            item.phase = phase
            item.save(update_fields=["phase"])


def backwards_noop(apps, schema_editor):
    pass


class Migration(migrations.Migration):

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ("projects", "0004_stageupdate_and_document_stage_key"),
    ]

    operations = [
        migrations.AddField(
            model_name="selectioncategory",
            name="parent",
            field=models.ForeignKey(
                blank=True,
                help_text="Parent category for subcategories (max depth 2)",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="children",
                to="projects.selectioncategory",
            ),
        ),
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="phase",
            field=models.CharField(
                blank=True,
                choices=[("sof", "SOF"), ("internal", "Internal"), ("windows", "Window Selection")],
                db_index=True,
                default="",
                help_text="Canonical phase: sof | internal | windows (set on save)",
                max_length=20,
            ),
        ),
        migrations.AddField(
            model_name="selectioncategoryitem",
            name="subcategory",
            field=models.ForeignKey(
                blank=True,
                help_text="Optional subcategory (must be a child of selection_category)",
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="subcategory_items",
                to="projects.selectioncategory",
            ),
        ),
        migrations.AddField(
            model_name="catalogproduct",
            name="subcategory",
            field=models.ForeignKey(
                blank=True,
                help_text="Optional subcategory under selection_category",
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="catalog_products_sub",
                to="projects.selectioncategory",
            ),
        ),
        migrations.AlterField(
            model_name="selectioncategory",
            name="phase",
            field=models.CharField(
                choices=[("sof", "SOF"), ("internal", "Internal"), ("windows", "Window Selection")],
                db_index=True,
                help_text="Required selection phase: sof | internal | windows",
                max_length=30,
            ),
        ),
        migrations.AlterField(
            model_name="catalogproduct",
            name="phase",
            field=models.CharField(
                choices=[("sof", "SOF"), ("internal", "Internal"), ("windows", "Window Selection")],
                db_index=True,
                help_text="Required: sof | internal | windows",
                max_length=30,
            ),
        ),
        migrations.AlterUniqueTogether(
            name="selectioncategory",
            unique_together={("brand", "key", "parent")},
        ),
        migrations.AddIndex(
            model_name="selectioncategory",
            index=models.Index(fields=["phase", "is_active"], name="projects_se_phase_4b2a1c_idx"),
        ),
        migrations.AddIndex(
            model_name="selectioncategory",
            index=models.Index(fields=["parent", "phase"], name="projects_se_parent_9f3e2d_idx"),
        ),
        migrations.AddIndex(
            model_name="selectioncategoryitem",
            index=models.Index(fields=["project", "phase"], name="projects_se_project_phase_idx"),
        ),
        migrations.AddIndex(
            model_name="selectioncategoryitem",
            index=models.Index(fields=["phase", "is_approved"], name="projects_se_phase_appr_idx"),
        ),
        migrations.CreateModel(
            name="StageMessage",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("role", models.CharField(blank=True, default="", max_length=30)),
                ("body", models.TextField()),
                (
                    "kind",
                    models.CharField(
                        choices=[
                            ("request_changes", "Request changes"),
                            ("reopen", "Reopen"),
                            ("reject", "Reject"),
                            ("approve", "Approve"),
                            ("comment", "Comment"),
                            ("resubmit", "Resubmit"),
                        ],
                        default="comment",
                        max_length=30,
                    ),
                ),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "author",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="stage_messages",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
                (
                    "stage",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="messages",
                        to="projects.approvalstage",
                    ),
                ),
            ],
            options={"ordering": ["created_at"]},
        ),
        migrations.CreateModel(
            name="Notification",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("title", models.CharField(max_length=200)),
                ("body", models.TextField(blank=True, default="")),
                ("kind", models.CharField(blank=True, default="info", max_length=40)),
                ("link", models.CharField(blank=True, default="", max_length=300)),
                ("is_read", models.BooleanField(db_index=True, default=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "project",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="notifications",
                        to="projects.reyproproject",
                    ),
                ),
                (
                    "user",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="notifications",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={"ordering": ["-created_at"]},
        ),
        migrations.CreateModel(
            name="SitConfirmation",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("confirmed_at", models.DateTimeField(blank=True, null=True)),
                ("snapshot_hash", models.CharField(blank=True, default="", max_length=64)),
                ("is_valid", models.BooleanField(default=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "confirmed_by",
                    models.ForeignKey(
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="+",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
                (
                    "project",
                    models.OneToOneField(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="sit_confirmation",
                        to="projects.reyproproject",
                    ),
                ),
            ],
        ),
        migrations.RunPython(forwards_normalize_phases, backwards_noop),
    ]
