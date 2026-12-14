"""In-app + email notifications for workflow, selections, contracts, documents.

Bell icon (NotificationBar) opens the `link`:
  * client  -> /client/selections/<phase> or /client/progress
  * staff   -> /admin/approvals or /admin/project
Every notify_* also attempts a branded transactional email via email_utils.
"""
from __future__ import annotations

from django.contrib.auth import get_user_model
from django.db.models import Q

from apps.projects.models import Notification

User = get_user_model()

STAGE_TO_PHASE = {
    "sof_external": "sof",
    "harvey_norman": "internal",
    "window_selection": "sof",  # windows folded into SOF
}

STAFF_APPROVALS_LINK = "/admin/approvals"


def client_link(stage_key: str) -> str:
    phase = STAGE_TO_PHASE.get(stage_key) or stage_key
    if phase in ("sof", "internal"):
        return f"/client/selections/{phase}"
    return "/client/progress"


def notify_user(user, project, title, body="", kind="info", link=""):
    if not user:
        return None
    return Notification.objects.create(
        user=user, project=project, title=title, body=body or "", kind=kind, link=link or ""
    )


def staff_recipients(project, exclude=None):
    """Site supervisor, selection coordinator, office/admin users for the brand."""
    users = {}
    for u in (getattr(project, "site_supervisor", None), getattr(project, "selection_coordinator", None)):
        if u and getattr(u, "is_active", True):
            users[u.id] = u
    brand_id = getattr(project, "brand_id", None)
    qs = User.objects.filter(is_active=True).filter(
        Q(is_superuser=True)
        | Q(profile__role__in=["admin", "SUPER_ADMIN", "office", "OFFICE", "selection_coordinator", "SITE_SUPERVISOR"])
    )
    if brand_id:
        # Prefer brand-scoped staff when M2M exists; still include superusers
        try:
            qs = qs.filter(Q(is_superuser=True) | Q(profile__brands=brand_id) | Q(profile__brands__isnull=True))
        except Exception:
            pass
    for u in qs.distinct()[:40]:
        users[u.id] = u
    if exclude is not None:
        users.pop(getattr(exclude, "id", None), None)
    return list(users.values())


def notify_staff(project, title, body="", kind="info", link=STAFF_APPROVALS_LINK, exclude=None):
    for u in staff_recipients(project, exclude=exclude):
        notify_user(u, project, title, body, kind, link)


def notify_client(project, stage_key, title, body="", kind="info", link: str | None = None):
    return notify_user(
        getattr(project, "client", None),
        project,
        title,
        body,
        kind,
        link if link is not None else client_link(stage_key),
    )


def emit_stage_event(project, stage, to_status: str, actor=None, message: str = ""):
    """Called from workflow.transition_stage — dual in-app + email."""
    from apps.core import email_utils

    stage_key = getattr(stage, "stage_key", "") or ""
    label = stage_key.replace("_", " ").title()
    client = getattr(project, "client", None)

    if to_status == "submitted":
        notify_staff(
            project,
            title=f"Submitted: {label}",
            body=message or f"Client submitted {label} for review.",
            kind="SELECTION_SUBMITTED",
            link=STAFF_APPROVALS_LINK,
            exclude=actor,
        )
        notify_client(
            project,
            stage_key,
            title=f"Submitted: {label}",
            body="We have your submission and will review it shortly.",
            kind="info",
        )
        email_utils.notify_supervisor_new_submission(project, stage, actor=actor)
        email_utils.notify_stage_progress(project, stage, actor=actor)

    elif to_status == "approved":
        notify_client(
            project,
            stage_key,
            title=f"Approved: {label}",
            body=message or f"{label} has been approved.",
            kind="SELECTION_APPROVED",
        )
        notify_staff(
            project,
            title=f"Approved: {label}",
            body=f"{label} approved by {_name(actor)}.",
            kind="info",
            exclude=actor,
        )
        email_utils.notify_stage_progress(project, stage, actor=actor)

    elif to_status == "revision_requested":
        notify_client(
            project,
            stage_key,
            title=f"Changes requested: {label}",
            body=message or "Please update your selections and resubmit.",
            kind="REAPPROVAL_REQUESTED",
        )
        email_utils.notify_revision_requested(project, stage, feedback=message, actor=actor)

    elif to_status in ("under_review", "overridden"):
        notify_client(
            project,
            stage_key,
            title=f"Update: {label}",
            body=message or f"{label} is now {to_status.replace('_', ' ')}.",
            kind="info",
        )
        email_utils.notify_stage_progress(project, stage, actor=actor)


def emit_phase_event(project, phase, from_status: str, to_status: str, actor=None, reason: str = ""):
    """Data-driven ProjectPhase transitions (brand workflow)."""
    from apps.core import email_utils

    key = getattr(phase, "key", "") or ""
    label = getattr(phase, "client_label", None) or getattr(phase, "label", None) or key
    notify_client(
        project,
        key,
        title=f"{label}: {to_status.replace('_', ' ')}",
        body=reason or f"Status changed from {from_status} to {to_status}.",
        kind="info",
        link="/client/progress",
    )
    notify_staff(
        project,
        title=f"{label}: {to_status}",
        body=reason or f"{from_status} → {to_status}",
        kind="info",
        link="/admin/project",
        exclude=actor,
    )
    email_utils.notify_phase_transition(
        project, key, from_status, to_status, actor=actor, reason=reason
    )


def emit_contract_activated(project, contract, actor=None):
    from apps.core import email_utils

    pkg = getattr(getattr(contract, "inclusion_package", None), "name", "") or ""
    notify_client(
        project,
        "tender_contract",
        title="Contract active — inclusions unlocked",
        body=f"Your inclusion package ({pkg or 'selected package'}) now drives marketplace availability and prices.",
        kind="info",
        link="/client/selections",
    )
    notify_staff(
        project,
        title="Contract activated",
        body=f"{_name(actor)} activated contract; package={pkg}",
        kind="info",
        link="/admin/contracts",
        exclude=actor,
    )
    email_utils.notify_contract_activated(project, contract, actor=actor)


def emit_variation_ready(project, variation, actor=None):
    from apps.core import email_utils

    notify_client(
        project,
        "internal",
        title="Variation ready to sign",
        body="Review upgrade charges and sign in the portal.",
        kind="info",
        link="/client/variations",
    )
    notify_staff(
        project,
        title="Variation issued",
        body="Client has been notified to sign.",
        kind="info",
        link="/admin/approvals",
        exclude=actor,
    )
    email_utils.notify_variation_sent(variation, actor=actor)


def emit_document_uploaded(document, actor=None):
    from apps.core import email_utils

    project = document.project
    title = document.title or "Document"
    notify_staff(
        project,
        title=f"Document: {title}",
        body=f"Uploaded for stage {document.stage_key or document.phase or '—'}",
        kind="info",
        link="/admin/project",
        exclude=actor,
    )
    if getattr(document, "is_client_visible", True):
        notify_client(
            project,
            document.stage_key or document.phase or "",
            title=f"New document: {title}",
            body="A document was added to your build.",
            kind="info",
            link="/client/progress",
        )
    email_utils.notify_document_uploaded(document, actor=actor)


def _name(actor) -> str:
    if actor is None:
        return "System"
    full = (getattr(actor, "get_full_name", lambda: "")() or "").strip()
    return full or getattr(actor, "email", None) or "Staff"
