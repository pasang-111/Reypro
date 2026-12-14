"""
Site logs, QA, audit trail for the supervisor command center.
"""
from django.conf import settings
from django.db import models


class SiteLogAndQA(models.Model):
    LOG_TYPE = [
        ("SIT_CHECK", "SIT / Peg-out Checklist"),
        ("QA_INSPECTION", "QA Inspection"),
        ("DAILY_LOG", "Daily Site Log"),
        ("DEFECT", "Defect / Non-conformance"),
        ("MILESTONE", "Construction Milestone"),
    ]

    project = models.ForeignKey(
        "projects.ReyproProject",
        on_delete=models.CASCADE,
        related_name="site_logs",
    )
    log_type = models.CharField(max_length=20, choices=LOG_TYPE, default="DAILY_LOG")
    title = models.CharField(max_length=200, blank=True, default="")
    notes = models.TextField(blank=True, default="")
    # Structured checklist results: [{item, pass, comment}]
    checklist = models.JSONField(default=list, blank=True)
    # Photos: [{url, caption, taken_at, gps}]
    photos = models.JSONField(default=list, blank=True)
    is_client_visible = models.BooleanField(default=False)
    pass_fail = models.CharField(
        max_length=10,
        choices=[("pass", "Pass"), ("fail", "Fail"), ("na", "N/A")],
        default="na",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="site_logs_created",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "Site Log / QA"
        verbose_name_plural = "Site Logs & QA"

    def __str__(self):
        return f"{self.log_type} · {self.project_id} · {self.created_at:%Y-%m-%d}"


class AuditLog(models.Model):
    """Immutable audit trail for approvals, stage changes, variations, brand switches."""

    ACTION_CHOICES = [
        ("STAGE_ADVANCE", "Stage Advanced"),
        ("STAGE_REJECT", "Stage Rejected / Revision"),
        ("STAGE_OVERRIDE", "Stage Force Advanced"),
        ("VARIATION_CREATED", "Variation Created"),
        ("VARIATION_SENT", "Variation Sent to Client"),
        ("VARIATION_APPROVED", "Variation Approved"),
        ("VARIATION_REJECTED", "Variation Rejected"),
        ("SITE_LOG", "Site Log Created"),
        ("BRAND_SWITCH", "Brand Context Switch"),
        ("LOGIN", "User Login"),
        ("REGISTER", "User Registered"),
        ("PASSWORD_RESET", "Password Reset"),
        ("OTHER", "Other"),
    ]

    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="audit_actions",
    )
    project = models.ForeignKey(
        "projects.ReyproProject",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="audit_logs",
    )
    action = models.CharField(max_length=40, choices=ACTION_CHOICES, default="OTHER")
    previous_state = models.TextField(blank=True, default="")
    new_state = models.TextField(blank=True, default="")
    metadata = models.JSONField(default=dict, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    timestamp = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-timestamp"]
        verbose_name = "Audit Log"
        verbose_name_plural = "Audit Logs"

    def __str__(self):
        return f"{self.action} by {self.actor_id} @ {self.timestamp:%Y-%m-%d %H:%M}"
