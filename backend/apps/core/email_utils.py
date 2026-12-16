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
import threading
from email.mime.image import MIMEImage
from typing import Iterable

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.utils.html import escape

logger = logging.getLogger(__name__)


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


def _brand_logo_url(brand) -> str:
    if not brand:
        return ""
    url = getattr(brand, "logo_url", "") or ""
    if url:
        return url
    logo = getattr(brand, "logo", None)
    if logo and getattr(logo, "url", None):
        public = getattr(settings, "PUBLIC_API_URL", "") or ""
        if public:
            return f"{public.rstrip('/')}{logo.url}"
        return logo.url
    return ""


def _brand_colors(brand) -> dict:
    if not brand:
        return {"primary": "#1A1A1A", "secondary": "#D4AF37", "accent": "#FDFBF5"}
    return {
        "primary": getattr(brand, "primary_color", None) or "#1A1A1A",
        "secondary": getattr(brand, "secondary_color", None) or "#D4AF37",
        "accent": getattr(brand, "accent_color", None) or "#FDFBF5",
    }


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
    greeting_name: str,
    intro: str,
    details: list[str] | None,
    cta_label: str,
    cta_url: str,
    brand_name: str,
    brand_colors: dict,
    logo_url: str,
    footer_note: str,
    extra_html: str = "",
) -> str:
    primary = brand_colors.get("primary", "#1A1A1A")
    secondary = brand_colors.get("secondary", "#D4AF37")
    accent = brand_colors.get("accent", "#FDFBF5")

    hi = f"Hi {escape(greeting_name)}," if greeting_name else "Hi,"
    detail_rows = ""
    if details:
        items = "".join(
            f'<tr><td style="padding:6px 0;font-size:14px;color:#333;">• {escape(d)}</td></tr>'
            for d in details
            if d
        )
        detail_rows = f"""
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0;">
          {items}
        </table>"""

    cta_block = ""
    if cta_label and cta_url:
        cta_block = f"""
        <table role="presentation" cellspacing="0" cellpadding="0" style="margin:28px 0 8px;">
          <tr>
            <td style="border-radius:8px;background:{secondary};">
              <a href="{escape(cta_url)}"
                 style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:600;
                        color:#111;text-decoration:none;border-radius:8px;">
                {escape(cta_label)}
              </a>
            </td>
          </tr>
        </table>
        <p style="font-size:12px;color:#888;margin:0 0 24px;">
          Or copy this link: <a href="{escape(cta_url)}" style="color:{primary};">{escape(cta_url)}</a>
        </p>"""

    logo_block = ""
    if logo_url:
        logo_block = f"""
        <tr>
          <td style="padding:24px 32px 8px;text-align:center;">
            <img src="{escape(logo_url)}" alt="{escape(brand_name)}"
                 style="max-height:56px;max-width:220px;height:auto;width:auto;" />
          </td>
        </tr>"""
    else:
        logo_block = f"""
        <tr>
          <td style="padding:24px 32px 8px;text-align:center;
                     font-size:22px;font-weight:700;letter-spacing:0.04em;color:{primary};">
            {escape(brand_name)}
          </td>
        </tr>"""

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{escape(brand_name)}</title>
</head>
<body style="margin:0;padding:0;background:#f4f2ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f2ee;padding:32px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0"
               style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;
                      overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.06);">
          <tr>
            <td style="height:6px;background:linear-gradient(90deg,{primary},{secondary});"></td>
          </tr>
          {logo_block}
          <tr>
            <td style="padding:8px 32px 32px;">
              <p style="margin:0 0 16px;font-size:16px;color:#222;line-height:1.5;">{hi}</p>
              <p style="margin:0 0 12px;font-size:15px;color:#333;line-height:1.6;">{escape(intro)}</p>
              {detail_rows}
              {extra_html}
              {cta_block}
              <hr style="border:none;border-top:1px solid #eee;margin:28px 0 16px;" />
              <p style="margin:0;font-size:12px;color:#888;line-height:1.5;">
                {escape(footer_note or "You are receiving this because of activity on your ReyPro project.")}
              </p>
              <p style="margin:12px 0 0;font-size:12px;color:#aaa;">
                — {escape(brand_name)} via ReyPro
              </p>
            </td>
          </tr>
          <tr>
            <td style="background:{accent};padding:14px 32px;text-align:center;
                       font-size:11px;color:#888;">
              Powered by ReyPro · Multi-brand selection studio
            </td>
          </tr>
        </table>
      </td>
    </tr>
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
        f"— {brand_name} via ReyPro",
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

    b = brand or _brand_obj(project)
    if b is not None:
        brand_name = getattr(b, "name", None) or brand_name

    colors = _brand_colors(b)
    logo = _brand_logo_url(b)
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
        greeting_name=greeting_name,
        intro=intro,
        details=details,
        cta_label=cta_label,
        cta_url=cta_url,
        brand_name=brand_name,
        brand_colors=colors,
        logo_url=logo,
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

        if b and getattr(b, "logo", None) and getattr(b.logo, "path", None):
            try:
                path = b.logo.path
                if os.path.isfile(path):
                    with open(path, "rb") as f:
                        img = MIMEImage(f.read())
                    img.add_header("Content-ID", "<brandlogo>")
                    img.add_header("Content-Disposition", "inline", filename=os.path.basename(path))
                    msg.attach(img)
                    if logo and "cid:brandlogo" not in html:
                        html = html.replace(logo, "cid:brandlogo")
                        msg.alternatives = [(html, "text/html")]
            except Exception:
                pass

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
    client_visible = getattr(document, "client_visible", True)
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
