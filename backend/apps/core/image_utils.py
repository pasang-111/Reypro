"""
Turn whatever the frontend sends as an image "URL" into something we can store.

The admin UI sends one of:
  * a data URL           data:image/png;base64,....   (freshly uploaded file)
  * one of our own media  http://host/media/catalog/x.png  or  /media/catalog/x.png
  * an external URL       https://cdn.example.com/tile.jpg
  * ""                    (clear)

Data URLs are far longer than the 500-char URLField and are not "valid URLs",
which is what produced:
  {"image_url": ["Ensure this field has no more than 500 characters.", "Enter a valid URL."]}
So they are decoded and saved as real files instead.
"""
import base64
import binascii
import re
import uuid
from urllib.parse import urlparse

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.core.validators import URLValidator

MAX_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MB per image
MAX_EXTERNAL_URL_LEN = 500

_DATA_URL_RE = re.compile(r"^data:(image/[a-zA-Z0-9.+-]+);base64,(.*)$", re.DOTALL)
_EXT = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/svg+xml": "svg",
    "image/avif": "avif",
}


class ImageInputError(ValueError):
    pass


def _media_name(value: str):
    """'/media/catalog/a.png' or 'http://host/media/catalog/a.png' -> 'catalog/a.png'.

    Prefer storage.exists, but still return the name when the path is clearly under
    MEDIA_URL so re-saving an existing product image does not drop the file reference
    (e.g. exists() false on some storage backends / path separators).
    """
    media_url = settings.MEDIA_URL or "/media/"
    if not media_url.startswith("/"):
        media_url = "/" + media_url
    path = urlparse(value).path if "://" in value else value
    # also accept bare "media/..." without leading slash
    if path.startswith("media/"):
        path = "/" + path
    if not path.startswith(media_url):
        return None
    name = path[len(media_url):].lstrip("/")
    if not name:
        return None
    try:
        if default_storage.exists(name):
            return name
    except Exception:
        pass
    # Path looks like our media — keep the reference so gallery re-save does not wipe images
    if name.startswith(("catalog/", "selections/", "project_docs/")) or "/" in name:
        return name
    return None


def parse_image_value(value, prefix="img"):
    """
    Returns one of:
      ("empty", None)
      ("file", ContentFile)   -> assign with field.save(file.name, file)
      ("media", "catalog/a.png")  -> assign field.name = that
      ("url", "https://...")
    Raises ImageInputError with a readable message.
    """
    if value is None:
        return ("empty", None)
    value = str(value).strip()
    if not value:
        return ("empty", None)

    m = _DATA_URL_RE.match(value)
    if m:
        mime = m.group(1).lower()
        ext = _EXT.get(mime)
        if not ext:
            raise ImageInputError(f"Unsupported image type: {mime}")
        try:
            raw = base64.b64decode(m.group(2), validate=False)
        except (binascii.Error, ValueError):
            raise ImageInputError("Uploaded image data is corrupted.")
        if not raw:
            raise ImageInputError("Uploaded image is empty.")
        if len(raw) > MAX_IMAGE_BYTES:
            raise ImageInputError("Image is larger than 10 MB.")
        return ("file", ContentFile(raw, name=f"{prefix}_{uuid.uuid4().hex[:12]}.{ext}"))

    name = _media_name(value)
    if name:
        return ("media", name)

    if len(value) > MAX_EXTERNAL_URL_LEN:
        raise ImageInputError(f"Image URL is longer than {MAX_EXTERNAL_URL_LEN} characters.")
    try:
        URLValidator(schemes=["http", "https"])(value)
    except ValidationError:
        raise ImageInputError("Enter a valid image URL (http/https) or upload a file.")
    return ("url", value)


def assign_parsed(instance, kind, payload, image_field="image", url_field="image_url"):
    """Write an already-parsed value (see parse_image_value) onto the instance. Does not save the row."""
    field = getattr(instance, image_field)
    if kind == "file":
        field.save(payload.name, payload, save=False)  # writes the file to MEDIA_ROOT
        setattr(instance, url_field, "")
    elif kind == "media":
        field.name = payload
        setattr(instance, url_field, "")
    elif kind == "url":
        field.name = None
        setattr(instance, url_field, payload)
    else:
        field.name = None
        setattr(instance, url_field, "")
    return kind


def apply_image(instance, value, image_field="image", url_field="image_url", prefix="img"):
    kind, payload = parse_image_value(value, prefix=prefix)
    return assign_parsed(instance, kind, payload, image_field, url_field)
