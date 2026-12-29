from .colour_change import ClientColourChangeView
from .invoice_views import ClientInvoicePdfView, ClientInvoicesView
from .cart_views import (
    ClientCartView, ClientCartAddView, ClientCartItemView, ClientCartCheckoutView, ClientInclusionsView,
)
from django.urls import path
from .contribution_views import ClientContributionsView, ClientContributionDetailView
from .client_views import (
    ClientProjectColoursView,
    ClientColourPreviewView,
    ClientVariationSummaryView,
    ClientProjectPaymentsView,
    ClientProjectChecklistView,
    ClientRequestChangesView,
    ClientMyProjectsView,
    ClientProjectDetailView,
    ClientSubmitStageView,
    ClientStageDetailView,
    ClientCatalogProductsView,
    ClientCatalogCountsView,
    ClientMarketplaceBootstrapView,
    ClientHomeBootstrapView,
    ClientSelectionCategoriesView,
    ClientProjectSelectionsView,
    ClientPhaseAccessView,
    ClientSelectionSummaryView,
    ClientSelectionPDFView,
    ClientNotificationListView,
)

urlpatterns = [
    path("projects/<int:pk>/cart/", ClientCartView.as_view(), name="client-cart"),
    path("projects/<int:pk>/cart/add/", ClientCartAddView.as_view(), name="client-cart-add"),
    path("projects/<int:pk>/cart/checkout/", ClientCartCheckoutView.as_view(), name="client-cart-checkout"),
    path("projects/<int:pk>/cart/<int:item_id>/", ClientCartItemView.as_view(), name="client-cart-item"),
    path("projects/<int:pk>/inclusions/", ClientInclusionsView.as_view(), name="client-inclusions"),
    path("projects/<int:pk>/contributions/", ClientContributionsView.as_view(), name="client-contributions"),
    path("projects/<int:pk>/contributions/<int:cid>/", ClientContributionDetailView.as_view(), name="client-contribution-detail"),
    path("notifications/", ClientNotificationListView.as_view(), name="client-notifications"),
    path("bootstrap/", ClientHomeBootstrapView.as_view(), name="client-bootstrap"),
    path("projects/", ClientMyProjectsView.as_view(), name="client-projects"),
    path("projects/<int:pk>/", ClientProjectDetailView.as_view(), name="client-project-detail"),
    path(
        "projects/<int:pk>/stages/<str:stage_key>/",
        ClientStageDetailView.as_view(),
        name="client-stage-detail",
    ),
    path(
        "projects/<int:pk>/stages/<str:stage_key>/submit/",
        ClientSubmitStageView.as_view(),
        name="client-stage-submit",
    ),
    # Step-by-step selection phases
    path("catalog-products/", ClientCatalogProductsView.as_view(), name="client-catalog-products"),
    path("catalog-counts/", ClientCatalogCountsView.as_view(), name="client-catalog-counts"),
    path(
        "selection-categories/",
        ClientSelectionCategoriesView.as_view(),
        name="client-selection-categories",
    ),
    path(
        "projects/<int:pk>/selections/",
        ClientProjectSelectionsView.as_view(),
        name="client-project-selections",
    ),
    path(
        "projects/<int:pk>/selections/bulk/",
        ClientProjectSelectionsView.as_view(),
        name="client-project-selections-bulk",
    ),
    path(
        "projects/<int:pk>/stages/<str:stage_key>/request-changes/",
        ClientRequestChangesView.as_view(),
        name="client-stage-request-changes",
    ),
    path(
        "projects/<int:pk>/phase-access/",
        ClientPhaseAccessView.as_view(),
        name="client-phase-access",
    ),
    path(
        "projects/<int:pk>/selection-summary/",
        ClientSelectionSummaryView.as_view(),
        name="client-selection-summary",
    ),
    path(
        "projects/<int:pk>/selections-pdf/",
        ClientSelectionPDFView.as_view(),
        name="client-selections-pdf",
    ),
    path(
        "projects/<int:pk>/colours/",
        ClientProjectColoursView.as_view(),
        name="client-project-colours",
    ),
    path(
        "projects/<int:pk>/colours/select/",
        ClientProjectColoursView.as_view(),
        name="client-project-colours-select",
    ),
    path(
        "projects/<int:pk>/colours/<int:finish_id>/preview/",
        ClientColourPreviewView.as_view(),
        name="client-project-colour-preview",
    ),
    path(
        "projects/<int:pk>/variation-summary/",
        ClientVariationSummaryView.as_view(),
        name="client-variation-summary",
    ),
    path(
        "projects/<int:pk>/invoices/",
        ClientInvoicesView.as_view(),
        name="client-project-invoices",
    ),
    path("projects/<int:pk>/invoices/<int:invoice_id>/pdf/", ClientInvoicePdfView.as_view()),
    path("projects/<int:pk>/colour-changes/", ClientColourChangeView.as_view()),
    path(
        "projects/<int:pk>/payments/",
        ClientProjectPaymentsView.as_view(),
        name="client-project-payments",
    ),
    path(
        "projects/<int:pk>/checklist/",
        ClientProjectChecklistView.as_view(),
        name="client-project-checklist",
    ),
        path(
        "marketplace-bootstrap/",
        ClientMarketplaceBootstrapView.as_view(),
        name="client-marketplace-bootstrap",
    ),
    path("catalog-products/", ClientCatalogProductsView.as_view(), name="client-catalog-products"),
]
