
from django.urls import path, include
from .contribution_views import OfficeContributionsView, OfficeContributionDetailView, OfficeContributionConvertView
from rest_framework.routers import DefaultRouter
from .office_views import (
    ReadinessView, SystemSettingView, InclusionPackageViewSet,
    ProjectContractViewSet, PackageAvailabilityViewSet,
    pricing_coverage, project_contract_status,
)
from .catalogue_views import (
    PriceMatrixView, MatrixImportView, PreviewAsPackageView, CostingPanelView,
    QuickProductView, CopyPackageView, ProductPackagesView, ProductInsightsView, BulkProjectExceptionView,
)
from .selection_lifecycle_views import SelectionLifecycleView
from .upgrade_requests import UpgradeDecisionView, UpgradeInboxView, UpgradeRequestView
from .invoice_admin import PricingDeskView, PricingLineView, ColourExceptionView
from .colour_change import OfficeColourChangeView
from .colour_views import ColourGroupViewSet, ColourFinishViewSet
from .invoice_views import (
    OfficeInvoiceListView, OfficeInvoiceDetailView, OfficeInvoiceActionView, BillableProjectsView,
)
from .variation_views import (
    ProjectVariationView, VariationSignView, VariationCountersignView,
)
from .workflow_views import (
    WorkflowTemplateViewSet, ProjectWorkflowView, PhaseTransitionView,
)
from .contract_views import (
    ContractExceptionsView, ContractAmendmentDryRunView, ContractAmendmentApplyView,
)
from .finance_views import (
    DeadlineTemplateView, ClaimScheduleView, NotificationTemplateView,
    ProjectInvoicesView, XeroStatusView,
)
from .dashboard_views import (
    OfficeDashboardView, ReportsView, AuditLogView,
    LegacyDataAssistantView, ConfidentialityCrawlerMetaView,
)

router = DefaultRouter()
router.register(r"packages", InclusionPackageViewSet, basename="office-packages")
router.register(r"contracts", ProjectContractViewSet, basename="office-contracts")
router.register(r"availability", PackageAvailabilityViewSet, basename="office-availability")
router.register(r"workflows", WorkflowTemplateViewSet, basename="office-workflows")
router.register(r"colour-groups", ColourGroupViewSet, basename="office-colour-groups")
router.register(r"colour-finishes", ColourFinishViewSet, basename="office-colour-finishes")

urlpatterns = [
    path("contributions/", OfficeContributionsView.as_view()),
    path("contributions/<int:cid>/", OfficeContributionDetailView.as_view()),
    path("contributions/<int:cid>/convert/", OfficeContributionConvertView.as_view()),
    path("readiness/", ReadinessView.as_view()),
    path("settings/", SystemSettingView.as_view()),
    path("pricing-coverage/", pricing_coverage),
    path("projects/<int:project_id>/contract-status/", project_contract_status),
    path("matrix/", PriceMatrixView.as_view()),
    path("matrix/import/", MatrixImportView.as_view()),
    path("matrix/copy-package/", CopyPackageView.as_view()),
    path("catalogue/quick-product/", QuickProductView.as_view()),
    path("catalogue/project-exceptions/", BulkProjectExceptionView.as_view()),
    path("catalogue/product-insights/", ProductInsightsView.as_view()),
    path("catalogue/products/<int:pk>/packages/", ProductPackagesView.as_view()),
    path("preview-as-package/", PreviewAsPackageView.as_view()),
    path("costing/variants/<int:variant_id>/", CostingPanelView.as_view()),
    path("projects/<int:pk>/variation/", ProjectVariationView.as_view()),
    path("upgrade-requests/", UpgradeInboxView.as_view()),
    path("projects/<int:pk>/upgrade-requests/", UpgradeRequestView.as_view()),
    path("projects/<int:pk>/upgrade-requests/<int:request_id>/", UpgradeDecisionView.as_view()),
    path("projects/<int:pk>/pricing/", PricingDeskView.as_view()),
    path("projects/<int:pk>/colour-changes/", OfficeColourChangeView.as_view()),
    path("projects/<int:pk>/pricing/<int:line_id>/", PricingLineView.as_view()),
    path("projects/<int:pk>/pricing/<int:line_id>/colour-exception/", ColourExceptionView.as_view()),
    path("projects/<int:pk>/selection-lifecycle/", SelectionLifecycleView.as_view()),
    path("projects/<int:pk>/variation/sign/", VariationSignView.as_view()),
    path("projects/<int:pk>/variation/countersign/", VariationCountersignView.as_view()),
    path("projects/<int:pk>/workflow/", ProjectWorkflowView.as_view()),
    path("phases/<int:pk>/transition/", PhaseTransitionView.as_view()),
    # M9
    path("contracts/<int:contract_id>/exceptions/", ContractExceptionsView.as_view()),
    path("projects/<int:project_id>/amendments/dry-run/", ContractAmendmentDryRunView.as_view()),
    path("projects/<int:project_id>/amendments/apply/", ContractAmendmentApplyView.as_view()),
    # M10
    path("deadline-templates/", DeadlineTemplateView.as_view()),
    path("claim-schedules/", ClaimScheduleView.as_view()),
    path("notification-templates/", NotificationTemplateView.as_view()),
    path("projects/<int:pk>/invoices/", ProjectInvoicesView.as_view()),
    path("invoices/", OfficeInvoiceListView.as_view()),
    path("invoices/billable/", BillableProjectsView.as_view()),
    path("invoices/<int:pk>/", OfficeInvoiceDetailView.as_view()),
    path("invoices/<int:pk>/<str:op>/", OfficeInvoiceActionView.as_view()),
    path("xero/status/", XeroStatusView.as_view()),
    # M11
    path("dashboard/", OfficeDashboardView.as_view()),
    path("reports/", ReportsView.as_view()),
    path("audit/", AuditLogView.as_view()),
    path("legacy/", LegacyDataAssistantView.as_view()),
    path("confidentiality-policy/", ConfidentialityCrawlerMetaView.as_view()),
    path("", include(router.urls)),
]
