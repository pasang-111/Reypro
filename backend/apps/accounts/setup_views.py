"""
One-time owner bootstrap. Available only while zero users exist.
Requires SETUP_TOKEN env. Permanently disabled after first successful use.
"""
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.accounts.session import SessionRefreshToken

from apps.accounts.models import UserProfile, Role

User = get_user_model()


class SetupStatusView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        count = User.objects.count()
        return Response({
            "needs_setup": count == 0,
            "user_count": count,
        })


class SetupOwnerView(APIView):
    """POST {token, email, password, first_name?, last_name?} — creates the first owner."""
    permission_classes = [AllowAny]

    def post(self, request):
        if User.objects.exists():
            return Response(
                {"detail": "Setup is permanently disabled — owner already exists."},
                status=status.HTTP_403_FORBIDDEN,
            )
        expected = getattr(settings, "SETUP_TOKEN", "") or ""
        if not expected:
            return Response(
                {"detail": "SETUP_TOKEN is not configured on the server."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        token = (request.data.get("token") or "").strip()
        if token != expected:
            return Response({"detail": "Invalid setup token."}, status=status.HTTP_403_FORBIDDEN)

        email = (request.data.get("email") or "").strip().lower()
        password = request.data.get("password") or ""
        first_name = (request.data.get("first_name") or "").strip()
        last_name = (request.data.get("last_name") or "").strip()
        if not email or not password:
            return Response(
                {"detail": "email and password are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if len(password) < 10:
            return Response(
                {"detail": "Password must be at least 10 characters."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        with transaction.atomic():
            # Re-check inside transaction
            if User.objects.exists():
                return Response(
                    {"detail": "Setup is permanently disabled — owner already exists."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            user = User.objects.create_user(
                username=email,
                email=email,
                password=password,
                first_name=first_name,
                last_name=last_name,
                is_staff=True,
                is_superuser=True,
            )
            UserProfile.objects.update_or_create(
                user=user,
                defaults={"role": Role.ADMIN, "is_client": False, "is_reypro": True},
            )

        refresh = SessionRefreshToken.for_user(user)
        return Response({
            "detail": "Owner account created. Setup is now permanently disabled.",
            "user": {
                "id": user.id,
                "email": user.email,
                "role": Role.ADMIN,
            },
            "access": str(refresh.access_token),
            "refresh": str(refresh),
            "redirect": "/admin/readiness",
        }, status=status.HTTP_201_CREATED)
