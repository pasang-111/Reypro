"""
M3/M7 Workflow engine: apply template, progress calculation, transitions (data-driven).
"""
from __future__ import annotations

from decimal import Decimal
from django.db import transaction
from django.utils import timezone

from apps.projects.models import (
    WorkflowTemplate, PhaseDefinition, SubPhaseDefinition, PhaseDependency,
    ProjectWorkflow, ProjectPhase, ProjectSubPhase, WorkflowEvent, ReyproProject,
)



def resolve_template_for_project(project):
    """Prefer brand-specific published template, else global default, else any published."""
    from apps.projects.models import WorkflowTemplate
    brand_id = getattr(project, "brand_id", None)
    qs = WorkflowTemplate.objects.filter(status="published")
    tpl = None
    if brand_id:
        tpl = qs.filter(brand_id=brand_id, is_default=True).first() or qs.filter(brand_id=brand_id).first()
    if tpl is None:
        tpl = qs.filter(brand__isnull=True, is_default=True).first() or qs.filter(brand__isnull=True).first()
    if tpl is None:
        tpl = qs.first()
    return tpl


def compute_progress(project) -> dict:
    """Weighted progress; skipped excluded; client vs internal."""
    try:
        wf = project.workflow
    except ProjectWorkflow.DoesNotExist:
        return {
            "client_progress": int(getattr(project, "progress_percent", 0) or 0),
            "internal_progress": int(getattr(project, "progress_percent", 0) or 0),
            "mode": "legacy",
        }

    phases = list(wf.phases.all())
    def pct(subset):
        total_w = Decimal("0")
        done_w = Decimal("0")
        for ph in subset:
            if ph.status == "skipped":
                continue
            w = Decimal(str(ph.weight or 1))
            total_w += w
            if ph.status in ("approved", "completed", "overridden"):
                done_w += w
            elif ph.status in ("in_progress", "submitted", "under_review"):
                done_w += w * Decimal("0.5")
        if total_w <= 0:
            return 0
        return int(min(100, round(float(done_w / total_w * 100))))

    client_phases = [p for p in phases if p.count_in_client_progress and p.show_to_client]
    client_pct = pct(client_phases)
    internal_pct = pct(phases)
    # compatibility write
    if project.progress_percent != client_pct:
        project.progress_percent = client_pct
        project.save(update_fields=["progress_percent", "updated_at"])
    return {
        "client_progress": client_pct,
        "internal_progress": internal_pct,
        "mode": wf.progress_mode,
        "phase_count": len(phases),
    }


def apply_template(project: ReyproProject, template: WorkflowTemplate, actor=None) -> ProjectWorkflow:
    """Snapshot template onto project. Never deletes phases with history — archives."""
    if template.status != "published":
        raise ValueError("Only published templates can be applied.")

    with transaction.atomic():
        existing = ProjectWorkflow.objects.filter(project=project).first()
        if existing:
            # archive existing phases that have events rather than delete
            for ph in existing.phases.all():
                if WorkflowEvent.objects.filter(phase=ph).exists():
                    ph.status = "skipped"
                    ph.skipped_reason = "template_reapplied"
                    ph.save(update_fields=["status", "skipped_reason"])
            existing.template = template
            existing.template_version = template.version
            existing.gating_mode = template.gating_mode
            existing.progress_mode = template.progress_mode
            existing.save()
            wf = existing
            # remove phases without history
            for ph in list(wf.phases.all()):
                if not WorkflowEvent.objects.filter(phase=ph).exists() and ph.skipped_reason != "template_reapplied":
                    ph.subphases.all().delete()
                    ph.delete()
        else:
            wf = ProjectWorkflow.objects.create(
                project=project,
                template=template,
                template_version=template.version,
                gating_mode=template.gating_mode,
                progress_mode=template.progress_mode,
            )

        for pd in template.phases.all().order_by("sort_order"):
            if wf.phases.filter(key=pd.key).exists():
                continue
            pp = ProjectPhase.objects.create(
                workflow=wf,
                definition=pd,
                key=pd.key,
                label=pd.label,
                client_label=pd.client_label or pd.label,
                sort_order=pd.sort_order,
                kind=pd.kind,
                status="pending",
                is_locked=True,
                weight=pd.weight,
                count_in_client_progress=pd.count_in_client_progress,
                show_to_client=pd.show_to_client,
                show_in_my_build=pd.show_in_my_build,
                show_in_my_progress=pd.show_in_my_progress,
                pricing_mode=pd.pricing_mode or "none",
                route_slug=pd.route_slug or pd.key,
            )
            for sp in pd.subphases.all().order_by("sort_order"):
                ProjectSubPhase.objects.create(
                    phase=pp,
                    key=sp.key,
                    label=sp.label,
                    sort_order=sp.sort_order,
                    completes_via=sp.completes_via,
                    weight=sp.weight,
                )
            WorkflowEvent.objects.create(
                project=project, phase=pp, action="phase.created",
                to_status="pending", actor=actor,
            )

        # Unlock first phase(s) for sequential mode
        if wf.gating_mode == "sequential":
            first = wf.phases.order_by("sort_order").first()
            if first:
                first.is_locked = False
                first.status = "in_progress"
                first.actual_start = timezone.now()
                first.save()
                WorkflowEvent.objects.create(
                    project=project, phase=first, action="phase.unlock",
                    from_status="pending", to_status="in_progress", actor=actor,
                )

        compute_progress(project)
        return wf


def transition_phase(phase: ProjectPhase, to_status: str, actor=None, reason: str = "", force: bool = False):
    """Data-driven transition with cascade unlock for sequential gating."""
    allowed = {
        ("pending", "in_progress"),
        ("in_progress", "submitted"),
        ("submitted", "under_review"),
        ("under_review", "approved"),
        ("under_review", "revision_requested"),
        ("revision_requested", "in_progress"),
        ("approved", "completed"),
        ("pending", "skipped"),
        ("in_progress", "skipped"),
    }
    # force/override paths
    override_pairs = {(s, "approved") for s in ("pending", "in_progress", "submitted", "under_review")}
    override_pairs |= {(s, "overridden") for s in ("pending", "in_progress", "submitted", "under_review", "approved")}

    pair = (phase.status, to_status)
    if not force and pair not in allowed and pair not in override_pairs:
        raise ValueError(f"Cannot transition {phase.key} from {phase.status} → {to_status}")

    with transaction.atomic():
        from_status = phase.status
        phase.status = to_status
        if to_status in ("approved", "completed", "overridden"):
            phase.actual_end = timezone.now()
            phase.is_locked = True
        if to_status == "in_progress":
            phase.is_locked = False
            if not phase.actual_start:
                phase.actual_start = timezone.now()
        if to_status == "revision_requested":
            phase.is_locked = False
        phase.save()
        WorkflowEvent.objects.create(
            project=phase.workflow.project, phase=phase, action="phase.transition",
            from_status=from_status, to_status=to_status, actor=actor, reason=reason,
        )
        try:
            from apps.projects.notify import emit_phase_event
            emit_phase_event(
                phase.workflow.project, phase, from_status, to_status, actor=actor, reason=reason
            )
        except Exception:
            pass

        # Sequential cascade
        wf = phase.workflow
        if wf.gating_mode == "sequential" and to_status in ("approved", "completed", "overridden"):
            nxt = (
                wf.phases.filter(sort_order__gt=phase.sort_order)
                .exclude(status="skipped")
                .order_by("sort_order")
                .first()
            )
            if nxt and nxt.is_locked:
                nxt.is_locked = False
                if nxt.status == "pending":
                    nxt.status = "in_progress"
                    nxt.actual_start = timezone.now()
                nxt.save()
                WorkflowEvent.objects.create(
                    project=wf.project, phase=nxt, action="phase.unlock",
                    to_status=nxt.status, actor=actor,
                )
        if to_status in ("revision_requested", "in_progress") and from_status in ("approved", "completed"):
            # re-lock later phases
            for later in wf.phases.filter(sort_order__gt=phase.sort_order).exclude(status="skipped"):
                if later.status not in ("pending",):
                    WorkflowEvent.objects.create(
                        project=wf.project, phase=later, action="phase.relock",
                        from_status=later.status, to_status="pending", actor=actor,
                        reason=f"earlier phase {phase.key} reopened",
                    )
                    later.status = "pending"
                    later.is_locked = True
                    later.save()

        compute_progress(wf.project)
    return phase


def apply_workflow_to_project(project, template, actor=None):
    """Alias for apply_template — brand workflows snapshot onto a project."""
    return apply_template(project, template, actor=actor)
