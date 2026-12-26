from rest_framework import serializers

from .models import AuditEvent, Notification, Revision, Site

READ_ONLY_TENANT = ("organization", "created_at", "updated_at", "created_by")


class OrgSerializer(serializers.ModelSerializer):
    """Restricts every related-object field to the caller's organization.

    This prevents a client from linking a record to another tenant's object by guessing its id.
    """

    def get_fields(self):
        fields = super().get_fields()
        org = self.context.get("organization")
        for field in fields.values():
            target = getattr(field, "child_relation", field)
            qs = getattr(target, "queryset", None)
            if qs is not None and hasattr(qs.model, "organization"):
                target.queryset = qs.model.objects.filter(organization=org) if org else qs.none()
        return fields

    def get_extra_kwargs(self):
        extra = super().get_extra_kwargs()
        model_fields = {f.name for f in self.Meta.model._meta.get_fields()}
        for name in READ_ONLY_TENANT + ("version",):
            if name in model_fields:
                extra.setdefault(name, {})["read_only"] = True
        return extra


class SiteSerializer(OrgSerializer):
    depth = serializers.SerializerMethodField()

    class Meta:
        model = Site
        fields = "__all__"
        read_only_fields = ["path"]

    def get_depth(self, obj):
        return obj.path.count("/") - 1

    def validate(self, attrs):
        parent = attrs.get("parent")
        if parent and self.instance and parent.path.startswith(self.instance.path):
            raise serializers.ValidationError({"parent": "A site cannot be moved under itself."})
        return attrs


class AuditEventSerializer(serializers.ModelSerializer):
    actor_name = serializers.CharField(source="actor.display_name", default=None, read_only=True)

    class Meta:
        model = AuditEvent
        exclude = ["ip_hash"]


class RevisionSerializer(serializers.ModelSerializer):
    actor_name = serializers.CharField(source="actor.display_name", default=None, read_only=True)

    class Meta:
        model = Revision
        fields = "__all__"


class NotificationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Notification
        fields = ["id", "kind", "title", "body", "link", "read_at", "created_at"]
