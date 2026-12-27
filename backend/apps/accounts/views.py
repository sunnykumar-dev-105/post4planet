from django.conf import settings
from django.contrib.auth import authenticate, login, logout, password_validation
from django.db import transaction
from django.middleware.csrf import get_token
from django.utils import timezone
from rest_framework import exceptions, permissions, serializers, status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView

from apps.core.audit import record
from apps.core.capabilities import ADMIN_ROLE, ROLES, capabilities_for
from apps.core.demo import is_demo_user
from apps.core.models import Site
from apps.core.permissions import require, resolve_membership

from .models import ApiToken, Invitation, Membership, Organization, User


class AuthThrottle(SimpleRateThrottle):
    """Per-IP limit on credential endpoints."""

    scope = "auth"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


def membership_payload(m):
    return {
        "organization": {
            "id": m.organization.id,
            "name": m.organization.name,
            "slug": m.organization.slug,
            "kind": m.organization.kind,
            "is_demo": m.organization.is_demo,
            "read_only": bool(m.organization.is_demo and settings.DEMO_READ_ONLY),
            "currency": m.organization.currency,
        },
        "roles": m.roles,
        "title": m.title,
        "scope_site": m.scope_site and {"id": m.scope_site.id, "name": m.scope_site.name, "path": m.scope_site.path},
        "capabilities": capabilities_for(m.roles),
    }


def me_payload(user):
    memberships = Membership.objects.select_related("organization", "scope_site").filter(user=user, active=True, organization__active=True)
    return {
        "id": user.id,
        "email": user.email,
        "display_name": user.display_name,
        "preferred_language": user.preferred_language,
        "directory_visible": user.directory_visible,
        "memberships": [membership_payload(m) for m in memberships],
    }


class OrgInput(serializers.Serializer):
    name = serializers.CharField(max_length=200)
    kind = serializers.ChoiceField(choices=[k for k, _ in Organization.KINDS], default="postal_network")
    state = serializers.CharField(max_length=80, required=False, allow_blank=True)


class RegisterInput(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True)
    display_name = serializers.CharField(max_length=120)
    organization = OrgInput(required=False)
    invitation = serializers.CharField(required=False)

    def validate_email(self, value):
        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError("An account with this email already exists.")
        return value.lower()

    def validate(self, attrs):
        if not attrs.get("organization") and not attrs.get("invitation"):
            raise serializers.ValidationError("Create an institution or use an invitation link.")
        password_validation.validate_password(attrs["password"], User(email=attrs["email"], display_name=attrs["display_name"]))
        return attrs


def create_organization(user, data):
    org = Organization.objects.create(name=data["name"], kind=data.get("kind", "postal_network"), state=data.get("state", ""))
    Membership.objects.create(user=user, organization=org, roles=[ADMIN_ROLE], title="Administrator")
    root = Site.objects.create(organization=org, kind="central", name=data["name"], code="HQ", created_by=user)
    from apps.operations.analytics import seed_defaults
    from apps.research.views import ensure_research_workspace

    from apps.brsr.views import seed_brsr

    seed_defaults(org, user)
    seed_brsr(org, user)
    ensure_research_workspace(org, user)
    return org, root


def accept_invitation(user, raw):
    inv = Invitation.find(raw)
    if inv is None:
        raise exceptions.ValidationError({"invitation": "This invitation is invalid, used or expired."})
    if inv.email.lower() != user.email.lower():
        raise exceptions.ValidationError({"invitation": "This invitation was issued to a different email address."})
    if inv.organization.is_demo or is_demo_user(user):
        raise exceptions.ValidationError({"invitation": "Sample accounts and real workspaces cannot be mixed."})
    Membership.objects.update_or_create(user=user, organization=inv.organization,
                                        defaults={"roles": inv.roles, "scope_site": inv.scope_site, "active": True})
    inv.accepted_at = timezone.now()
    inv.save(update_fields=["accepted_at"])
    return inv.organization


@api_view(["GET"])
@permission_classes([permissions.AllowAny])
def csrf(request):
    return Response({"csrfToken": get_token(request), "product": settings.PRODUCT_NAME, "demo": settings.DEMO_WORKSPACE_ENABLED})


class RegisterView(APIView):
    permission_classes = [permissions.AllowAny]
    throttle_classes = [AuthThrottle]

    @transaction.atomic
    def post(self, request):
        data = RegisterInput(data=request.data)
        data.is_valid(raise_exception=True)
        v = data.validated_data
        user = User.objects.create_user(v["email"], v["password"], display_name=v["display_name"])
        if v.get("invitation"):
            org = accept_invitation(user, v["invitation"])
        else:
            org, _ = create_organization(user, v["organization"])
        login(request, user)
        record(request, "auth.register", user, organization=org, summary="Account registered")
        return Response(me_payload(user), status=status.HTTP_201_CREATED)


class LoginView(APIView):
    permission_classes = [permissions.AllowAny]
    throttle_classes = [AuthThrottle]

    def post(self, request):
        email = str(request.data.get("email", "")).lower().strip()
        user = authenticate(request, username=email, password=request.data.get("password", ""))
        if user is None:
            record(request, "auth.login_failed", None, data={"email_domain": email.split("@")[-1][:60]})
            raise exceptions.AuthenticationFailed("Email or password is incorrect.")
        payload = me_payload(user)
        if request.data.get("mode") == "token":
            payload["token"] = ApiToken.issue(user, label=str(request.data.get("device", "mobile"))[:80])
        else:
            login(request, user)
        record(request, "auth.login", user, summary="Signed in")
        return Response(payload)


@api_view(["POST"])
@permission_classes([permissions.AllowAny])
def logout_view(request):
    if request.auth is not None and isinstance(request.auth, ApiToken):
        request.auth.delete()
    logout(request)
    return Response({"ok": True})


class MeView(APIView):
    def get_permissions(self):
        # Anonymous visitors get `null` instead of a 401 so the sign-in page loads without console errors.
        return [permissions.AllowAny()] if self.request.method == "GET" else super().get_permissions()

    def get(self, request):
        return Response(me_payload(request.user) if request.user.is_authenticated else None)

    def patch(self, request):
        user = request.user
        for field in ("display_name", "preferred_language", "directory_visible"):
            if field in request.data:
                setattr(user, field, request.data[field])
        user.full_clean(exclude=["password"])
        user.save()
        return Response(me_payload(user))


@api_view(["POST"])
def change_password(request):
    user = request.user
    if not user.check_password(request.data.get("current_password", "")):
        raise exceptions.ValidationError({"current_password": "Current password is incorrect."})
    new = request.data.get("new_password", "")
    password_validation.validate_password(new, user)
    user.set_password(new)
    user.save()
    ApiToken.objects.filter(user=user).delete()
    login(request, user)
    record(request, "auth.password_changed", user)
    return Response({"ok": True})


@api_view(["POST"])
@transaction.atomic
def delete_account(request):
    """Data deletion workflow: anonymise the account; institutional records keep a neutral author."""
    user = request.user
    if not user.check_password(request.data.get("password", "")):
        raise exceptions.ValidationError({"password": "Password is incorrect."})
    for m in Membership.objects.filter(user=user, active=True):
        if ADMIN_ROLE in m.roles and not Membership.with_role(m.organization, ADMIN_ROLE, exclude_user=user):
            raise exceptions.ValidationError({"detail": f"Assign another administrator for {m.organization.name} first."})
    record(request, "auth.account_deleted", user, summary="Account anonymised")
    ApiToken.objects.filter(user=user).delete()
    Membership.objects.filter(user=user).update(active=False)
    user.email = f"deleted-{user.pk}@invalid.local"
    user.display_name = "Former member"
    user.is_active = False
    user.set_unusable_password()
    user.save()
    logout(request)
    return Response({"ok": True})


class OrganizationView(APIView):
    def get(self, request):
        m = resolve_membership(request)
        org = m.organization
        return Response({"id": org.id, "name": org.name, "slug": org.slug, "kind": org.kind, "state": org.state,
                         "currency": org.currency, "financial_year_start_month": org.financial_year_start_month,
                         "is_demo": org.is_demo, "settings": org.settings, "roles": ROLES})

    def patch(self, request):
        m = require(request, "org.manage")
        org = m.organization
        for f in ("name", "state", "kind", "financial_year_start_month", "settings"):
            if f in request.data:
                setattr(org, f, request.data[f])
        org.full_clean(exclude=["slug"])
        org.save()
        record(request, "org.update", org)
        return self.get(request)

    @transaction.atomic
    def post(self, request):
        data = OrgInput(data=request.data)
        data.is_valid(raise_exception=True)
        org, _ = create_organization(request.user, data.validated_data)
        record(request, "org.create", org, organization=org)
        return Response(me_payload(request.user), status=status.HTTP_201_CREATED)


class MemberSerializer(serializers.ModelSerializer):
    email = serializers.EmailField(source="user.email", read_only=True)
    display_name = serializers.CharField(source="user.display_name", read_only=True)
    user_id = serializers.IntegerField(source="user.id", read_only=True)

    class Meta:
        model = Membership
        fields = ["id", "user_id", "email", "display_name", "roles", "title", "department", "scope_site", "backup", "active", "joined_at"]


class MembersView(APIView):
    def get(self, request):
        m = require(request, "members.view")
        qs = Membership.objects.select_related("user").filter(organization=m.organization).order_by("user__display_name")
        return Response(MemberSerializer(qs, many=True).data)

    @transaction.atomic
    def patch(self, request, pk):
        m = require(request, "members.manage")
        target = Membership.objects.select_for_update().filter(organization=m.organization, pk=pk).first()
        if target is None:
            raise exceptions.NotFound()
        roles = request.data.get("roles", target.roles)
        if not roles or any(r not in ROLES for r in roles):
            raise exceptions.ValidationError({"roles": "Choose at least one valid role."})
        active = bool(request.data.get("active", target.active))
        removing_admin = ADMIN_ROLE in target.roles and (ADMIN_ROLE not in roles or not active)
        if removing_admin and not Membership.with_role(m.organization, ADMIN_ROLE, exclude_user=target.user):
            raise exceptions.ValidationError({"roles": "An organization must keep at least one active administrator."})
        scope_id = request.data.get("scope_site", target.scope_site_id)
        if scope_id and not Site.objects.filter(organization=m.organization, pk=scope_id).exists():
            raise exceptions.ValidationError({"scope_site": "Unknown site."})
        before = {"roles": target.roles, "active": target.active, "scope_site": target.scope_site_id}
        target.roles, target.active, target.scope_site_id = roles, active, scope_id or None
        target.title = request.data.get("title", target.title)
        target.save()
        record(request, "member.update", target, {"before": before, "after": {"roles": roles, "active": active, "scope_site": scope_id}})
        return Response(MemberSerializer(target).data)


class InvitationsView(APIView):
    def get(self, request):
        m = require(request, "members.manage")
        qs = Invitation.objects.filter(organization=m.organization).order_by("-created_at")[:200]
        return Response([{"id": i.id, "email": i.email, "roles": i.roles, "expires_at": i.expires_at,
                          "accepted_at": i.accepted_at, "revoked": i.revoked} for i in qs])

    def post(self, request):
        m = require(request, "members.manage")
        email = serializers.EmailField().run_validation(request.data.get("email"))
        roles = request.data.get("roles") or []
        if not roles or any(r not in ROLES for r in roles):
            raise exceptions.ValidationError({"roles": "Choose at least one valid role."})
        scope = request.data.get("scope_site")
        if scope and not Site.objects.filter(organization=m.organization, pk=scope).exists():
            raise exceptions.ValidationError({"scope_site": "Unknown site."})
        inv, raw = Invitation.issue(organization=m.organization, email=email.lower(), roles=roles, scope_site_id=scope, invited_by=request.user)
        record(request, "invitation.create", inv, {"roles": roles})
        # No e-mail provider is configured by default; the administrator shares this one-time link.
        return Response({"id": inv.id, "token": raw, "accept_path": f"/accept-invite?token={raw}", "expires_at": inv.expires_at}, status=201)

    def delete(self, request, pk):
        m = require(request, "members.manage")
        updated = Invitation.objects.filter(organization=m.organization, pk=pk).update(revoked=True)
        if not updated:
            raise exceptions.NotFound()
        return Response(status=204)


@api_view(["POST"])
@permission_classes([permissions.AllowAny])
@throttle_classes([AuthThrottle])
def accept_invite(request):
    """Existing, signed-in users accept here; new users register with `invitation`."""
    if not request.user.is_authenticated:
        raise exceptions.NotAuthenticated("Sign in or create an account to accept this invitation.")
    org = accept_invitation(request.user, str(request.data.get("token", "")))
    record(request, "invitation.accept", org, organization=org)
    return Response(me_payload(request.user))


@api_view(["GET"])
@permission_classes([permissions.AllowAny])
def invitation_info(request):
    inv = Invitation.find(str(request.query_params.get("token", "")))
    if inv is None:
        raise exceptions.NotFound("This invitation is invalid, used or expired.")
    return Response({"organization": inv.organization.name, "email": inv.email, "roles": inv.roles})


@api_view(["POST"])
@permission_classes([permissions.AllowAny])
@throttle_classes([AuthThrottle])
def demo_login(request):
    """Sign into the public sample workspace (fictional data) as a chosen role."""
    if not settings.DEMO_WORKSPACE_ENABLED:
        raise exceptions.NotFound()
    role = str(request.data.get("role", "director"))
    demo = Organization.objects.filter(is_demo=True, active=True).first()
    found = Membership.with_role(demo, role) if demo else []
    # Only sample-only accounts may be entered this way: never a person who also belongs to a real workspace.
    found = [m for m in found if is_demo_user(m.user)]
    m = found[0] if found else None
    if m is None:
        raise exceptions.NotFound("The sample workspace has not been seeded. Run `manage.py seed_demo`.")
    login(request, m.user, backend="django.contrib.auth.backends.ModelBackend")
    request.session.set_expiry(settings.DEMO_SESSION_SECONDS)
    payload = me_payload(m.user)
    if request.data.get("mode") == "token":
        payload["token"] = ApiToken.issue(m.user, label="demo", days=1)
    return Response(payload)
