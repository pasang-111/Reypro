from django.apps import AppConfig


class ProjectsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.projects"
    label = "projects"

    def ready(self):
        import apps.projects.signals  # noqa: F401
        from apps.projects.catalog_cache import connect_signals

        connect_signals()
