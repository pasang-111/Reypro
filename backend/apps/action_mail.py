"""
Email the client and the admins after every successful selection action.

Anyone already emailed by the action itself (email_utils records them in
``sent_this_request``) is skipped, so each person gets one email per action.
"""
from __future__ import annotations

import logging
import re

from django.contrib.auth import get_user_model
from django.db.models import Q

from apps.core import email_utils

logger = logging.getLogger(__name__)

WRITE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}

# (path pattern, what happened). "id" is a project id unless the pattern names a stage.
ACTIONS = [
    (r"^/api/client/projects/(?P<id>\d+)/cart/checkout/$", "Selections submitted"),
    (r"^/api/client/projects/(?P<id>\d+)/cart/", "Cart updated"),
    (r"^/api/client/projects/(?P<id>\d+)/selections/", "Selections updated"),
    (r"^/api/client/projects/(?P<id>\d+)/colours/(select/)?$", "Colour selected"),
    (r"^/api/client/projects/(?P<id>\d+)/stages/[^/]+/submit/$", "Selections submitted"),
    (r"^/api/client/projects/(?P<id>\d+)/stages/[^/]+/request-changes/$", "Changes requested"),
    (r"^/api/supervisor/stages/(?P<stage>\d+)/review/$", "Stage reviewed"),
    (r"^/api/supervisor/projects/(?P<id>\d+)/selections/", "Selections updated by the office"),
    (r"^/api/office/projects/(?P<id>\d+)/selection-lifecycle/$", "Selection status updated"),
    (r"^/api/office/projects/(?P<id>\d+)/variation/(sign|countersign)/$", "Variation signed"),
]


class ActionEmailMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        action = self._match(request)
        if action is None:
            return self.get_response(request)

        token = email_utils.sent_this_request.set(set())
        try:
            response = self.get_response(request)
            if 200 <= response.status_code < 300:
                try:
                    _notify(request, *action)
                except Exception:  # a mail problem must never fail a saved action
                    logger.exception("Action email failed for %s", request.path)
            return response
        finally:
            email_utils.sent_this_request.reset(token)

    @staticmethod
    def _match(request):
        if request.method not in WRITE_METHODS:
            return None
        for pattern, label in ACTIONS:
            found = re.match(pattern, request.path_info)
            if found:
                return found.groupdict(), label
        return None


def _project(ids):
    from apps.projects.models import ApprovalStage, ReyproProject

    if ids.get("stage"):
        stage = ApprovalStage.objects.select_related("project").filter(pk=ids["stage"]).first()
        return stage.project if stage else None
    return ReyproProject.objects.filter(pk=ids["id"]).first()


def _admins(project):
    """Superusers, plus admin/office users of this project's brand (or of no particular brand)."""
    qs = get_user_model().objects.filter(is_active=True).filter(
        Q(is_superuser=True)
        | (Q(profile__role__in=["admin", "office"])
           & (Q(profile__brands=project.brand_id) | Q(profile__brands__isnull=True)))
    )
    return qs.distinct()


def _notify(request, ids, label):
    project = _project(ids)
    if project is None:
        return

    sent = email_utils.sent_this_request.get()
    name = email_utils._project_label(project)
    details = [f"Project: {name}", f"Action: {label}",
               f"By: {email_utils._actor_label(getattr(request, 'user', None))}"]
    client = project.client
    recipients = [(client, "/client/progress")] if client else []
    recipients += [(admin, "/admin/approvals") for admin in _admins(project)]

    for user, path in recipients:
        address = (user.email or "").lower()
        if not address or address in sent:
            continue
        email_utils.send_action_email(
            to_email=user.email,
            subject=f"[{email_utils._brand_name(project)}] {label}: {name}",
            greeting_name=user.first_name or "",
            intro=f"{label} on {name}.",
            details=details,
            cta_label="View details",
            cta_path=path,
            project=project,
        )
        sent.add(address)
