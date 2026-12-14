from django.urls import path
from rest_framework_simplejwt.views import TokenRefreshView
from .setup_views import SetupOwnerView, SetupStatusView
from .auth_views import (
    RegisterView,
    LoginView,
    MeView,
    PasswordResetRequestView,
    PasswordResetConfirmView,
)

urlpatterns = [
    path("setup/status/", SetupStatusView.as_view(), name="setup-status"),
    path("setup/", SetupOwnerView.as_view(), name="setup-owner"),
    path("register/", RegisterView.as_view(), name="auth-register"),
    path("login/", LoginView.as_view(), name="auth-login"),
    path("me/", MeView.as_view(), name="auth-me"),
    # POST {refresh} -> {access, refresh}; keeps each portal session alive independently
    path("refresh/", TokenRefreshView.as_view(), name="auth-refresh"),
    path("password-reset/", PasswordResetRequestView.as_view(), name="auth-password-reset"),
    path("password-reset/confirm/", PasswordResetConfirmView.as_view(), name="auth-password-reset-confirm"),
]