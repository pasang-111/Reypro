from django.http import JsonResponse


def health(_request):
    return JsonResponse({"status": "ok", "service": "reypro"})


from django.urls import path, include, re_path
from django.conf import settings
from django.views.static import serve
import os

urlpatterns = [
    path("api/health/", health, name="health"),
    # Django admin removed — all operations via Next.js portal
    path("api/auth/", include("apps.accounts.urls")),
    path("api/supervisor/", include("apps.supervisor.urls")),
    path("api/client/", include("apps.projects.urls")),
    path("api/office/", include("apps.projects.office_urls")),
]

# Serve uploaded media (catalogue / selection images).
# NOTE: django.conf.urls.static.static() is a no-op when DEBUG=False, which is why
# images 404'd in production on Render. re_path + serve works in both modes.
# Media lives on the Render persistent disk mounted at /app/media.
if settings.DEBUG or os.getenv("SERVE_MEDIA", "1") == "1":
    from .thumbs import thumbnail

    _media_prefix = (settings.MEDIA_URL or "/media/").lstrip("/")
    urlpatterns += [
        re_path(r"^thumb/(?P<width>\d+)/(?P<path>.+)$", thumbnail),
        re_path(
            r"^%s(?P<path>.*)$" % _media_prefix,
            serve,
            {"document_root": settings.MEDIA_ROOT},
        ),
    ]
