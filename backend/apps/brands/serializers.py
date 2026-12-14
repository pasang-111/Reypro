from rest_framework import serializers
from .models import CompanyBrand


class CompanyBrandSerializer(serializers.ModelSerializer):
    theme = serializers.SerializerMethodField()

    class Meta:
        model = CompanyBrand
        fields = [
            "id", "name", "slug", "primary_color", "secondary_color", "accent_color",
            "logo_url", "dark_logo_url", "abn_or_license", "support_email",
            "website_url", "is_active", "theme",
        ]

    def get_theme(self, obj):
        return obj.theme_tokens
