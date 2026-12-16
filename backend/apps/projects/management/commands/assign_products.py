"""Assign catalogue products to a project (products only show for a project they are assigned to).

    python manage.py assign_products --project 12 --phase sof            # all active SOF products
    python manage.py assign_products --project 12 --phase sof --dry-run  # just report
    python manage.py assign_products --project 12 --phase internal --category 5
"""
from django.core.management.base import BaseCommand, CommandError
from django.db.models import Q


class Command(BaseCommand):
    help = "Assign active catalogue products (by phase / category) to a project."

    def add_arguments(self, parser):
        parser.add_argument("--project", type=int, required=True)
        parser.add_argument("--phase", choices=["sof", "internal"], required=True)
        parser.add_argument("--category", type=int, help="Only products in this selection category id")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args, **opts):
        from apps.projects.models import CatalogProduct, ReyproProject
        from apps.projects.phase_utils import phase_filter_values

        project = ReyproProject.objects.filter(pk=opts["project"]).first()
        if not project:
            raise CommandError(f"Project {opts['project']} not found")
        vals = phase_filter_values(opts["phase"])
        qs = CatalogProduct.objects.filter(is_active=True).filter(
            Q(phase__in=vals) | Q(selection_category__phase__in=vals) | Q(subcategory__phase__in=vals)
        ).distinct()
        if opts.get("category"):
            qs = qs.filter(Q(selection_category_id=opts["category"]) | Q(subcategory__category_id=opts["category"]))
        already = set(qs.filter(projects=project).values_list("id", flat=True))
        todo = [p for p in qs if p.id not in already]
        self.stdout.write(f"{qs.count()} {opts['phase']} products match; {len(already)} already assigned; {len(todo)} to add")
        if opts["dry_run"] or not todo:
            return
        through = CatalogProduct.projects.through
        through.objects.bulk_create(
            [through(catalogproduct_id=p.id, reyproproject_id=project.id) for p in todo], ignore_conflicts=True
        )
        self.stdout.write(self.style.SUCCESS(f"Assigned {len(todo)} products to project {project.id}"))
