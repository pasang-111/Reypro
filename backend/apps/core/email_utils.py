"""
ReyPro email helpers — HTML + plain-text branded templates with logo, colours,
details, CTAs and optional file attachments.

Uses Django EMAIL_* settings (console backend locally; SMTP in production).
Every brand uses its own logo, colours, support_email (Reply-To) and display name.
Clients always receive mail at their own account email.
"""
from __future__ import annotations

import logging
import mimetypes
import os
import re
import threading
from contextlib import contextmanager
from contextvars import ContextVar
from email.mime.image import MIMEImage
from typing import Iterable

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.utils.text import slugify

from apps.core import email_design

logger = logging.getLogger(__name__)

# Addresses already emailed while handling the current request (see action_mail.py)
sent_this_request: ContextVar = ContextVar("sent_this_request", default=None)

_muted: ContextVar = ContextVar("email_muted", default=False)


@contextmanager
def muted():
    """Keep in-app notices but send no email (for files the system generates itself)."""
    token = _muted.set(True)
    try:
        yield
    finally:
        _muted.reset(token)


def _brand_obj(project=None, brand=None):
    if brand is not None:
        return brand
    if project is not None:
        return getattr(project, "brand", None)
    return None


def _brand_name(project=None, brand=None) -> str:
    b = _brand_obj(project, brand)
    if b is not None:
        return getattr(b, "name", None) or "ReyPro"
    return "ReyPro"


def _hex(value, fallback: str) -> str:
    v = (value or "").strip()
    return v if re.fullmatch(r"#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})", v) else fallback


def _brand_colors(brand) -> dict:
    return {
        "primary": _hex(getattr(brand, "primary_color", None), "#1A1A1A"),
        "secondary": _hex(getattr(brand, "secondary_color", None), "#D4AF37"),
        "accent": _hex(getattr(brand, "accent_color", None), "#FDFBF5"),
    }


def _public_url(url: str) -> str:
    """Turn a saved logo link into one an inbox can actually load."""
    if not url:
        return ""
    # A Google Drive "share" link is a web page, not an image
    m = re.search(r"drive\.google\.com/(?:file/d/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]+)", url)
    if m:
        return f"https://drive.google.com/thumbnail?id={m[1]}&sz=w600"
    if url.startswith("/"):
        public = getattr(settings, "PUBLIC_API_URL", "") or ""
        return f"{public.rstrip('/')}{url}" if public else ""
    return url


def _brand_logo_url(brand) -> str:
    if not brand:
        return ""
    url = getattr(brand, "logo_url", "") or ""
    if not url:
        logo = getattr(brand, "logo", None)
        url = logo.url if logo else ""
    # Gmail and Outlook do not display SVG; show the brand name instead
    if url.split("?")[0].lower().endswith(".svg"):
        return ""
    return _public_url(url)


def _brand_for_recipient(email: str):
    """Account emails have no project, so use the person's brand (or the only brand)."""
    from django.contrib.auth import get_user_model
    from apps.brands.models import CompanyBrand

    user = get_user_model().objects.filter(email__iexact=email).first()
    profile = getattr(user, "profile", None) if user else None
    brand = profile.brands.filter(is_active=True).first() if profile else None
    if brand is None:
        active = list(CompanyBrand.objects.filter(is_active=True)[:2])
        brand = active[0] if len(active) == 1 else None
    return brand


def _project_label(project) -> str:
    if project is None:
        return "your project"
    title = getattr(project, "title", None) or getattr(project, "name", None) or "your project"
    lot = getattr(project, "lot_number", None) or ""
    return f"{title}" + (f" (Lot {lot})" if lot else "")


def _actor_label(actor) -> str:
    if actor is None:
        return "the team"
    name = (getattr(actor, "get_full_name", lambda: "")() or "").strip()
    return name or getattr(actor, "email", None) or "the team"


def _origin() -> str:
    return (
        getattr(settings, "PUBLIC_APP_ORIGIN", None)
        or getattr(settings, "FRONTEND_ORIGIN", None)
        or getattr(settings, "FRONTEND_URL", None)
        or ""
    ).rstrip("/")


def _from_email(brand=None) -> str:
    default = getattr(settings, "DEFAULT_FROM_EMAIL", "ReyPro <noreply@reypro.com.au>")
    if not brand:
        return default
    name = getattr(brand, "name", None) or "ReyPro"
    if "<" in default and ">" in default:
        addr = default[default.find("<") + 1 : default.find(">")]
        return f"{name} <{addr}>"
    return f"{name} <{default}>"


def _reply_to(brand=None) -> list[str] | None:
    if brand and getattr(brand, "support_email", None):
        return [brand.support_email]
    return None


def _inline_image(path: str, cid: str):
    """An image that travels inside the email, or None if it cannot be read."""
    try:
        with open(path, "rb") as f:
            image = MIMEImage(f.read())
    except Exception:  # missing file or unsupported type
        return None
    image.add_header("Content-ID", f"<{cid}>")
    image.add_header("Content-Disposition", "inline", filename=os.path.basename(path))
    return image


def _build_plain(
    *,
    greeting_name: str,
    intro: str,
    details: list[str] | None,
    cta_label: str,
    cta_url: str,
    brand_name: str,
    footer_note: str,
) -> str:
    hi = f"Hi {greeting_name}," if greeting_name else "Hi,"
    lines = [hi, "", intro]
    if details:
        lines.append("")
        for d in details:
            if d:
                lines.append(f"  • {d}")
    if cta_label and cta_url:
        lines += ["", f"{cta_label}:", cta_url]
    lines += [
        "",
        footer_note or "You are receiving this because of activity on your ReyPro project.",
        "",
        f"— {brand_name}",
    ]
    return "\n".join(lines)


def _deliver(msg, to_email: str):
    """Background SMTP send. A failure is written to the server log, not swallowed."""
    try:
        msg.send(fail_silently=False)
    except Exception:
        logger.exception("Email to %s was not delivered", to_email)


def send_action_email(
    *,
    to_email: str | None,
    subject: str,
    greeting_name: str = "",
    intro: str,
    details: list[str] | None = None,
    cta_label: str = "",
    cta_path: str = "",
    brand_name: str = "ReyPro",
    brand=None,
    project=None,
    footer_note: str = "",
    attachments: Iterable | None = None,
    extra_html: str = "",
) -> bool:
    """
    Branded transactional email (HTML + plain).

    attachments: list of either
      - filesystem path (str), or
      - (filename, content_bytes, mime_type)
    """
    if not to_email or _muted.get():
        return False

    b = brand or _brand_obj(project) or _brand_for_recipient(to_email)
    if b is not None:
        brand_name = getattr(b, "name", None) or brand_name
        subject = subject.replace("ReyPro", brand_name).replace("Reypro", brand_name)
        intro = intro.replace("ReyPro", brand_name)

    # The sender line already carries the company name, so drop the "[Company]" prefix
    subject = re.sub(r"^\[[^\]]*\]\s*", "", subject)
    colors = _brand_colors(b)
    origin = _origin()
    staff = cta_path.startswith(("/admin", "/supervisor"))

    stage = email_design.stage_from(details, getattr(project, "current_stage", "") or "")
    project_url = stage_url_base = ""
    if project is not None and origin and not staff and getattr(project, "pk", None):
        slug = slugify(getattr(project, "title", "") or "")[:40]
        project_url = f"{origin}/client/projects/{project.pk}" + (f"-{slug}" if slug else "")
        stage_url_base = f"{project_url}/stages/"
        # "View progress" opens the exact stage the email is about
        if cta_path == "/client/progress" and stage:
            cta_path = f"/client/projects/{project_url.rsplit('/', 1)[1]}/stages/{stage}"

    cta_url = ""
    if cta_label and cta_path:
        cta_url = f"{origin}{cta_path}" if origin and cta_path.startswith("/") else cta_path

    images = []

    def embed(path, cid):
        image = _inline_image(path, cid)
        if image is None:
            return ""
        images.append(image)
        return f"cid:{cid}"

    def logo_source(field, url_field, cid):
        url = getattr(b, url_field, "") or ""
        file = getattr(b, field, None)
        if not url and file:
            if file.name.lower().endswith(".svg"):  # Gmail and Outlook do not display SVG
                return ""
            try:
                return embed(file.path, cid) or _public_url(file.url)
            except NotImplementedError:  # remote storage
                url = file.url
        return "" if url.split("?")[0].lower().endswith(".svg") else _public_url(url)

    logo = logo_source("logo", "logo_url", "brandlogo") if b else ""
    dark_logo = logo_source("dark_logo", "dark_logo_url", "brandlogodark") if logo else ""
    art = embed(str(email_design.ASSETS / f"{email_design.art_for(stage)}.png"), "heroart")

    links = []
    if origin and staff:
        links = [("Approvals", f"{origin}/admin/approvals"), ("Projects", f"{origin}/admin/project")]
    elif origin:
        links = [("My progress", f"{origin}/client/progress"), ("Selections", f"{origin}/client/selections"),
                 ("Payments", f"{origin}/client/payments")]
    support = getattr(b, "support_email", "") or ""
    website = getattr(b, "website_url", "") or ""
    licence = getattr(b, "abn_or_license", "") or ""
    contacts = [x for x in (
        (support, f"mailto:{support}") if support else None,
        (website, website) if website else None,
        (f"ABN / Licence: {licence}", "") if licence else None,
    ) if x]

    plain = _build_plain(
        greeting_name=greeting_name,
        intro=intro,
        details=details,
        cta_label=cta_label,
        cta_url=cta_url,
        brand_name=brand_name,
        footer_note=footer_note,
    )
    html = email_design.render(
        heading=subject,
        greeting_name=greeting_name,
        intro=intro,
        details=details,
        cta_label=cta_label,
        cta_url=cta_url,
        brand_name=brand_name,
        gold=colors["secondary"],
        primary=colors["primary"],
        logo_src=logo,
        dark_logo_src=dark_logo,
        art_src=art,
        stage=stage,
        current="" if staff else email_design.ALIASES.get(
            getattr(project, "current_stage", ""), getattr(project, "current_stage", "")),
        project_url=project_url,
        stage_url_base=stage_url_base,
        links=links,
        contacts=contacts,
        footer_note=footer_note,
        extra_html=extra_html,
    )

    from_email = _from_email(b)
    reply = _reply_to(b)

    try:
        msg = EmailMultiAlternatives(
            subject=subject[:200],
            body=plain,
            from_email=from_email,
            to=[to_email],
            reply_to=reply,
        )
        msg.attach_alternative(html, "text/html")

        for image in images:
            msg.attach(image)
        if images and not attachments:
            msg.mixed_subtype = "related"  # keeps inline images from listing as files

        if attachments:
            for att in attachments:
                try:
                    if isinstance(att, (list, tuple)) and len(att) >= 2:
                        filename = att[0]
                        content = att[1]
                        mime = att[2] if len(att) > 2 else (mimetypes.guess_type(filename)[0] or "application/octet-stream")
                        msg.attach(filename, content, mime)
                    elif isinstance(att, str) and os.path.isfile(att):
                        filename = os.path.basename(att)
                        mime = mimetypes.guess_type(filename)[0] or "application/octet-stream"
                        with open(att, "rb") as f:
                            msg.attach(filename, f.read(), mime)
                except Exception as e:
                    logger.warning("Failed to attach %s: %s", att, e)

        # SMTP takes seconds (or hangs), so don't make the request wait for it
        if settings.EMAIL_BACKEND.endswith("smtp.EmailBackend"):
            threading.Thread(target=_deliver, args=(msg, to_email)).start()
        else:
            msg.send(fail_silently=True)
        sent = sent_this_request.get()
        if sent is not None:
            sent.add(to_email.lower())
        return True
    except Exception as e:
        logger.exception("Email send failed to %s: %s", to_email, e)
        return False


# ── Auth ────────────────────────────────────────────────────────────────────

def notify_user_registered(user):
    send_action_email(
        to_email=user.email,
        subject="Welcome to ReyPro",
        greeting_name=user.first_name or "",
        intro="Your ReyPro account has been created. You can log in and explore your home selections.",
        cta_label="Open portal",
        cta_path="/login",
    )


def notify_login(user, ip=None):
    return


def notify_password_reset_request(user, reset_url: str):
    send_action_email(
        to_email=user.email,
        subject="ReyPro password reset",
        greeting_name=user.first_name or "",
        intro="Use the link below to reset your password. If you did not request this, you can ignore this email.",
        cta_label="Reset password",
        cta_path=reset_url if reset_url.startswith("http") else f"/reset-password?token={reset_url}",
    )


def notify_password_changed(user):
    send_action_email(
        to_email=user.email,
        subject="Your ReyPro password was changed",
        greeting_name=user.first_name or "",
        intro="Your password was successfully updated. If this was not you, contact support immediately.",
        cta_label="Open portal",
        cta_path="/login",
    )


def notify_welcome_to_reypro(user, brand_name="ReyPro", brand=None):
    send_action_email(
        to_email=user.email,
        subject=f"Welcome to {brand_name}",
        greeting_name=user.first_name or "",
        intro=f"Welcome! Your account is ready. Start exploring selections with {brand_name}.",
        cta_label="Go to dashboard",
        cta_path="/client",
        brand_name=brand_name,
        brand=brand,
    )


# ── Workflow / selections / contracts ───────────────────────────────────────

def notify_stage_progress(project, stage, actor=None):
    brand = _brand_name(project)
    b = _brand_obj(project)
    client = getattr(project, "client", None)
    stage_key = getattr(stage, "stage_key", None) or getattr(stage, "key", None) or str(stage)
    stage_label = getattr(stage, "label", None) or stage_key.replace("_", " ").title()
    if client and getattr(client, "email", None):
        send_action_email(
            to_email=client.email,
            subject=f"[{brand}] {_project_label(project)} — {stage_label} update",
            greeting_name=getattr(client, "first_name", "") or "",
            intro=f"Your project has progress on the {stage_label} stage.",
            details=[
                f"Project: {_project_label(project)}",
                f"Stage: {stage_label}",
                f"Updated by: {_actor_label(actor)}",
            ],
            cta_label="View progress",
            cta_path="/client/progress",
            brand_name=brand,
            brand=b,
            project=project,
        )


def notify_revision_requested(project, stage, feedback="", actor=None):
    brand = _brand_name(project)
    b = _brand_obj(project)
    client = getattr(project, "client", None)
    stage_key = getattr(stage, "stage_key", None) or getattr(stage, "key", None) or str(stage)
    stage_label = getattr(stage, "label", None) or stage_key.replace("_", " ").title()
    details = [
        f"Project: {_project_label(project)}",
        f"Stage: {stage_label}",
        f"Requested by: {_actor_label(actor)}",
    ]
    if feedback:
        details.append(f"Feedback: {feedback}")
    if client and getattr(client, "email", None):
        send_action_email(
            to_email=client.email,
            subject=f"[{brand}] Revision requested — {stage_label}",
            greeting_name=getattr(client, "first_name", "") or "",
            intro="Our team has requested changes to your selections. Please review the feedback and resubmit.",
            details=details,
            cta_label="Open selections",
            cta_path="/client/selections",
            brand_name=brand,
            brand=b,
            project=project,
        )


def notify_variation_sent(variation, actor=None):
    project = getattr(variation, "project", None)
    brand = _brand_name(project)
    b = _brand_obj(project)
    client = getattr(project, "client", None) if project else None
    title = getattr(variation, "title", None) or getattr(variation, "name", None) or "Variation"
    amount = getattr(variation, "total_amount", None) or getattr(variation, "amount", None)
    details = [
        f"Project: {_project_label(project)}",
        f"Variation: {title}",
    ]
    if amount is not None:
        details.append(f"Amount: ${amount}")
    details.append(f"Sent by: {_actor_label(actor)}")
    if client and getattr(client, "email", None):
        send_action_email(
            to_email=client.email,
            subject=f"[{brand}] Variation ready for review — {title}",
            greeting_name=getattr(client, "first_name", "") or "",
            intro="A variation order is ready for your review and signature.",
            details=details,
            cta_label="Review variation",
            cta_path="/client/payments",
            brand_name=brand,
            brand=b,
            project=project,
        )


def notify_supervisor_new_submission(project, stage, actor=None):
    brand = _brand_name(project)
    b = _brand_obj(project)
    stage_key = getattr(stage, "stage_key", None) or getattr(stage, "key", None) or str(stage)
    stage_label = getattr(stage, "label", None) or stage_key.replace("_", " ").title()
    for attr in ("site_supervisor", "selection_coordinator"):
        u = getattr(project, attr, None)
        if u and getattr(u, "email", None):
            send_action_email(
                to_email=u.email,
                subject=f"[{brand}] New submission — {stage_label}",
                greeting_name=getattr(u, "first_name", "") or "",
                intro=f"A new submission is ready for review on {_project_label(project)}.",
                details=[
                    f"Project: {_project_label(project)}",
                    f"Stage: {stage_label}",
                    f"Submitted by: {_actor_label(actor)}",
                ],
                cta_label="Open approvals",
                cta_path="/admin/approvals",
                brand_name=brand,
                brand=b,
                project=project,
            )


def notify_document_uploaded(document, actor=None):
    project = getattr(document, "project", None)
    brand = _brand_name(project)
    b = _brand_obj(project)
    client = getattr(project, "client", None) if project else None
    doc_name = getattr(document, "title", None) or getattr(document, "name", None) or "Document"
    client_visible = getattr(document, "is_client_visible", True)
    if client_visible and client and getattr(client, "email", None):
        attachments = []
        file_field = getattr(document, "file", None) or getattr(document, "document", None)
        if file_field and getattr(file_field, "path", None) and os.path.isfile(file_field.path):
            attachments.append(file_field.path)
        send_action_email(
            to_email=client.email,
            subject=f"[{brand}] New document — {doc_name}",
            greeting_name=getattr(client, "first_name", "") or "",
            intro=f"A new document has been added to {_project_label(project)}.",
            details=[
                f"Document: {doc_name}",
                f"Uploaded by: {_actor_label(actor)}",
            ],
            cta_label="View documents",
            cta_path="/client/progress",
            brand_name=brand,
            brand=b,
            project=project,
            attachments=attachments or None,
        )


def notify_contract_activated(project, contract, actor=None):
    brand = _brand_name(project)
    b = _brand_obj(project)
    client = getattr(project, "client", None)
    pkg = None
    if contract:
        pkg = getattr(contract, "inclusion_package", None) or getattr(contract, "package", None)
        if pkg and not isinstance(pkg, str):
            pkg = getattr(pkg, "name", None) or str(pkg)
    if client and getattr(client, "email", None):
        send_action_email(
            to_email=client.email,
            subject=f"[{brand}] Contract activated — selections unlocked",
            greeting_name=getattr(client, "first_name", "") or "",
            intro="Your contract is active. You can now browse the marketplace and make selections for your home.",
            details=[
                f"Project: {_project_label(project)}",
                f"Inclusion package: {pkg or '—'}",
            ],
            cta_label="Start selections",
            cta_path="/client/selections",
            brand_name=brand,
            brand=b,
            project=project,
        )


def notify_selection_submitted(project, phase: str, actor=None, line_count: int = 0, pdf_path: str | None = None):
    brand = _brand_name(project)
    b = _brand_obj(project)
    notify_supervisor_new_submission(project, type("S", (), {"stage_key": phase, "key": phase})(), actor=actor)
    client = getattr(project, "client", None)
    attachments = [pdf_path] if pdf_path and os.path.isfile(pdf_path) else None
    if client and getattr(client, "email", None):
        send_action_email(
            to_email=client.email,
            subject=f"[{brand}] Selections submitted — {phase.upper()}",
            greeting_name=getattr(client, "first_name", "") or "",
            intro=f"We received your {phase} selections ({line_count} line(s)). Our team will review them shortly.",
            details=[
                f"Project: {_project_label(project)}",
                f"Phase: {phase}",
                f"Lines: {line_count}",
            ],
            cta_label="Track progress",
            cta_path="/client/progress",
            brand_name=brand,
            brand=b,
            project=project,
            attachments=attachments,
        )


def notify_phase_transition(project, phase_key: str, from_status: str, to_status: str, actor=None, reason: str = ""):
    brand = _brand_name(project)
    b = _brand_obj(project)
    client = getattr(project, "client", None)
    details = [
        f"Phase: {phase_key}",
        f"Status: {from_status} → {to_status}",
        f"By: {_actor_label(actor)}",
    ]
    if reason:
        details.append(f"Note: {reason}")
    if client and getattr(client, "email", None):
        send_action_email(
            to_email=client.email,
            subject=f"[{brand}] {_project_label(project)} — {phase_key} is now {to_status}",
            greeting_name=getattr(client, "first_name", "") or "",
            intro="Your build workflow has moved forward.",
            details=details,
            cta_label="Open My Progress",
            cta_path="/client/progress",
            brand_name=brand,
            brand=b,
            project=project,
        )
    for attr in ("site_supervisor", "selection_coordinator"):
        u = getattr(project, attr, None)
        if u and getattr(u, "email", None):
            send_action_email(
                to_email=u.email,
                subject=f"[{brand}] Phase {phase_key}: {to_status}",
                greeting_name=getattr(u, "first_name", "") or "",
                intro=f"Workflow update on {_project_label(project)}.",
                details=details,
                cta_label="Open project",
                cta_path="/admin/project",
                brand_name=brand,
                brand=b,
                project=project,
            )


def notify_invoice_ready(project, invoice, actor=None, pdf_path: str | None = None):
    brand = _brand_name(project)
    b = _brand_obj(project)
    client = getattr(project, "client", None)
    inv_no = getattr(invoice, "number", None) or getattr(invoice, "invoice_number", None) or "Invoice"
    amount = getattr(invoice, "total", None) or getattr(invoice, "amount_due", None)
    details = [
        f"Project: {_project_label(project)}",
        f"Invoice: {inv_no}",
    ]
    if amount is not None:
        details.append(f"Amount due: ${amount}")
    attachments = [pdf_path] if pdf_path and os.path.isfile(pdf_path) else None
    if client and getattr(client, "email", None):
        send_action_email(
            to_email=client.email,
            subject=f"[{brand}] Invoice {inv_no} ready",
            greeting_name=getattr(client, "first_name", "") or "",
            intro="Your invoice is ready. Please review the attached document and arrange payment.",
            details=details,
            cta_label="View payments",
            cta_path="/client/payments",
            brand_name=brand,
            brand=b,
            project=project,
            attachments=attachments,
        )


def notify_approval_decision(project, stage, approved: bool, actor=None, note: str = ""):
    brand = _brand_name(project)
    b = _brand_obj(project)
    client = getattr(project, "client", None)
    stage_key = getattr(stage, "stage_key", None) or getattr(stage, "key", None) or str(stage)
    stage_label = getattr(stage, "label", None) or stage_key.replace("_", " ").title()
    status = "approved" if approved else "needs revision"
    details = [
        f"Project: {_project_label(project)}",
        f"Stage: {stage_label}",
        f"Decision: {status}",
        f"By: {_actor_label(actor)}",
    ]
    if note:
        details.append(f"Note: {note}")
    if client and getattr(client, "email", None):
        send_action_email(
            to_email=client.email,
            subject=f"[{brand}] {stage_label} {status}",
            greeting_name=getattr(client, "first_name", "") or "",
            intro=f"Your {stage_label} selections have been {status}.",
            details=details,
            cta_label="Open selections",
            cta_path="/client/selections",
            brand_name=brand,
            brand=b,
            project=project,
        )


def notify_selections_submitted(project, phases: list[str], actor=None):
    """ONE email per person per submit, however many phases and items it covers."""
    from django.db.models import Q

    from apps.core.action_mail import _admins
    from apps.projects.models import SelectionCategoryItem
    from apps.projects.phase_utils import phase_filter_values

    values = [v for p in phases for v in (phase_filter_values(p) or [p])]
    lines = list(SelectionCategoryItem.objects.filter(
        Q(phase__in=values), project=project, selection_status="submitted", is_approved=False,
    ).order_by("sort_order", "id"))
    name = _project_label(project)
    total = sum((l.unit_price or 0) * l.quantity for l in lines)
    details = [f"Project: {name}", f"Items: {len(lines)}", f"Upgrades: ${total:,.2f} incl. GST"]
    details += [f"{l.name}{f' ({l.colour})' if l.colour else ''}" for l in lines[:20]]
    if len(lines) > 20:
        details.append(f"...and {len(lines) - 20} more")

    client = getattr(project, "client", None)
    staff = [getattr(project, "site_supervisor", None), getattr(project, "selection_coordinator", None)]
    staff += list(_admins(project))
    seen = set()
    for user, is_client in [(client, True)] + [(u, False) for u in staff]:
        address = (getattr(user, "email", "") or "").lower()
        if not address or address in seen:
            continue
        seen.add(address)
        send_action_email(
            to_email=user.email,
            subject=f"Selections submitted: {name}",
            greeting_name=user.first_name or "",
            intro=("We received your selections and will review them shortly." if is_client
                   else f"Selections on {name} are ready for review."),
            details=details,
            cta_label="Track progress" if is_client else "Open approvals",
            cta_path="/client/progress" if is_client else "/admin/approvals",
            project=project,
        )
