"""Invoice phases the client signed before invoicing on signature existed.

    python manage.py invoice_signed           # list only, changes nothing
    python manage.py invoice_signed --apply   # issue the invoices (clients are emailed)
"""
from django.core.management.base import BaseCommand

from apps.projects.invoicing import billed_item_ids, invoice_signed_phases
from apps.projects.models import ProjectInvoiceLine, SelectionPhaseRun
from apps.projects.selection_lifecycle import _lines


class Command(BaseCommand):
    help = "List (or with --apply, issue) invoices for signed phases that have unbilled lines."

    def add_arguments(self, parser):
        parser.add_argument("--apply", action="store_true")

    def handle(self, *args, **options):
        runs = SelectionPhaseRun.objects.filter(
            status="approved", client_signed_at__isnull=False).select_related("project").order_by("project_id", "phase")
        found = 0
        for run in runs:
            billed = billed_item_ids(run.project)
            lines = list(_lines(run.project, run.phase).filter(is_approved=True).exclude(pk__in=billed))
            if not lines:
                continue
            found += 1
            label = f"Project {run.project_id} ({run.project.title}), {run.phase}"
            # An old invoice line that could not be matched to a selection might cover these: a person decides
            if ProjectInvoiceLine.objects.filter(
                    invoice__project=run.project, invoice__related_stage_key=run.phase, line_type="model",
                    item_id__isnull=True).exclude(invoice__status="void").exists():
                self.stdout.write(f"CHECK BY HAND  {label}: an older invoice has unmatched lines")
                continue
            total = sum((l.unit_price or 0) * l.quantity for l in lines)
            if not options["apply"]:
                self.stdout.write(f"WOULD INVOICE  {label}: {len(lines)} lines, ${total:,.2f} plus any colour charge")
                continue
            run.invoice = None
            run.save(update_fields=["invoice", "updated_at"])
            made = invoice_signed_phases(run.project, phase=run.phase)
            self.stdout.write(f"INVOICED       {label}: {made[0].invoice_number}" if made
                              else f"FAILED         {label}: see the audit log (is the GST rate set?)")
        self.stdout.write(f"{found} phase(s) found.")
