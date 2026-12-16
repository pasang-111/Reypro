"""
Fixed-length login sessions.

A session lasts SESSION_HOURS from the moment of login. Refreshing gives a new
short access token but never extends the session, and no access token outlives
it. Changing the password ends every existing session.
"""
from django.contrib.auth import get_user_model
from rest_framework.throttling import SimpleRateThrottle
from rest_framework_simplejwt.exceptions import InvalidToken
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.settings import api_settings
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.utils import get_md5_hash_password
from rest_framework_simplejwt.views import TokenRefreshView


class SessionRefreshToken(RefreshToken):
    @property
    def access_token(self):
        access = super().access_token
        access["exp"] = min(access["exp"], self["exp"])
        return access


class SessionRefreshSerializer(TokenRefreshSerializer):
    token_class = SessionRefreshToken

    def validate(self, attrs):
        token = self.token_class(attrs["refresh"])
        # Reject tokens issued under the old, longer lifetime
        max_age = api_settings.REFRESH_TOKEN_LIFETIME.total_seconds()
        if token["exp"] - token.get("iat", 0) > max_age + 60:
            raise InvalidToken("Session expired. Please sign in again.")
        user = get_user_model().objects.filter(
            pk=token.get(api_settings.USER_ID_CLAIM)
        ).first()
        if user is None or token.get(api_settings.REVOKE_TOKEN_CLAIM) != get_md5_hash_password(user.password):
            raise InvalidToken("Session is no longer valid. Please sign in again.")
        return super().validate(attrs)


class SessionRefreshView(TokenRefreshView):
    serializer_class = SessionRefreshSerializer


class EmailRateThrottle(SimpleRateThrottle):
    """Slows password guessing and reset-mail flooding, per email address."""

    scope = "auth_email"
    rate = "10/min"

    def get_cache_key(self, request, view):
        data = request.data if hasattr(request.data, "get") else {}
        email = str(data.get("email") or data.get("username") or "").strip().lower()
        if not email:
            return None
        return self.cache_format % {"scope": self.scope, "ident": email}
