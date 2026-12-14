"""
Bootstrap the default ReyPro journey: Onboarding → Handover with sub-phases.

Run: python manage.py bootstrap_default_workflow

Idempotent — updates the published global default template by name.
"""
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone


# (key, label, client_label, kind, pricing_mode, route_slug, weight, show_client, subphases[])
# subphase: (key, label, completes_via)
PIPELINE = [
    (
        "onboarding",
        "Onboarding",
        "Welcome & setup",
        "milestone",
        "none",
        "onboarding",
        1,
        True,
        [
            ("welcome", "Welcome pack & portal access", "auto"),
            ("profile", "Confirm contact details", "client_action"),
            ("site_intro", "Site & lot introduction", "staff_update"),
        ],
    ),
    (
        "tender_contract",
        "Tender & Contract",
        "Your contract",
        "approval",
        "none",
        "contract",
        1,
        True,
        [
            ("tender_review", "Review tender inclusions", "client_action"),
            ("contract_sign", "Sign building contract", "client_action"),
            ("package_lock", "Inclusion package confirmed", "staff_update"),
        ],
    ),
    (
        "sof_external",
        "SOF (External)",
        "External selections",
        "selection",
        "none",
        "sof",
        2,
        True,
        [
            ("colour_groups", "Confirm external colour groups", "client_action"),
            ("sof_browse", "Choose SOF products", "client_action"),
            ("sof_submit", "Submit SOF package", "client_action"),
            ("sof_office", "Office review", "approval"),
        ],
    ),
    (
        "harvey_norman",
        "Internal selections",
        "Internal finishes",
        "selection",
        "package_priced",
        "internal",
        2,
        True,
        [
            ("colour_internal", "Confirm internal colour groups", "client_action"),
            ("internal_browse", "Shop internal marketplace", "client_action"),
            ("cart_review", "Review cart & upgrades", "client_action"),
            ("internal_submit", "Submit for approval", "client_action"),
            ("internal_office", "Office review & signature", "approval"),
            ("internal_pay", "Upgrade invoice & payment", "client_action"),
        ],
    ),
    (
        "approved_docs",
        "Approved documents",
        "Approved documents",
        "document",
        "none",
        "documents",
        1,
        True,
        [
            ("plans_issued", "Stamped plans issued", "document_upload"),
            ("client_ack", "Client acknowledgement", "client_action"),
        ],
    ),
    (
        "commencement_letter",
        "Commencement letter",
        "Commencement",
        "document",
        "none",
        "commencement",
        1,
        True,
        [
            ("letter_issue", "Letter issued", "document_upload"),
            ("client_receive", "Client received", "client_action"),
        ],
    ),
    (
        "noc",
        "Notice of commencement",
        "NOC",
        "approval",
        "none",
        "noc",
        1,
        True,
        [
            ("noc_lodge", "NOC lodged", "staff_update"),
            ("noc_clear", "NOC cleared", "approval"),
        ],
    ),
    (
        "active_construction",
        "Active construction",
        "Under construction",
        "construction",
        "none",
        "construction",
        3,
        True,
        [
            ("slab", "Slab / base stage", "staff_update"),
            ("frame", "Frame stage", "staff_update"),
            ("lockup", "Lock-up", "staff_update"),
            ("fix", "Fixing / fit-off", "staff_update"),
            ("photo_pack", "Progress photo pack", "document_upload"),
        ],
    ),
    (
        "practical_completion",
        "Practical completion",
        "Practical completion",
        "inspection",
        "none",
        "pc",
        1,
        True,
        [
            ("pc_inspect", "PC inspection", "approval"),
            ("defect_list", "Defect list (if any)", "staff_update"),
            ("pc_cert", "PC certificate", "document_upload"),
        ],
    ),
    (
        "handover",
        "Handover",
        "Handover keys",
        "milestone",
        "none",
        "handover",
        1,
        True,
        [
            ("keys", "Keys & remotes", "staff_update"),
            ("manuals", "Manuals & warranties", "document_upload"),
            ("walkthrough", "Final walkthrough", "client_action"),
            ("complete", "Project complete", "approval"),
        ],
    ),
]


class Command(BaseCommand):
    help = "Create/update the default published workflow template (Onboarding → Handover)."

    @transaction.atomic
    def handle(self, *args, **options):
        from apps.projects.models import (
            WorkflowTemplate,
            PhaseDefinition,
            SubPhaseDefinition,
        )

        tpl, created = WorkflowTemplate.objects.get_or_create(
            name="ReyPro Standard Journey",
            version=1,
            defaults={
                "description": (
                    "Default multi-million build journey: onboarding through handover. "
                    "Selection phases embed colour → cart → submit → approval → payment sub-steps."
                ),
                "status": "published",
                "is_default": True,
                "gating_mode": "sequential",
                "progress_mode": "weighted",
                "published_at": timezone.now(),
            },
        )
        if not created:
            tpl.status = "published"
            tpl.is_default = True
            tpl.gating_mode = "sequential"
            tpl.progress_mode = "weighted"
            if not tpl.published_at:
                tpl.published_at = timezone.now()
            tpl.save()
            # Clear phases to rebuild cleanly
            tpl.phases.all().delete()

        for i, row in enumerate(PIPELINE):
            key, label, client_label, kind, pricing, route, weight, show, subs = row
            pd = PhaseDefinition.objects.create(
                template=tpl,
                key=key,
                label=label,
                client_label=client_label,
                sort_order=i,
                kind=kind,
                owner_role="office" if kind != "selection" else "client",
                show_to_client=show,
                show_in_my_build=show,
                show_in_my_progress=show,
                count_in_client_progress=show,
                weight=weight,
                pricing_mode=pricing,
                route_slug=route,
                completion_mode="all_subphases" if subs else "manual",
                requires_client_signoff=(key in ("tender_contract", "harvey_norman")),
                allow_reopen=True,
            )
            for j, (sk, sl, via) in enumerate(subs):
                SubPhaseDefinition.objects.create(
                    phase=pd,
                    key=sk,
                    label=sl,
                    client_label=sl,
                    sort_order=j,
                    completes_via=via,
                    weight=1,
                )

        self.stdout.write(self.style.SUCCESS(
            f"Workflow template ready: {tpl.name} v{tpl.version} "
            f"({tpl.phases.count()} phases, "
            f"{sum(p.subphases.count() for p in tpl.phases.all())} sub-phases). "
            f"{'Created' if created else 'Rebuilt'}."
        ))
