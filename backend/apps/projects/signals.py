"""
Project lifecycle signals: approval stages, document notifications.
"""
from django.db.models.signals import post_save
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
