"""Tenant resolution and capability-based authorization, enforced on every API request."""
from django.db.models import Q
from rest_framework import exceptions, permissions, viewsets

from .capabilities import CAPABILITIES, capabilities_for


def resolve_membership(request):
    """Return the caller's active membership for the organization named in X-Organization.

    The header carries an organization slug. A user with exactly one membership may omit it.
    A membership in another organization never grants access here.
    """
    if hasattr(request, "_membership"):
        return request._membership
    from apps.accounts.models import Membership

    user = request.user
    if not user or not user.is_authenticated:
        raise exceptions.NotAuthenticated()
    slug = request.headers.get("X-Organization")
    if not slug and request.method == "GET" and hasattr(request, "query_params"):
        slug = request.query_params.get("org")  # Allows <img src> downloads, which cannot set headers.
    qs = Membership.objects.select_related("organization", "scope_site").filter(user=user, active=True, organization__active=True)
    if slug:
        membership = qs.filter(organization__slug=slug).first()
    else:
        found = list(qs[:2])
        membership = found[0] if len(found) == 1 else None
    if membership is None:
        raise exceptions.PermissionDenied("You are not a member of this organization.")
    request._membership = membership
    return membership


def has_capability(membership, capability):
    if capability not in CAPABILITIES:
        raise KeyError(capability)
    return bool(set(membership.roles) & CAPABILITIES[capability])


def require(request, capability):
    membership = resolve_membership(request)
    if not has_capability(membership, capability):
        raise exceptions.PermissionDenied(f"Your role does not allow '{capability}'.")
    return membership


class OrgCapability(permissions.BasePermission):
    """Checks view.capabilities[action] (or 'read'/'write' fallbacks) against the caller's roles."""

    def has_permission(self, request, view):
        membership = resolve_membership(request)
        caps = getattr(view, "capabilities", {})
        action = getattr(view, "action", None) or request.method.lower()
        # An action mapped explicitly to None is open to any member (object-level checks happen in the view).
        cap = caps[action] if action in caps else caps.get("read" if request.method in permissions.SAFE_METHODS else "write")
        if cap is None:
            return True
        return has_capability(membership, cap)


class OrgScopedViewSet(viewsets.ModelViewSet):
    """Base viewset: every query is restricted to the caller's organization and jurisdiction."""

    permission_classes = [permissions.IsAuthenticated, OrgCapability]
    capabilities: dict = {}
    site_field = "site"  # Set to None for models without a site link.
    owner_field = None  # When set, callers lacking `view_all_capability` only see their own records.
    view_all_capability = None

    @property
    def membership(self):
        return resolve_membership(self.request)

    @property
    def org(self):
        return self.membership.organization

    def get_queryset(self):
        qs = self.queryset.model.objects.filter(organization=self.org)
        if not qs.ordered:
            qs = qs.order_by("-id")
        qs = self.scope_queryset(qs)
        if self.owner_field and self.view_all_capability and not has_capability(self.membership, self.view_all_capability):
            qs = qs.filter(**{self.owner_field: self.request.user})
        return qs

    def scope_queryset(self, qs):
        scope = self.membership.scope_site
        if scope and self.site_field:
            qs = qs.filter(Q(**{f"{self.site_field}__path__startswith": scope.path}))
        return qs

    def perform_create(self, serializer):
        self.check_site_in_scope(serializer.validated_data.get(self.site_field) if self.site_field else None)
        obj = serializer.save(organization=self.org, created_by=self.request.user)
        from .audit import record

        record(self.request, f"{obj._meta.model_name}.create", obj)

    def perform_update(self, serializer):
        from .audit import record, save_revision

        if self.site_field and self.site_field in serializer.validated_data:
            self.check_site_in_scope(serializer.validated_data[self.site_field])
        instance = serializer.instance
        before = {f: getattr(instance, f) for f in serializer.validated_data}
        client_version = self.request.data.get("version")
        if client_version is not None and str(client_version) != str(getattr(instance, "version", client_version)):
            raise exceptions.ValidationError(
                {"version": "This record changed since you opened it. Reload and reapply your edit.", "conflict": True}
            )
        extra = {"version": instance.version + 1} if hasattr(instance, "version") else {}
        obj = serializer.save(**extra)
        save_revision(self.request, obj, before, {f: getattr(obj, f) for f in before}, self.request.data.get("reason", ""))
        record(self.request, f"{obj._meta.model_name}.update", obj, {"fields": sorted(before)})

    def perform_destroy(self, instance):
        from .audit import record

        record(self.request, f"{instance._meta.model_name}.delete", instance)
        instance.delete()

    def check_site_in_scope(self, site):
        if site is None:
            return
        if site.organization_id != self.org.id:
            raise exceptions.ValidationError({"site": "Unknown site."})
        scope = self.membership.scope_site
        if scope and not site.path.startswith(scope.path):
            raise exceptions.PermissionDenied("That site is outside your jurisdiction.")

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        try:
            ctx["organization"] = self.org
        except exceptions.APIException:
            pass
        return ctx


def capabilities_payload(membership):
    return capabilities_for(membership.roles)
