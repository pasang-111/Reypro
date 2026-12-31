"""
ReyproProject and related operational models for the multi-brand supervisor portal.
"""
from django.conf import settings
from django.db import models
from django.utils import timezone


class ProjectStage(models.TextChoices):
    ONBOARDING = "onboarding", "Onboarding"
    TENDER_CONTRACT = "tender_contract", "Tender & Contract"
    SOF_EXTERNAL = "sof_external", "SOF (External)"
    HARVEY_NORMAN = "harvey_norman", "Harvey Norman (Internal)"
    WINDOW_SELECTION = "window_selection", "Window Selection"
    SIT = "sit", "SIT"
    APPROVED_DOCS = "approved_docs", "Approved Docs"
    COMMENCEMENT_LETTER = "commencement_letter", "Commencement Letter"
    NOC = "noc", "NOC"
    ACTIVE_CONSTRUCTION = "active_construction", "Active Construction"
    PRACTICAL_COMPLETION = "practical_completion", "Practical Completion"
    HANDOVER = "handover", "Handover"


STAGE_ORDER = [c.value for c in ProjectStage]
# Stages the client sees. SIT and Window Selection are legacy rows and never block progress.
ACTIVE_STAGE_ORDER = [k for k in STAGE_ORDER if k not in ("window_selection", "sit")]


class SelectionPhase(models.TextChoices):
    """Canonical selection phases: sof | internal.

    WINDOWS remains a choice only so legacy DB rows load; normalize_phase maps it to sof.
    SIT is not a selection phase and is not required in the pipeline.
    """
    SOF = "sof", "SOF"
    INTERNAL = "internal", "Internal"
    WINDOWS = "windows", "Window Selection (legacy → SOF)"


SELECTION_PHASE_ORDER = [SelectionPhase.SOF, SelectionPhase.INTERNAL]



class ReyproProject(models.Model):
    """Master client build project linked to a brand."""

    brand = models.ForeignKey(
        "brands.CompanyBrand",
        on_delete=models.PROTECT,
        related_name="projects",
    )
    client = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="reypro_projects",
    )
    site_supervisor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="supervised_projects",
        limit_choices_to={"profile__role": "supervisor"},
    )
    selection_coordinator = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="coordinated_projects",
    )
    title = models.CharField(max_length=255)
    lot_number = models.CharField(max_length=64, blank=True, default="")
    site_address = models.CharField(max_length=400, blank=True, default="")
    current_stage = models.CharField(
        max_length=40,
        choices=ProjectStage.choices,
        default=ProjectStage.ONBOARDING,
        db_index=True,
    )
    progress_percent = models.PositiveSmallIntegerField(default=0)
    is_bottleneck = models.BooleanField(default=False, db_index=True)
    bottleneck_reason = models.CharField(max_length=255, blank=True, default="")
    stalled_since = models.DateTimeField(null=True, blank=True)
    contract_value = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    inclusion_package = models.CharField(
        max_length=40,
        blank=True,
        default="",
        db_index=True,
        help_text="Read-only mirror of active ProjectContract.inclusion_package.code. Empty = no active contract.",
    )
    commencement_date = models.DateField(null=True, blank=True)
    estimated_completion = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True, default="")
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]
        verbose_name = "Reypro Project"
        verbose_name_plural = "Reypro Projects"
        indexes = [
            models.Index(fields=["brand", "current_stage"]),
            models.Index(fields=["site_supervisor", "is_active"]),
        ]

    def __str__(self):
        return f"{self.title} ({self.brand.slug})"

    def ensure_approval_stages(self):
        """Create missing ApprovalStage rows for every pipeline stage (idempotent)."""
        existing = set(self.approval_stages.values_list("stage_key", flat=True))
        to_create = [
            ApprovalStage(project=self, stage_key=key, status="pending")
            for key in STAGE_ORDER
            if key not in existing
        ]
        if to_create:
            ApprovalStage.objects.bulk_create(to_create)
        return self.approval_stages.count()

    def advance_stage(self, to_stage: str, actor=None):
        prev = self.current_stage
        self.current_stage = to_stage
        try:
            idx = ACTIVE_STAGE_ORDER.index(to_stage)
            self.progress_percent = min(100, int(idx / len(ACTIVE_STAGE_ORDER) * 100))
        except ValueError:
            pass
        self.is_bottleneck = False
        self.stalled_since = None
        self.save(update_fields=["current_stage", "progress_percent", "is_bottleneck", "stalled_since", "updated_at"])
        from apps.supervisor.models import AuditLog
        AuditLog.objects.create(
            actor=actor,
            project=self,
            action="STAGE_ADVANCE",
            previous_state=prev,
            new_state=to_stage,
        )

    def recompute_progress_from_stages(self, *, save: bool = True) -> int:
        """
        Set progress_percent and current_stage from ApprovalStage rows.
        Counts all approved/overridden stages so the bar is never stuck at seed (42%)
        when later stages are already approved.
        current_stage becomes the first non-approved stage (or last if all done).
        """
        statuses = {
            s.stage_key: s.status
            for s in self.approval_stages.all()
        }
        done = {"approved", "overridden"}
        approved_count = sum(1 for k in ACTIVE_STAGE_ORDER if statuses.get(k) in done)
        percent = min(100, int(round(approved_count / max(len(ACTIVE_STAGE_ORDER), 1) * 100)))

        next_stage = ACTIVE_STAGE_ORDER[-1]
        for key in ACTIVE_STAGE_ORDER:
            if statuses.get(key) not in done:
                next_stage = key
                break
        else:
            next_stage = ACTIVE_STAGE_ORDER[-1]

        self.progress_percent = percent
        self.current_stage = next_stage

        if save:
            self.save(update_fields=["progress_percent", "current_stage", "updated_at"])
        return percent


class ApprovalStage(models.Model):
    """Per-stage gate for a project (Tender, SOF, Harvey Norman categories, Windows, etc.)."""

    STATUS = [
        ("pending", "Pending"),
        ("submitted", "Submitted by Client"),
        ("under_review", "Under Review"),
        ("approved", "Approved"),
        ("revision_requested", "Revision Requested"),
        ("overridden", "Force Advanced"),
    ]

    project = models.ForeignKey(
        ReyproProject,
        on_delete=models.CASCADE,
        related_name="approval_stages",
    )
    stage_key = models.CharField(max_length=40, choices=ProjectStage.choices)
    status = models.CharField(max_length=30, choices=STATUS, default="pending")
    submitted_at = models.DateTimeField(null=True, blank=True)
    reviewed_at = models.DateTimeField(null=True, blank=True)
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    feedback = models.TextField(blank=True, default="")
    documents = models.JSONField(default=list, blank=True)  # list of {name, url, uploaded_at}
    is_locked = models.BooleanField(default=False)
    # Admin override of the automatic sequential gate:
    #   ""         -> automatic (previous phase must be approved)
    #   "unlocked" -> admin opened it, even out of sequence
    #   "locked"   -> admin locked it, client cannot edit/submit
    lock_override = models.CharField(max_length=10, blank=True, default="")
    # Client asked the team to reopen this (approved / locked) phase
    reopen_requested_at = models.DateTimeField(null=True, blank=True)
    reopen_request_note = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = [("project", "stage_key")]
        ordering = ["project", "stage_key"]
        indexes = [
            models.Index(fields=["status"], name="apprstage_status_idx"),
            models.Index(fields=["stage_key", "status"], name="apprstage_key_status_idx"),
            models.Index(fields=["project", "status"], name="apprstage_proj_status_idx"),
        ]

    def __str__(self):
        return f"{self.project_id} · {self.stage_key} · {self.status}"


class SelectionCategory(models.Model):
    """
    Configurable selection categories (Kitchen, Tiles, custom ones…).
    Supervisors / coordinators can add brand-specific or global categories.
    """

    brand = models.ForeignKey(
        "brands.CompanyBrand",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="selection_categories",
        help_text="Leave empty for global categories available to all brands",
    )
    parent = models.ForeignKey(
        "self",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="children",
        help_text="Parent category for subcategories (max depth 2)",
    )
    key = models.SlugField(max_length=40)
    label = models.CharField(max_length=120)
    description = models.TextField(blank=True, default="")
    icon = models.CharField(max_length=40, blank=True, default="", help_text="Optional emoji or icon name")
    phase = models.CharField(
        max_length=30,
        choices=SelectionPhase.choices,
        db_index=True,
        help_text="Required selection phase: sof | internal | windows",
    )
    projects = models.ManyToManyField(
        "projects.ReyproProject",
        blank=True,
        related_name="scoped_categories",
        help_text="Leave empty = shown for every project of the brand. "
        "Pick projects to show this category ONLY for them.",
    )
    sort_order = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["sort_order", "label"]
        verbose_name = "Selection Category"
        verbose_name_plural = "Selection Categories"
        unique_together = [("brand", "key", "parent")]
        indexes = [
            models.Index(fields=["phase", "is_active"]),
            models.Index(fields=["parent", "phase"]),
        ]

    MAX_DEPTH = 5

    def lineage(self):
        """This category followed by each ancestor, up to the root."""
        chain, node = [], self
        while node is not None and node.pk not in [c.pk for c in chain]:
            chain.append(node)
            node = node.parent
        return chain

    def height(self):
        """Levels in this subtree, counting itself."""
        kids = list(self.children.all()) if self.pk else []
        return 1 + max((k.height() for k in kids), default=0)

    def refile(self):
        """After a move: keep the subtree in one phase/brand and point items at the new root."""
        root = self.lineage()[-1]
        nodes, queue = [self], [self]
        while queue:
            for kid in queue.pop().children.all():
                SelectionCategory.objects.filter(pk=kid.pk).update(phase=self.phase, brand=self.brand_id)
                nodes.append(kid)
                queue.append(kid)
        for node in nodes:
            sub_id = None if node.pk == root.pk else node.pk
            for qs in (CatalogProduct.objects.all(), SelectionCategoryItem.objects.filter(is_approved=False)):
                qs.filter(models.Q(subcategory_id=node.pk) | models.Q(
                    subcategory__isnull=True, selection_category_id=node.pk)).update(
                    selection_category_id=root.pk, subcategory_id=sub_id)

    def clean(self):
        from django.core.exceptions import ValidationError
        if self.parent_id:
            if self.pk and self.pk in [c.pk for c in self.parent.lineage()]:
                raise ValidationError({"parent": "A category cannot sit inside itself."})
            if len(self.parent.lineage()) + self.height() > self.MAX_DEPTH:
                raise ValidationError({"parent": f"Categories can be {self.MAX_DEPTH} levels deep at most."})
            if self.parent.phase != self.phase:
                raise ValidationError({"parent": "Parent must share the same phase."})
            if self.parent.brand_id != self.brand_id:
                raise ValidationError({"parent": "Parent must share the same brand scope."})

    def __str__(self):
        scope = self.brand.slug if self.brand_id else "global"
        return f"{self.label} ({scope})"


class SelectionCategoryItem(models.Model):
    """Harvey Norman / Window / SOF selection line items — with photos."""

    # Built-in keys kept for backwards compatibility; prefer selection_category FK.
    CATEGORY = [
        ("sof", "SOF External"),
        ("kitchen", "Kitchen"),
        ("stone", "Stone"),
        ("tiles", "Tiles"),
        ("flooring", "Hybrid / Tile Flooring"),
        ("wall_colour", "Wall Colour"),
        ("doors", "Doors"),
        ("garage_door", "Garage Door"),
        ("stairs", "Stairs"),
        ("windows", "Windows"),
        ("other", "Other"),
    ]

    project = models.ForeignKey(
        ReyproProject,
        on_delete=models.CASCADE,
        related_name="selection_items",
    )
    selection_category = models.ForeignKey(
        SelectionCategory,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="items",
    )
    subcategory = models.ForeignKey(
        SelectionCategory,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="subcategory_items",
        help_text="Optional subcategory (must be a child of selection_category)",
    )
    phase = models.CharField(
        max_length=20,
        choices=SelectionPhase.choices,
        db_index=True,
        blank=True,
        default="",
        help_text="Canonical phase: sof | internal | windows (set on save)",
    )
    category = models.CharField(max_length=40, choices=CATEGORY, default="other")
    name = models.CharField(max_length=200)
    description = models.TextField(blank=True, default="")
    supplier = models.CharField(max_length=120, blank=True, default="")
    product_code = models.CharField(max_length=80, blank=True, default="")
    colour = models.CharField(max_length=80, blank=True, default="")
    finish = models.CharField(max_length=80, blank=True, default="")
    # Primary / legacy single image (kept for backwards compatibility)
    image = models.ImageField(upload_to="selections/%Y/%m/", blank=True, null=True)
    image_url = models.URLField(blank=True, default="", help_text="External image URL if no upload")
    unit_price = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True, default=None
    )
    # Price snapshot from resolve_selection (server-authoritative; never trust client)
    price_state = models.CharField(
        max_length=20, blank=True, default="",
        help_text="included | upgrade | unavailable at time of write",
    )
    price_source = models.CharField(
        max_length=40, blank=True, default="",
        help_text="exception | package_availability | none",
    )
    price_rule_id = models.PositiveIntegerField(
        null=True, blank=True,
        help_text="PackageAvailability.id or ProjectContractException.id",
    )
    contract_version = models.PositiveIntegerField(null=True, blank=True)
    package_code = models.CharField(max_length=40, blank=True, default="")
    unit_price_ex_gst = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True, default=None
    )
    unit_gst = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True, default=None
    )
    catalog_variant = models.ForeignKey(
        "CatalogProductVariant",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="selection_items",
    )
    colour_finish = models.ForeignKey(
        "ColourFinish",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="selection_items",
    )
    is_custom_item = models.BooleanField(
        default=False,
        help_text="True for free-text (non-catalogue) lines; quote required, not auto-charged",
    )
    quantity = models.DecimalField(max_digits=10, decimal_places=2, default=1)
    unit = models.CharField(
        max_length=20, blank=True, default="ea",
        help_text="Unit of measure: ea, m2, lm, etc."
    )
    line_notes = models.TextField(blank=True, default="")
    catalog_product = models.ForeignKey(
        "CatalogProduct", null=True, blank=True,
        on_delete=models.SET_NULL, related_name="selections"
    )
    is_approved = models.BooleanField(default=False)
    approved_at = models.DateTimeField(null=True, blank=True)
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    # §10.2 Independent selection lifecycle (line-level snapshot of phase run)
    SELECTION_STATUS = [
        ("draft", "Draft"),
        ("submitted", "Submitted"),
        ("changes_required", "Changes Required"),
        ("awaiting_signature", "Awaiting Signature"),
        ("approved", "Approved"),
        ("invoiced", "Invoiced"),
        ("awaiting_payment", "Awaiting Payment"),
        ("partially_paid", "Partially Paid"),
        ("paid", "Paid"),
        ("ready_to_order", "Ready to Order"),
        ("ordered", "Ordered"),
        ("delivered", "Delivered"),
        ("installed", "Installed"),
        ("completed", "Completed"),
        ("cancelled", "Cancelled"),
    ]
    PROCUREMENT_STATUS = [
        ("not_required", "Not required"),
        ("ready_to_order", "Ready to Order"),
        ("ordered", "Ordered"),
        ("delivered", "Delivered"),
        ("installed", "Installed"),
        ("completed", "Completed"),
    ]
    selection_status = models.CharField(
        max_length=30, choices=SELECTION_STATUS, default="draft", db_index=True,
        help_text="Independent of invoice/payment/procurement statuses",
    )
    procurement_status = models.CharField(
        max_length=30, choices=PROCUREMENT_STATUS, default="not_required", db_index=True,
    )
    cancel_reason = models.CharField(max_length=255, blank=True, default="")
    location = models.CharField(max_length=120, blank=True, default="")
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["phase", "category", "sort_order", "name"]
        indexes = [
            models.Index(fields=["project", "phase"]),
            models.Index(fields=["phase", "is_approved"]),
            models.Index(fields=["project", "selection_status"]),
        ]

    def __str__(self):
        return f"{self.category_label}: {self.name}"

    @property
    def category_label(self) -> str:
        if self.selection_category_id:
            return self.selection_category.label
        return dict(self.CATEGORY).get(self.category, self.category)

    def resolve_phase(self) -> str:
        """Compute canonical phase from FKs / legacy category key."""
        from apps.projects.phase_utils import normalize_phase

        if self.phase and self.phase in SelectionPhase.values:
            return self.phase
        if self.selection_category_id and self.selection_category.phase:
            return normalize_phase(self.selection_category.phase) or "internal"
        if self.subcategory_id and self.subcategory.phase:
            return normalize_phase(self.subcategory.phase) or "internal"
        if self.catalog_product_id and getattr(self.catalog_product, "phase", None):
            return normalize_phase(self.catalog_product.phase) or "internal"
        cat = (self.category or "").lower()
        if cat in ("sof", "sof_external"):
            return "sof"
        if cat in ("windows", "window", "window_selection"):
            return "windows"
        return "internal"

    def save(self, *args, **kwargs):
        resolved = self.resolve_phase()
        if resolved:
            self.phase = resolved
        super().save(*args, **kwargs)

    @property
    def display_image_url(self) -> str:
        """Own photo, else the chosen photo URL, else the catalogue photo for this colour."""
        own = list(self.images.all())  # honours prefetch_related
        first = min(own, key=lambda im: (im.sort_order, im.id)) if own else None
        if first:
            return first.display_url
        if self.image:
            try:
                return self.image.url
            except Exception:
                pass
        if self.image_url:
            return self.image_url
        if not self.catalog_product_id:
            return ""
        colour = (self.colour or "").strip().lower()
        for im in self.catalog_product.gallery_images.all():
            if colour and (im.colour_label or "").strip().lower() == colour:
                return im.display_url
        return self.catalog_product.display_image_url

    @property
    def line_total(self):
        if self.unit_price is None:
            return None
        return self.unit_price * self.quantity



class SelectionPhaseRun(models.Model):
    """Phase-level selection lifecycle (§10.1–10.3). Independent of invoice/payment/procurement.

    Flow: colour confirm → products → draft → submit → office review → client signature
    → approved → (upgrade invoice/payment if needed) → procurement → completed.
    Fully included phases skip invoice and payment.
    """
    STATUS = [
        ("draft", "Draft"),
        ("submitted", "Submitted"),
        ("changes_required", "Changes Required"),
        ("awaiting_signature", "Awaiting Signature"),
        ("approved", "Approved"),
        ("invoiced", "Invoiced"),
        ("awaiting_payment", "Awaiting Payment"),
        ("partially_paid", "Partially Paid"),
        ("paid", "Paid"),
        ("ready_to_order", "Ready to Order"),
        ("ordered", "Ordered"),
        ("delivered", "Delivered"),
        ("installed", "Installed"),
        ("completed", "Completed"),
        ("cancelled", "Cancelled"),
    ]
    project = models.ForeignKey(
        ReyproProject, on_delete=models.CASCADE, related_name="selection_phase_runs"
    )
    phase = models.CharField(max_length=20, db_index=True)
    status = models.CharField(max_length=30, choices=STATUS, default="draft", db_index=True)
    has_upgrades = models.BooleanField(default=False)
    skip_invoice = models.BooleanField(
        default=False,
        help_text="True when all lines are included — no variation invoice or payment",
    )
    office_notes = models.TextField(blank=True, default="")
    client_signed_name = models.CharField(max_length=120, blank=True, default="")
    client_signed_at = models.DateTimeField(null=True, blank=True)
    cancel_reason = models.CharField(max_length=255, blank=True, default="")
    invoice = models.ForeignKey(
        "ProjectInvoice", null=True, blank=True, on_delete=models.SET_NULL,
        related_name="selection_phase_runs",
    )
    updated_at = models.DateTimeField(auto_now=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = [("project", "phase")]
        ordering = ["project", "phase"]

    def __str__(self):
        return f"{self.project_id}:{self.phase}={self.status}"


class SelectionImage(models.Model):
    """
    Multiple photos per selection — typically one per colour / finish variant.
    Example: same tile product with 'White', 'Grey', 'Black' swatches.
    """

    selection = models.ForeignKey(
        SelectionCategoryItem,
        on_delete=models.CASCADE,
        related_name="images",
    )
    image = models.ImageField(upload_to="selections/%Y/%m/", blank=True, null=True)
    image_url = models.URLField(blank=True, default="")
    colour_label = models.CharField(
        max_length=80,
        blank=True,
        default="",
        help_text="e.g. White Oak, Matte Black",
    )
    is_primary = models.BooleanField(default=False)
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["sort_order", "id"]
        verbose_name = "Selection Image"
        verbose_name_plural = "Selection Images"

    def __str__(self):
        label = self.colour_label or f"Image {self.pk}"
        return f"{self.selection_id}: {label}"

    @property
    def display_url(self) -> str:
        if self.image:
            try:
                return self.image.url
            except Exception:
                pass
        return self.image_url or ""


class VariationOrder(models.Model):
    """Post-lock change order requiring client sign-off."""

    STATUS = [
        ("DRAFT", "Draft"),
        ("SENT_TO_CLIENT", "Sent to Client"),
        ("APPROVED", "Approved"),
        ("REJECTED", "Rejected"),
        ("CANCELLED", "Cancelled"),
    ]

    project = models.ForeignKey(
        ReyproProject,
        on_delete=models.CASCADE,
        related_name="variations",
    )
    related_stage = models.ForeignKey(
        ApprovalStage,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="variations",
    )
    title = models.CharField(max_length=255)
    description = models.TextField()
    cost_delta = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    days_delay = models.IntegerField(default=0)
    status = models.CharField(max_length=20, choices=STATUS, default="DRAFT")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="created_variations",
    )
    signed_at = models.DateTimeField(null=True, blank=True)
    client_signature_name = models.CharField(max_length=120, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"VO-{self.id}: {self.title} ({self.status})"


class ProjectDocument(models.Model):
    """Uploadable project documents — contracts, plans, approvals, photos, etc."""

    CATEGORY = [
        ("contract", "Contract"),
        ("plan", "Plans / Drawings"),
        ("sof", "SOF"),
        ("selection", "Selections"),
        ("approval", "Council / Authority Approval"),
        ("variation", "Variation"),
        ("inspection", "Inspection Report"),
        ("photo", "Site Photo"),
        ("invoice", "Invoice / Claim"),
        ("other", "Other"),
    ]

    project = models.ForeignKey(
        ReyproProject,
        on_delete=models.CASCADE,
        related_name="documents",
    )
    title = models.CharField(max_length=255)
    category = models.CharField(max_length=30, choices=CATEGORY, default="other")
    stage_key = models.CharField(
        max_length=40,
        blank=True,
        default="",
        db_index=True,
        help_text="Project phase this document is attached to (one of the 12 stages). "
        "It also appears in every later phase once this phase is approved.",
    )
    phase = models.CharField(
        max_length=20,
        blank=True,
        default="",
        db_index=True,
        help_text="Mirror of stage_key for the selection phases: sof | internal | windows.",
    )
    description = models.TextField(blank=True, default="")
    file = models.FileField(upload_to="project_docs/%Y/%m/", blank=True, null=True)
    file_url = models.URLField(max_length=500, blank=True, default="")
    file_name = models.CharField(max_length=255, blank=True, default="")
    file_size = models.PositiveIntegerField(default=0, help_text="Bytes")
    mime_type = models.CharField(max_length=120, blank=True, default="")
    is_client_visible = models.BooleanField(
        default=True,
        help_text="If false, only staff/supervisors can see this document",
    )
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="uploaded_documents",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "Project Document"
        verbose_name_plural = "Project Documents"

    def __str__(self):
        return f"{self.title} ({self.project_id})"

    @property
    def download_url(self) -> str:
        if self.file:
            return self.file.url
        return self.file_url or ""


class StageUpdate(models.Model):
    """
    Staff-authored progress notes / details for a specific pipeline stage.
    Each update can be independently marked visible to the client.
    """

    project = models.ForeignKey(
        ReyproProject,
        on_delete=models.CASCADE,
        related_name="stage_updates",
    )
    stage_key = models.CharField(
        max_length=40,
        choices=ProjectStage.choices,
        db_index=True,
    )
    title = models.CharField(max_length=255, blank=True, default="")
    body = models.TextField()
    is_client_visible = models.BooleanField(
        default=False,
        help_text="When true, this update appears on the client stage view",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="stage_updates",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "Stage Update"
        verbose_name_plural = "Stage Updates"
        indexes = [
            models.Index(fields=["project", "stage_key", "is_client_visible"]),
        ]

    def __str__(self):
        visible = "visible" if self.is_client_visible else "internal"
        return f"{self.project_id} · {self.stage_key} · {visible} · {self.title or self.body[:40]}"
class CatalogProduct(models.Model):
    """
    Master product catalogue. Products are added to a project selection cart.
    Phase is required and canonical: sof | internal | windows.
    """

    brand = models.ForeignKey(
        "brands.CompanyBrand",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="catalog_products",
        help_text="Null = available to all brands",
    )
    selection_category = models.ForeignKey(
        SelectionCategory,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="catalog_products",
    )
    subcategory = models.ForeignKey(
        SelectionCategory,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="catalog_products_sub",
        help_text="Optional subcategory under selection_category",
    )
    phase = models.CharField(
        max_length=30, choices=SelectionPhase.choices, db_index=True,
        help_text="Required: sof | internal | windows",
    )
    name = models.CharField(max_length=255)
    sku = models.CharField(max_length=80, blank=True, default="")
    description = models.TextField(blank=True, default="")
    supplier = models.CharField(max_length=120, blank=True, default="")
    unit_price = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    unit = models.CharField(max_length=20, blank=True, default="ea")
    image = models.ImageField(upload_to="catalog/%Y/%m/", blank=True, null=True)
    image_url = models.URLField(max_length=500, blank=True, default="")
    colour_options = models.JSONField(default=list, blank=True)
    package_tier = models.CharField(
        max_length=20,
        blank=True,
        default="",
        help_text="essential | luxury | premium or blank",
    )
    is_upgrade = models.BooleanField(default=False)
    projects = models.ManyToManyField(
        "projects.ReyproProject",
        blank=True,
        related_name="scoped_catalog_products",
        help_text="Leave empty = available to every project of the brand. "
        "Pick projects to offer this product ONLY to them.",
    )
    is_active = models.BooleanField(default=True)
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["sort_order", "name"]
        verbose_name = "Catalog Product"
        verbose_name_plural = "Catalog Products"

    def __str__(self):
        return f"{self.name} ({self.sku or 'no-sku'})"

    def save(self, *args, **kwargs):
        from apps.projects.phase_utils import normalize_phase
        # Prefer explicit phase; otherwise inherit from subcategory / category
        if self.phase:
            canon = normalize_phase(self.phase)
            if canon:
                self.phase = canon
        elif self.subcategory_id and self.subcategory.phase:
            self.phase = normalize_phase(self.subcategory.phase) or "internal"
        elif self.selection_category_id and self.selection_category.phase:
            self.phase = normalize_phase(self.selection_category.phase) or "internal"
        super().save(*args, **kwargs)

    @property
    def display_image_url(self) -> str:
        # Python-side min() so prefetch_related("gallery_images") avoids a query per product
        imgs = list(self.gallery_images.all())
        first = min(imgs, key=lambda im: (im.sort_order, im.id)) if imgs else None
        if first:
            return first.display_url
        if self.image:
            try:
                return self.image.url
            except Exception:
                pass
        return self.image_url or ""


class CatalogProductImage(models.Model):
    """
    Multi-image gallery for a catalogue product.
    Optionally tied to a colour/finish so the UI can swap the hero image when a colour is clicked.
    """

    product = models.ForeignKey(
        CatalogProduct,
        on_delete=models.CASCADE,
        related_name="gallery_images",
    )
    image = models.ImageField(upload_to="catalog/%Y/%m/", blank=True, null=True)
    image_url = models.URLField(max_length=500, blank=True, default="")
    colour_label = models.CharField(
        max_length=80,
        blank=True,
        default="",
        help_text="e.g. White Oak, Matte Black — used to swap image on colour click",
    )
    colour_finish = models.ForeignKey(
        "ColourFinish",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="product_images",
        help_text="The real catalogue colour/finish this photo shows. Used first when swapping photos on colour click.",
    )
    is_primary = models.BooleanField(default=False)
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["sort_order", "id"]
        verbose_name = "Catalog Product Image"
        verbose_name_plural = "Catalog Product Images"

    def __str__(self):
        label = self.colour_label or f"Image {self.pk}"
        return f"{self.product_id}: {label}"

    @property
    def display_url(self) -> str:
        if self.image:
            try:
                return self.image.url
            except Exception:
                pass
        return self.image_url or ""


# Monkey-patch / extend existing models via migration-friendly additions.
# (In a clean install these fields live on the model definitions above.)
# For SelectionCategory we add phase via a new migration; for items we add pricing.


class StageMessage(models.Model):
    """Thread message on an approval stage (request changes, reopen, approve, comment)."""

    KIND = [
        ("request_changes", "Request changes"),
        ("reopen", "Reopen"),
        ("reject", "Reject"),
        ("approve", "Approve"),
        ("comment", "Comment"),
        ("resubmit", "Resubmit"),
    ]

    stage = models.ForeignKey(
        ApprovalStage, on_delete=models.CASCADE, related_name="messages"
    )
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="stage_messages",
    )
    role = models.CharField(max_length=30, blank=True, default="")
    body = models.TextField()
    kind = models.CharField(max_length=30, choices=KIND, default="comment")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at"]

    def __str__(self):
        return f"{self.kind} on stage {self.stage_id}"


class Notification(models.Model):
    """In-app notification for client or staff."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notifications"
    )
    project = models.ForeignKey(
        ReyproProject, null=True, blank=True, on_delete=models.CASCADE, related_name="notifications"
    )
    title = models.CharField(max_length=200)
    body = models.TextField(blank=True, default="")
    kind = models.CharField(max_length=40, blank=True, default="info")
    link = models.CharField(max_length=300, blank=True, default="")
    is_read = models.BooleanField(default=False, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return self.title


class SitConfirmation(models.Model):
    """Client confirmation of consolidated selections at SIT."""

    project = models.OneToOneField(
        ReyproProject, on_delete=models.CASCADE, related_name="sit_confirmation"
    )
    confirmed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+"
    )
    confirmed_at = models.DateTimeField(null=True, blank=True)
    snapshot_hash = models.CharField(max_length=64, blank=True, default="")
    is_valid = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"SIT confirm project={self.project_id} valid={self.is_valid}"

# ─────────────────────────────────────────────────────────────────────────────
# Inclusion packages, colour groups, finishes, variants, project colour choices
# Implements ReyCorp Selection Studio §3–4 pricing rules.
# ─────────────────────────────────────────────────────────────────────────────

class PackageTier(models.TextChoices):
    ESSENTIAL = "essential", "Essential"
    LUXURY = "luxury", "Luxury"
    PREMIUM = "premium", "Premium"


class Availability(models.TextChoices):
    INCLUDED = "included", "Included"
    UPGRADE = "upgrade", "Upgrade"
    UNAVAILABLE = "unavailable", "Unavailable"


class ColourGroup(models.Model):
    """
    Configurable product group that shares one colour finish and one lump-sum charge.
    e.g. Tapware, Bathroom accessories, Door hardware (§4.9).
    """

    brand = models.ForeignKey(
        "brands.CompanyBrand",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="colour_groups",
        help_text="Null = global group",
    )
    key = models.SlugField(max_length=40)
    name = models.CharField(max_length=120)
    description = models.TextField(blank=True, default="")
    # Categories this group applies to (tapware across bathroom/kitchen/etc.)
    categories = models.ManyToManyField(
        SelectionCategory,
        blank=True,
        related_name="colour_groups",
        help_text="Selection categories that enforce this group's colour",
    )
    mandatory_consistency = models.BooleanField(
        default=True,
        help_text="If true, client cannot mix finishes within this group",
    )
    allow_mixing = models.BooleanField(
        default=False,
        help_text="Office may allow exceptions when True",
    )
    # Groups that share one lump-sum charge (linked finishes)
    linked_groups = models.ManyToManyField(
        "self",
        blank=True,
        symmetrical=True,
        help_text="Related groups that share one colour charge",
    )
    is_active = models.BooleanField(default=True)
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["sort_order", "name"]
        unique_together = [("brand", "key")]
        verbose_name = "Colour Group"
        verbose_name_plural = "Colour Groups"

    def __str__(self):
        return self.name


class ColourFinish(models.Model):
    """
    A finish within a colour group with independent package lump-sum pricing (§4.1, §4.6).
    One-time charge per project colour group — never per product.
    """

    group = models.ForeignKey(
        ColourGroup,
        on_delete=models.CASCADE,
        related_name="finishes",
    )
    name = models.CharField(max_length=80)
    slug = models.SlugField(max_length=80)
    swatch = models.CharField(max_length=20, blank=True, default="", help_text="Hex colour e.g. #C9A227")
    # Per-package availability + lump-sum (GST-inclusive retail upgrade)
    essential_availability = models.CharField(
        max_length=20, choices=Availability.choices, default=Availability.UPGRADE
    )
    essential_lump_sum = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    luxury_availability = models.CharField(
        max_length=20, choices=Availability.choices, default=Availability.UPGRADE
    )
    luxury_lump_sum = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    premium_availability = models.CharField(
        max_length=20, choices=Availability.choices, default=Availability.INCLUDED
    )
    premium_lump_sum = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    is_active = models.BooleanField(default=True)
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["sort_order", "name"]
        unique_together = [("group", "slug")]
        verbose_name = "Colour Finish"
        verbose_name_plural = "Colour Finishes"

    def __str__(self):
        return f"{self.group.name}: {self.name}"

    def availability_for(self, package: str) -> str:
        pkg = (package or "luxury").lower()
        return {
            "essential": self.essential_availability,
            "luxury": self.luxury_availability,
            "premium": self.premium_availability,
        }.get(pkg, self.luxury_availability)

    def lump_sum_for(self, package: str):
        from decimal import Decimal
        pkg = (package or "luxury").lower()
        avail = self.availability_for(pkg)
        if avail == Availability.INCLUDED:
            return Decimal("0")
        if avail == Availability.UNAVAILABLE:
            return None  # cannot select
        val = {
            "essential": self.essential_lump_sum,
            "luxury": self.luxury_lump_sum,
            "premium": self.premium_lump_sum,
        }.get(pkg, self.luxury_lump_sum)
        return val or Decimal("0")


class CatalogProductVariant(models.Model):
    """
    Colour-specific SKU under a catalog product (§4.7).
    Model-upgrade prices exclude the colour lump-sum.
    """

    product = models.ForeignKey(
        CatalogProduct,
        on_delete=models.CASCADE,
        related_name="variants",
    )
    colour_finish = models.ForeignKey(
        ColourFinish,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="variants",
    )
    colour_label = models.CharField(
        max_length=80, blank=True, default="",
        help_text="Fallback label when not linked to ColourFinish",
    )
    sku = models.CharField(max_length=80, blank=True, default="")
    supplier_cost = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    # Model upgrade only (package-specific), GST-inclusive
    essential_upgrade = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    essential_availability = models.CharField(
        max_length=20, choices=Availability.choices, default=Availability.INCLUDED
    )
    luxury_upgrade = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    luxury_availability = models.CharField(
        max_length=20, choices=Availability.choices, default=Availability.INCLUDED
    )
    premium_upgrade = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    premium_availability = models.CharField(
        max_length=20, choices=Availability.choices, default=Availability.INCLUDED
    )
    stock_status = models.CharField(max_length=40, blank=True, default="in_stock")
    is_active = models.BooleanField(default=True)
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["sort_order", "sku", "id"]
        verbose_name = "Product Variant"
        verbose_name_plural = "Product Variants"

    def __str__(self):
        colour = self.colour_finish.name if self.colour_finish_id else (self.colour_label or "—")
        return f"{self.product.name} / {colour}"

    def availability_for(self, package: str) -> str:
        pkg = (package or "luxury").lower()
        return {
            "essential": self.essential_availability,
            "luxury": self.luxury_availability,
            "premium": self.premium_availability,
        }.get(pkg, self.luxury_availability)

    def model_upgrade_for(self, package: str):
        from decimal import Decimal
        pkg = (package or "luxury").lower()
        avail = self.availability_for(pkg)
        if avail == Availability.INCLUDED:
            return Decimal("0")
        if avail == Availability.UNAVAILABLE:
            return None
        val = {
            "essential": self.essential_upgrade,
            "luxury": self.luxury_upgrade,
            "premium": self.premium_upgrade,
        }.get(pkg, self.luxury_upgrade)
        return val or Decimal("0")


class ProjectColourSelection(models.Model):
    """
    Confirmed colour choice for a project + colour group (§4.2–4.3).
    Locked after stage approval; changing later requires formal variation.
    """

    project = models.ForeignKey(
        ReyproProject,
        on_delete=models.CASCADE,
        related_name="colour_selections",
    )
    colour_group = models.ForeignKey(
        ColourGroup,
        on_delete=models.PROTECT,
        related_name="project_selections",
    )
    colour_finish = models.ForeignKey(
        ColourFinish,
        on_delete=models.PROTECT,
        related_name="project_selections",
    )
    package_tier = models.CharField(max_length=20, choices=PackageTier.choices)
    # Snapshot of the lump-sum at confirmation time (locked price)
    lump_sum_charged = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    acknowledged_at = models.DateTimeField(null=True, blank=True)
    is_locked = models.BooleanField(
        default=False,
        help_text="True after selection stage approved — changes need formal variation",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = [("project", "colour_group")]
        verbose_name = "Project Colour Selection"
        verbose_name_plural = "Project Colour Selections"

    def __str__(self):
        return f"{self.project_id} · {self.colour_group.key} · {self.colour_finish.name}"


# ─────────────────────────────────────────────────────────────────────────────
# Invoices — colour + model lines from variation_breakdown (PDF §10)
# Status: draft → pending (issued) → partially_paid → paid | void
# ─────────────────────────────────────────────────────────────────────────────

class ProjectInvoice(models.Model):
    STATUS = [
        ("draft", "Draft"),
        ("pending", "Pending payment"),
        ("partially_paid", "Partially paid"),
        ("paid", "Paid"),
        ("void", "Void"),
    ]

    project = models.ForeignKey(
        ReyproProject, on_delete=models.CASCADE, related_name="invoices"
    )
    invoice_number = models.CharField(max_length=40, unique=True)
    status = models.CharField(max_length=20, choices=STATUS, default="pending", db_index=True)
    package_tier = models.CharField(max_length=20, blank=True, default="")
    related_stage_key = models.CharField(max_length=40, blank=True, default="")
    issue_date = models.DateField(null=True, blank=True)
    due_date = models.DateField(null=True, blank=True)
    subtotal_excl_gst = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    gst = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    total_incl_gst = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    amount_paid = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    colour_upgrades_total = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    model_upgrades_total = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    notes = models.TextField(blank=True, default="")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True,
        on_delete=models.SET_NULL, related_name="+",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "Project Invoice"
        verbose_name_plural = "Project Invoices"

    def __str__(self):
        return f"{self.invoice_number} ({self.status})"

    @property
    def balance_due(self):
        from decimal import Decimal
        return max(Decimal("0"), (self.total_incl_gst or 0) - (self.amount_paid or 0))

    def refresh_status(self):
        from decimal import Decimal
        paid = self.amount_paid or Decimal("0")
        total = self.total_incl_gst or Decimal("0")
        if self.status == "void":
            return
        if total <= 0 or paid >= total:
            self.status = "paid"
        elif paid > 0:
            self.status = "partially_paid"
        else:
            self.status = "pending"


class ProjectInvoiceLine(models.Model):
    LINE_TYPE = [
        ("colour", "Colour lump sum"),
        ("model", "Model upgrade"),
        ("other", "Other"),
    ]

    invoice = models.ForeignKey(
        ProjectInvoice, on_delete=models.CASCADE, related_name="lines"
    )
    # The selection line billed here, so a later invoice never charges it twice
    item_id = models.PositiveIntegerField(null=True, blank=True)
    line_type = models.CharField(max_length=20, choices=LINE_TYPE, default="model")
    description = models.CharField(max_length=255)
    location = models.CharField(max_length=120, blank=True, default="")
    quantity = models.DecimalField(max_digits=10, decimal_places=2, default=1)
    unit_price = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    total_incl_gst = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    sort_order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["sort_order", "id"]

    def __str__(self):
        return self.description


class ProjectInvoicePayment(models.Model):
    """One received payment against an invoice. Never edited; mistakes are reversed with a negative entry."""
    METHODS = [
        ("bank_transfer", "Bank transfer"),
        ("card", "Card"),
        ("cash", "Cash"),
        ("cheque", "Cheque"),
        ("xero", "Xero sync"),
        ("adjustment", "Adjustment / reversal"),
        ("other", "Other"),
    ]

    invoice = models.ForeignKey(ProjectInvoice, on_delete=models.CASCADE, related_name="payments")
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    method = models.CharField(max_length=20, choices=METHODS, default="bank_transfer")
    reference = models.CharField(max_length=120, blank=True, default="")
    note = models.TextField(blank=True, default="")
    paid_on = models.DateField()
    recorded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True,
        on_delete=models.SET_NULL, related_name="+",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-paid_on", "-id"]

    def __str__(self):
        return f"{self.invoice.invoice_number}: {self.amount}"

# =============================================================================
# M1+ FOUNDATION: packages, contracts, system settings, workflow (schema only)
# No seeded rows. All content is portal-created.
# =============================================================================

class SystemSetting(models.Model):
    """Singleton-style key/value for GST rate, currency, company defaults.
    Missing keys => feature stays disabled (fail closed).
    """
    key = models.CharField(max_length=64, unique=True, db_index=True)
    value = models.TextField(blank=True, default="")
    value_type = models.CharField(
        max_length=20,
        choices=[
            ("string", "String"),
            ("decimal", "Decimal"),
            ("bool", "Boolean"),
            ("json", "JSON"),
        ],
        default="string",
    )
    description = models.CharField(max_length=255, blank=True, default="")
    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL
    )

    class Meta:
        ordering = ["key"]

    def __str__(self):
        return f"{self.key}={self.value}"

    @classmethod
    def get(cls, key: str, default=None):
        row = cls.objects.filter(key=key).first()
        if row is None:
            return default
        if row.value_type == "decimal":
            from decimal import Decimal, InvalidOperation
            try:
                return Decimal(row.value)
            except (InvalidOperation, TypeError):
                return default
        if row.value_type == "bool":
            return row.value.lower() in ("1", "true", "yes")
        if row.value_type == "json":
            import json
            try:
                return json.loads(row.value)
            except Exception:
                return default
        return row.value

    @classmethod
    def set(cls, key: str, value, value_type="string", user=None, description=""):
        from decimal import Decimal
        import json
        if value_type == "decimal":
            stored = str(Decimal(str(value)))
        elif value_type == "bool":
            stored = "true" if value else "false"
        elif value_type == "json":
            stored = json.dumps(value)
        else:
            stored = str(value if value is not None else "")
        obj, _ = cls.objects.update_or_create(
            key=key,
            defaults={
                "value": stored,
                "value_type": value_type,
                "description": description or "",
                "updated_by": user,
            },
        )
        return obj


class InclusionPackage(models.Model):
    """Admin-created inclusion package. Theme colour for UI chrome only.
    Never seeded — created in portal.
    """
    code = models.SlugField(max_length=40, unique=True)
    name = models.CharField(max_length=120)
    description = models.TextField(blank=True, default="")
    theme_color = models.CharField(
        max_length=7, default="#6B7280",
        help_text="Hex for banners/chips only; distinct from availability badges",
    )
    sort_order = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["sort_order", "name"]

    def __str__(self):
        return self.name


class ProjectContract(models.Model):
    """Contract owns the inclusion package. Exactly one ACTIVE per project.
    Marketplace is locked without an active contract.
    """
    STATUS = [
        ("draft", "Draft"),
        ("pending_signature", "Pending signature"),
        ("active", "Active"),
        ("superseded", "Superseded"),
        ("cancelled", "Cancelled"),
    ]

    project = models.ForeignKey(
        ReyproProject, on_delete=models.CASCADE, related_name="contracts"
    )
    version = models.PositiveIntegerField(default=1)
    status = models.CharField(max_length=20, choices=STATUS, default="draft", db_index=True)
    inclusion_package = models.ForeignKey(
        InclusionPackage, on_delete=models.PROTECT, related_name="contracts"
    )
    contract_ref = models.CharField(max_length=80, blank=True, default="")
    contract_date = models.DateField(null=True, blank=True)
    signed_at = models.DateTimeField(null=True, blank=True)
    signed_by_client = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True,
        on_delete=models.SET_NULL, related_name="client_signed_contracts",
    )
    signed_by_builder = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True,
        on_delete=models.SET_NULL, related_name="builder_signed_contracts",
    )
    base_contract_price = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True
    )
    gst_treatment = models.CharField(max_length=40, blank=True, default="inclusive")
    gst_rate_override = models.DecimalField(
        max_digits=6,
        decimal_places=4,
        null=True,
        blank=True,
        help_text="Optional project GST rate (e.g. 0.10). Null = use company SystemSetting gst_rate.",
    )

    notes = models.TextField(blank=True, default="")
    notes = models.TextField(blank=True, default="")
    effective_from = models.DateField(null=True, blank=True)
    effective_to = models.DateField(null=True, blank=True)
    source_migrated = models.BooleanField(
        default=False, help_text="Created by Legacy Data Assistant — verify"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True,
        on_delete=models.SET_NULL, related_name="created_contracts",
    )

    class Meta:
        ordering = ["-version"]
        unique_together = [("project", "version")]
        constraints = [
            models.UniqueConstraint(
                fields=["project"],
                condition=models.Q(status="active"),
                name="one_active_contract_per_project",
            )
        ]

    def __str__(self):
        return f"{self.project_id} v{self.version} ({self.status})"

    def activate(self, actor=None):
        """Activate this contract; supersede any previous active; mirror package.
        Also attaches the brand/default workflow template when the project has none.
        """
        from django.db import transaction
        with transaction.atomic():
            ProjectContract.objects.filter(
                project=self.project, status="active"
            ).exclude(pk=self.pk).update(status="superseded")
            self.status = "active"
            if not self.signed_at:
                self.signed_at = timezone.now()
            self.save(update_fields=["status", "signed_at", "updated_at"])
            # Mirror onto project for compatibility
            pkg = self.inclusion_package
            self.project.inclusion_package = pkg.code
            self.project.save(update_fields=["inclusion_package", "updated_at"])
            # Ensure journey workflow exists (Onboarding → Handover + sub-phases)
            try:
                from apps.projects.workflow_engine import (
                    resolve_template_for_project, apply_template,
                )
                if not hasattr(self.project, "workflow") or self.project.workflow is None:
                    tpl = resolve_template_for_project(self.project)
                    if tpl:
                        apply_template(self.project, tpl, actor=actor)
            except Exception:
                try:
                    self.project.workflow
                except Exception:
                    pass
                else:
                    pass


class ProjectContractException(models.Model):
    """Per-contract override of package availability/price for a target."""
    OVERRIDE = [
        ("included", "Included"),
        ("upgrade", "Upgrade at custom price"),
        ("unavailable", "Unavailable"),
    ]
    TARGET_TYPE = [
        ("product", "Product"),
        ("variant", "Variant"),
        ("colour", "Colour"),
        ("colour_group", "Colour group"),
        ("category", "Category"),
    ]

    contract = models.ForeignKey(
        ProjectContract, on_delete=models.CASCADE, related_name="exceptions"
    )
    target_type = models.CharField(max_length=20, choices=TARGET_TYPE)
    target_id = models.PositiveIntegerField()
    override = models.CharField(max_length=20, choices=OVERRIDE)
    custom_price_inc_gst = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True
    )
    reason = models.CharField(max_length=255, blank=True, default="")
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL
    )
    effective_from = models.DateField(null=True, blank=True)
    effective_to = models.DateField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(fields=["contract", "target_type", "target_id"]),
        ]


class PackageAvailability(models.Model):
    """Independent per-package availability + price for product/variant/colour.
    Missing row = UNAVAILABLE. Never derive one package from another.
    """
    STATE = [
        ("included", "Included"),
        ("upgrade", "Upgrade"),
        ("unavailable", "Unavailable"),
    ]
    TARGET_TYPE = [
        ("product", "Product"),
        ("variant", "Variant"),
        ("colour", "Colour"),
    ]

    package = models.ForeignKey(
        InclusionPackage, on_delete=models.CASCADE, related_name="availability_rows"
    )
    target_type = models.CharField(max_length=20, choices=TARGET_TYPE)
    target_id = models.PositiveIntegerField()
    state = models.CharField(max_length=20, choices=STATE, default="unavailable")
    upgrade_price_inc_gst = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True,
        help_text="Colour rows: lump sum. Variant rows: model upgrade EXCLUDING colour lump sum.",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = [("package", "target_type", "target_id")]
        indexes = [
            models.Index(fields=["package", "target_type", "target_id"]),
            models.Index(fields=["target_type", "target_id"]),
        ]

    def __str__(self):
        return f"{self.package.code}:{self.target_type}:{self.target_id}={self.state}"


class AuditLog(models.Model):
    """Immutable audit trail for price, package, contract, permission, workflow changes."""
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL
    )
    action = models.CharField(max_length=64, db_index=True)
    entity_type = models.CharField(max_length=64, db_index=True)
    entity_id = models.CharField(max_length=64, blank=True, default="")
    project = models.ForeignKey(
        ReyproProject, null=True, blank=True, on_delete=models.SET_NULL,
        related_name="change_audit_logs", related_query_name="change_audit_log",
    )
    before = models.JSONField(null=True, blank=True)
    after = models.JSONField(null=True, blank=True)
    reason = models.TextField(blank=True, default="")
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["entity_type", "entity_id"]),
        ]

    def __str__(self):
        return f"{self.action} {self.entity_type}:{self.entity_id}"


# ---- Workflow engine (M3 schema; no seeded templates) ----

class WorkflowTemplate(models.Model):
    STATUS = [
        ("draft", "Draft"),
        ("published", "Published"),
        ("archived", "Archived"),
    ]
    GATING = [
        ("sequential", "Sequential"),
        ("dependency_graph", "Dependency graph"),
        ("free", "Free"),
    ]
    PROGRESS = [
        ("weighted", "Weighted"),
        ("equal", "Equal"),
        ("manual_override", "Manual override"),
    ]

    name = models.CharField(max_length=120)
    description = models.TextField(blank=True, default="")
    brand = models.ForeignKey(
        "brands.CompanyBrand", null=True, blank=True, on_delete=models.SET_NULL,
        help_text="Null = global",
    )
    version = models.PositiveIntegerField(default=1)
    status = models.CharField(max_length=20, choices=STATUS, default="draft", db_index=True)
    is_default = models.BooleanField(default=False)
    gating_mode = models.CharField(max_length=20, choices=GATING, default="sequential")
    progress_mode = models.CharField(max_length=20, choices=PROGRESS, default="weighted")
    published_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]
        unique_together = [("name", "version")]

    def __str__(self):
        return f"{self.name} v{self.version} ({self.status})"


class PhaseDefinition(models.Model):
    KIND = [
        ("selection", "Selection"),
        ("document", "Document"),
        ("approval", "Approval"),
        ("milestone", "Milestone"),
        ("payment", "Payment"),
        ("inspection", "Inspection"),
        ("construction", "Construction"),
        ("custom", "Custom"),
    ]
    OWNER = [
        ("client", "Client"),
        ("supervisor", "Supervisor"),
        ("office", "Office"),
        ("system", "System"),
    ]
    COMPLETION = [
        ("manual", "Manual"),
        ("all_subphases", "All sub-phases"),
        ("approval", "Approval"),
        ("auto_when_condition", "Auto when condition"),
    ]

    template = models.ForeignKey(
        WorkflowTemplate, on_delete=models.CASCADE, related_name="phases"
    )
    key = models.SlugField(max_length=60)
    label = models.CharField(max_length=120)
    client_label = models.CharField(max_length=120, blank=True, default="")
    description = models.TextField(blank=True, default="")
    client_description = models.TextField(blank=True, default="")
    icon = models.CharField(max_length=40, blank=True, default="")
    accent = models.CharField(max_length=7, blank=True, default="")
    sort_order = models.PositiveIntegerField(default=0)
    kind = models.CharField(max_length=20, choices=KIND, default="custom")
    owner_role = models.CharField(max_length=20, choices=OWNER, default="office")
    show_to_client = models.BooleanField(default=True)
    show_in_my_build = models.BooleanField(default=True)
    show_in_my_progress = models.BooleanField(default=True)
    show_to_supervisor = models.BooleanField(default=True)
    count_in_client_progress = models.BooleanField(default=True)
    weight = models.DecimalField(max_digits=6, decimal_places=2, default=1)
    is_optional = models.BooleanField(default=False)
    planned_duration_days = models.PositiveIntegerField(null=True, blank=True)
    sla_days = models.PositiveIntegerField(null=True, blank=True)
    completion_mode = models.CharField(max_length=30, choices=COMPLETION, default="manual")
    requires_client_signoff = models.BooleanField(default=False)
    allow_client_comments = models.BooleanField(default=True)
    allow_reopen = models.BooleanField(default=True)
    # selection behaviour
    pricing_mode = models.CharField(
        max_length=20,
        choices=[("none", "None"), ("package_priced", "Package priced")],
        default="none",
        blank=True,
    )
    route_slug = models.SlugField(max_length=60, blank=True, default="")
    reopen_on_contract_change = models.BooleanField(default=False)

    class Meta:
        ordering = ["sort_order", "id"]
        unique_together = [("template", "key")]

    def __str__(self):
        return f"{self.template_id}:{self.key}"


class SubPhaseDefinition(models.Model):
    COMPLETES_VIA = [
        ("checklist_tick", "Checklist tick"),
        ("staff_update", "Staff update"),
        ("client_action", "Client action"),
        ("document_upload", "Document upload"),
        ("approval", "Approval"),
        ("auto", "Auto"),
    ]

    phase = models.ForeignKey(
        PhaseDefinition, on_delete=models.CASCADE, related_name="subphases"
    )
    key = models.SlugField(max_length=60)
    label = models.CharField(max_length=120)
    client_label = models.CharField(max_length=120, blank=True, default="")
    sort_order = models.PositiveIntegerField(default=0)
    completes_via = models.CharField(max_length=30, choices=COMPLETES_VIA, default="staff_update")
    weight = models.DecimalField(max_digits=6, decimal_places=2, default=1)
    is_optional = models.BooleanField(default=False)

    class Meta:
        ordering = ["sort_order", "id"]
        unique_together = [("phase", "key")]


class PhaseDependency(models.Model):
    MODE = [("all", "All"), ("any", "Any")]
    TYPE = [
        ("finish_to_start", "Finish to start"),
        ("start_to_start", "Start to start"),
    ]

    phase = models.ForeignKey(
        PhaseDefinition, on_delete=models.CASCADE, related_name="dependencies"
    )
    depends_on = models.ForeignKey(
        PhaseDefinition, on_delete=models.CASCADE, related_name="dependents"
    )
    mode = models.CharField(max_length=10, choices=MODE, default="all")
    dep_type = models.CharField(max_length=20, choices=TYPE, default="finish_to_start")

    class Meta:
        unique_together = [("phase", "depends_on")]


class ProjectWorkflow(models.Model):
    """Snapshot of a template applied to a project."""
    project = models.OneToOneField(
        ReyproProject, on_delete=models.CASCADE, related_name="workflow"
    )
    template = models.ForeignKey(
        WorkflowTemplate, on_delete=models.PROTECT, related_name="project_workflows"
    )
    template_version = models.PositiveIntegerField()
    gating_mode = models.CharField(max_length=20, default="sequential")
    progress_mode = models.CharField(max_length=20, default="weighted")
    applied_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"WF project={self.project_id} template={self.template_id}"


class ProjectPhase(models.Model):
    STATUS = [
        ("pending", "Pending"),
        ("in_progress", "In progress"),
        ("submitted", "Submitted"),
        ("under_review", "Under review"),
        ("approved", "Approved"),
        ("revision_requested", "Revision requested"),
        ("overridden", "Overridden"),
        ("completed", "Completed"),
        ("skipped", "Skipped"),
        ("blocked", "Blocked"),
    ]

    workflow = models.ForeignKey(
        ProjectWorkflow, on_delete=models.CASCADE, related_name="phases"
    )
    definition = models.ForeignKey(
        PhaseDefinition, null=True, blank=True, on_delete=models.SET_NULL
    )
    key = models.SlugField(max_length=60)
    label = models.CharField(max_length=120)
    client_label = models.CharField(max_length=120, blank=True, default="")
    sort_order = models.PositiveIntegerField(default=0)
    kind = models.CharField(max_length=20, default="custom")
    status = models.CharField(max_length=30, choices=STATUS, default="pending", db_index=True)
    is_locked = models.BooleanField(default=True)
    lock_override = models.BooleanField(default=False)
    weight = models.DecimalField(max_digits=6, decimal_places=2, default=1)
    count_in_client_progress = models.BooleanField(default=True)
    show_to_client = models.BooleanField(default=True)
    show_in_my_build = models.BooleanField(default=True)
    show_in_my_progress = models.BooleanField(default=True)
    pricing_mode = models.CharField(max_length=20, blank=True, default="none")
    route_slug = models.SlugField(max_length=60, blank=True, default="")
    is_ad_hoc = models.BooleanField(default=False)
    skipped_reason = models.CharField(max_length=255, blank=True, default="")
    planned_start = models.DateField(null=True, blank=True)
    planned_end = models.DateField(null=True, blank=True)
    actual_start = models.DateTimeField(null=True, blank=True)
    actual_end = models.DateTimeField(null=True, blank=True)
    notes = models.TextField(blank=True, default="")

    class Meta:
        ordering = ["sort_order", "id"]
        unique_together = [("workflow", "key")]

    def __str__(self):
        return f"{self.workflow_id}:{self.key}={self.status}"


class ProjectSubPhase(models.Model):
    phase = models.ForeignKey(
        ProjectPhase, on_delete=models.CASCADE, related_name="subphases"
    )
    key = models.SlugField(max_length=60)
    label = models.CharField(max_length=120)
    sort_order = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=30, default="pending")
    completes_via = models.CharField(max_length=30, default="staff_update")
    weight = models.DecimalField(max_digits=6, decimal_places=2, default=1)
    completed_at = models.DateTimeField(null=True, blank=True)
    completed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL
    )

    class Meta:
        ordering = ["sort_order", "id"]
        unique_together = [("phase", "key")]


class WorkflowEvent(models.Model):
    """Immutable event log for history, time-in-phase, bottlenecks."""
    project = models.ForeignKey(
        ReyproProject, on_delete=models.CASCADE, related_name="workflow_events"
    )
    phase = models.ForeignKey(
        ProjectPhase, null=True, blank=True, on_delete=models.SET_NULL
    )
    subphase = models.ForeignKey(
        ProjectSubPhase, null=True, blank=True, on_delete=models.SET_NULL
    )
    action = models.CharField(max_length=64)
    from_status = models.CharField(max_length=30, blank=True, default="")
    to_status = models.CharField(max_length=30, blank=True, default="")
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL
    )
    reason = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]


# ─────────────────────────────────────────────────────────────────────────────
# Client contributions — client-authored notes / photos / documents on any phase.
# They never advance workflow; staff can hide, archive, answer internally, or
# convert them into official project documents.
# ─────────────────────────────────────────────────────────────────────────────

class ClientContribution(models.Model):
    project = models.ForeignKey(
        ReyproProject, on_delete=models.CASCADE, related_name="client_contributions"
    )
    phase_key = models.CharField(max_length=40, db_index=True)  # one of ProjectStage
    title = models.CharField(max_length=255, blank=True, default="")
    body = models.TextField(blank=True, default="")
    room = models.CharField(max_length=120, blank=True, default="")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True,
        on_delete=models.SET_NULL, related_name="client_contributions",
    )
    # Staff moderation
    is_admin_hidden = models.BooleanField(default=False, help_text="Hidden from the client portal")
    is_archived = models.BooleanField(default=False, db_index=True, help_text="Soft-deleted")
    internal_note = models.TextField(blank=True, default="", help_text="Staff-only response")
    converted_at = models.DateTimeField(null=True, blank=True)
    converted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True,
        on_delete=models.SET_NULL, related_name="+",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["project", "phase_key"], name="projects_cc_proj_phase_idx")]

    def __str__(self):
        return f"{self.title or 'Contribution'} ({self.phase_key})"


class ClientContributionFile(models.Model):
    contribution = models.ForeignKey(
        ClientContribution, on_delete=models.CASCADE, related_name="files"
    )
    file = models.FileField(upload_to="client_contributions/%Y/%m/")
    file_type = models.CharField(max_length=20, default="other")  # image | pdf | other
    caption = models.CharField(max_length=255, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]


class ColourChange(models.Model):
    """A signed variation that changes an approved colour (requirements 4.8)."""

    project = models.ForeignKey(ReyproProject, on_delete=models.CASCADE, related_name="colour_changes")
    group = models.ForeignKey(ColourGroup, on_delete=models.PROTECT, related_name="+")
    old_finish = models.ForeignKey(ColourFinish, on_delete=models.PROTECT, related_name="+")
    new_finish = models.ForeignKey(ColourFinish, on_delete=models.PROTECT, related_name="+")
    status = models.CharField(max_length=12, default="pending", db_index=True)  # pending, applied, cancelled
    reason = models.TextField()
    amount = models.DecimalField(max_digits=12, decimal_places=2)  # negative means a credit
    quote = models.JSONField()  # exactly what the client is asked to sign
    invoice = models.ForeignKey(
        "ProjectInvoice", null=True, blank=True, on_delete=models.SET_NULL, related_name="colour_changes")
    signed_name = models.CharField(max_length=120, blank=True, default="")
    signed_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)


class SelectionUpgradeRequest(models.Model):
    """A client asking for something outside their package or chosen colour."""

    project = models.ForeignKey(ReyproProject, on_delete=models.CASCADE, related_name="upgrade_requests")
    product = models.ForeignKey("projects.CatalogProduct", on_delete=models.PROTECT, related_name="+")
    colour_finish = models.ForeignKey(ColourFinish, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    quantity = models.PositiveIntegerField(default=1)
    note = models.CharField(max_length=500, blank=True, default="")
    status = models.CharField(max_length=10, default="pending", db_index=True)  # pending | approved | declined
    price = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)  # each, incl. GST
    office_note = models.CharField(max_length=500, blank=True, default="")
    line = models.ForeignKey(SelectionCategoryItem, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]
