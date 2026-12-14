from rest_framework import serializers
from .models import SiteLogAndQA, AuditLog


class SiteLogAndQASerializer(serializers.ModelSerializer):
    created_by_name = serializers.SerializerMethodField()

    class Meta:
        model = SiteLogAndQA
        fields = [
            "id", "project", "log_type", "title", "notes", "checklist", "photos",
            "is_client_visible", "pass_fail", "created_by", "created_by_name",
            "created_at", "updated_at",
        ]
        read_only_fields = ("created_by", "created_at", "updated_at")

    def get_created_by_name(self, obj):
        if obj.created_by_id:
            return obj.created_by.get_full_name() or obj.created_by.email
        return None


class AuditLogSerializer(serializers.ModelSerializer):
    actor_name = serializers.SerializerMethodField()

    class Meta:
        model = AuditLog
        fields = [
            "id", "actor", "actor_name", "project", "action",
            "previous_state", "new_state", "metadata", "ip_address", "timestamp",
        ]

    def get_actor_name(self, obj):
        if obj.actor_id:
            return obj.actor.get_full_name() or obj.actor.email
        return "System"
