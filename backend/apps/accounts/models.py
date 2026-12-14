"""
Custom User and UserProfile for ReyPro multi-role, multi-brand portal.
"""
from django.contrib.auth.models import AbstractUser, UserManager as DjangoUserManager
from django.db import models


class Role(models.TextChoices):
    CLIENT = "client", "Client"
    SUPERVISOR = "supervisor", "Supervisor"
    COORDINATOR = "coordinator", "Coordinator"
    OFFICE = "office", "Office / Admin"
    ADMIN = "admin", "System Admin"


class UserManager(DjangoUserManager):
    """Email-first manager: ``create_user(email=..., password=...)`` just works.

    ``username`` is optional and defaults to the email so every code path
    (setup wizard, createsuperuser, imports, tests) can create users by email.
    """

    use_in_migrations = True

    def _create_user(self, username, email, password, **extra_fields):
        email = self.normalize_email(email or username)
        if not email:
            raise ValueError("An email address is required")
        return super()._create_user(username or email, email, password, **extra_fields)

    def create_user(self, username=None, email=None, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", False)
        extra_fields.setdefault("is_superuser", False)
        return self._create_user(username, email, password, **extra_fields)

    def create_superuser(self, username=None, email=None, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        return self._create_user(username, email, password, **extra_fields)


class User(AbstractUser):
    """Email-primary user. Username still required by AbstractUser but we drive by email."""
    objects = UserManager()
    email = models.EmailField(unique=True)
    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["username"]

    def __str__(self):
        return self.email or self.username


class UserProfile(models.Model):
    user = models.OneToOneField(
        User, on_delete=models.CASCADE, related_name="profile"
    )
    role = models.CharField(
        max_length=20, choices=Role.choices, default=Role.CLIENT, db_index=True
    )
    phone = models.CharField(max_length=40, blank=True, default="")
    # Default False: staff/superuser must not be treated as clients.
    # Client accounts explicitly set is_client=True on create.
    is_client = models.BooleanField(default=False)
    is_reypro = models.BooleanField(
        default=True, help_text="Has access to ReyPro portal features"
    )
    brands = models.ManyToManyField(
        "brands.CompanyBrand", blank=True, related_name="users"
    )
    avatar_url = models.URLField(blank=True, default="")
    notes = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["user__email"]

    def __str__(self):
        return f"{self.user.email} ({self.role})"

    @property
    def is_supervisor_or_above(self):
        return self.role in (
            Role.SUPERVISOR,
            Role.COORDINATOR,
            Role.OFFICE,
            Role.ADMIN,
        ) or self.user.is_staff
