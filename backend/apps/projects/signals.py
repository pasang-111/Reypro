"""
Project lifecycle signals: approval stages, document notifications.
"""
import logging

from django.db.models.signals import post_save, pre_save
from django.dispatch import receiver

from .models import ReyproProject, ProjectDocument


@receiver(post_save, sender=ReyproProject)
def seed_approval_stages_on_create(sender, instance: ReyproProject, created: bool, **kwargs):
    if not created:
        return
    instance.ensure_approval_stages()


@receiver(post_save, sender=ProjectDocument)
def notify_on_document_upload(sender, instance: ProjectDocument, created: bool, **kwargs):
    if not created:
        return
    try:
        from apps.projects.notify import emit_document_uploaded
        emit_document_uploaded(instance, actor=instance.uploaded_by)
    except Exception:
        pass


ASSIGNEE_ROLES = {"client": "client", "site_supervisor": "site supervisor", "selection_coordinator": "selection coordinator"}


@receiver(pre_save, sender=ReyproProject)
def remember_assignees(sender, instance: ReyproProject, **kwargs):
    fields = [f"{name}_id" for name in ASSIGNEE_ROLES]
    instance._old_assignees = (
        ReyproProject.objects.filter(pk=instance.pk).values(*fields).first() if instance.pk else None
    ) or {}


@receiver(post_save, sender=ReyproProject)
def email_new_assignees(sender, instance: ReyproProject, **kwargs):
    old = getattr(instance, "_old_assignees", {})
    for name, role in ASSIGNEE_ROLES.items():
        user_id = getattr(instance, f"{name}_id")
        if not user_id or user_id == old.get(f"{name}_id"):
            continue
        try:
            from apps.accounts.credentials import send_project_assigned
            send_project_assigned(getattr(instance, name), instance, role)
        except Exception:  # never block saving a project because of email
            logging.getLogger(__name__).exception("assignment email failed")
