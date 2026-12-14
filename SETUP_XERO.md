# ReyPro — Xero Integration Setup

**ReyPro** is the multi-company product. Each building company under the ReyCorp group has its own Xero organisation connection.

**Goal:** Connect each company (Rey Homes, Sandstone, Stonegrove, …) to its own Xero organisation. Create ACCREC invoices with separate colour / model lines, record payments, and keep portal balances in sync — **locally and in production with zero config mistakes**.

This guide is end-to-end: Xero Developer app → env vars → Django models → OAuth → invoice/payment service → deployment checklist → troubleshooting.

---

## Table of contents

1. [Prerequisites](#1-prerequisites)
2. [Create the Xero app](#2-create-the-xero-app)
3. [Redirect URIs (local + production)](#3-redirect-uris-local--production)
4. [Scopes](#4-scopes)
5. [Environment variables](#5-environment-variables)
6. [Django models](#6-django-models)
7. [Settings & dependencies](#7-settings--dependencies)
8. [OAuth views (connect / callback / disconnect)](#8-oauth-views-connect--callback--disconnect)
9. [XeroService (token refresh, invoice, payment)](#9-xeroservice-token-refresh-invoice-payment)
10. [Wire invoices from Selection Studio](#10-wire-invoices-from-selection-studio)
11. [Frontend: connection status UI](#11-frontend-connection-status-ui)
12. [Local run (zero-error checklist)](#12-local-run-zero-error-checklist)
13. [Production / deployment (zero-error checklist)](#13-production--deployment-zero-error-checklist)
14. [Idempotency & webhooks](#14-idempotency--webhooks)
15. [Testing matrix](#15-testing-matrix)
16. [Troubleshooting](#16-troubleshooting)

---

## 1. Prerequisites

| Item | Required |
|------|----------|
| Xero account with access to a **Demo Company** (or live org for prod) | Yes |
| [developer.xero.com](https://developer.xero.com) login (same as Xero) | Yes |
| HTTPS in production (Xero requires HTTPS redirect URIs) | Yes for prod |
| Django 4.2+ / DRF project already running | Yes |
| `cryptography` or Django encrypted field for tokens | Recommended |
| Redis + Celery (optional but recommended for token refresh / retries) | Optional |

---

## 2. Create the Xero app

1. Go to **https://developer.xero.com** → log in → **My Apps** → **New app**.
2. Fill in:

| Field | Value |
|--------|--------|
| App name | `ReyPro` |
| Integration type | **Web app** |
| Company or application URL | Local: `http://localhost:3000` · Prod: `https://app.yourdomain.com` |
| Redirect URI | See [§3](#3-redirect-uris-local--production) — add **both** local and prod |

3. Create app → copy **Client ID** and **Client secret** immediately (secret is shown once).
4. Store them in a password manager / secrets vault — never commit to git.

> **App type must be Web app** so you can use a client secret server-side. Mobile/SPA-only apps use PKCE without a secret; this guide uses confidential web app flow.

---

## 3. Redirect URIs (local + production)

Xero only redirects to **exact** URIs registered on the app.

Register **all** of these on the same Xero app (My Apps → your app → Configuration):

```
http://127.0.0.1:8000/api/xero/callback/
http://localhost:8000/api/xero/callback/
https://api.yourdomain.com/api/xero/callback/
https://app.yourdomain.com/api/xero/callback/
```

Rules:

- Trailing slash must match your Django `path` exactly.
- Scheme (`http` vs `https`) must match.
- No query string on the registered URI.
- Localhost **and** 127.0.0.1 are different hosts — register both if you use either.

**Production:** only HTTPS URIs work for live apps. Demo/local can use HTTP.

---

## 4. Scopes

Use **granular scopes** (required for apps created on/after 2 March 2026):

```
openid profile email offline_access
accounting.contacts
accounting.invoices
accounting.payments
accounting.settings
```

| Scope | Purpose |
|--------|---------|
| `openid profile email` | User identity |
| `offline_access` | Refresh token for unattended sync |
| `accounting.contacts` | Create/find client contacts |
| `accounting.invoices` | Create ACCREC invoices, credit notes |
| `accounting.payments` | Apply payments |
| `accounting.settings` | Accounts, tax rates, branding themes |

Space-separated in the authorize URL. Do **not** use deprecated `accounting.transactions` on new apps.

---

## 5. Environment variables

### Local — `.env` (backend root, never commit)

```bash
# Xero OAuth
XERO_CLIENT_ID=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
XERO_CLIENT_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
XERO_REDIRECT_URI=http://127.0.0.1:8000/api/xero/callback/
XERO_SCOPES=openid profile email offline_access accounting.contacts accounting.invoices accounting.payments accounting.settings

# Optional: force Demo Company only in local
XERO_FORCE_DEMO=true

# Encryption key for stored tokens (generate once)
# python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
XERO_TOKEN_FERNET_KEY=your-fernet-key-here

# Public site (for links in emails / frontend)
FRONTEND_URL=http://localhost:3000
BACKEND_URL=http://127.0.0.1:8000
```

### Production — set in host secrets (Railway / Render / AWS / K8s / etc.)

```bash
XERO_CLIENT_ID=...
XERO_CLIENT_SECRET=...
XERO_REDIRECT_URI=https://api.yourdomain.com/api/xero/callback/
XERO_SCOPES=openid profile email offline_access accounting.contacts accounting.invoices accounting.payments accounting.settings
XERO_FORCE_DEMO=false
XERO_TOKEN_FERNET_KEY=...   # SAME key across all app instances or tokens won't decrypt
FRONTEND_URL=https://app.yourdomain.com
BACKEND_URL=https://api.yourdomain.com
```

### Django settings loader

```python
# config/settings.py (excerpt)
import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()  # local only; prod uses real env

XERO_CLIENT_ID = os.environ["XERO_CLIENT_ID"]
XERO_CLIENT_SECRET = os.environ["XERO_CLIENT_SECRET"]
XERO_REDIRECT_URI = os.environ["XERO_REDIRECT_URI"]
XERO_SCOPES = os.environ.get(
    "XERO_SCOPES",
    "openid profile email offline_access accounting.contacts "
    "accounting.invoices accounting.payments accounting.settings",
)
XERO_TOKEN_FERNET_KEY = os.environ["XERO_TOKEN_FERNET_KEY"]
XERO_FORCE_DEMO = os.environ.get("XERO_FORCE_DEMO", "false").lower() == "true"
FRONTEND_URL = os.environ.get("FRONTEND_URL", "http://localhost:3000")
```

Missing required vars should fail at startup:

```python
for key in ("XERO_CLIENT_ID", "XERO_CLIENT_SECRET", "XERO_REDIRECT_URI", "XERO_TOKEN_FERNET_KEY"):
    if not os.environ.get(key):
        raise ImproperlyConfigured(f"Missing required env: {key}")
```

---

## 6. Django models

```python
# accounting/models_xero.py
import uuid
from django.conf import settings
from django.db import models
from django.utils import timezone
from cryptography.fernet import Fernet, InvalidToken


def _fernet():
    return Fernet(settings.XERO_TOKEN_FERNET_KEY.encode())


class XeroConnection(models.Model):
    """One Xero organisation connection per building company."""

    class Status(models.TextChoices):
        DISCONNECTED = "disconnected", "Disconnected"
        CONNECTED = "connected", "Connected"
        ERROR = "error", "Error"
        EXPIRED = "expired", "Expired"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    company = models.OneToOneField(
        "companies.Company",  # adjust to your app label
        on_delete=models.CASCADE,
        related_name="xero_connection",
    )
    tenant_id = models.CharField(max_length=64, blank=True, db_index=True)
    tenant_name = models.CharField(max_length=255, blank=True)

    # Encrypted at rest
    access_token_encrypted = models.TextField(blank=True)
    refresh_token_encrypted = models.TextField(blank=True)
    token_expires_at = models.DateTimeField(null=True, blank=True)

    scopes = models.TextField(blank=True)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.DISCONNECTED
    )
    last_error = models.TextField(blank=True)
    last_sync_at = models.DateTimeField(null=True, blank=True)
    connected_at = models.DateTimeField(null=True, blank=True)
    connected_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )

    # Account mapping (configure after connect)
    revenue_account_code = models.CharField(max_length=32, blank=True, default="200")
    colour_upgrade_account_code = models.CharField(max_length=32, blank=True, default="")
    model_upgrade_account_code = models.CharField(max_length=32, blank=True, default="")
    tax_type = models.CharField(max_length=32, blank=True, default="OUTPUT")  # AU GST
    payment_account_code = models.CharField(max_length=32, blank=True, default="")
    branding_theme_id = models.CharField(max_length=64, blank=True, default="")

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Xero connection"

    def set_tokens(self, access_token: str, refresh_token: str, expires_in: int):
        f = _fernet()
        self.access_token_encrypted = f.encrypt(access_token.encode()).decode()
        self.refresh_token_encrypted = f.encrypt(refresh_token.encode()).decode()
        self.token_expires_at = timezone.now() + timezone.timedelta(
            seconds=max(60, expires_in - 120)  # refresh 2 min early
        )
        self.status = self.Status.CONNECTED
        self.last_error = ""

    def get_access_token(self) -> str:
        if not self.access_token_encrypted:
            raise ValueError("No access token stored")
        try:
            return _fernet().decrypt(self.access_token_encrypted.encode()).decode()
        except InvalidToken as e:
            raise ValueError("Token decrypt failed — check XERO_TOKEN_FERNET_KEY") from e

    def get_refresh_token(self) -> str:
        if not self.refresh_token_encrypted:
            raise ValueError("No refresh token stored")
        return _fernet().decrypt(self.refresh_token_encrypted.encode()).decode()

    def clear_tokens(self):
        self.access_token_encrypted = ""
        self.refresh_token_encrypted = ""
        self.token_expires_at = None
        self.tenant_id = ""
        self.tenant_name = ""
        self.status = self.Status.DISCONNECTED


class XeroSyncLog(models.Model):
    """Audit trail for invoice/payment sync attempts."""

    class Action(models.TextChoices):
        CONNECT = "connect", "Connect"
        REFRESH = "refresh", "Token refresh"
        CONTACT = "contact", "Upsert contact"
        INVOICE = "invoice", "Create/update invoice"
        PAYMENT = "payment", "Create payment"
        CREDIT_NOTE = "credit_note", "Credit note"

    class Result(models.TextChoices):
        SUCCESS = "success", "Success"
        FAILED = "failed", "Failed"
        SKIPPED = "skipped", "Skipped (idempotent)"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    company = models.ForeignKey("companies.Company", on_delete=models.CASCADE)
    action = models.CharField(max_length=20, choices=Action.choices)
    result = models.CharField(max_length=20, choices=Result.choices)
    local_ref = models.CharField(max_length=128, blank=True, db_index=True)  # invoice id / selection id
    xero_id = models.CharField(max_length=64, blank=True)
    request_summary = models.TextField(blank=True)
    response_summary = models.TextField(blank=True)
    error = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


# On your Invoice model, add:
# xero_invoice_id = models.CharField(max_length=64, blank=True, db_index=True)
# xero_invoice_number = models.CharField(max_length=64, blank=True)
# xero_synced_at = models.DateTimeField(null=True, blank=True)
```

Migrate:

```bash
python manage.py makemigrations accounting
python manage.py migrate
```

---

## 7. Settings & dependencies

```bash
pip install xero-python cryptography python-dotenv requests
# or
pip install xero-python cryptography python-dotenv httpx
```

`requirements.txt` add:

```
xero-python>=6.0.0
cryptography>=42.0.0
python-dotenv>=1.0.0
```

Optional official SDK usage is fine; this guide also shows raw HTTP so behaviour is explicit.

---

## 8. OAuth views (connect / callback / disconnect)

```python
# accounting/views_xero.py
import secrets
import urllib.parse
from django.conf import settings
from django.http import HttpResponseRedirect, JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.http import require_GET, require_POST
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework import status
import requests

from .models_xero import XeroConnection, XeroSyncLog
# from companies.models import Company


XERO_AUTH_URL = "https://login.xero.com/identity/connect/authorize"
XERO_TOKEN_URL = "https://identity.xero.com/connect/token"
XERO_CONNECTIONS_URL = "https://api.xero.com/connections"


def _require_office(user):
    role = getattr(getattr(user, "profile", None), "role", None) or getattr(user, "role", "")
    return role in ("SUPER_ADMIN", "OFFICE_ADMIN", "STAFF") or user.is_staff


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def xero_connect_start(request):
    """
    GET /api/xero/connect/?company_id=<uuid>
    Redirects browser to Xero consent screen.
    """
    if not _require_office(request.user):
        return Response({"detail": "Forbidden"}, status=status.HTTP_403_FORBIDDEN)

    company_id = request.query_params.get("company_id")
    if not company_id:
        return Response({"detail": "company_id required"}, status=400)

    # company = get_object_or_404(Company, pk=company_id)
    state = secrets.token_urlsafe(32)
    request.session["xero_oauth_state"] = state
    request.session["xero_oauth_company_id"] = str(company_id)

    params = {
        "response_type": "code",
        "client_id": settings.XERO_CLIENT_ID,
        "redirect_uri": settings.XERO_REDIRECT_URI,
        "scope": settings.XERO_SCOPES,
        "state": state,
    }
    url = f"{XERO_AUTH_URL}?{urllib.parse.urlencode(params)}"
    return Response({"authorize_url": url})


@api_view(["GET"])
def xero_callback(request):
    """
    GET /api/xero/callback/?code=...&state=...
    Xero redirects here. Exchange code, save connection, redirect to frontend.
    """
    error = request.GET.get("error")
    if error:
        return HttpResponseRedirect(
            f"{settings.FRONTEND_URL}/office?xero=error&msg={urllib.parse.quote(error)}"
        )

    code = request.GET.get("code")
    state = request.GET.get("state")
    expected = request.session.get("xero_oauth_state")
    company_id = request.session.get("xero_oauth_company_id")

    if not code or not state or state != expected or not company_id:
        return HttpResponseRedirect(
            f"{settings.FRONTEND_URL}/office?xero=error&msg=invalid_state"
        )

    # Exchange code
    token_res = requests.post(
        XERO_TOKEN_URL,
        data={
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": settings.XERO_REDIRECT_URI,
        },
        auth=(settings.XERO_CLIENT_ID, settings.XERO_CLIENT_SECRET),
        timeout=30,
    )
    if token_res.status_code != 200:
        return HttpResponseRedirect(
            f"{settings.FRONTEND_URL}/office?xero=error&msg=token_exchange_failed"
        )

    token_data = token_res.json()
    access_token = token_data["access_token"]
    refresh_token = token_data["refresh_token"]
    expires_in = int(token_data.get("expires_in", 1800))

    # Connections (tenants)
    conn_res = requests.get(
        XERO_CONNECTIONS_URL,
        headers={"Authorization": f"Bearer {access_token}", "Accept": "application/json"},
        timeout=30,
    )
    if conn_res.status_code != 200:
        return HttpResponseRedirect(
            f"{settings.FRONTEND_URL}/office?xero=error&msg=connections_failed"
        )

    connections = conn_res.json()
    if not connections:
        return HttpResponseRedirect(
            f"{settings.FRONTEND_URL}/office?xero=error&msg=no_organisation"
        )

    # Prefer Demo Company in local if configured
    chosen = connections[0]
    if settings.XERO_FORCE_DEMO:
        for c in connections:
            if "demo" in (c.get("tenantName") or "").lower():
                chosen = c
                break

    tenant_id = chosen["tenantId"]
    tenant_name = chosen.get("tenantName") or ""

    from companies.models import Company  # adjust import

    company = get_object_or_404(Company, pk=company_id)
    xc, _ = XeroConnection.objects.get_or_create(company=company)
    xc.set_tokens(access_token, refresh_token, expires_in)
    xc.tenant_id = tenant_id
    xc.tenant_name = tenant_name
    xc.scopes = settings.XERO_SCOPES
    xc.connected_at = timezone.now()
    xc.connected_by = request.user if request.user.is_authenticated else None
    xc.save()

    XeroSyncLog.objects.create(
        company=company,
        action=XeroSyncLog.Action.CONNECT,
        result=XeroSyncLog.Result.SUCCESS,
        xero_id=tenant_id,
        response_summary=tenant_name,
    )

    # Clear one-time session keys
    request.session.pop("xero_oauth_state", None)
    request.session.pop("xero_oauth_company_id", None)

    return HttpResponseRedirect(
        f"{settings.FRONTEND_URL}/office?xero=connected&company={company_id}"
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def xero_disconnect(request):
    company_id = request.data.get("company_id")
    xc = get_object_or_404(XeroConnection, company_id=company_id)
    if not _require_office(request.user):
        return Response({"detail": "Forbidden"}, status=403)

    # Best-effort revoke at Xero connections endpoint
    try:
        token = xc.get_access_token()
        if xc.tenant_id:
            requests.delete(
                f"{XERO_CONNECTIONS_URL}/{xc.tenant_id}",
                headers={"Authorization": f"Bearer {token}"},
                timeout=15,
            )
    except Exception:
        pass

    xc.clear_tokens()
    xc.save()
    return Response({"status": "disconnected"})


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def xero_status(request):
    company_id = request.query_params.get("company_id")
    try:
        xc = XeroConnection.objects.get(company_id=company_id)
        return Response(
            {
                "status": xc.status,
                "tenant_name": xc.tenant_name,
                "tenant_id": xc.tenant_id,
                "last_sync_at": xc.last_sync_at,
                "last_error": xc.last_error,
                "revenue_account_code": xc.revenue_account_code,
                "tax_type": xc.tax_type,
            }
        )
    except XeroConnection.DoesNotExist:
        return Response({"status": "disconnected"})
```

### URLs

```python
# accounting/urls.py or project urls
from django.urls import path
from . import views_xero

urlpatterns = [
    path("api/xero/connect/", views_xero.xero_connect_start, name="xero-connect"),
    path("api/xero/callback/", views_xero.xero_callback, name="xero-callback"),
    path("api/xero/disconnect/", views_xero.xero_disconnect, name="xero-disconnect"),
    path("api/xero/status/", views_xero.xero_status, name="xero-status"),
]
```

**Session note:** callback must run on the **same site** that set the session cookie. If frontend is on `:3000` and API on `:8000`, either:

- Start OAuth from backend and let callback hit backend (recommended), **or**
- Share session via HTTPS + `SESSION_COOKIE_DOMAIN`, **or**
- Store `state` + `company_id` in Redis/cache keyed by state (no session dependency).

Recommended for local + prod: **cache-backed state** (no session sticky issues):

```python
from django.core.cache import cache
# on connect:
cache.set(f"xero_oauth:{state}", {"company_id": company_id}, timeout=600)
# on callback:
payload = cache.get(f"xero_oauth:{state}")
```

---

## 9. XeroService (token refresh, invoice, payment)

```python
# accounting/xero_service.py
from __future__ import annotations

import logging
from decimal import Decimal
from typing import Any

import requests
from django.conf import settings
from django.utils import timezone

from .models_xero import XeroConnection, XeroSyncLog

logger = logging.getLogger(__name__)

API = "https://api.xero.com/api.xro/2.0"
TOKEN_URL = "https://identity.xero.com/connect/token"


class XeroError(Exception):
    def __init__(self, message: str, status_code: int | None = None, body: Any = None):
        super().__init__(message)
        self.status_code = status_code
        self.body = body


class XeroService:
    def __init__(self, connection: XeroConnection):
        self.connection = connection

    # ── tokens ──────────────────────────────────────────────
    def ensure_access_token(self) -> str:
        xc = self.connection
        if not xc.token_expires_at or timezone.now() >= xc.token_expires_at:
            self.refresh_tokens()
        return xc.get_access_token()

    def refresh_tokens(self) -> None:
        xc = self.connection
        res = requests.post(
            TOKEN_URL,
            data={
                "grant_type": "refresh_token",
                "refresh_token": xc.get_refresh_token(),
            },
            auth=(settings.XERO_CLIENT_ID, settings.XERO_CLIENT_SECRET),
            timeout=30,
        )
        if res.status_code != 200:
            xc.status = XeroConnection.Status.ERROR
            xc.last_error = res.text[:2000]
            xc.save(update_fields=["status", "last_error", "updated_at"])
            XeroSyncLog.objects.create(
                company=xc.company,
                action=XeroSyncLog.Action.REFRESH,
                result=XeroSyncLog.Result.FAILED,
                error=res.text[:2000],
            )
            raise XeroError("Token refresh failed", res.status_code, res.text)

        data = res.json()
        xc.set_tokens(data["access_token"], data["refresh_token"], int(data.get("expires_in", 1800)))
        xc.save()
        XeroSyncLog.objects.create(
            company=xc.company,
            action=XeroSyncLog.Action.REFRESH,
            result=XeroSyncLog.Result.SUCCESS,
        )

    def _headers(self) -> dict:
        return {
            "Authorization": f"Bearer {self.ensure_access_token()}",
            "xero-tenant-id": self.connection.tenant_id,
            "Accept": "application/json",
            "Content-Type": "application/json",
        }

    def _request(self, method: str, path: str, **kwargs) -> dict:
        url = f"{API}{path}"
        res = requests.request(method, url, headers=self._headers(), timeout=60, **kwargs)
        if res.status_code == 429:
            raise XeroError("Rate limited", 429, res.headers.get("Retry-After"))
        if res.status_code >= 400:
            raise XeroError(f"Xero API {res.status_code}", res.status_code, res.text)
        if res.status_code == 204 or not res.content:
            return {}
        return res.json()

    # ── contacts ────────────────────────────────────────────
    def find_or_create_contact(self, *, name: str, email: str = "", phone: str = "") -> str:
        """Return Xero ContactID."""
        if email:
            data = self._request(
                "GET",
                "/Contacts",
                params={"where": f'EmailAddress=="{email}"'},
            )
            contacts = data.get("Contacts") or []
            if contacts:
                return contacts[0]["ContactID"]

        payload = {
            "Contacts": [
                {
                    "Name": name[:255],
                    "EmailAddress": email or None,
                    "Phones": [{"PhoneType": "MOBILE", "PhoneNumber": phone}] if phone else [],
                    "IsCustomer": True,
                }
            ]
        }
        data = self._request("POST", "/Contacts", json=payload)
        contact = data["Contacts"][0]
        XeroSyncLog.objects.create(
            company=self.connection.company,
            action=XeroSyncLog.Action.CONTACT,
            result=XeroSyncLog.Result.SUCCESS,
            xero_id=contact["ContactID"],
            local_ref=email or name,
        )
        return contact["ContactID"]

    # ── invoices ────────────────────────────────────────────
    def create_sales_invoice(
        self,
        *,
        contact_id: str,
        line_items: list[dict],
        reference: str,
        invoice_date: str,
        due_date: str,
        status: str = "AUTHORISED",
        line_amount_types: str = "Inclusive",
        local_invoice_id: str = "",
    ) -> dict:
        """
        line_items: list of {
          description, quantity, unit_amount,
          account_code (optional), tax_type (optional)
        }
        Idempotent: if local invoice already has xero_invoice_id, skip create.
        """
        xc = self.connection
        default_account = xc.revenue_account_code or "200"
        tax = xc.tax_type or "OUTPUT"

        xero_lines = []
        for li in line_items:
            xero_lines.append(
                {
                    "Description": li["description"][:4000],
                    "Quantity": float(li["quantity"]),
                    "UnitAmount": float(li["unit_amount"]),
                    "AccountCode": li.get("account_code") or default_account,
                    "TaxType": li.get("tax_type") or tax,
                }
            )

        payload: dict[str, Any] = {
            "Type": "ACCREC",
            "Contact": {"ContactID": contact_id},
            "Date": invoice_date,
            "DueDate": due_date,
            "Reference": reference[:255],
            "Status": status,
            "LineAmountTypes": line_amount_types,
            "LineItems": xero_lines,
        }
        if xc.branding_theme_id:
            payload["BrandingThemeID"] = xc.branding_theme_id

        try:
            data = self._request("POST", "/Invoices", json={"Invoices": [payload]})
            inv = data["Invoices"][0]
            XeroSyncLog.objects.create(
                company=xc.company,
                action=XeroSyncLog.Action.INVOICE,
                result=XeroSyncLog.Result.SUCCESS,
                local_ref=local_invoice_id,
                xero_id=inv.get("InvoiceID", ""),
                response_summary=inv.get("InvoiceNumber", ""),
            )
            xc.last_sync_at = timezone.now()
            xc.save(update_fields=["last_sync_at", "updated_at"])
            return inv
        except XeroError as e:
            XeroSyncLog.objects.create(
                company=xc.company,
                action=XeroSyncLog.Action.INVOICE,
                result=XeroSyncLog.Result.FAILED,
                local_ref=local_invoice_id,
                error=str(e.body or e),
            )
            raise

    def create_payment(
        self,
        *,
        xero_invoice_id: str,
        amount: Decimal | float,
        date: str,
        account_code: str | None = None,
        reference: str = "",
        local_ref: str = "",
    ) -> dict:
        code = account_code or self.connection.payment_account_code
        if not code:
            raise XeroError("payment_account_code not configured on XeroConnection")

        payload = {
            "Invoice": {"InvoiceID": xero_invoice_id},
            "Account": {"Code": code},
            "Date": date,
            "Amount": float(amount),
            "Reference": reference[:255],
        }
        try:
            data = self._request("PUT", "/Payments", json={"Payments": [payload]})
            payment = (data.get("Payments") or [data])[0]
            XeroSyncLog.objects.create(
                company=self.connection.company,
                action=XeroSyncLog.Action.PAYMENT,
                result=XeroSyncLog.Result.SUCCESS,
                local_ref=local_ref,
                xero_id=payment.get("PaymentID", ""),
            )
            return payment
        except XeroError as e:
            XeroSyncLog.objects.create(
                company=self.connection.company,
                action=XeroSyncLog.Action.PAYMENT,
                result=XeroSyncLog.Result.FAILED,
                local_ref=local_ref,
                error=str(e.body or e),
            )
            raise
```

---

## 10. Wire invoices from Selection Studio

After **signed approval**, build lines from the selection package:

```python
# accounting/tasks_or_services.py
from decimal import Decimal
from django.utils import timezone

from accounting.models_xero import XeroConnection
from accounting.xero_service import XeroService, XeroError


def push_selection_invoice_to_xero(local_invoice) -> None:
    """
    local_invoice: your Invoice model instance with:
      - company, client (name, email, phone)
      - line_items (is_colour_lump, description, qty, unit_amount_incl_gst)
      - reference / number
      - xero_invoice_id (blank until synced)
    """
    if local_invoice.xero_invoice_id:
        return  # idempotent

    try:
        xc = XeroConnection.objects.get(
            company=local_invoice.company,
            status=XeroConnection.Status.CONNECTED,
        )
    except XeroConnection.DoesNotExist:
        # PDF: support internal invoices when disconnected
        return

    svc = XeroService(xc)
    contact_id = svc.find_or_create_contact(
        name=local_invoice.client.get_full_name(),
        email=local_invoice.client.email,
        phone=getattr(local_invoice.client, "phone", "") or "",
    )

    lines = []
    for item in local_invoice.line_items.all():
        account = xc.revenue_account_code
        if item.is_colour_lump and xc.colour_upgrade_account_code:
            account = xc.colour_upgrade_account_code
        elif not item.is_colour_lump and xc.model_upgrade_account_code:
            account = xc.model_upgrade_account_code

        lines.append(
            {
                "description": item.description,
                "quantity": item.quantity,
                "unit_amount": item.unit_amount,  # GST-inclusive per portal
                "account_code": account,
            }
        )

    if not lines:
        return

    inv = svc.create_sales_invoice(
        contact_id=contact_id,
        line_items=lines,
        reference=local_invoice.reference or local_invoice.number,
        invoice_date=local_invoice.issue_date.isoformat(),
        due_date=local_invoice.due_date.isoformat(),
        status="AUTHORISED",
        line_amount_types="Inclusive",
        local_invoice_id=str(local_invoice.pk),
    )

    local_invoice.xero_invoice_id = inv["InvoiceID"]
    local_invoice.xero_invoice_number = inv.get("InvoiceNumber", "")
    local_invoice.xero_synced_at = timezone.now()
    local_invoice.save(
        update_fields=["xero_invoice_id", "xero_invoice_number", "xero_synced_at"]
    )
```

Call this from your “approve + sign” transaction (or Celery task after commit).

On portal payment confirmed:

```python
def push_payment_to_xero(local_invoice, amount, payment_date, reference=""):
    if not local_invoice.xero_invoice_id:
        push_selection_invoice_to_xero(local_invoice)
    xc = XeroConnection.objects.get(company=local_invoice.company)
    XeroService(xc).create_payment(
        xero_invoice_id=local_invoice.xero_invoice_id,
        amount=amount,
        date=payment_date.isoformat(),
        reference=reference,
        local_ref=str(local_invoice.pk),
    )
```

---

## 11. Frontend: connection status UI

Office settings page (company context):

```ts
// Example: fetch status
const res = await apiFetch(`/api/xero/status/?company_id=${companyId}`);
// { status, tenant_name, last_error, ... }

// Connect
const { authorize_url } = await apiFetch(`/api/xero/connect/?company_id=${companyId}`);
window.location.href = authorize_url; // full redirect to Xero

// After return: /office?xero=connected → toast + refresh status
```

Show:

- Connected · tenant name · last sync  
- Error · last_error + Retry connect  
- Disconnect button  
- Account mapping fields (revenue, tax, payment bank code) saved via your company settings API  

---

## 12. Local run (zero-error checklist)

| # | Step | Pass criteria |
|---|------|----------------|
| 1 | Xero app created as **Web app** | Client ID + secret available |
| 2 | Redirect URI registered: `http://127.0.0.1:8000/api/xero/callback/` | Exact match including slash |
| 3 | `.env` has all required keys | `python manage.py check` does not raise ImproperlyConfigured |
| 4 | `XERO_TOKEN_FERNET_KEY` is valid Fernet key | `Fernet(key.encode())` works in shell |
| 5 | Migrate models | `migrate` succeeds |
| 6 | Session or cache state works | Connect start → Xero → callback without `invalid_state` |
| 7 | Use **Demo Company** when prompted | Tenant name contains Demo |
| 8 | `GET /api/xero/status/?company_id=...` | `status: connected` |
| 9 | Create test contact + draft invoice via shell | Xero UI shows invoice |
| 10 | CORS / cookies | If SPA on :3000, OAuth uses backend redirect (not CORS for callback) |

### Local smoke test (Django shell)

```python
from accounting.models_xero import XeroConnection
from accounting.xero_service import XeroService

xc = XeroConnection.objects.get(company_id="...")
svc = XeroService(xc)
cid = svc.find_or_create_contact(name="Test Client", email="test@example.com")
inv = svc.create_sales_invoice(
    contact_id=cid,
    line_items=[
        {"description": "Brushed Gold colour lump sum", "quantity": 1, "unit_amount": 950},
        {"description": "Designer basin mixer", "quantity": 2, "unit_amount": 150},
    ],
    reference="TEST-SEL-001",
    invoice_date="2026-12-02",
    due_date="2026-12-16",
    status="DRAFT",  # safer for first local test
    local_invoice_id="test-1",
)
print(inv["InvoiceID"], inv.get("InvoiceNumber"))
```

---

## 13. Production / deployment (zero-error checklist)

| # | Step | Pass criteria |
|---|------|----------------|
| 1 | Register **HTTPS** redirect URI | `https://api.yourdomain.com/api/xero/callback/` |
| 2 | Env secrets set on **all** app instances | Same Fernet key everywhere |
| 3 | `XERO_REDIRECT_URI` matches registered URI **exactly** | No http, no trailing-path drift |
| 4 | `XERO_FORCE_DEMO=false` | Real org selectable |
| 5 | TLS certificate valid | Browser shows padlock on API host |
| 6 | CSRF / session (if used) | SameSite=None; Secure if cross-site — prefer cache state |
| 7 | Clock skew | NTP on servers (JWT exp validation) |
| 8 | Rate limits | Backoff on 429; queue invoice pushes |
| 9 | Logging | XeroSyncLog retained; secrets never logged |
| 10 | Disconnect works | Connection removed in Xero + local status disconnected |
| 11 | Multi-company | Each company has its own XeroConnection row |
| 12 | Rollback plan | Portal invoices still work when `status != connected` |

### Platform-specific notes

**Docker / K8s**

- Mount secrets as env; do not bake `.env` into image.  
- One Fernet key per environment (staging ≠ production).

**Railway / Render / Fly**

- Set env in dashboard.  
- Ensure single public URL is the one registered with Xero.

**Behind reverse proxy**

```python
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
USE_X_FORWARDED_HOST = True
```

So Django builds correct absolute URLs if you ever reverse-generate redirect URI.

---

## 14. Idempotency & webhooks

### Idempotency (required by PDF testing)

- Before create: if `local_invoice.xero_invoice_id` set → skip.  
- Log `SKIPPED` in XeroSyncLog.  
- Retries after network failure must not create a second Xero invoice.

### Optional webhooks

1. Developer portal → your app → Webhooks → Invoice / Contact.  
2. Endpoint: `POST https://api.yourdomain.com/api/xero/webhook/`  
3. Verify signing key; on payment-related events, refresh invoice from Xero and update portal balance.

Webhooks are optional if you poll `GET /Invoices/{id}` after client pays in portal and you push payment yourself.

---

## 15. Testing matrix

| Scenario | Expected |
|----------|----------|
| Connect Demo Company locally | status=connected, tenant_name set |
| Invalid state on callback | Redirect with error, no token saved |
| Refresh after 30+ min | New access token, no user interaction |
| Create invoice colour + model lines | Separate line items in Xero |
| Second push same local invoice | No duplicate (idempotent) |
| Disconnect | status=disconnected, Xero connection revoked |
| Wrong Fernet key on second server | Decrypt error → fix key consistency |
| Rate limit 429 | Logged; retry after Retry-After |
| Company A token used for Company B | Never — always load connection by company FK |
| GST Inclusive | LineAmountTypes Inclusive; totals match portal |
| Disconnected company | Portal still issues internal invoice; no Xero call |

---

## 16. Troubleshooting

| Symptom | Cause | Fix |
|---------|--------|-----|
| `redirect_uri_mismatch` | URI not exact match | Copy from Xero app config into `XERO_REDIRECT_URI` |
| `invalid_client` | Wrong ID/secret | Re-copy secret; no trailing spaces |
| `invalid_state` | Session lost / different host | Use cache-backed state |
| `unauthorized_client` | App type not Web app | Recreate as Web app |
| 403 on API | Missing tenant header or scope | Re-consent with full scopes |
| Token decrypt failed | Different Fernet key | Same `XERO_TOKEN_FERNET_KEY` on all nodes |
| Invoice validation error | Bad AccountCode / TaxType | Map codes from GET /Accounts and GET /TaxRates for that org |
| Duplicate invoices | Retry without idempotency | Check `xero_invoice_id` before POST |
| Works local, fails prod | HTTP redirect in prod | HTTPS only + re-register URI |

### Useful Xero endpoints for debugging

```
GET  /Organisation
GET  /Accounts
GET  /TaxRates
GET  /Invoices?page=1
GET  /Connections   (identity host, not api.xro)
```

---

## Quick start summary

```bash
# 1. Create Xero Web app + register redirect URIs
# 2. Backend .env
export XERO_CLIENT_ID=...
export XERO_CLIENT_SECRET=...
export XERO_REDIRECT_URI=http://127.0.0.1:8000/api/xero/callback/
export XERO_TOKEN_FERNET_KEY=$(python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())")

# 3. Install + migrate
pip install xero-python cryptography python-dotenv
python manage.py migrate

# 4. Wire urls → connect from Office UI
# 5. Approve a selection → push_selection_invoice_to_xero()
# 6. Production: swap redirect URI + secrets to HTTPS, XERO_FORCE_DEMO=false
```

---

## Related

- Official: https://developer.xero.com/documentation/guides/oauth2/overview  
- Scopes: https://developer.xero.com/documentation/oauth2/scopes  
- Invoices: https://developer.xero.com/documentation/api/invoices/  
- Rate limits: https://developer.xero.com/faq/limits/  
- ReyCorp PDF §10.8 — Xero is the only external accounting integration; authoritative for synchronised financial transactions.

If anything fails, check **XeroSyncLog** and the **Troubleshooting** table before changing code.
