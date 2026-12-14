"""Client contributions — client-authored notes, photos and documents on any phase.

Rules (see FULL_WORKFLOW_AND_ADMIN_SPEC §4):
  * clients may contribute to any of the 12 phases, from Onboarding to Handover;
  * contributions NEVER advance workflow progress;
  * staff can hide, archive, answer internally, or convert to official documents;
  * every action is audited.
"""
from __future__ import annotations

import os

from django.db import transaction
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import IsSiteSupervisor
from .client_views import _get_client_project
from .models import (
    STAGE_ORDER, AuditLog, ClientContribution, ClientContributionFile, Notification,
    ProjectDocument, ReyproProject,
)

MAX_FILES = 10
MAX_FILE_BYTES = 10 * 1024 * 1024
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic"}
ALLOWED_EXT = IMAGE_EXT | {".pdf", ".doc", ".docx", ".xls", ".xlsx", ".txt", ".csv"}


def _file_type(name: str) -> str:
    ext = os.path.splitext(name)[1].lower()
    if ext in IMAGE_EXT:
        return "image"
    return "pdf" if ext == ".pdf" else "other"


def _audit(actor, project, event, contribution, request=None, **extra):
    """Written to the change audit log shown on the admin Audit Log page."""
    AuditLog.objects.create(
        actor=actor, project=project, action=f"contribution.{event}",
        entity_type="ClientContribution", entity_id=str(contribution.pk),
        after={"phase_key": contribution.phase_key, "title": contribution.title, **extra},
        ip_address=(request.META.get("REMOTE_ADDR") if request else None) or None,
    )


class ContributionFileSerializer(serializers.ModelSerializer):
    url = serializers.SerializerMethodField()

    class Meta:
        model = ClientContributionFile
        fields = ["id", "url", "file_type", "caption", "created_at"]

    def get_url(self, obj):
        request = self.context.get("request")
        url = obj.file.url if obj.file else ""
        return request.build_absolute_uri(url) if (request and url) else url


class ContributionSerializer(serializers.ModelSerializer):
    files = ContributionFileSerializer(many=True, read_only=True)
    author = serializers.SerializerMethodField()
    source = serializers.SerializerMethodField()

    class Meta:
        model = ClientContribution
        fields = ["id", "project", "phase_key", "title", "body", "room", "files",
                  "author", "source", "is_admin_hidden", "is_archived",
                  "converted_at", "created_at", "updated_at"]

    def get_author(self, obj):
        u = obj.created_by
        return (u.get_full_name() or u.email) if u else ""

    def get_source(self, obj):
        return "client"


class OfficeContributionSerializer(ContributionSerializer):
    project_title = serializers.CharField(source="project.title", read_only=True)

    class Meta(ContributionSerializer.Meta):
        fields = ContributionSerializer.Meta.fields + ["project_title", "internal_note"]


def _validate_files(files):
    if len(files) > MAX_FILES:
        raise serializers.ValidationError(f"At most {MAX_FILES} files per contribution.")
    for f in files:
        ext = os.path.splitext(f.name)[1].lower()
        if ext not in ALLOWED_EXT:
            raise serializers.ValidationError(f"'{f.name}': file type {ext or '(none)'} is not allowed.")
        if f.size > MAX_FILE_BYTES:
            raise serializers.ValidationError(f"'{f.name}' exceeds {MAX_FILE_BYTES // (1024 * 1024)} MB.")


class ClientContributionsView(APIView):
    """GET list / POST create — the signed-in client's own project only."""
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request, pk):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Not found."}, status=404)
        qs = project.client_contributions.filter(is_archived=False, is_admin_hidden=False)
        phase = request.query_params.get("phase")
        if phase:
            qs = qs.filter(phase_key=phase)
        qs = qs.select_related("created_by").prefetch_related("files")
        return Response(ContributionSerializer(qs, many=True, context={"request": request}).data)

    @transaction.atomic
    def post(self, request, pk):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Not found."}, status=404)
        phase_key = (request.data.get("phase_key") or "").strip()
        if phase_key not in STAGE_ORDER:
            return Response({"phase_key": f"Must be one of: {', '.join(STAGE_ORDER)}"}, status=400)
        title = (request.data.get("title") or "").strip()[:255]
        body = (request.data.get("body") or "").strip()
        files = request.FILES.getlist("files")
        if not (title or body or files):
            return Response({"detail": "Add a note, a title or at least one file."}, status=400)
        try:
            _validate_files(files)
        except serializers.ValidationError as exc:
            return Response({"files": exc.detail}, status=400)

        c = ClientContribution.objects.create(
            project=project, phase_key=phase_key, title=title, body=body,
            room=(request.data.get("room") or "").strip()[:120], created_by=request.user,
        )
        for f in files:
            ClientContributionFile.objects.create(contribution=c, file=f, file_type=_file_type(f.name))
        _audit(request.user, project, "created", c, request, files=len(files))

        # Tell the people running the project — never advances the workflow.
        for staff in {project.site_supervisor, project.selection_coordinator} - {None}:
            Notification.objects.create(
                user=staff, project=project, kind="client_contribution",
                title="New client contribution",
                body=f"{request.user.get_full_name() or request.user.email} added "
                     f"“{c.title or 'a note'}” to {phase_key.replace('_', ' ')}.",
                link="/admin/contributions",
            )
        return Response(
            ContributionSerializer(c, context={"request": request}).data,
            status=status.HTTP_201_CREATED,
        )


class ClientContributionDetailView(APIView):
    """DELETE — a client may withdraw their own contribution until staff convert it."""
    permission_classes = [IsAuthenticated]

    def delete(self, request, pk, cid):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Not found."}, status=404)
        c = project.client_contributions.filter(pk=cid, created_by=request.user, is_archived=False).first()
        if not c:
            return Response({"detail": "Not found."}, status=404)
        if c.converted_at:
            return Response({"detail": "Already adopted into the project record — contact your coordinator."}, status=409)
        c.is_archived = True
        c.save(update_fields=["is_archived", "updated_at"])
        _audit(request.user, project, "withdrawn", c, request)
        return Response(status=status.HTTP_204_NO_CONTENT)


# ───────────────────────────── office / admin ─────────────────────────────

class OfficeContributionsView(APIView):
    """GET moderation queue. Filters: project, phase, state=visible|hidden|archived|converted."""
    permission_classes = [IsAuthenticated, IsSiteSupervisor]

    def get(self, request):
        qs = ClientContribution.objects.select_related("project", "created_by").prefetch_related("files")
        p = request.query_params
        if p.get("project"):
            qs = qs.filter(project_id=p["project"])
        if p.get("phase"):
            qs = qs.filter(phase_key=p["phase"])
        state = p.get("state", "")
        if state == "archived":
            qs = qs.filter(is_archived=True)
        else:
            qs = qs.filter(is_archived=False)
            if state == "hidden":
                qs = qs.filter(is_admin_hidden=True)
            elif state == "visible":
                qs = qs.filter(is_admin_hidden=False)
            elif state == "converted":
                qs = qs.filter(converted_at__isnull=False)
        return Response(OfficeContributionSerializer(qs[:500], many=True, context={"request": request}).data)


class OfficeContributionDetailView(APIView):
    """PATCH is_admin_hidden / is_archived / internal_note."""
    permission_classes = [IsAuthenticated, IsSiteSupervisor]
    EDITABLE = ("is_admin_hidden", "is_archived", "internal_note")

    def patch(self, request, cid):
        c = ClientContribution.objects.select_related("project").filter(pk=cid).first()
        if not c:
            return Response({"detail": "Not found."}, status=404)
        changed = []
        for field in self.EDITABLE:
            if field in request.data:
                val = request.data[field]
                if field != "internal_note":
                    val = val in (True, "true", "True", "1", 1)
                setattr(c, field, val)
                changed.append(field)
        if not changed:
            return Response({"detail": f"Nothing to update. Editable: {', '.join(self.EDITABLE)}"}, status=400)
        c.save(update_fields=changed + ["updated_at"])
        _audit(request.user, c.project, "moderated", c, request, changed=changed)
        return Response(OfficeContributionSerializer(c, context={"request": request}).data)


class OfficeContributionConvertView(APIView):
    """POST — adopt the contribution's files into the official project documents."""
    permission_classes = [IsAuthenticated, IsSiteSupervisor]

    @transaction.atomic
    def post(self, request, cid):
        c = ClientContribution.objects.select_related("project").prefetch_related("files").filter(pk=cid).first()
        if not c:
            return Response({"detail": "Not found."}, status=404)
        if c.converted_at:
            return Response({"detail": "Already converted."}, status=409)
        files = list(c.files.all())
        if not files:
            return Response({"detail": "Only contributions with files can be converted to documents."}, status=400)
        docs = []
        for f in files:
            docs.append(ProjectDocument.objects.create(
                project=c.project,
                title=(f.caption or c.title or os.path.basename(f.file.name))[:255],
                category="photo" if f.file_type == "image" else "other",
                stage_key=c.phase_key,
                file=f.file.name,
                file_name=os.path.basename(f.file.name),
                file_size=f.file.size if f.file else 0,
                is_client_visible=True,
                uploaded_by=request.user,
            ))
        c.converted_at = timezone.now()
        c.converted_by = request.user
        c.save(update_fields=["converted_at", "converted_by", "updated_at"])
        _audit(request.user, c.project, "converted", c, request, documents=[d.pk for d in docs])
        return Response({"converted": len(docs), "document_ids": [d.pk for d in docs]})
