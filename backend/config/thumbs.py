"""
On-demand image thumbnails.

Catalogue photos are uploaded at full size (up to 10 MB). Sending those to a product grid is the
single biggest cause of slow pages, so grids ask for  /thumb/<width>/<media path>  instead.
The first request resizes with Pillow and caches a WebP next to the media files; every later
request is a plain file read with a long cache lifetime.
"""
import os
from pathlib import Path

from django.conf import settings
from django.http import FileResponse, Http404, HttpResponseRedirect
from django.utils._os import safe_join

ALLOWED_WIDTHS = (160, 320, 480, 800, 1200)
RESIZABLE = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}
ONE_YEAR = "public, max-age=31536000, immutable"


def thumbnail(request, width: int, path: str):
    width = int(width)
    if width not in ALLOWED_WIDTHS:
        raise Http404("Unsupported width")

    try:
        src = Path(safe_join(str(settings.MEDIA_ROOT), path))  # blocks ../ traversal
    except Exception:
        raise Http404("Bad path")
    if not src.is_file():
        raise Http404("Not found")

    media_url = "/" + (settings.MEDIA_URL or "/media/").strip("/") + "/"
    original = media_url + path.lstrip("/")

    # gif / svg / avif etc: serve the original rather than break animation or vectors
    if src.suffix.lower() not in RESIZABLE:
        return HttpResponseRedirect(original)

    cache = Path(settings.MEDIA_ROOT) / "_thumbs" / str(width) / (path.lstrip("/") + ".webp")
    try:
        fresh = cache.is_file() and cache.stat().st_mtime >= src.stat().st_mtime
        if not fresh:
            from PIL import Image, ImageOps

            cache.parent.mkdir(parents=True, exist_ok=True)
            with Image.open(src) as im:
                im = ImageOps.exif_transpose(im)
                if im.width > width:
                    im = im.resize((width, max(1, round(im.height * width / im.width))), Image.LANCZOS)
                if im.mode not in ("RGB", "RGBA"):
                    im = im.convert("RGBA" if "A" in im.getbands() else "RGB")
                tmp = cache.with_suffix(".tmp%d" % os.getpid())
                im.save(tmp, "WEBP", quality=78, method=4)
            os.replace(tmp, cache)  # atomic: concurrent workers never serve a half-written file
    except Exception:
        return HttpResponseRedirect(original)  # never break an image because resizing failed

    resp = FileResponse(open(cache, "rb"), content_type="image/webp")
    resp["Cache-Control"] = ONE_YEAR
    resp["Cross-Origin-Resource-Policy"] = "cross-origin"
    resp["Access-Control-Allow-Origin"] = "*"
    return resp
