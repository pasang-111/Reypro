
"""Office + client selection lifecycle API (§10)."""
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.projects.office_views import IsOffice
from apps.projects.models import ReyproProject, SelectionPhaseRun
from apps.projects.selection_lifecycle import (
    get_or_create_run,
    refresh_upgrade_flags,
    office_reject,
    office_request_changes,
    office_approve_for_signature,
    client_sign_phase,
    mark_paid,
    submit_phase,
)


def _is_staff(request, view=None):
    from apps.accounts.permissions import IsSiteSupervisor
    return IsOffice().has_permission(request, view) or IsSiteSupervisor().has_permission(request, view)


def _project(request, pk):
    """Clients only reach their own project; staff only projects they can access."""
    project = ReyproProject.objects.filter(pk=pk).select_related("client").first()
    if not project:
        return None
    if project.client_id == request.user.id:
        return project
    if _is_staff(request):
        from apps.accounts.permissions import CanAccessProject
        if IsOffice().has_permission(request, None) or CanAccessProject().has_object_permission(request, None, project):
            return project
    return None


class SelectionLifecycleView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, pk):
        project = _project(request, pk)
        if not project:
            return Response({"detail": "Not found"}, status=404)
        phase = (request.query_params.get("phase") or "internal").lower()
        run = get_or_create_run(project, phase)
        refresh_upgrade_flags(run)
        from apps.projects.invoice_admin import line_cards, phase_items
        from apps.projects.invoice_admin import amount_due
        from apps.projects.invoicing import billed_item_ids
        billed = billed_item_ids(project)
        cards = line_cards(phase_items(project, run.phase), request, billed)
        return Response({
            "lines": cards,
            "due": amount_due(project, run.phase, cards, billed),
            "phase": run.phase,
            "status": run.status,
            "has_upgrades": run.has_upgrades,
            "skip_invoice": run.skip_invoice,
            "office_notes": run.office_notes,
            "client_signed_name": run.client_signed_name,
            "client_signed_at": run.client_signed_at.isoformat() if run.client_signed_at else None,
            "invoice_id": run.invoice_id,
        })

    def post(self, request, pk):
        project = _project(request, pk)
        if not project:
            return Response({"detail": "Not found"}, status=404)
        data = request.data if isinstance(request.data, dict) else {}
        action = (data.get("action") or "").strip().lower()
        phase = (data.get("phase") or "internal").lower()
        notes = data.get("notes") or data.get("message") or ""
        try:
            if action == "submit":
                run = submit_phase(project, phase, actor=request.user)
            elif action == "request_changes":
                if not IsOffice().has_permission(request, self):
                    return Response({"detail": "Office only"}, status=403)
                run = office_request_changes(project, phase, notes=notes, actor=request.user)
            elif action == "reject":
                if not IsOffice().has_permission(request, self):
                    return Response({"detail": "Office only"}, status=403)
                run = office_reject(project, phase, reason=notes, actor=request.user)
            elif action in ("approve", "approve_for_signature"):
                if not IsOffice().has_permission(request, self):
                    return Response({"detail": "Office only"}, status=403)
                run = office_approve_for_signature(project, phase, notes=notes, actor=request.user)
            elif action == "client_sign":
                # The legal signature must come from the homeowner on this project.
                if project.client_id != request.user.id:
                    return Response({"detail": "Only the client on this project can sign."}, status=403)
                run = client_sign_phase(
                    project, phase,
                    typed_name=data.get("typed_name") or data.get("name") or "",
                    actor=request.user,
                    ip=request.META.get("REMOTE_ADDR", ""),
                )
            elif action == "mark_paid":
                if not IsOffice().has_permission(request, self):
                    return Response({"detail": "Office only"}, status=403)
                run = mark_paid(project, phase, partial=bool(data.get("partial")), actor=request.user)
            else:
                return Response({"detail": "Unknown action"}, status=400)
        except ValueError as e:
            return Response({"detail": str(e)}, status=400)
        return Response({
            "phase": run.phase,
            "status": run.status,
            "has_upgrades": run.has_upgrades,
            "skip_invoice": run.skip_invoice,
            "invoice_id": run.invoice_id,
        })
