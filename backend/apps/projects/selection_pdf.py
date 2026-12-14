"""
Generate branded selection PDFs grouped by phase → category → subcategory.

Includes client/project/brand contact block and product lines with colour, qty, price.
Can optionally attach the generated file as a ProjectDocument (category=selection).
"""
from __future__ import annotations

import hashlib
import io
import os
from decimal import Decimal
from typing import Optional

from django.core.files.base import ContentFile
from django.utils import timezone

from apps.projects.phase_utils import PHASE_ORDER, PHASE_LABELS
from apps.projects.selection_summary import build_selection_summary, build_consolidated_by_subcategory


def _money(value) -> str:
    if value is None:
        return "—"
    try:
        return f"${Decimal(value):,.2f}"
    except Exception:
        return str(value)


def _safe(text: str | None, limit: int = 120) -> str:
    if not text:
        return "—"
    return str(text).replace("\n", " ").strip()[:limit]


def _contact_block(project) -> list[str]:
    client = project.client
    brand = project.brand
    lines = [
        f"Project: {_safe(project.title)}",
        f"Lot: {_safe(project.lot_number) or '—'}",
        f"Site: {_safe(project.site_address, 200)}",
    ]
    name = ""
    if client:
        name = f"{getattr(client, 'first_name', '') or ''} {getattr(client, 'last_name', '') or ''}".strip()
        name = name or getattr(client, "email", "") or "—"
        lines.append(f"Client: {_safe(name)}")
        if getattr(client, "email", None):
            lines.append(f"Email: {client.email}")
        phone = ""
        profile = getattr(client, "profile", None)
        if profile and getattr(profile, "phone", None):
            phone = profile.phone
        if phone:
            lines.append(f"Phone: {phone}")
    if brand:
        lines.append(f"Builder: {_safe(brand.name)}")
        if getattr(brand, "abn_or_license", None):
            lines.append(f"ABN / Licence: {_safe(brand.abn_or_license)}")
        if getattr(brand, "support_email", None):
            lines.append(f"Office email: {brand.support_email}")
        if getattr(brand, "website_url", None):
            lines.append(f"Website: {_safe(brand.website_url, 160)}")
    if project.site_supervisor_id:
        sup = project.site_supervisor
        sup_name = f"{getattr(sup, 'first_name', '') or ''} {getattr(sup, 'last_name', '') or ''}".strip() or getattr(sup, "email", "")
        lines.append(f"Site supervisor: {_safe(sup_name)}")
        if getattr(sup, "email", None):
            lines.append(f"Supervisor email: {sup.email}")
    return lines


def build_selection_pdf_bytes(
    project,
    *,
    mode: str = "by_phase",
    up_to_phase: str | None = None,
    status_filter: str | None = None,
    title: str | None = None,
) -> bytes:
    """
    mode:
      - by_phase: stack SOF → Internal → Windows with categories
      - consolidated: SIT-style merge by subcategory
      - phase:<name>: single phase only
    """
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import (
        SimpleDocTemplate,
        Paragraph,
        Spacer,
        Table,
        TableStyle,
        HRFlowable,
        KeepTogether,
        PageBreak,
    )

    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title=title or f"Selections — {project.title}",
    )

    styles = getSampleStyleSheet()
    brand_name = getattr(project.brand, "name", None) or "ReyPro"
    primary = colors.HexColor("#1a1a1a")
    accent = colors.HexColor("#8b7355")
    muted = colors.HexColor("#6b7280")
    line_bg = colors.HexColor("#f8f7f5")
    PHASE_COLOURS = {
        "sof": colors.HexColor("#8b7355"),
        "internal": colors.HexColor("#3f6f5a"),
        "windows": colors.HexColor("#4b6584"),
    }

    styles.add(
        ParagraphStyle(
            name="DocTitle",
            parent=styles["Heading1"],
            fontSize=18,
            textColor=primary,
            spaceAfter=4,
            leading=22,
        )
    )
    styles.add(
        ParagraphStyle(
            name="Section",
            parent=styles["Heading2"],
            fontSize=13,
            textColor=accent,
            spaceBefore=12,
            spaceAfter=6,
            leading=16,
        )
    )
    styles.add(
        ParagraphStyle(
            name="SubSection",
            parent=styles["Heading3"],
            fontSize=11,
            textColor=primary,
            spaceBefore=8,
            spaceAfter=3,
            leading=14,
        )
    )
    styles.add(
        ParagraphStyle(
            name="Meta",
            parent=styles["Normal"],
            fontSize=9,
            textColor=muted,
            leading=12,
        )
    )
    styles.add(
        ParagraphStyle(
            name="Cell",
            parent=styles["Normal"],
            fontSize=8.5,
            leading=11,
            textColor=primary,
        )
    )
    styles.add(
        ParagraphStyle(
            name="CellMuted",
            parent=styles["Normal"],
            fontSize=8,
            leading=10,
            textColor=muted,
        )
    )
    styles.add(
        ParagraphStyle(
            name="Footer",
            parent=styles["Normal"],
            fontSize=8,
            textColor=muted,
            alignment=TA_CENTER,
        )
    )

    styles.add(ParagraphStyle(name="BannerSmall", parent=styles["Normal"], fontSize=8, leading=11))
    styles.add(ParagraphStyle(name="BannerTitle", parent=styles["Normal"], fontSize=17, leading=22, spaceBefore=2))
    styles.add(ParagraphStyle(name="BannerRight", parent=styles["Normal"], fontSize=8, leading=11, alignment=TA_RIGHT))

    def _plural(n, word="line"):
        return f"{n} {word}" + ("" if n == 1 else "s")

    story = []
    doc_title = title or "Product Selection Schedule"
    banner = Table(
        [[
            [
                Paragraph(f"<font color='#e7d9b4'>{_safe(brand_name).upper()}</font>", styles["BannerSmall"]),
                Paragraph(f"<font color='white'><b>{_safe(doc_title, 90)}</b></font>", styles["BannerTitle"]),
            ],
            Paragraph(f"<font color='#d6d3d1'>{timezone.now().strftime('%d %b %Y')}<br/>Project #{project.id}</font>",
                      styles["BannerRight"]),
        ]],
        colWidths=[doc.width * 0.72, doc.width * 0.28],
    )
    banner.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#1c1917")),
                ("LINEBELOW", (0, 0), (-1, -1), 3, accent),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 14),
                ("RIGHTPADDING", (0, 0), (-1, -1), 14),
                ("TOPPADDING", (0, 0), (-1, -1), 14),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 14),
            ]
        )
    )
    story.append(banner)
    story.append(Spacer(1, 10))

    # Contact / project block
    story.append(Paragraph("Project & contacts", styles["Section"]))
    contact_lines = _contact_block(project)
    cells = [Paragraph(_safe(line, 200), styles["Cell"]) for line in contact_lines]
    if len(cells) % 2:
        cells.append(Paragraph("", styles["Cell"]))
    contact_data = [cells[i:i + 2] for i in range(0, len(cells), 2)]
    contact_table = Table(contact_data, colWidths=[doc.width / 2, doc.width / 2])
    contact_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), line_bg),
                ("BOX", (0, 0), (-1, -1), 0.4, colors.HexColor("#e7e5e4")),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 3),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            ]
        )
    )
    story.append(contact_table)
    story.append(Spacer(1, 10))

    grand_lines = 0
    grand_amount = 0.0

    def add_lines_table(lines: list[dict], show_phase: bool = False):
        nonlocal grand_lines, grand_amount
        if not lines:
            story.append(Paragraph("No selections in this group.", styles["CellMuted"]))
            return
        header = ["Product", "SKU", "Colour / Finish", "Qty", "Unit $", "Line $"]
        if show_phase:
            header.insert(1, "Phase")
        rows = [header]
        for ln in lines:
            product = Paragraph(
                f"<b>{_safe(ln.get('product'), 80)}</b>"
                + (f"<br/><font size='7'>{_safe(ln.get('status'), 20)}</font>" if ln.get("status") else ""),
                styles["Cell"],
            )
            sku = Paragraph(_safe(ln.get("sku"), 24), styles["CellMuted"])
            colour = Paragraph(
                _safe(
                    " / ".join(
                        x for x in [ln.get("colour") or "", ln.get("finish") or ""] if x
                    )
                    or "—",
                    40,
                ),
                styles["Cell"],
            )
            qty = f"{ln.get('qty') or 1:g}" if isinstance(ln.get("qty"), (int, float)) else str(ln.get("qty") or 1)
            unit = _money(ln.get("unit_price"))
            total = _money(ln.get("line_total"))
            row = [product, sku, colour, qty, unit, total]
            if show_phase:
                row.insert(1, Paragraph(_safe(PHASE_LABELS.get(ln.get("phase"), ln.get("phase")), 24), styles["CellMuted"]))
            rows.append(row)
            grand_lines += 1
            if ln.get("line_total"):
                try:
                    grand_amount += float(ln["line_total"])
                except (TypeError, ValueError):
                    pass

        if show_phase:
            col_widths = [doc.width * x for x in (0.28, 0.10, 0.12, 0.17, 0.07, 0.13, 0.13)]
        else:
            col_widths = [doc.width * x for x in (0.36, 0.14, 0.18, 0.07, 0.12, 0.13)]

        num_start = 4 if show_phase else 3
        table = Table(rows, colWidths=col_widths, repeatRows=1)
        table.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#292524")),
                    ("LINEBELOW", (0, 0), (-1, 0), 1.2, accent),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                    ("FONTSIZE", (0, 0), (-1, 0), 8),
                    ("FONTSIZE", (0, 1), (-1, -1), 8),
                    ("ALIGN", (num_start, 0), (-1, -1), "RIGHT"),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("GRID", (0, 0), (-1, -1), 0.3, colors.HexColor("#e7e5e4")),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, line_bg]),
                    ("LEFTPADDING", (0, 0), (-1, -1), 4),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(table)

    if mode == "consolidated":
        data = build_consolidated_by_subcategory(project)
        story.append(Paragraph("Consolidated selections (all phases)", styles["Section"]))
        story.append(
            Paragraph(
                "Grouped by category / sub-category across SOF, Internal and Windows.",
                styles["Meta"],
            )
        )
        for bucket in data.get("subcategories") or []:
            cat = (bucket.get("category") or {}).get("label") or "General"
            sub = (bucket.get("subcategory") or {}).get("label") or "General"
            story.append(Paragraph(f"{_safe(cat)} › {_safe(sub)}", styles["SubSection"]))
            add_lines_table(bucket.get("lines") or [], show_phase=True)
            subtotal = bucket.get("subtotal") or 0
            story.append(Paragraph(f"Subtotal: {_money(subtotal)}", styles["Meta"]))
            story.append(Spacer(1, 6))
    else:
        single_phase = None
        no_selections_yet = False
        if mode.startswith("phase:"):
            single_phase = mode.split(":", 1)[1].strip().lower()
            up_to_phase = single_phase
        elif mode.startswith("stage:"):
            # Any of the 12 phases: selections locked in as of that phase.
            from apps.projects.document_phases import STAGE_LABELS, selection_phase_for_stage

            stage = mode.split(":", 1)[1].strip().lower()
            up_to_phase = selection_phase_for_stage(stage)
            if up_to_phase is None:
                no_selections_yet = True
                story.append(Paragraph(f"Selections as of {_safe(STAGE_LABELS.get(stage, stage))}", styles["Section"]))
                story.append(
                    Paragraph(
                        "No selection phase has opened yet at this point in the project, "
                        "so there are no selections to list. This schedule is filed under this "
                        "phase and will carry forward to later phases.",
                        styles["Meta"],
                    )
                )

        summary = (
            {"phases": []}
            if no_selections_yet
            else build_selection_summary(
                project, up_to_phase=up_to_phase, status_filter=status_filter
            )
        )
        for phase_block in summary.get("phases") or []:
            phase = phase_block.get("phase")
            if single_phase and phase != single_phase:
                continue
            label = phase_block.get("label") or PHASE_LABELS.get(phase, phase)
            status = phase_block.get("status") or ""
            totals = phase_block.get("totals") or {}
            phase_bar = Table(
                [[
                    Paragraph(f"<font color='white'><b>{_safe(label)}</b></font>", styles["Cell"]),
                    Paragraph(
                        f"<para align='right'><font color='#f5f5f4' size='8'>{_safe(str(status).title(), 20)}  ·  "
                        f"{_plural(totals.get('lines', 0))}  ·  {_money(totals.get('amount'))}</font></para>",
                        styles["Cell"],
                    ),
                ]],
                colWidths=[doc.width * 0.45, doc.width * 0.55],
            )
            phase_bar.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, -1), PHASE_COLOURS.get(phase, accent)),
                        ("LEFTPADDING", (0, 0), (-1, -1), 10),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                        ("TOPPADDING", (0, 0), (-1, -1), 6),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                    ]
                )
            )
            story.append(Spacer(1, 8))
            story.append(phase_bar)
            story.append(Spacer(1, 4))
            cats = phase_block.get("categories") or []
            if not cats:
                story.append(
                    Paragraph(f"No selections made in {label}.", styles["CellMuted"])
                )
                continue
            for cat in cats:
                cat_label = (cat.get("category") or {}).get("label") or "General"
                story.append(Paragraph(_safe(cat_label), styles["SubSection"]))
                for sub in cat.get("subcategories") or []:
                    sub_label = (sub.get("subcategory") or {}).get("label") or "General"
                    if sub_label != "General" or len(cat.get("subcategories") or []) > 1:
                        story.append(Paragraph(_safe(sub_label), styles["Meta"]))
                    add_lines_table(sub.get("lines") or [], show_phase=False)
                    story.append(Spacer(1, 4))

    story.append(Spacer(1, 12))
    story.append(HRFlowable(width="100%", thickness=1, color=accent, spaceAfter=6))
    story.append(
        Paragraph(
            f"<b>Grand total</b>  ·  {_plural(grand_lines)}  ·  {_money(grand_amount)}",
            styles["SubSection"],
        )
    )
    story.append(Spacer(1, 16))
    story.append(
        Paragraph(
            "Client acknowledgement &nbsp;&nbsp; ________________________ &nbsp;&nbsp; Date ________",
            styles["Meta"],
        )
    )
    story.append(Spacer(1, 8))
    story.append(
        Paragraph(
            "Builder representative &nbsp;&nbsp; ________________________ &nbsp;&nbsp; Date ________",
            styles["Meta"],
        )
    )
    story.append(Spacer(1, 20))
    story.append(
        Paragraph(
            f"{brand_name} · Selection schedule · Confidential — for project use only",
            styles["Footer"],
        )
    )

    def _footer(canvas, doc_):
        canvas.saveState()
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(muted)
        canvas.drawString(16 * mm, 10 * mm, f"{brand_name} selections")
        canvas.drawRightString(A4[0] - 16 * mm, 10 * mm, f"Page {doc_.page}")
        canvas.restoreState()

    doc.build(story, onFirstPage=_footer, onLaterPages=_footer)
    return buffer.getvalue()


def snapshot_hash_for_project(project) -> str:
    ids = list(
        project.selection_items.order_by("id").values_list("id", "phase", "is_approved")
    )
    raw = "|".join(f"{a}:{b}:{c}" for a, b, c in ids)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def attach_selection_pdf_to_documents(
    project,
    pdf_bytes: bytes,
    *,
    title: str,
    uploaded_by=None,
    is_client_visible: bool = True,
    replace_previous: bool = True,
    stage_key: str = "",
    phase: str = "",
) -> "ProjectDocument":
    """Save PDF under media and create/replace a ProjectDocument row."""
    from apps.projects.models import ProjectDocument

    filename = f"selections_{project.id}_{timezone.now().strftime('%Y%m%d_%H%M%S')}.pdf"

    if replace_previous:
        # Replace only the previous auto-generated PDF with the *same* title, so
        # per-phase PDFs, the all-phases PDF and the SIT PDF never overwrite each other.
        prev = project.documents.filter(
            category="selection",
            title=title[:200],
            description="Auto-generated selection schedule PDF",
        )
        for doc in prev:
            try:
                if doc.file:
                    doc.file.delete(save=False)
            except Exception:
                pass
            doc.delete()

    doc = ProjectDocument(
        project=project,
        title=title[:200],
        category="selection",
        description="Auto-generated selection schedule PDF",
        is_client_visible=is_client_visible,
        uploaded_by=uploaded_by,
        mime_type="application/pdf",
        file_name=filename,
        file_size=len(pdf_bytes),
    )
    if stage_key:
        doc.stage_key = stage_key
    if phase:
        doc.phase = phase
    doc.file.save(filename, ContentFile(pdf_bytes), save=False)
    doc.save()
    return doc


def generate_and_attach(
    project,
    *,
    mode: str = "by_phase",
    uploaded_by=None,
    is_client_visible: bool = True,
    title: str | None = None,
    stage_key: str = "",
    phase: str = "",
) -> tuple[bytes, "ProjectDocument"]:
    pdf = build_selection_pdf_bytes(project, mode=mode, title=title)
    label = title or {
        "by_phase": "Selection Schedule — All Phases",
        "consolidated": "SIT Consolidated Selections",
    }.get(mode, "Selection Schedule")
    if mode.startswith("phase:"):
        ph = mode.split(":", 1)[1]
        label = f"Selection Schedule — {PHASE_LABELS.get(ph, ph)}"
        phase = phase or ph
        if not stage_key:
            from apps.projects.phase_utils import PHASE_TO_STAGE
            stage_key = PHASE_TO_STAGE.get(ph, "")
    if mode.startswith("stage:"):
        from apps.projects.document_phases import STAGE_LABELS

        stage_key = stage_key or mode.split(":", 1)[1]
        label = title or f"Selection Schedule — {STAGE_LABELS.get(stage_key, stage_key)}"
    # Every document lives in exactly one of the 12 phases — never leave it blank.
    if not stage_key:
        stage_key = {"by_phase": "window_selection", "consolidated": "sit"}.get(mode, "sof_external")
    if not phase:
        from apps.projects.phase_utils import STAGE_TO_PHASE as _S2P

        phase = _S2P.get(stage_key, "")
    document = attach_selection_pdf_to_documents(
        project,
        pdf,
        title=label,
        uploaded_by=uploaded_by,
        is_client_visible=is_client_visible,
        stage_key=stage_key,
        phase=phase,
    )
    return pdf, document