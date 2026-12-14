"""Canonical selection phase keys used across DB, API, and UI.

Canonical selection phases ONLY: sof | internal

- Window products and categories fold into SOF (not a separate selection step).
- SIT is not part of the required pipeline and is never a selection phase.

Legacy aliases (windows, window_selection, sit) are still accepted on input and
normalised so existing rows keep working.
"""
from __future__ import annotations

from typing import Iterable

CANONICAL_PHASES = ("sof", "internal")

PHASE_LABELS = {
    "sof": "SOF",
    "internal": "Internal",
}

PHASE_ORDER = list(CANONICAL_PHASES)

# Pipeline stage that owns each selection phase
PHASE_TO_STAGE = {
    "sof": "sof_external",
    "internal": "harvey_norman",
}

STAGE_TO_PHASE = {
    "sof_external": "sof",
    "harvey_norman": "internal",
    # Legacy stage keys still map so old ApprovalStage rows resolve
    "window_selection": "sof",
}

# Prerequisite phase that must be approved before this one opens
PHASE_REQUIRES = {
    "internal": "sof",
}

PHASE_ALIASES: dict[str, str] = {
    "sof": "sof",
    "sof_external": "sof",
    "external": "sof",
    # Windows fold into SOF
    "windows": "sof",
    "window": "sof",
    "window_selection": "sof",
    "internal": "internal",
    "product_selection": "internal",
    "harvey_norman": "internal",
    "hn": "internal",
    # legacy "other" maps to internal for backfill only
    "other": "internal",
}

# All DB values that mean the same phase (for queryset filters during transition).
# Include former windows keys under sof so historical lines still filter correctly.
PHASE_DB_VALUES: dict[str, tuple[str, ...]] = {
    "sof": ("sof", "sof_external", "windows", "window", "window_selection"),
    "internal": ("internal", "product_selection", "harvey_norman", "other"),
}


class UnknownPhase(ValueError):
    pass


def normalize_phase(value: str | None, *, required: bool = False) -> str | None:
    """Map any phase string to a canonical key (sof | internal).

    Returns None when value is empty and required=False.
    Raises UnknownPhase when value is non-empty but unrecognised and required=True.
    """
    if value is None or str(value).strip() == "":
        if required:
            raise UnknownPhase("phase is required (sof | internal)")
        return None
    key = str(value).strip().lower()
    if key in PHASE_ALIASES:
        return PHASE_ALIASES[key]
    if key.startswith("sof") or "window" in key:
        return "sof"
    if "internal" in key or "product" in key or "harvey" in key:
        return "internal"
    # SIT and other pipeline stages are not selection phases
    if key in ("sit", "onboarding", "tender_contract", "approved_docs"):
        if required:
            raise UnknownPhase(f"{key} is not a selection phase")
        return None
    if required:
        raise UnknownPhase(f"Unknown phase: {value!r} (expected sof | internal)")
    return None


def phase_filter_values(phase: str | None) -> list[str]:
    """Values to use in ORM ``phase__in=`` filters for a logical phase."""
    canon = normalize_phase(phase)
    if not canon:
        return []
    return list(PHASE_DB_VALUES.get(canon, (canon,)))


def storage_phase(phase: str | None) -> str:
    """Canonical value to persist on new rows."""
    return normalize_phase(phase, required=True) or "internal"


def is_selection_phase(value: str | None) -> bool:
    return normalize_phase(value) in CANONICAL_PHASES


def iter_canonical_phases() -> Iterable[str]:
    return iter(CANONICAL_PHASES)


def validate_phase(value: str | None) -> str:
    """Require a known selection phase; raise UnknownPhase otherwise."""
    return normalize_phase(value, required=True)  # type: ignore[return-value]
