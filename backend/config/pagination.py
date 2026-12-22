from rest_framework.pagination import PageNumberPagination


class StandardPagination(PageNumberPagination):
    """25 per page by default; lists and dropdowns that need everything can ask for bigger pages."""

    page_size = 25
    page_size_query_param = "page_size"
    max_page_size = 200
