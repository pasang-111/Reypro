"""
Tiny background-task helper: run slow, non-essential work AFTER the HTTP response is on its way.

Use it for things the caller never needs to wait for (audit rows, analytics, cache warming).
Do NOT use it for anything whose result the response depends on, or that must not be lost on a crash.

Behaviour
- Production: work runs on a small thread pool, each job with its own DB connection (closed afterwards).
- Tests / SQLite / BACKGROUND_SYNC=1: runs inline so behaviour stays deterministic.
"""
import logging
import os
from concurrent.futures import ThreadPoolExecutor

from django.conf import settings
from django.db import close_old_connections, connection

logger = logging.getLogger(__name__)

_executor = ThreadPoolExecutor(
    max_workers=int(os.getenv("BACKGROUND_WORKERS", "4")),
    thread_name_prefix="rp-bg",
)


def run_in_background(fn, *args, **kwargs):
    if getattr(settings, "BACKGROUND_SYNC", False):
        fn(*args, **kwargs)
        return

    def _job():
        close_old_connections()
        try:
            fn(*args, **kwargs)
        except Exception:  # never let a background failure surface anywhere
            logger.exception("Background task %s failed", getattr(fn, "__name__", fn))
        finally:
            connection.close()  # this thread's own connection

    try:
        _executor.submit(_job)
    except Exception:  # pool shut down (e.g. during reload): fall back to doing it now
        logger.exception("Could not queue background task; running inline")
        fn(*args, **kwargs)
