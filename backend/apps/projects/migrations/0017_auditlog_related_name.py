from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    """Rename the reverse accessor on projects.AuditLog.project so it no longer
    clashes with supervisor.AuditLog.project (both used ``audit_logs``).
    State-only change: no database schema change."""

    dependencies = [
        ("projects", "0016_selection_lifecycle"),
    ]

    operations = [
        migrations.AlterField(
            model_name="auditlog",
            name="project",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="change_audit_logs",
                related_query_name="change_audit_log",
                to="projects.reyproproject",
            ),
        ),
    ]
