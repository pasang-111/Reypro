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


class CanAccessProject(BasePermission):
    def has_object_permission(self, request, view, obj):
        u = request.user
        if u.is_staff or u.is_superuser:
            return True
        profile = getattr(u, "profile", None)
        if not profile:
            return False
        if obj.site_supervisor_id == u.id or obj.selection_coordinator_id == u.id:
            return True
        if obj.client_id == u.id:
            return True
        brand_ids = list(profile.brands.values_list("id", flat=True))
        return obj.brand_id in brand_ids


class IsSuperAdmin(BasePermission):
    def has_permission(self, request, view):
        u = request.user
        if u.is_superuser:
            return True
        profile = getattr(u, "profile", None)
        return bool(profile and profile.role in ("admin", "SUPER_ADMIN"))
