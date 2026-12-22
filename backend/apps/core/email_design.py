"""HTML layout for ReyPro emails: header, hero art, letter, journey tracker, footer.

Table layout with inline light styles; dark mode is layered on with CSS classes.
Artwork lives in email_assets/ and travels inside the email (Content-ID).
"""
from __future__ import annotations

from pathlib import Path

from django.utils.html import escape

ASSETS = Path(__file__).parent / "email_assets"

# (art, title, description, [(stage_key, label)])
CHAPTERS = [
    ("design", "Design and contract", "Setting the foundations of your home.",
     [("onboarding", "Onboarding"), ("tender_contract", "Tender & Contract")]),
    ("selections", "Selections", "Choosing the finishes that make it yours.",
     [("sof_external", "External selections"), ("harvey_norman", "Internal selections")]),
    ("approvals", "Approvals", "Documents checked and permissions in place.",
     [("approved_docs", "Approved documents"), ("commencement_letter", "Commencement letter"), ("noc", "NOC")]),
    ("build", "Build and handover", "From construction through to your keys.",
     [("active_construction", "Construction"), ("practical_completion", "Practical completion"),
      ("handover", "Handover")]),
]
ORDER = [k for c in CHAPTERS for k, _ in c[3]]
LABELS = {k: v for c in CHAPTERS for k, v in c[3]}
ALIASES = {"sof": "sof_external", "internal": "harvey_norman", "window_selection": "sof_external",
           "windows": "sof_external", "sit": "harvey_norman"}
_NAMES = {"sof": "sof_external", "sof (external)": "sof_external", "internal": "harvey_norman",
          "harvey norman": "harvey_norman", "harvey norman (internal)": "harvey_norman",
          **{v.lower(): k for k, v in LABELS.items()}, **{k: k for k in ORDER},
          "tender & contract": "tender_contract", "approved docs": "approved_docs",
          "active construction": "active_construction"}


def stage_from(details, fallback: str = "") -> str:
    """The stage this email is about, else the project's current stage."""
    for line in details or []:
        label, _, value = (line or "").partition(": ")
        if label in ("Stage", "Phase"):
            key = value.strip().lower()
            key = ALIASES.get(key) or _NAMES.get(key)
            if key:
                return key
    return ALIASES.get(fallback, fallback) if fallback else ""


def art_for(stage: str) -> str:
    return next((c[0] for c in CHAPTERS if stage in dict(c[3])), "build" if not stage else "design")


def _rgb(h):
    h = h.lstrip("#")
    h = "".join(c * 2 for c in h) if len(h) == 3 else h
    return [int(h[i:i + 2], 16) for i in (0, 2, 4)]


def _lum(h):
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in (v / 255 for v in _rgb(h))]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def _readable(color: str, bg: str) -> str:
    """Shade the brand colour until it passes 4.5:1 contrast on bg."""
    target = 0 if _lum(bg) > 0.4 else 255
    rgb = _rgb(color)
    for step in range(21):
        out = "#" + "".join(f"{round(c + (target - c) * step / 20):02x}" for c in rgb)
        hi, lo = sorted((_lum(out), _lum(bg)), reverse=True)
        if (hi + 0.05) / (lo + 0.05) >= 4.5:
            break
    return out


SERIF = "'Cormorant Garamond',Georgia,'Times New Roman',serif"
SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"


def render(*, heading, greeting_name, intro, details, cta_label, cta_url, brand_name, gold,
           primary, logo_src, dark_logo_src, art_src, stage, current, project_url,
           stage_url_base, links, contacts, footer_note, extra_html=""):
    e = escape
    ink = primary if _lum(primary) < 0.06 else "#14171d"
    g_light, g_dark, g_ink = (_readable(gold, bg) for bg in ("#f4f1ea", "#1b1f27", ink))
    btn_text = "#14171d" if _lum(gold) > 0.179 else "#ffffff"

    def p(text, size=15, cls="soft", color="#4d4f55", extra=""):
        return (f'<p class="{cls}" style="margin:0 0 14px;font-size:{size}px;line-height:1.7;'
                f'color:{color};{extra}">{text}</p>')

    def link(url, text, cls="gold", color=g_light):
        return f'<a class="{cls}" href="{e(url)}" style="color:{color};text-decoration:underline;">{e(text)}</a>'

    # header: brand logo, or the name set in serif
    if logo_src:
        img = ('<img class="{c}" src="{s}" alt="{a}" height="48" style="height:48px;width:auto;'
               'max-width:220px;border:0;margin:0 auto;{st}">')
        logo = img.format(c="logo-light" if dark_logo_src else "logo-plate", s=e(logo_src),
                          a=e(brand_name), st="display:block;")
        if dark_logo_src:
            logo += img.format(c="logo-dark", s=e(dark_logo_src), a=e(brand_name), st="display:none;")
    else:
        logo = f'<span class="main" style="font-family:{SERIF};font-size:30px;color:#14171d;">{e(brand_name)}</span>'

    # details, written as a clean ledger
    ledger = ""
    for line in details or []:
        if not line:
            continue
        label, sep, value = line.partition(": ")
        if not sep:
            label, value = "", line
        if label in ("Stage", "Phase"):
            value = LABELS.get(stage_from([line]), value)
        if label == "Status":
            value = value.replace("_", " ")
        shown = link(project_url, value) if label == "Project" and project_url else e(value)
        mono = "font-family:Consolas,Menlo,monospace;" if label == "Password" else ""
        ledger += (f'<tr><td class="soft rule" width="36%" valign="top" style="padding:12px 0;border-bottom:1px solid #e6e0d3;'
                   f'font-size:13px;color:#6b6d73;">{e(label)}</td><td class="main rule" valign="top" style="padding:12px 0;'
                   f'border-bottom:1px solid #e6e0d3;font-size:15px;color:#14171d;word-break:break-word;{mono}">{shown}</td></tr>')
    if ledger:
        ledger = f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:10px 0 8px;">{ledger}</table>'

    button = ""
    if cta_label and cta_url:
        button = (f'<table role="presentation" cellspacing="0" cellpadding="0" align="center" style="margin:28px auto 14px;">'
                  f'<tr><td bgcolor="{gold}" style="background:{gold};border-radius:2px;">'
                  f'<a href="{e(cta_url)}" style="display:inline-block;padding:16px 40px;font-size:15px;font-weight:600;'
                  f'color:{btn_text};text-decoration:none;">{e(cta_label)}</a></td></tr></table>'
                  + p(f"Or open this link:<br>{link(cta_url, cta_url)}", 12,
                      extra="text-align:center;word-break:break-all;"))

    journey = ""
    at = ORDER.index(current) if current in ORDER else -1
    if at >= 0:
        rows = ""
        for _, title, blurb, stages in CHAPTERS:
            items = ""
            for key, label in stages:
                i = ORDER.index(key)
                mark, state = ("✓", "Complete") if i < at else (("◆", "You are here") if i == at else ("◇", "Ahead"))
                name = link(stage_url_base + key, label) if stage_url_base and i <= at else e(label)
                weight = "700" if i == at else "400"
                items += (f'<tr><td class="gold" width="24" style="padding:3px 0;color:{g_light};font-size:13px;">{mark}</td>'
                          f'<td class="main" style="padding:3px 0;font-size:14px;font-weight:{weight};color:#14171d;">{name}</td>'
                          f'<td class="soft" align="right" style="padding:3px 0;font-size:12px;color:#6b6d73;">{state}</td></tr>')
            rows += (f'<tr><td class="rule" style="padding:16px 0;border-top:1px solid #ddd5c4;">'
                     f'<div class="main" style="font-family:{SERIF};font-size:20px;color:#14171d;">{e(title)}</div>'
                     f'<div class="soft" style="font-size:13px;color:#6b6d73;margin:2px 0 8px;">{e(blurb)}</div>'
                     f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0">{items}</table></td></tr>')
        journey = (f'<tr><td class="panel pad" bgcolor="#f4f1ea" style="background:#f4f1ea;padding:30px 44px 18px;">'
                   f'<h2 class="main" style="margin:0 0 14px;font-family:{SERIF};font-weight:400;font-size:26px;color:#14171d;">'
                   f'Your home’s journey</h2><table role="presentation" width="100%" cellspacing="0" cellpadding="0">{rows}</table></td></tr>')

    nav = " &nbsp;&nbsp; ".join(link(u, t, "on-ink", g_ink) for t, u in links)
    contact = "<br>".join(link(u, t, "on-ink", "#c9cbd1") if u else e(t) for t, u in contacts)
    hello = f"Dear {e(greeting_name)}," if greeting_name else "Hello,"
    art = (f'<tr><td bgcolor="{ink}"><img src="{e(art_src)}" alt="" width="600" style="display:block;width:100%;'
           f'height:auto;border:0;"></td></tr>') if art_src else ""
    dark = [("page", "background:#0d0f13"), ("card", "background:#14171d"), ("panel", "background:#1b1f27"),
            ("main", "color:#f3efe6"), ("soft", "color:#b9bbc2"), ("gold", f"color:{g_dark}"),
            ("rule", "border-color:#323844")]
    css_dark = "".join(f".{c}{{{r.replace(':', ':', 1)} !important}}" for c, r in dark)
    css_dark += (".logo-light{display:none !important}.logo-dark{display:block !important}"
                 ".logo-plate{background:#ffffff;padding:8px 12px}")
    css_outlook = "".join(f"[data-ogsc] .{c}{{{r} !important}}" for c, r in dark)

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>{e(heading)}</title>
<style>
:root{{color-scheme:light dark}}
@media (prefers-color-scheme: dark){{{css_dark}}}
{css_outlook}
@media (max-width:620px){{.pad{{padding-left:22px !important;padding-right:22px !important}}}}
</style>
</head>
<body class="page" style="margin:0;padding:0;background:#ebe7de;font-family:{SANS};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">{e(intro)}</div>
<table class="page" role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ebe7de">
<tr><td align="center" style="padding:28px 10px;">
<table class="card" role="presentation" width="600" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="width:100%;max-width:600px;background:#ffffff;">
<tr><td align="center" class="pad" style="padding:30px 44px 24px;border-top:3px solid {gold};">{logo}</td></tr>
{art}
<tr><td class="pad" style="padding:38px 44px 26px;">
<h1 class="main" style="margin:0 0 24px;font-family:{SERIF};font-weight:400;font-size:30px;line-height:1.25;color:#14171d;">{e(heading)}</h1>
{p(hello, 16, "main", "#14171d")}{p(e(intro))}{ledger}{extra_html}{button}
{p(f"With warm regards,<br>The {e(brand_name)} team", 15, "main", "#14171d", "margin-top:24px;")}
</td></tr>
{journey}
<tr><td class="pad" align="center" bgcolor="{ink}" style="background:{ink};padding:32px 44px;font-size:12px;line-height:1.9;color:#c9cbd1;">
<div style="font-family:{SERIF};font-size:22px;color:#ffffff;">{e(brand_name)}</div>
<div style="margin:12px 0;font-size:13px;">{nav}</div>
<div>{contact}</div>
<div style="margin-top:16px;color:#a4a7b0;">{e(footer_note or f"You are receiving this because of activity on your {brand_name} project.")}<br>
Delivered through ReyPro</div>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>"""
