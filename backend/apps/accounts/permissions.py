from rest_framework.permissions import BasePermission


class IsSiteSupervisor(BasePermission):
    """Allow supervisors, coordinators, office, admin, or staff."""

    def has_permission(self, request, view):
        u = request.user
        if not u or not u.is_authenticated:
            return False
        if u.is_staff or u.is_superuser:
            return True
        profile = getattr(u, "profile", None)
        if not profile:
            return False
        return profile.role in (
            "supervisor", "coordinator", "office", "admin", "SUPER_ADMIN"
        ) or profile.is_supervisor_or_above


def can_access_project(user, project) -> bool:
    """The single rule for who may read or change one project.

    - the homeowner of the project
    - admin / office: every project
    - supervisor / coordinator: assigned to them, or in one of their brands
    """
    if not user or not user.is_authenticated:
        return False
    if user.is_superuser or project.client_id == user.id:
        return True
    profile = getattr(user, "profile", None)
    if not profile:
        return False
    if profile.role in ("admin", "SUPER_ADMIN", "office"):
        return True
    if profile.role not in ("supervisor", "coordinator"):
        return False
    if user.id in (project.site_supervisor_id, project.selection_coordinator_id):
        return True
    return profile.brands.filter(pk=project.brand_id).exists()


class CanAccessProject(BasePermission):
    def has_object_permission(self, request, view, obj):
        return can_access_project(request.user, obj)


class HasProjectScope(BasePermission):
    """For URLs shaped /projects/<pk>/...: enforce can_access_project."""

    message = "You do not have access to this project."

    def has_permission(self, request, view):
        from apps.projects.models import ReyproProject

        project = ReyproProject.objects.filter(pk=view.kwargs.get("pk")).first()
        # Unknown ids fall through so the view can answer 404
        return project is None or can_access_project(request.user, project)


class IsSuperAdmin(BasePermission):
    def has_permission(self, request, view):
        u = request.user
        if u.is_superuser:
            return True
        profile = getattr(u, "profile", None)
        return bool(profile and profile.role in ("admin", "SUPER_ADMIN"))
