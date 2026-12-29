"""
Office invoices & payments API (§10 step 6).

GET  /api/office/invoices/?status=&q=&overdue=1     all invoices + totals
GET  /api/office/invoices/<id>/                     detail with lines + payments
POST /api/office/invoices/<id>/issue/               draft → pending (emails client)
POST /api/office/invoices/<id>/payments/            {amount, method, reference, note, paid_on}
POST /api/office/invoices/<id>/void/                {reason}
GET  /api/office/invoices/billable/                 projects with upgrades not yet invoiced
POST /api/office/projects/<pk>/invoices/            generate from current variation (existing route)
GET  /api/client/projects/<pk>/invoices/            client: own invoices (no drafts)
"""
from datetime import date
from io import BytesIO
from xml.sax.saxutils import escape

from django.db.models import Q, Sum
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.projects.invoicing import (
    InvoiceError, invoice_dict, issue_invoice, record_payment, void_invoice, payment_snapshot,
)
from apps.projects.models import ProjectInvoice, ProjectInvoicePayment, ReyproProject, SelectionPhaseRun
from apps.projects.office_views import IsOffice


def _get(pk):
    return (
        ProjectInvoice.objects.select_related("project", "project__client", "project__brand")
        .prefetch_related("lines", "payments", "payments__recorded_by")
        .filter(pk=pk).first()
    )


def _err(e):
    return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)


class OfficeInvoiceListView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request):
        qs = ProjectInvoice.objects.select_related("project", "project__client", "project__brand").order_by("-created_at")
        st = request.query_params.get("status")
        if st == "open":
            qs = qs.filter(status__in=["pending", "partially_paid"])
        elif st:
            qs = qs.filter(status=st)
        if request.query_params.get("overdue") in ("1", "true"):
            qs = qs.filter(status__in=["pending", "partially_paid"], due_date__lt=timezone.localdate())
        if request.query_params.get("project"):
            qs = qs.filter(project_id=request.query_params["project"])
        q = (request.query_params.get("q") or "").strip()
        if q:
            qs = qs.filter(
                Q(invoice_number__icontains=q) | Q(project__title__icontains=q)
                | Q(project__client__first_name__icontains=q) | Q(project__client__last_name__icontains=q)
                | Q(project__client__email__icontains=q) | Q(project__site_address__icontains=q)
            )
        rows = [invoice_dict(i, lines=False) for i in qs[:500]]

        live = ProjectInvoice.objects.exclude(status__in=["void", "draft"])
        agg = live.aggregate(total=Sum("total_incl_gst"), paid=Sum("amount_paid"))
        total, paid = float(agg["total"] or 0), float(agg["paid"] or 0)
        today = timezone.localdate()
        overdue = live.filter(status__in=["pending", "partially_paid"], due_date__lt=today)
        od = overdue.aggregate(t=Sum("total_incl_gst"), p=Sum("amount_paid"))
        month_start = today.replace(day=1)
        received_month = ProjectInvoicePayment.objects.filter(paid_on__gte=month_start).aggregate(s=Sum("amount"))["s"] or 0
        return Response({
            "results": rows,
            "totals": {
                "invoiced": total,
                "received": paid,
                "outstanding": max(0.0, total - paid),
                "overdue": max(0.0, float(od["t"] or 0) - float(od["p"] or 0)),
                "overdue_count": overdue.count(),
                "received_this_month": float(received_month),
                "drafts": ProjectInvoice.objects.filter(status="draft").count(),
            },
        })


class OfficeInvoiceDetailView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request, pk):
        inv = _get(pk)
        if not inv:
            return Response({"detail": "Not found"}, status=404)
        return Response(invoice_dict(inv, lines=True, payments=True))


class OfficeInvoiceActionView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def post(self, request, pk, op):
        inv = _get(pk)
        if not inv:
            return Response({"detail": "Not found"}, status=404)
        d = request.data if isinstance(request.data, dict) else {}
        try:
            if op == "issue":
                issue_invoice(inv, actor=request.user)
            elif op == "payments":
                paid_on = None
                if d.get("paid_on"):
                    try:
                        paid_on = date.fromisoformat(str(d["paid_on"]))
                    except ValueError:
                        return _err("paid_on must be YYYY-MM-DD")
                    if paid_on > timezone.localdate():
                        return _err("Payment date cannot be in the future.")
                record_payment(
                    inv, amount=d.get("amount"), method=d.get("method") or "bank_transfer",
                    reference=d.get("reference") or "", note=d.get("note") or "",
                    paid_on=paid_on, actor=request.user,
                )
            elif op == "void":
                void_invoice(inv, reason=d.get("reason") or "", actor=request.user)
            else:
                return Response({"detail": "Unknown action"}, status=404)
        except InvoiceError as e:
            return _err(e)
        return Response(invoice_dict(_get(pk), lines=True, payments=True))


class BillableProjectsView(APIView):
    """Projects whose client signed upgrades but which have no live invoice (e.g. auto-invoice failed)."""
    permission_classes = [permissions.IsAuthenticated, IsOffice]

    def get(self, request):
        from apps.projects.pricing import variation_breakdown
        out = []
        runs = SelectionPhaseRun.objects.filter(
            status="approved", has_upgrades=True, skip_invoice=False, invoice__isnull=True
        ).select_related("project", "project__client")
        for run in runs[:200]:
            p = run.project
            try:
                total = float(variation_breakdown(p).get("total_incl_gst") or 0)
            except Exception:
                total = 0
            client = p.client
            out.append({
                "project_id": p.id, "project_name": p.title, "phase": run.phase,
                "client_name": (client.get_full_name() or client.email) if client else "",
                "signed_by": run.client_signed_name,
                "signed_at": run.client_signed_at.isoformat() if run.client_signed_at else None,
                "upgrade_total": total,
            })
        return Response({"results": out})


class ClientInvoicesView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, pk):
        project = ReyproProject.objects.filter(pk=pk, client=request.user, is_active=True).first()
        if not project:
            return Response({"detail": "Project not found."}, status=404)
        return Response(payment_snapshot(project, for_client=True)["invoices"])


class ClientInvoicePdfView(APIView):
    """The client's own issued invoice as a PDF."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, pk, invoice_id):
        inv = (ProjectInvoice.objects.select_related("project", "project__client", "project__brand")
               .filter(pk=invoice_id, project_id=pk, project__client=request.user, project__is_active=True)
               .exclude(status="draft").first())
        if not inv:
            return Response({"detail": "Not found"}, status=404)
        response = HttpResponse(_pdf(invoice_dict(inv)), content_type="application/pdf")
        response["Content-Disposition"] = f'attachment; filename="{inv.invoice_number}.pdf"'
        return response


def _pdf(d: dict) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    style = getSampleStyleSheet()
    text = lambda value, name="BodyText": Paragraph(escape(str(value)), style[name])
    money = lambda value: f"${value:,.2f}"
    rows = [["Description", "Qty", "Total incl. GST"]]
    for line in d["lines"]:
        label = ", ".join(x for x in (line["description"], line["location"]) if x)
        rows.append([text(label), f"{line['qty']:g}",
                     money(line["total_incl_gst"]) if line["total_incl_gst"] else "Included"])
    totals = [("Subtotal excl. GST", "subtotal_excl_gst"), ("GST", "gst"), ("Total incl. GST", "total_incl_gst"),
              ("Paid", "amount_paid"), ("Balance due", "balance_due")]
    rows += [[label, "", money(d[key])] for label, key in totals]
    table = Table(rows, colWidths=[330, 50, 110], repeatRows=1)
    table.setStyle(TableStyle([
        ("LINEBELOW", (0, 0), (-1, 0), 1, colors.black), ("LINEABOVE", (0, -5), (-1, -5), 1, colors.black),
        ("ALIGN", (1, 0), (-1, -1), "RIGHT"), ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"), ("FONTNAME", (0, -1), (-1, -1), "Helvetica-Bold"),
    ]))
    story = [text(d["company_name"] or "Tax invoice", "Title"), text(f"Tax invoice {d['invoice_number']}", "Heading2"),
             text(f"{d['client_name']}, {d['project_name']}")]
    story += [text(x) for x in (d["site_address"], d["issue_date"] and f"Issued {d['issue_date']}",
                                d["due_date"] and f"Due {d['due_date']}",
                                d["status"] == "void" and "VOID: do not pay") if x]
    out = BytesIO()
    SimpleDocTemplate(out, pagesize=A4, title=d["invoice_number"]).build(story + [Spacer(1, 16), table])
    return out.getvalue()
