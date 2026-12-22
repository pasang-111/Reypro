"""
Signals:
- Auto-create UserProfile on User save
- createsuperuser / is_staff → staff (admin) profile, NOT client
- Welcome email when a user is promoted to client
"""
from contextlib import contextmanager
from contextvars import ContextVar

from django.db.models.signals import pre_save, post_save
from django.dispatch import receiver
from django.contrib.auth import get_user_model

from .models import UserProfile, Role

User = get_user_model()

_welcome_off: ContextVar = ContextVar("welcome_off", default=False)


@contextmanager
def no_welcome_email():
    token = _welcome_off.set(True)
    try:
        yield
    finally:
        _welcome_off.reset(token)


@receiver(post_save, sender=User)
def ensure_user_profile(sender, instance: User, created: bool, **kwargs):
    """
    Every user gets a profile.
    - is_superuser / is_staff → role=admin, is_client=False (staff portal)
    - everyone else → leave existing profile; on create default client only if not staff
    """
    is_staff_user = bool(instance.is_staff or instance.is_superuser)

    profile, was_created = UserProfile.objects.get_or_create(
        user=instance,
        defaults={
            "role": Role.ADMIN if is_staff_user else Role.CLIENT,
            "is_client": not is_staff_user,
            "is_reypro": True,
        },
    )

    if is_staff_user:
        # Force staff identity — createsuperuser must never land as client
        changed = []
        if profile.role == Role.CLIENT or profile.role not in (
            Role.ADMIN,
            Role.OFFICE,
            Role.SUPERVISOR,
            Role.COORDINATOR,
        ):
            profile.role = Role.ADMIN
            changed.append("role")
        if profile.is_client:
            profile.is_client = False
            changed.append("is_client")
        if changed:
            profile.save(update_fields=changed + ["updated_at"])
    elif was_created and not is_staff_user:
        # New non-staff user: client defaults already applied in get_or_create
        pass


@receiver(pre_save, sender=UserProfile)
def cache_previous_client_flags(sender, instance: UserProfile, **kwargs):
    """Stash previous is_client / is_reypro / role so post_save can detect upgrades."""
    if not instance.pk:
        instance._prev_is_client = False
        instance._prev_is_reypro = False
        instance._prev_role = None
        return
    try:
        prev = UserProfile.objects.get(pk=instance.pk)
        instance._prev_is_client = prev.is_client
        instance._prev_is_reypro = prev.is_reypro
        instance._prev_role = prev.role
    except UserProfile.DoesNotExist:
        instance._prev_is_client = False
        instance._prev_is_reypro = False
        instance._prev_role = None


@receiver(post_save, sender=UserProfile)
def send_welcome_on_client_promotion(sender, instance: UserProfile, created: bool, **kwargs):
    """
    When staff flips a user → client (is_client / role=CLIENT),
    send the official Welcome to Reypro email (once per promotion).
    Skip for brand-new staff profiles.
    """
    if _welcome_off.get():
        return
    # Never treat staff/admin as clients for welcome mail
    if instance.user.is_staff or instance.user.is_superuser:
        return
    if instance.role in (Role.ADMIN, Role.OFFICE, Role.SUPERVISOR, Role.COORDINATOR) and not instance.is_client:
        return

    became_client = False

    if created:
        if instance.is_client or instance.role == Role.CLIENT:
            became_client = True
    else:
        prev_client = getattr(instance, "_prev_is_client", False)
        prev_role = getattr(instance, "_prev_role", None)
        now_client = instance.is_client or instance.role == Role.CLIENT
        was_client = prev_client or prev_role == Role.CLIENT
        if now_client and not was_client:
            became_client = True

    if not became_client:
        return

    if getattr(instance, "_welcome_sent", False):
        return
    instance._welcome_sent = True

    from apps.core.email_utils import notify_welcome_to_reypro
    from apps.supervisor.models import AuditLog

    brand_name = "Reypro"
    first_brand = instance.brands.first()
    if first_brand:
        brand_name = first_brand.name

    notify_welcome_to_reypro(instance.user, brand_name=brand_name)

    AuditLog.objects.create(
        actor=None,
        action="OTHER",
        new_state=f"Welcome-to-Reypro email sent for {instance.user.email}",
        metadata={"event": "client_promotion", "user_id": instance.user_id},
    )
