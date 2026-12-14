from django.urls import path, include
from apps.projects.client_views import ClientViewSet
from rest_framework.routers import DefaultRouter
from .views import (
    ProjectSelectionBulkView,
    CatalogProductViewSet,
    BrandListView,
    BrandDetailView,
    SupervisorProjectViewSet,
    StaffUserViewSet,
    StageReviewView,
    VariationCreateView,
    SiteLogCreateView,
    ProjectAuditTrailView,
    MasterSpecPDFView,
    ProjectSelectionPDFView,
    SitSelectionsPDFView,
    ProjectDocumentView,
    ProjectDocumentDetailView,
    ProjectDocumentFileView,
    SelectionCategoryListCreateView,
    SelectionCategoryDetailView,
    ProjectSelectionListCreateView,
    ProjectSelectionDetailView,
    SelectionImageListCreateView,
    SelectionImageDetailView,
    StageUpdateListCreateView,
    StageUpdateDetailView,
    ProjectSelectionSummaryView,
    ApprovalsQueueView,
    NotificationListView,
)

router = DefaultRouter()
router.register(r"projects", SupervisorProjectViewSet, basename="supervisor-projects")
router.register(r"catalog-products", CatalogProductViewSet, basename="catalog-products")
router.register(r"clients", ClientViewSet, basename="supervisor-clients")
router.register(r"users", StaffUserViewSet, basename="supervisor-users")

urlpatterns = [
    path("brands/", BrandListView.as_view(), name="supervisor-brands"),
    path("brands/<int:pk>/", BrandDetailView.as_view(), name="supervisor-brand-detail"),
    path("stages/<int:pk>/review/", StageReviewView.as_view(), name="stage-review"),
    path("projects/<int:pk>/variations/", VariationCreateView.as_view(), name="project-variations"),
    path("projects/<int:pk>/site-logs/", SiteLogCreateView.as_view(), name="project-site-logs"),
    path("projects/<int:pk>/audit/", ProjectAuditTrailView.as_view(), name="project-audit"),
    path("projects/<int:pk>/master-spec-pdf/", MasterSpecPDFView.as_view(), name="master-spec-pdf"),
    path(
        "projects/<int:pk>/selections-pdf/",
        ProjectSelectionPDFView.as_view(),
        name="project-selections-pdf",
    ),
    path(
        "projects/<int:pk>/sit-selections-pdf/",
        SitSelectionsPDFView.as_view(),
        name="sit-selections-pdf",
    ),
    path("projects/<int:pk>/documents/", ProjectDocumentView.as_view(), name="project-documents"),
    path(
        "projects/<int:pk>/documents/<int:doc_id>/file/",
        ProjectDocumentFileView.as_view(),
        name="project-document-file",
    ),
    path(
        "projects/<int:pk>/documents/<int:doc_id>/",
        ProjectDocumentDetailView.as_view(),
        name="project-document-detail",
    ),
    path("selection-categories/", SelectionCategoryListCreateView.as_view(), name="selection-categories"),
    path(
        "selection-categories/<int:pk>/",
        SelectionCategoryDetailView.as_view(),
        name="selection-category-detail",
    ),
    path("projects/<int:pk>/selections/", ProjectSelectionListCreateView.as_view(), name="project-selections"),
    path("projects/<int:pk>/selections/bulk/", ProjectSelectionBulkView.as_view(), name="project-selections-bulk"),
    path(
        "projects/<int:pk>/selections/<int:item_id>/",
        ProjectSelectionDetailView.as_view(),
        name="project-selection-detail",
    ),
    path(
        "projects/<int:pk>/selections/<int:item_id>/images/",
        SelectionImageListCreateView.as_view(),
        name="selection-images",
    ),
    path(
        "projects/<int:pk>/selections/<int:item_id>/images/<int:image_id>/",
        SelectionImageDetailView.as_view(),
        name="selection-image-detail",
    ),
    path(
        "projects/<int:pk>/stages/<str:stage_key>/updates/",
        StageUpdateListCreateView.as_view(),
        name="stage-updates",
    ),
    path(
        "projects/<int:pk>/stages/<str:stage_key>/updates/<int:update_id>/",
        StageUpdateDetailView.as_view(),
        name="stage-update-detail",
    ),
    path(
        "projects/<int:pk>/selection-summary/",
        ProjectSelectionSummaryView.as_view(),
        name="project-selection-summary",
    ),
    path("approvals/", ApprovalsQueueView.as_view(), name="approvals-queue"),
    path("notifications/", NotificationListView.as_view(), name="supervisor-notifications"),
    path("", include(router.urls)),
]