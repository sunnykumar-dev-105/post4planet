"""Guard rails for the public sample workspace.

Sample sessions are shared by every visitor, so a sample user must never be able to
reach real organisations, change workspace administration, exhaust storage or cost money.

Policy (applies only to users whose every active membership is in an ``is_demo`` organisation):

* ``DEMO_READ_ONLY`` (default: on unless ``DJANGO_DEBUG``): every write is refused except
  signing in or out. Visitors can explore every screen with fictional data.
* Sandbox mode (``DEMO_READ_ONLY=0``, for local development and the end-to-end suite):
  ordinary writes are allowed but administration, account, token, import, device and
  delete endpoints are refused; request bodies are capped at ``DEMO_UPLOAD_MAX_BYTES``;
  each sample organisation gets ``DEMO_WRITES_PER_HOUR`` writes and at most
  ``DEMO_MAX_EVIDENCE_FILES`` evidence files. ``manage.py seed_demo --reset`` restores it.
"""
from django.conf import settings
from django.core.cache import cache
from django.http import JsonResponse

from apps.accounts.authentication import BearerTokenAuthentication

SAFE = {"GET", "HEAD", "OPTIONS"}
# Writes a sample session may always make (sign in, sign out, CSRF bootstrap, register a real account).
ALWAYS_ALLOWED = ("auth/login/", "auth/logout/", "auth/demo/", "auth/csrf/", "auth/register/")
# Never available to sample sessions, even in sandbox mode.
PRIVILEGED = (
    "auth/password/", "auth/delete-account/", "auth/accept-invite/", "org/", "members/", "invitations/",
    "devices/push/", "research/setup/", "readings-import/", "audit/",
)


def is_demo_user(user):
    if not getattr(user, "is_authenticated", False):
        return False
    orgs = list(user.memberships.filter(active=True).values_list("organization__is_demo", flat=True))
    return bool(orgs) and all(orgs)


def _deny(status, message, code):
    return JsonResponse({"detail": message, "code": code}, status=status)


def _resolve_user(request):
    """Session user, or the bearer-token user (DRF authenticates later, so resolve it here)."""
    user = getattr(request, "user", None)
    if getattr(user, "is_authenticated", False):
        return user
    if request.META.get("HTTP_AUTHORIZATION", "").startswith("Bearer "):
        try:
            found = BearerTokenAuthentication().authenticate(request)
        except Exception:  # invalid tokens are rejected by DRF with a proper 401
            return None
        return found[0] if found else None
    return None


def demo_decision(request, user):
    """Return a refusal response for this request from a sample user, or None to let it through."""
    path = request.path[len("/api/"):] if request.path.startswith("/api/") else request.path.lstrip("/")
    if request.method in SAFE or path.startswith(ALWAYS_ALLOWED):
        return None
    if settings.DEMO_READ_ONLY:
        return _deny(403, "The public sample workspace is read-only. Create your own workspace to save work.", "demo_read_only")
    if request.method == "DELETE" or path.startswith(PRIVILEGED):
        return _deny(403, "This action is not available in the public sample workspace.", "demo_forbidden")
    if path.startswith("assistant/ask/") and settings.ASSISTANT_PROVIDER:
        return _deny(403, "The external assistant is not available in the public sample workspace.", "demo_forbidden")
    try:
        size = int(request.META.get("CONTENT_LENGTH") or 0)
    except ValueError:
        size = 0
    if size > settings.DEMO_UPLOAD_MAX_BYTES:
        return _deny(413, f"Sample workspace uploads are limited to {settings.DEMO_UPLOAD_MAX_BYTES // 1024} KB.", "demo_too_large")
    org_ids = list(user.memberships.filter(active=True).values_list("organization_id", flat=True))
    if path.startswith("evidence/") and request.method == "POST":
        from apps.evidence.models import EvidenceFile
        if EvidenceFile.objects.filter(organization_id__in=org_ids).count() >= settings.DEMO_MAX_EVIDENCE_FILES:
            return _deny(429, "The sample workspace is full. It is reset regularly; try again later.", "demo_quota")
    for oid in org_ids:
        key = f"demo-writes:{oid}"
        cache.add(key, 0, timeout=3600)
        try:
            used = cache.incr(key)
        except ValueError:
            cache.set(key, 1, timeout=3600)
            used = 1
        if used > settings.DEMO_WRITES_PER_HOUR:
            return _deny(429, "The sample workspace has reached its hourly limit. Try again later.", "demo_quota")
    return None


class DemoGuardMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.method not in SAFE and request.path.startswith("/api/"):
            user = _resolve_user(request)
            if user is not None and is_demo_user(user):
                refusal = demo_decision(request, user)
                if refusal is not None:
                    return refusal
        return self.get_response(request)
