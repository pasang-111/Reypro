"""
Lets the Vercel frontend (a different origin) display images served from /media/.

Plain <img> requests are not covered by CORS. If anything in front of Django
(or a browser default) marks the response Cross-Origin-Resource-Policy:
same-origin, Chrome blocks the image with ERR_BLOCKED_BY_RESPONSE.NotSameOrigin.
Media files are public product/catalogue images, so we explicitly allow
cross-origin embedding for /media/ only.
"""
from django.conf import settings
from django.middleware.gzip import GZipMiddleware


class MediaCrossOriginMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response
        prefix = settings.MEDIA_URL or "/media/"
        self.prefix = prefix if prefix.startswith("/") else "/" + prefix

    def __call__(self, request):
        response = self.get_response(request)
        if request.path.startswith(self.prefix):
            response["Cross-Origin-Resource-Policy"] = "cross-origin"
            response["Access-Control-Allow-Origin"] = "*"
            response["Cache-Control"] = "public, max-age=604800"
        return response


class SmartGZipMiddleware(GZipMiddleware):
    """GZip API responses (catalogue JSON is large and compresses ~8x) but never
    re-compress /media/ images or other already-compressed files."""

    def process_response(self, request, response):
        ctype = (response.get("Content-Type") or "").lower()
        if request.path.startswith(settings.MEDIA_URL or "/media/") or ctype.startswith(
            ("image/", "video/")
        ):
            return response
        return super().process_response(request, response)
