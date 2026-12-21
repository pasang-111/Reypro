"""
Short-lived cache for the client catalogue response.

The catalogue endpoint serialises hundreds of products and prices every one against the contract.
That result only changes when catalogue / package / contract / colour data changes, so it is cached
per user + query string and the cache is invalidated (version bump) whenever any of those models
are saved or deleted. A 60 s TTL is the safety net.

Uses Django's cache: Render Key Value (REDIS_URL) in production, local memory otherwise.
"""
import json

from django.core.cache import cache
from django.db.models.signals import m2m_changed, post_delete, post_save
from rest_framework.response import Response
from rest_framework.utils.encoders import JSONEncoder

TTL_SECONDS = 300  # 5 min; version bump still invalidates on writes
VERSION_KEY = "catalog:version"

# Every model whose change can alter what the catalogue endpoint returns.
WATCHED = {
    "CatalogProduct", "CatalogProductImage", "CatalogProductVariant",
    "PackageAvailability", "ProjectContract", "ProjectContractException",
    "ColourFinish", "ColourGroup", "ProjectColourSelection", "SelectionCategory",
}


def _version() -> int:
    return cache.get_or_set(VERSION_KEY, 1, None)


def bump_catalog_version(**_kwargs):
    try:
        cache.incr(VERSION_KEY)
    except ValueError:
        cache.set(VERSION_KEY, 2, None)


def _watch(sender, **kwargs):
    if sender._meta.app_label == "projects" and sender.__name__ in WATCHED:
        bump_catalog_version()


def _watch_m2m(sender, instance, **kwargs):
    if instance.__class__.__name__ in WATCHED:
        bump_catalog_version()


def connect_signals():
    post_save.connect(_watch, dispatch_uid="catalog_cache_save")
    post_delete.connect(_watch, dispatch_uid="catalog_cache_delete")
    m2m_changed.connect(_watch_m2m, dispatch_uid="catalog_cache_m2m")


def cached_get(request, name: str, build):
    """Return build() but serve repeat GETs for the same user + URL from cache."""
    key = "catalog:%s:v%s:u%s:%s" % (
        name, _version(), request.user.pk, request.get_full_path() + "|" + request.get_host(),
    )
    hit = cache.get(key)
    if hit is not None:
        resp = Response(hit["body"])
        if hit.get("cc"):
            resp["Cache-Control"] = hit["cc"]
        resp["X-Catalog-Cache"] = "HIT"
        return resp

    resp = build()
    if getattr(resp, "status_code", 500) == 200:
        try:
            body = json.loads(json.dumps(resp.data, cls=JSONEncoder))  # plain, picklable data
            cache.set(key, {"body": body, "cc": resp.get("Cache-Control", "")}, TTL_SECONDS)
        except Exception:
            pass  # caching must never break a request
    resp["X-Catalog-Cache"] = "MISS"
    return resp
