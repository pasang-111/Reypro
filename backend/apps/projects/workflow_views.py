"""
M7 Workflow Builder API + per-project workflow.
"""
from django.db import transaction
from django.utils import timezone
from rest_framework import permissions, status, viewsets, serializers
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.decorators import action

from apps.projects.models import (
    WorkflowTemplate, PhaseDefinition, SubPhaseDefinition, PhaseDependency,
    ProjectWorkflow, ProjectPhase, WorkflowEvent, ReyproProject, AuditLog,
)
from apps.projects.office_views import IsOffice
from apps.projects.workflow_engine import apply_template, transition_phase, compute_progress


class PhaseDefinitionSerializer(serializers.ModelSerializer):
    class Meta:
        model = PhaseDefinition
        fields = [
            "id", "key", "label", "client_label", "description", "client_description",
            "icon", "accent", "sort_order", "kind", "owner_role",
            "show_to_client", "show_in_my_build", "show_in_my_progress", "show_to_supervisor",
            "count_in_client_progress", "weight", "is_optional", "planned_duration_days",
            "sla_days", "completion_mode", "requires_client_signoff",
            "allow_client_comments", "allow_reopen", "pricing_mode", "route_slug",
            "reopen_on_contract_change",
        ]


class WorkflowTemplateSerializer(serializers.ModelSerializer):
    phases = PhaseDefinitionSerializer(many=True, read_only=True)

    class Meta:
        model = WorkflowTemplate
        fields = [
            "id", "name", "description", "brand", "version", "status", "is_default",
            "gating_mode", "progress_mode", "published_at", "created_at", "updated_at",
            "phases",
        ]
        read_only_fields = ["version", "published_at", "created_at", "updated_at"]


class WorkflowTemplateViewSet(viewsets.ModelViewSet):
    permission_classes = [permissions.IsAuthenticated, IsOffice]
    queryset = WorkflowTemplate.objects.prefetch_related("phases__subphases").all()
    serializer_class = WorkflowTemplateSerializer
    search_fields = ["name"]
    filterset_fields = ["status", "is_default", "brand"]
    ordering = ["-updated_at"]

    def perform_create(self, serializer):
        obj = serializer.save(status="draft", version=1)
        AuditLog.objects.create(
            actor=self.request.user, action="workflow.create",
            entity_type="WorkflowTemplate", entity_id=str(obj.id),
            after={"name": obj.name},
        )

    @action(detail=True, methods=["post"])
    def publish(self, request, pk=None):
        tpl = self.get_object()
        if tpl.status == "published":
            return Response({"detail": "Already published"})
        if not tpl.phases.exists():
            return Response({"detail": "Add at least one phase before publishing"}, status=400)
        tpl.status = "published"
        tpl.published_at = timezone.now()
        tpl.save(update_fields=["status", "published_at", "updated_at"])
        AuditLog.objects.create(
            actor=request.user, action="workflow.publish",
            entity_type="WorkflowTemplate", entity_id=str(tpl.id),
        )
        return Response(WorkflowTemplateSerializer(tpl).data)

    @action(detail=True, methods=["post"])
    def add_phase(self, request, pk=None):
        tpl = self.get_object()
        if tpl.status == "published":
            # edits go to new draft version
            return Response({"detail": "Published templates are immutable. Clone to a new draft to edit."}, status=400)
        data = request.data
        key = (data.get("key") or "").strip()
        label = (data.get("label") or "").strip()
        if not key or not label:
            return Response({"detail": "key and label required"}, status=400)
        if tpl.phases.filter(key=key).exists():
            return Response({"detail": "Phase key already exists on this template"}, status=400)
        sort = data.get("sort_order")
        if sort is None:
            last = tpl.phases.order_by("-sort_order").first()
            sort = (last.sort_order + 1) if last else 0
        phase = PhaseDefinition.objects.create(
            template=tpl,
            key=key,
            label=label,
            client_label=data.get("client_label") or label,
            sort_order=int(sort),
            kind=data.get("kind") or "custom",
            owner_role=data.get("owner_role") or "office",
            pricing_mode=data.get("pricing_mode") or "none",
            route_slug=data.get("route_slug") or key,
            show_to_client=data.get("show_to_client", True),
            show_in_my_build=data.get("show_in_my_build", True),
            show_in_my_progress=data.get("show_in_my_progress", True),
            count_in_client_progress=data.get("count_in_client_progress", True),
            weight=data.get("weight") or 1,
        )
        return Response(PhaseDefinitionSerializer(phase).data, status=201)

    @action(detail=True, methods=["post"], url_path=r"phases/(?P<phase_id>[0-9]+)/add_subphase")
    def add_subphase(self, request, pk=None, phase_id=None):
        """Add a sub-phase under a phase (e.g. construction photo packs, document packs)."""
        tpl = self.get_object()
        if tpl.status == "published":
            return Response({"detail": "Published templates are immutable. Clone to edit."}, status=400)
        phase = tpl.phases.filter(pk=phase_id).first()
        if not phase:
            return Response({"detail": "Phase not found"}, status=404)
        data = request.data if isinstance(request.data, dict) else {}
        key = (data.get("key") or "").strip()
        label = (data.get("label") or "").strip()
        if not key or not label:
            return Response({"detail": "key and label required"}, status=400)
        if phase.subphases.filter(key=key).exists():
            return Response({"detail": "Sub-phase key already exists"}, status=400)
        last = phase.subphases.order_by("-sort_order").first()
        sort = int(data.get("sort_order") if data.get("sort_order") is not None else ((last.sort_order + 1) if last else 0))
        sp = SubPhaseDefinition.objects.create(
            phase=phase,
            key=key,
            label=label,
            sort_order=sort,
            completes_via=data.get("completes_via") or "document_upload",
            weight=data.get("weight") or 1,
        )
        return Response({
            "id": sp.id, "key": sp.key, "label": sp.label,
            "sort_order": sp.sort_order, "completes_via": sp.completes_via,
        }, status=201)


    @action(detail=True, methods=["post"])
    def apply_to_project(self, request, pk=None):
        tpl = self.get_object()
        project_id = request.data.get("project_id")
        dry_run = str(request.data.get("dry_run", "false")).lower() in ("1", "true", "yes")
        if not project_id:
            return Response({"detail": "project_id required"}, status=400)
        try:
            project = ReyproProject.objects.get(pk=project_id)
        except ReyproProject.DoesNotExist:
            return Response({"detail": "project not found"}, status=404)
        if tpl.status != "published":
            return Response({"detail": "Publish the template first"}, status=400)

        phase_keys = list(tpl.phases.order_by("sort_order").values_list("key", "label", "kind"))
        report = {
            "project_id": project.id,
            "template": tpl.name,
            "version": tpl.version,
            "phases_to_create": [{"key": k, "label": l, "kind": kind} for k, l, kind in phase_keys],
            "existing_workflow": hasattr(project, "workflow") and bool(getattr(project, "workflow", None)),
        }
        if dry_run:
            return Response({"dry_run": True, **report})

        wf = apply_template(project, tpl, actor=request.user)
        AuditLog.objects.create(
            actor=request.user, action="workflow.apply",
            entity_type="ProjectWorkflow", entity_id=str(wf.id),
            project=project, after=report,
        )
        return Response({"dry_run": False, "workflow_id": wf.id, **report})


class ProjectWorkflowView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, pk):
        try:
            project = ReyproProject.objects.get(pk=pk)
        except ReyproProject.DoesNotExist:
            return Response({"detail": "Not found"}, status=404)
        from apps.accounts.permissions import can_access_project

        if not can_access_project(request.user, project):
            return Response({"detail": "Not found"}, status=404)
        progress = compute_progress(project)
        try:
            wf = project.workflow
        except ProjectWorkflow.DoesNotExist:
            return Response({
                "has_workflow": False,
                "progress": progress,
                "phases": [],
                "message": "No workflow applied. Office must apply a published template.",
            })

        phases = []
        for ph in wf.phases.all().order_by("sort_order"):
            phases.append({
                "id": ph.id,
                "key": ph.key,
                "label": ph.label,
                "client_label": ph.client_label or ph.label,
                "sort_order": ph.sort_order,
                "kind": ph.kind,
                "status": ph.status,
                "is_locked": ph.is_locked,
                "weight": float(ph.weight),
                "show_to_client": ph.show_to_client,
                "show_in_my_build": ph.show_in_my_build,
                "show_in_my_progress": ph.show_in_my_progress,
                "count_in_client_progress": ph.count_in_client_progress,
                "pricing_mode": ph.pricing_mode,
                "route_slug": ph.route_slug or ph.key,
                "subphases": [
                    {"id": s.id, "key": s.key, "label": s.label, "status": s.status}
                    for s in ph.subphases.all().order_by("sort_order")
                ],
            })
        return Response({
            "has_workflow": True,
            "template_id": wf.template_id,
            "template_version": wf.template_version,
            "gating_mode": wf.gating_mode,
            "progress_mode": wf.progress_mode,
            "progress": progress,
            "phases": phases,
        })


class PhaseTransitionView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def post(self, request, pk):
        try:
            phase = ProjectPhase.objects.select_related("workflow__project").get(pk=pk)
        except ProjectPhase.DoesNotExist:
            return Response({"detail": "Not found"}, status=404)
        to_status = request.data.get("to_status")
        reason = request.data.get("reason") or ""
        force = bool(request.data.get("force"))
        if not to_status:
            return Response({"detail": "to_status required"}, status=400)
        try:
            transition_phase(phase, to_status, actor=request.user, reason=reason, force=force)
        except ValueError as e:
            return Response({"detail": str(e)}, status=400)
        return Response({
            "id": phase.id,
            "key": phase.key,
            "status": phase.status,
            "is_locked": phase.is_locked,
            "progress": compute_progress(phase.workflow.project),
        })
