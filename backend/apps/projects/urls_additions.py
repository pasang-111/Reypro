"""
Add these paths to your existing office / projects urls.py
"""
from django.urls import path
from apps.projects.invoice_admin import update_selection_line_qty, generate_admin_invoice

# Example – merge into office_urls or projects/urls.py:

urlpatterns_additions = [
    path(
        "office/projects/<int:project_id>/selection-lines/<int:line_id>/qty/",
        update_selection_line_qty,
        name="office-selection-line-qty",
    ),
    path(
        "office/projects/<int:project_id>/generate-invoice/",
        generate_admin_invoice,
        name="office-generate-invoice",
    ),
]
