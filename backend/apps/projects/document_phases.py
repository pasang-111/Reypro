"""Document ↔ phase rules for all 12 pipeline phases.

Every document belongs to exactly ONE phase (``ProjectDocument.stage_key``) — there is
no "General" bucket.  Documents pile up forward through the pipeline:

    Tender & Contract doc   → shown in Tender & Contract, SOF, Internal, Windows, SIT …
    SOF doc                 → shown in SOF, Internal, Windows, SIT …

What a CLIENT may see is governed by the approved / locked state of the phases:

  * a phase's own documents are visible only once that phase is open to the client
    (not locked);
  * documents carried forward from an EARLIER phase are shown only while that earlier
    phase is approved (or force-advanced).  Reopening a phase therefore withdraws its
    documents from every later phase until it is approved again.

STAFF always see everything, in every phase at or after the one a document is attached to.
"""
from __future__ import annotations

from typing import Iterable

from apps.projects.models import STAGE_ORDER, ProjectStage
from apps.projects.phase_utils import (
    PHASE_ALIASES,
    PHASE_ORDER,
    PHASE_TO_STAGE,
    STAGE_TO_PHASE,
)

STAGE_LABELS: dict[str, str] = {c.value: c.label for c in ProjectStage}

DONE_STATUSES = ("approved", "overridden")
STAFF_ROLES = ("admin", "supervisor", "coordinator", "office")

DEFAULT_STAGE_BY_CATEGORY = {
    "contract": "tender_contract",
    "plan": "tender_contract",
    "sof": "sof_external",
    "selection": "sof_external",
    "approval": "approved_docs",
    "variation": "active_construction",
    "inspection": "active_construction",
    "photo": "active_construction",
    "invoice": "active_construction",
    "other": "onboarding",
}


def normalize_stage_key(value) -> str | None:
    """Accept any of the 12 stage keys or a selection-phase alias (sof / internal / windows)."""
    if value is None:
        return None
    key = str(value).strip().lower()
    if not key or key == "other":
        return None
    if key in STAGE_ORDER:
        return key
    canon = PHASE_ALIASES.get(key)
    if canon:
        return PHASE_TO_STAGE[canon]
    return None


def phase_for_stage(stage_key: str) -> str:
    """Legacy selection-phase mirror kept on the document row ('' for non-selection stages)."""
    return STAGE_TO_PHASE.get(stage_key, "")


def effective_stage(stage_key: str | None) -> str:
    """Pre-migration rows may still be blank; treat them as the first phase."""
    return stage_key if stage_key in STAGE_ORDER else STAGE_ORDER[0]


def selection_phase_for_stage(stage_key: str) -> str | None:
    """Latest selection phase (sof/internal/windows) reached at or before this stage."""
    if stage_key not in STAGE_ORDER:
        return None
    idx = STAGE_ORDER.index(stage_key)
    for phase in reversed(PHASE_ORDER):
        if STAGE_ORDER.index(PHASE_TO_STAGE[phase]) <= idx:
            return phase
    return None


# ───────────────────────── pure logic (no DB) ─────────────────────────
def compute_access(stage_state: dict[str, tuple[str, str]]) -> tuple[set[str], set[str]]:
    """Return (accessible, released) stage-key sets.

    stage_state: {stage_key: (status, lock_override)}

    released   — phase approved / force-advanced → its documents flow forward.
    accessible — phase open to the client: previous phase done, or work started,
                 or admin unlocked it.  Admin "locked" closes it (approved stays open).
    """
    accessible: set[str] = set()
    released: set[str] = set()
    prev_done = True
    for key in STAGE_ORDER:
        status, override = stage_state.get(key, ("pending", ""))
        done = status in DONE_STATUSES
        if done:
            released.add(key)
        started = status != "pending"
        if done or override == "unlocked" or (override != "locked" and (prev_done or started)):
            accessible.add(key)
        if key not in ("window_selection", "sit"):  # hidden legacy stages never block
            prev_done = done
    return accessible, released


def visible_stage_keys(
    doc_stage: str | None,
    *,
    as_client: bool,
    accessible: Iterable[str] = (),
    released: Iterable[str] = (),
) -> list[str]:
    """Phases in which a document attached to ``doc_stage`` appears."""
    origin = effective_stage(doc_stage)
    accessible, released = set(accessible), set(released)
    out: list[str] = []
    for key in STAGE_ORDER[STAGE_ORDER.index(origin):]:
        if not as_client:
            out.append(key)
        elif key in accessible and (key == origin or origin in released):
            out.append(key)
    return out


# ───────────────────────── Django helpers ─────────────────────────
def is_staff_user(user) -> bool:
    if not user or not getattr(user, "is_authenticated", False):
        return False
    profile = getattr(user, "profile", None)
    return bool(user.is_superuser or (profile and profile.role in STAFF_ROLES))


def visibility_context(project, user) -> dict:
    """Everything the serializer needs to compute ``visible_in_stages`` for one project."""
    if is_staff_user(user):
        return {"as_client": False, "accessible": set(STAGE_ORDER), "released": set(STAGE_ORDER)}
    state = {
        s.stage_key: (s.status, getattr(s, "lock_override", "") or "")
        for s in project.approval_stages.all()
    }
    accessible, released = compute_access(state)
    return {"as_client": True, "accessible": accessible, "released": released}


def doc_visible_stages(doc, ctx: dict) -> list[str]:
    return visible_stage_keys(
        doc.stage_key,
        as_client=ctx["as_client"],
        accessible=ctx["accessible"],
        released=ctx["released"],
    )


def documents_visible_in_stage(project, stage_key: str, user):
    """Documents shown inside one phase (own + carried forward). Returns (documents, phase_is_open)."""
    ctx = visibility_context(project, user)
    qs = project.documents.select_related("uploaded_by").all()
    if ctx["as_client"]:
        qs = qs.filter(is_client_visible=True)
    docs = [d for d in qs if stage_key in doc_visible_stages(d, ctx)]
    return docs, (stage_key in ctx["accessible"])


def pdf_mode_from_params(params) -> tuple[str | None, str]:
    """Resolve the selection-PDF mode from ?stage= / ?phase= / ?mode= (query or body).

    Selection phases keep their single-phase schedule; every other phase gets the
    selections locked in *as of* it.  Returns (mode, error).
    """
    raw = (params.get("stage") or params.get("phase") or "").strip()
    if raw:
        key = normalize_stage_key(raw)
        if key is None:
            return None, f"Unknown phase '{raw}'."
        if key in STAGE_TO_PHASE:
            return f"phase:{STAGE_TO_PHASE[key]}", ""
        return f"stage:{key}", ""
    return (params.get("mode") or "by_phase").strip(), ""