"""
Django settings for Reypro integrated portal.
"""
import os
import sys
from pathlib import Path
from datetime import timedelta
from urllib.parse import urlparse, unquote
from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.getenv("SECRET_KEY", "dev-only-change-me-in-production-reypro-2026")
DEBUG = os.getenv("DEBUG", "True").lower() in ("1", "true", "yes")
ALLOWED_HOSTS = [h.strip() for h in os.getenv("ALLOWED_HOSTS", "localhost,127.0.0.1").split(",") if h.strip()]
if DEBUG:
    # Any Microsoft dev tunnel hostname (subdomain changes whenever the tunnel is recreated)
    ALLOWED_HOSTS += [".devtunnels.ms"]

INSTALLED_APPS = [
    # django.contrib.admin REMOVED — all management via Next.js portal
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    # third party
    "rest_framework",
    "rest_framework_simplejwt",
    "corsheaders",
    "django_filters",
    # local
    "apps.accounts",
    "apps.brands",
    "apps.projects",
    "apps.supervisor",
    "apps.core",
]

# One-time owner bootstrap token. Endpoint /api/auth/setup/ is only available
# while User.objects.count() == 0 and permanently disables after first use.
SETUP_TOKEN = os.getenv("SETUP_TOKEN", "")

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "config.media_headers.SmartGZipMiddleware",  # compress big JSON (skips images)
    "config.media_headers.MediaCrossOriginMiddleware",  # allow cross-origin <img> for /media/
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "apps.core.action_mail.ActionEmailMiddleware",  # email client + admins on selection actions
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

# Database
def _expand_render_host(host: str) -> str:
    """Expand short Render internal hosts: dpg-xxx → dpg-xxx.{region}-postgres.render.com"""
    if not host:
        return host
    region = (os.getenv("DB_REGION") or os.getenv("RENDER_REGION") or "singapore").strip()
    if host.startswith("dpg-") and ".render.com" not in host:
        # The short name is Render's PRIVATE network address: faster and not exposed to the internet.
        # Only fall back to the public hostname when the private one does not resolve from here.
        import socket

        try:
            socket.getaddrinfo(host, None)
            return host
        except OSError:
            return f"{host}.{region}-postgres.render.com"
    return host


if os.getenv("USE_SQLITE", "True").lower() in ("1", "true", "yes"):
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "db.sqlite3",
        }
    }
else:
    database_url = (os.getenv("DATABASE_URL") or "").strip()
    if database_url:
        u = urlparse(database_url)
        host = _expand_render_host(u.hostname or "localhost")
        DATABASES = {
            "default": {
                "ENGINE": "django.db.backends.postgresql",
                "NAME": (u.path or "/reypro").lstrip("/") or "reypro",
                "USER": unquote(u.username or "reypro"),
                "PASSWORD": unquote(u.password or ""),
                "HOST": host,
                "PORT": str(u.port or "5432"),
                # Reuse DB connections: opening a new TLS Postgres connection on EVERY request
                # costs 100-300 ms each. Persistent connections remove that per-request tax.
                "CONN_MAX_AGE": int(os.getenv("DB_CONN_MAX_AGE", "600")),
                "CONN_HEALTH_CHECKS": True,
                "OPTIONS": {
                    "sslmode": os.getenv("DB_SSLMODE", "require"),
                },
            }
        }
    else:
        host = _expand_render_host(os.getenv("DB_HOST", "localhost"))
        DATABASES = {
            "default": {
                "ENGINE": "django.db.backends.postgresql",
                "NAME": os.getenv("DB_NAME", "reypro"),
                "USER": os.getenv("DB_USER", "reypro"),
                "PASSWORD": os.getenv("DB_PASSWORD", ""),
                "HOST": host,
                "PORT": os.getenv("DB_PORT", "5432"),
                # Reuse DB connections: opening a new TLS Postgres connection on EVERY request
                # costs 100-300 ms each. Persistent connections remove that per-request tax.
                "CONN_MAX_AGE": int(os.getenv("DB_CONN_MAX_AGE", "600")),
                "CONN_HEALTH_CHECKS": True,
                "OPTIONS": {
                    "sslmode": os.getenv("DB_SSLMODE", "require"),
                },
            }
        }

# Cache: Render Key Value (Redis) when REDIS_URL is set, otherwise per-process memory.
# With memory only, a change made in one gunicorn worker is not seen by the others until the 60 s TTL ends.
_redis_url = (os.getenv("REDIS_URL") or "").strip()
if _redis_url:
    CACHES = {
        "default": {
            "BACKEND": "django_redis.cache.RedisCache",
            "LOCATION": _redis_url,
            "OPTIONS": {
                "CLIENT_CLASS": "django_redis.client.DefaultClient",
                "IGNORE_EXCEPTIONS": True,  # a Redis outage must never take the API down
                "SOCKET_CONNECT_TIMEOUT": 2,
                "SOCKET_TIMEOUT": 2,
            },
            "KEY_PREFIX": "reypro",
        }
    }
    DJANGO_REDIS_IGNORE_EXCEPTIONS = True
else:
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}


# Background tasks (apps.core.background): run inline for tests / SQLite / when forced, threaded otherwise.
BACKGROUND_SYNC = (
    os.getenv("BACKGROUND_SYNC", "").lower() in ("1", "true", "yes")
    or os.getenv("USE_SQLITE", "True").lower() in ("1", "true", "yes")
    or "test" in sys.argv
)

AUTH_USER_MODEL = "accounts.User"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-au"
TIME_ZONE = "Australia/Sydney"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "media"
# Absolute origin for media/API links in emails or when request host is unreliable
PUBLIC_API_URL = (os.getenv("PUBLIC_API_URL") or os.getenv("API_PUBLIC_URL") or "").rstrip("/")

# Product images arrive as base64 inside JSON (up to 12 per product)
DATA_UPLOAD_MAX_MEMORY_SIZE = 60 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# CORS
CORS_ALLOWED_ORIGINS = [
    o.strip() for o in os.getenv(
        "CORS_ALLOWED_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000"
    ).split(",") if o.strip()
]
CORS_ALLOW_CREDENTIALS = True
if DEBUG:
    CORS_ALLOWED_ORIGIN_REGEXES = [r"^https://[a-z0-9-]+\.[a-z0-9]+\.devtunnels\.ms$"]
# Dev tunnels show a warning page unless this header is sent; the frontend sends it.
from corsheaders.defaults import default_headers  # noqa: E402
CORS_ALLOW_HEADERS = list(default_headers) + ["x-tunnel-skip-antiphishing-page"]
# Let the browser read these on cross-origin PDF/file responses (filename + generated doc id).
CORS_EXPOSE_HEADERS = ["Content-Disposition", "Content-Type", "X-Document-Id", "X-Sit-Ready", "X-Sit-Reason"]

CSRF_TRUSTED_ORIGINS = [
    o.strip() for o in os.getenv(
        "CSRF_TRUSTED_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000"
    ).split(",") if o.strip()
]

if DEBUG:
    CSRF_TRUSTED_ORIGINS += ["https://*.devtunnels.ms"]

# Behind the tunnel/proxy requests arrive as http; trust the forwarded scheme so
# absolute URLs (images/media) are generated as https and not blocked as mixed content.
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
USE_X_FORWARDED_HOST = False

# REST Framework + JWT
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": (
        "rest_framework_simplejwt.authentication.JWTAuthentication",
    ),
    "DEFAULT_PERMISSION_CLASSES": (
        "rest_framework.permissions.IsAuthenticated",
    ),
    "DEFAULT_FILTER_BACKENDS": (
        "django_filters.rest_framework.DjangoFilterBackend",
        "rest_framework.filters.SearchFilter",
        "rest_framework.filters.OrderingFilter",
    ),
    "DEFAULT_PAGINATION_CLASS": "config.pagination.StandardPagination",
    "PAGE_SIZE": 25,
}

SIMPLE_JWT = {
    # Must match SESSION_SECONDS in frontend/src/lib/auth-storage.ts
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=30),
    "REFRESH_TOKEN_LIFETIME": timedelta(hours=4),
    "ROTATE_REFRESH_TOKENS": False,
    "CHECK_REVOKE_TOKEN": True,
}

# Email — console backend for local; set SMTP in production
# Use SMTP automatically when credentials are present; otherwise print to the console (local dev).
_smtp_ready = bool(os.getenv("EMAIL_HOST") and os.getenv("EMAIL_HOST_USER") and os.getenv("EMAIL_HOST_PASSWORD"))
EMAIL_BACKEND = os.getenv(
    "EMAIL_BACKEND",
    "django.core.mail.backends.smtp.EmailBackend" if _smtp_ready
    else "django.core.mail.backends.console.EmailBackend",
)
EMAIL_TIMEOUT = int(os.getenv("EMAIL_TIMEOUT", "10"))
EMAIL_HOST = os.getenv("EMAIL_HOST", "")
EMAIL_PORT = int(os.getenv("EMAIL_PORT", "587"))
EMAIL_HOST_USER = os.getenv("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.getenv("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = os.getenv("EMAIL_USE_TLS", "True").lower() in ("1", "true")
DEFAULT_FROM_EMAIL = os.getenv("DEFAULT_FROM_EMAIL", "Reypro <noreply@reypro.com.au>")
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:3000")
PUBLIC_APP_ORIGIN = os.getenv("PUBLIC_APP_ORIGIN", FRONTEND_URL)
FRONTEND_ORIGIN = PUBLIC_APP_ORIGIN


# ─────────────────────────────────────────────────────────────────────────────
# Production hardening — active only when DEBUG is off.
# ─────────────────────────────────────────────────────────────────────────────
if not DEBUG:
    from django.core.exceptions import ImproperlyConfigured

    if SECRET_KEY.startswith("dev-only") or SECRET_KEY in ("change-me", ""):
        raise ImproperlyConfigured("Set a strong SECRET_KEY in the environment when DEBUG is off.")
    if len(SECRET_KEY) < 40:
        raise ImproperlyConfigured("SECRET_KEY must be at least 40 characters in production.")
    SECURE_SSL_REDIRECT = os.getenv("SECURE_SSL_REDIRECT", "True").lower() in ("1", "true", "yes")
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = int(os.getenv("SECURE_HSTS_SECONDS", "31536000"))
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    SECURE_HSTS_PRELOAD = True
    SECURE_CONTENT_TYPE_NOSNIFF = True
    X_FRAME_OPTIONS = "DENY"
    # Serve collected static files from gunicorn (whitenoise is in requirements.txt)
    MIDDLEWARE.insert(1, "whitenoise.middleware.WhiteNoiseMiddleware")
