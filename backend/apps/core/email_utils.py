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
from contextvars import ContextVar
from email.mime.image import MIMEImage
from typing import Iterable

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.utils.html import escape

logger = logging.getLogger(__name__)

# Addresses already emailed while handling the current request (see action_mail.py)
sent_this_request: ContextVar = ContextVar("sent_this_request", default=None)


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


def _text_on(bg: str) -> str:
    """Black or white, whichever reads better on this background."""
    h = bg.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
           for c in (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))]
    lum = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
    return "#111111" if lum > 0.179 else "#ffffff"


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


def _build_html(
    *,
    heading: str,
    greeting_name: str,
    intro: str,
    details: list[str] | None,
    cta_label: str,
    cta_url: str,
    brand_name: str,
    brand_colors: dict,
    logo_src: str,
    footer_note: str,
    footer_lines: list[str],
    extra_html: str = "",
) -> str:
    primary, secondary, accent = (brand_colors[k] for k in ("primary", "secondary", "accent"))
    on_primary, on_secondary, on_accent = _text_on(primary), _text_on(secondary), _text_on(accent)
    font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

    if logo_src:
        logo = (f'<img src="{escape(logo_src)}" alt="{escape(brand_name)}" height="56" '
                'style="display:block;height:56px;width:auto;max-width:240px;border:0;'
                'font-size:22px;font-weight:700;color:#111111;" />')
    else:
        logo = f'<span style="font-size:24px;font-weight:700;color:#111111;">{escape(brand_name)}</span>'

    rows = ""
    for line in details or []:
        if not line:
            continue
        label, sep, value = line.partition(": ")
        cell = "padding:10px 16px;font-size:14px;line-height:1.5;vertical-align:top;"
        if sep:
            mono = "font-family:Consolas,Menlo,monospace;font-size:16px;" if label == "Password" else ""
            rows += (f'<tr><td width="34%" style="{cell}color:{on_accent};">{escape(label)}</td>'
                     f'<td style="{cell}color:{on_accent};font-weight:600;word-break:break-word;{mono}">{escape(value)}</td></tr>')
        else:
            rows += f'<tr><td colspan="2" style="{cell}color:{on_accent};">{escape(line)}</td></tr>'
    if rows:
        rows = (f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="{accent}" '
                f'style="margin:20px 0;background:{accent};border-left:4px solid {secondary};">{rows}</table>')

    button = link = ""
    if cta_label and cta_url:
        button = (f'<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0 16px;"><tr>'
                  f'<td bgcolor="{secondary}" style="border-radius:6px;background:{secondary};">'
                  f'<a href="{escape(cta_url)}" style="display:inline-block;padding:14px 32px;font-size:15px;'
                  f'font-weight:700;color:{on_secondary};text-decoration:none;">{escape(cta_label)}</a></td></tr></table>')
        link = (f'<p style="margin:0;font-size:12px;line-height:1.5;color:#777777;word-break:break-all;">'
                f'If the button does not work, open this link:<br>'
                f'<a href="{escape(cta_url)}" style="color:#555555;">{escape(cta_url)}</a></p>')

    contact = "<br>".join(escape(x) for x in footer_lines)
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>{escape(heading)}</title>
</head>
<body style="margin:0;padding:0;background:#eeeeee;font-family:{font};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">{escape(intro)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#eeeeee">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;background:#ffffff;">
<tr><td bgcolor="#ffffff" style="padding:24px 32px;border-top:6px solid {secondary};">{logo}</td></tr>
<tr><td bgcolor="{primary}" style="padding:28px 32px;background:{primary};">
<h1 style="margin:0;font-size:24px;line-height:1.3;font-weight:700;color:{on_primary};">{escape(heading)}</h1>
</td></tr>
<tr><td style="padding:28px 32px 32px;">
<p style="margin:0 0 12px;font-size:16px;line-height:1.6;color:#222222;">{"Hi " + escape(greeting_name) if greeting_name else "Hi"},</p>
<p style="margin:0;font-size:15px;line-height:1.6;color:#333333;">{escape(intro)}</p>
{rows}{extra_html}{button}{link}
</td></tr>
<tr><td bgcolor="{primary}" style="padding:24px 32px;background:{primary};font-size:12px;line-height:1.7;color:{on_primary};">
<strong style="font-size:14px;">{escape(brand_name)}</strong><br>
{contact}{"<br>" if contact else ""}
{escape(footer_note or f"You are receiving this because of activity on your {brand_name} project.")}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>"""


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
    if not to_email:
        return False

    b = brand or _brand_obj(project) or _brand_for_recipient(to_email)
    if b is not None:
        brand_name = getattr(b, "name", None) or brand_name
        subject = subject.replace("ReyPro", brand_name).replace("Reypro", brand_name)
        intro = intro.replace("ReyPro", brand_name)

    colors = _brand_colors(b)
    logo = _brand_logo_url(b)
    # An uploaded logo file travels inside the email, so it shows without a public URL
    logo_image = None
    if b and not getattr(b, "logo_url", "") and getattr(b, "logo", None):
        try:
            with open(b.logo.path, "rb") as f:
                logo_image = MIMEImage(f.read())
            logo_image.add_header("Content-ID", "<brandlogo>")
            logo_image.add_header("Content-Disposition", "inline", filename=os.path.basename(b.logo.path))
        except Exception:  # missing file, remote storage or SVG: fall back to the URL
            logo_image = None
    footer_lines = [x for x in (
        f"ABN / Licence: {b.abn_or_license}" if b and b.abn_or_license else "",
        getattr(b, "support_email", ""),
        getattr(b, "website_url", ""),
    ) if x]
    origin = _origin()
    cta_url = ""
    if cta_label and cta_path:
        cta_url = f"{origin}{cta_path}" if origin and cta_path.startswith("/") else cta_path

    plain = _build_plain(
        greeting_name=greeting_name,
        intro=intro,
        details=details,
        cta_label=cta_label,
        cta_url=cta_url,
        brand_name=brand_name,
        footer_note=footer_note,
    )
    html = _build_html(
        heading=re.sub(r"^\[[^\]]*\]\s*", "", subject),
        greeting_name=greeting_name,
        intro=intro,
        details=details,
        cta_label=cta_label,
        cta_url=cta_url,
        brand_name=brand_name,
        brand_colors=colors,
        logo_src="cid:brandlogo" if logo_image else logo,
        footer_lines=footer_lines,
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

        if logo_image:
            msg.attach(logo_image)
            if not attachments:
                msg.mixed_subtype = "related"  # keeps the logo from listing as a file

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
            threading.Thread(target=msg.send, kwargs={"fail_silently": True}).start()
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
