"""
Auth endpoints with email notifications + password reset.
"""
from django.contrib.auth import authenticate, get_user_model
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import default_token_generator
from django.core.exceptions import ValidationError
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_encode, urlsafe_base64_decode
from django.conf import settings
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.accounts.session import SessionRefreshToken, EmailRateThrottle

from apps.core.email_utils import (
    notify_user_registered,
    notify_login,
    notify_password_reset_request,
    notify_password_changed,
)
from apps.core.background import run_in_background
from apps.supervisor.models import AuditLog
from .models import UserProfile, Role

User = get_user_model()


def _client_ip(request):
    xff = request.META.get("HTTP_X_FORWARDED_FOR")
    if xff:
        return xff.split(",")[0].strip()
    return request.META.get("REMOTE_ADDR")


def _write_login_audit(user_id, ip, user_agent):
    AuditLog.objects.create(
        actor_id=user_id,
        action="LOGIN",
        ip_address=ip,
        metadata={"user_agent": user_agent},
    )


def _tokens_for(user):
    refresh = SessionRefreshToken.for_user(user)
    return {
        "access": str(refresh.access_token),
        "refresh": str(refresh),
    }


def _user_payload(user):
    profile = getattr(user, "profile", None)
    brands = []
    if profile:
        brands = list(profile.brands.values("id", "name", "slug", "primary_color", "logo_url"))
    return {
        "id": user.id,
        "email": user.email,
        "username": user.username,
        "first_name": user.first_name,
        "last_name": user.last_name,
        "is_staff": user.is_staff,
        "is_superuser": user.is_superuser,
        "role": profile.role if profile else Role.CLIENT,
        "is_reypro": profile.is_reypro if profile else False,
        "phone": profile.phone if profile else "",
        "brands": brands,
    }


class RegisterView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        email = (request.data.get("email") or "").strip().lower()
        password = request.data.get("password") or ""
        first_name = (request.data.get("first_name") or "").strip()
        last_name = (request.data.get("last_name") or "").strip()
        phone = (request.data.get("phone") or "").strip()
        brand_slug = (request.data.get("brand") or "").strip()

        if not email or not password:
            return Response({"detail": "Email and password are required."}, status=400)
        if len(password) < 8:
            return Response({"detail": "Password must be at least 8 characters."}, status=400)
        try:
            validate_password(password, User(email=email, first_name=first_name, last_name=last_name))
        except ValidationError as e:
            return Response({"detail": " ".join(e.messages)}, status=400)
        if User.objects.filter(email__iexact=email).exists():
            return Response({"detail": "An account with this email already exists."}, status=400)

        user = User.objects.create_user(
            username=email,
            email=email,
            password=password,
            first_name=first_name,
            last_name=last_name,
        )
        # post_save signal already created the profile — update, never re-create
        profile, _ = UserProfile.objects.update_or_create(
            user=user,
            defaults={
                "role": Role.CLIENT,
                "phone": phone,
                "is_client": True,
                "is_reypro": True,
            },
        )
        if brand_slug:
            from apps.brands.models import CompanyBrand
            brand = CompanyBrand.objects.filter(slug=brand_slug, is_active=True).first()
            if brand:
                profile.brands.add(brand)

        notify_user_registered(user)
        AuditLog.objects.create(
            actor=user,
            action="REGISTER",
            new_state=email,
            ip_address=_client_ip(request),
        )

        tokens = _tokens_for(user)
        return Response({
            "user": _user_payload(user),
            **tokens,
            "detail": "Account created. A welcome email has been sent.",
        }, status=201)


class LoginView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [EmailRateThrottle]

    def post(self, request):
        email = (request.data.get("email") or request.data.get("username") or "").strip().lower()
        password = request.data.get("password") or ""
        if not email or not password:
            return Response({"detail": "Email and password are required."}, status=400)

        user = authenticate(request, username=email, password=password)
        # Support email login even if USERNAME_FIELD is email
        if user is None:
            try:
                u = User.objects.get(email__iexact=email)
                if u.check_password(password):
                    user = u
            except User.DoesNotExist:
                pass

        if user is None:
            return Response({"detail": "Invalid email or password."}, status=401)
        if not user.is_active:
            return Response({"detail": "Account is disabled."}, status=403)

        ip = _client_ip(request)
        notify_login(user, ip=ip)
        # The audit row is bookkeeping: write it after the response is on its way, not before.
        run_in_background(
            _write_login_audit, user.pk, ip, request.META.get("HTTP_USER_AGENT", "")[:200]
        )

        tokens = _tokens_for(user)
        return Response({
            "user": _user_payload(user),
            **tokens,
        })


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(_user_payload(request.user))


class PasswordResetRequestView(APIView):
    """POST {email} → sends reset link email."""
    permission_classes = [AllowAny]
    throttle_classes = [EmailRateThrottle]

    def post(self, request):
        email = (request.data.get("email") or "").strip().lower()
        if not email:
            return Response({"detail": "Email is required."}, status=400)

        # Always return success to avoid email enumeration
        try:
            user = User.objects.get(email__iexact=email, is_active=True)
        except User.DoesNotExist:
            return Response({"detail": "If an account exists, a reset link has been sent."})

        uid = urlsafe_base64_encode(force_bytes(user.pk))
        token = default_token_generator.make_token(user)
        frontend = getattr(settings, "FRONTEND_URL", "http://localhost:3000")
        reset_url = f"{frontend}/reset-password?uid={uid}&token={token}"

        notify_password_reset_request(user, reset_url)
        AuditLog.objects.create(
            actor=user,
            action="PASSWORD_RESET",
            previous_state="request",
            ip_address=_client_ip(request),
        )
        return Response({"detail": "If an account exists, a reset link has been sent."})


class PasswordResetConfirmView(APIView):
    """POST {uid, token, new_password} → sets new password."""
    permission_classes = [AllowAny]

    def post(self, request):
        uidb64 = request.data.get("uid") or ""
        token = request.data.get("token") or ""
        new_password = request.data.get("new_password") or request.data.get("password") or ""

        if not uidb64 or not token or not new_password:
            return Response({"detail": "uid, token and new_password are required."}, status=400)
        if len(new_password) < 8:
            return Response({"detail": "Password must be at least 8 characters."}, status=400)

        try:
            uid = force_str(urlsafe_base64_decode(uidb64))
            user = User.objects.get(pk=uid)
        except (TypeError, ValueError, OverflowError, User.DoesNotExist):
            return Response({"detail": "Invalid reset link."}, status=400)

        if not default_token_generator.check_token(user, token):
            return Response({"detail": "Reset link is invalid or has expired."}, status=400)

        try:
            validate_password(new_password, user)
        except ValidationError as e:
            return Response({"detail": " ".join(e.messages)}, status=400)
        user.set_password(new_password)
        user.save(update_fields=["password"])
        notify_password_changed(user)
        AuditLog.objects.create(
            actor=user,
            action="PASSWORD_RESET",
            previous_state="confirmed",
            ip_address=_client_ip(request),
        )
        return Response({"detail": "Password has been reset successfully. You can now log in."})
