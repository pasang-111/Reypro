"""Selection / approval stage state machine.

Transitions:
  pending → submitted → under_review → approved | revision_requested
  revision_requested → (client edits) → submitted → under_review → approved
  approved → under_review (staff reopen)
  approved → revision_requested (client request_changes)

Cascade: approving SOF unlocks Internal; reopening an earlier phase re-locks later ones.
Window selection is part of SOF (not a separate gate). SIT is not required.
"""
from __future__ import annotations

from django.db import transaction
from django.utils import timezone

from apps.projects.phase_utils import PHASE_TO_STAGE, PHASE_ORDER, PHASE_REQUIRES
from apps.projects.models import ApprovalStage, STAGE_ORDER, SitConfirmation, StageMessage, Notification

ALLOWED = {
    ("pending", "submitted"),
    ("submitted", "under_review"),
    ("under_review", "approved"),
    ("under_review", "revision_requested"),
    ("under_review", "overridden"),
    ("revision_requested", "submitted"),
    ("approved", "under_review"),  # reopen
    ("approved", "revision_requested"),  # client request changes
    ("overridden", "under_review"),
    ("overridden", "revision_requested"),
}


class IllegalTransition(Exception):
    def __init__(self, detail: str):
        self.detail = detail
        super().__init__(detail)


def _notify(user, project, title, body="", kind="info", link=""):
    if not user:
        return
    Notification.objects.create(
        user=user, project=project, title=title, body=body, kind=kind, link=link
    )


def transition_stage(
    stage: ApprovalStage,
    *,
    to_status: str,
    actor=None,
    message: str = "",
    kind: str = "comment",
    force: bool = False,
) -> ApprovalStage:
    from_status = stage.status
    if not force and (from_status, to_status) not in ALLOWED:
        raise IllegalTransition(
            f"Cannot transition {stage.stage_key} from {from_status} → {to_status}."
        )

    with transaction.atomic():
        stage.status = to_status
        if to_status == "submitted":
            stage.submitted_at = timezone.now()
            stage.is_locked = True
        if to_status == "approved":
            stage.reviewed_at = timezone.now()
            stage.reviewed_by = actor
            stage.is_locked = True
        if to_status in ("revision_requested", "under_review") and from_status in (
            "approved",
            "overridden",
            "submitted",
        ):
            stage.is_locked = False
        if message:
            stage.feedback = message
        stage.save()

        if message or kind != "comment":
            StageMessage.objects.create(
                stage=stage,
                author=actor,
                role=getattr(getattr(actor, "profile", None), "role", "") if actor else "",
                body=message or kind,
                kind=kind,
            )

        project = stage.project
        # Cascade unlock/lock for selection phases
        if stage.stage_key in PHASE_TO_STAGE.values() or stage.stage_key in (
            "sof_external",
            "harvey_norman",
            "window_selection",  # legacy — treated as SOF
        ):
            _cascade_selection_phases(project, stage, to_status, actor)

        # Dual-channel notifications (in-app + email) for client and staff
        try:
            from apps.projects.notify import emit_stage_event
            emit_stage_event(project, stage, to_status, actor=actor, message=message)
        except Exception:
            pass

    return stage


def _cascade_selection_phases(project, stage, to_status, actor):
    """When approving a phase, unlock the next; when reopening, re-lock dependents."""
    key = stage.stage_key
    order = ["sof_external", "harvey_norman"]  # windows folded into SOF; SIT not in path
    if key not in order:
        return
    idx = order.index(key)
    if to_status in ("approved", "overridden"):
        # unlock next phase stage (leave status pending, is_locked=False)
        if idx + 1 < len(order):
            nxt = project.approval_stages.filter(stage_key=order[idx + 1]).first()
            if nxt and nxt.status == "pending":
                nxt.is_locked = False
                nxt.save(update_fields=["is_locked", "updated_at"])
    elif to_status in ("under_review", "revision_requested", "pending"):
        # re-lock later phases
        for later in order[idx + 1 :]:
            s = project.approval_stages.filter(stage_key=later).first()
            if s and s.status in ("approved", "overridden", "submitted", "under_review"):
                s.status = "pending"
                s.is_locked = True
                s.save(update_fields=["status", "is_locked", "updated_at"])
                StageMessage.objects.create(
                    stage=s,
                    author=actor,
                    body=f"Re-locked because {key} was reopened.",
                    kind="reopen",
                )


def _invalidate_sit(project, actor):
    """Legacy no-op: SIT is not required."""
    return


def _invalidate_sit_legacy(project, actor):
    conf = SitConfirmation.objects.filter(project=project).first()
    if conf and conf.is_valid:
        conf.is_valid = False
        conf.save(update_fields=["is_valid", "updated_at"])
    sit = project.approval_stages.filter(stage_key="sit").first()
    if sit and sit.status in ("approved", "submitted", "under_review"):
        sit.status = "pending"
        sit.is_locked = True
        sit.save(update_fields=["status", "is_locked", "updated_at"])


def can_enter_sit(project) -> tuple[bool, str]:
    """SIT is not part of the required pipeline — always report as not required."""
    return False, "SIT is not required for this project."


def phase_access_for_project(project) -> list[dict]:
    """Return phase access states for client marketplace gating.

    Admin override (stage.lock_override) beats the automatic sequential gate:
      "unlocked" -> phase is open even if the previous phase is not approved yet
      "locked"   -> phase is closed for the client until an admin unlocks it
    """
    stages = {s.stage_key: s for s in project.approval_stages.all()}
    result = []
    for phase in PHASE_ORDER:
        stage_key = PHASE_TO_STAGE[phase]
        s = stages.get(stage_key)
        status = s.status if s else "pending"
        locked = bool(s.is_locked) if s else True
        override = (getattr(s, "lock_override", "") or "") if s else ""
        requested_at = getattr(s, "reopen_requested_at", None) if s else None
        prereq = PHASE_REQUIRES.get(phase)
        blocked = False
        reason = ""
        if prereq:
            prereq_stage = stages.get(PHASE_TO_STAGE[prereq])
            if not prereq_stage or prereq_stage.status not in ("approved", "overridden"):
                blocked = True
                reason = f"Opens after {prereq.upper()} is approved"

        if override == "unlocked":
            blocked = False
            locked = False
            reason = ""

        if status in ("approved", "overridden"):
            state = "approved"
        elif status == "revision_requested":
            state = "changes_requested"
        elif override == "locked":
            state = "locked"
            locked = True
            reason = "Locked by your project team"
        elif blocked:
            state = "locked"
        elif locked and status == "pending":
            state = "locked"
            reason = reason or "Waiting for prior phase"
        else:
            state = "open"
        result.append(
            {
                "phase": phase,
                "stage_key": stage_key,
                "state": state,
                "status": status,
                "reason": reason,
                "is_locked": locked or blocked,
                "lock_override": override,
                "reopen_requested": bool(requested_at),
                "reopen_requested_at": requested_at.isoformat() if requested_at else None,
            }
        )
    return result