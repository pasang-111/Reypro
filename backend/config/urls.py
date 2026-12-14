
from django.http import JsonResponse

def health(_request):
    return JsonResponse({"status": "ok", "service": "reypro"})

from django.urls import path, include
from django.conf import settings
from django.conf.urls.static import static
import os

urlpatterns = [
    path("api/health/", health, name="health"),
    # Django admin removed — all operations via Next.js portal
    path("api/auth/", include("apps.accounts.urls")),
    path("api/supervisor/", include("apps.supervisor.urls")),
    path("api/client/", include("apps.projects.urls")),
    path("api/office/", include("apps.projects.office_urls")),
]

if settings.DEBUG or os.getenv("SERVE_MEDIA", "1") == "1":
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
