"""Public sample workspace: shared visitors must not reach real data, administration or unbounded storage."""
import pytest
from rest_framework.test import APIClient

from apps.accounts.models import Invitation, Membership, Organization, User
from apps.evidence.models import EvidenceFile

ADMIN = "central_admin"


@pytest.fixture
def demo(db, settings):
    settings.DEMO_WORKSPACE_ENABLED = True
    settings.DEMO_READ_ONLY = True
    org = Organization.objects.create(name="Sample (fictional)", is_demo=True)
    u = User.objects.create_user("admin@demo.sample.local", None, display_name="Sample admin")
    Membership.objects.create(user=u, organization=org, roles=[ADMIN])
    return org, u


def enter(mode=None):
    c = APIClient(enforce_csrf_checks=False)
    body = {"role": ADMIN}
    if mode:
        body["mode"] = mode
    r = c.post("/api/auth/demo/", body, format="json")
    assert r.status_code == 200, r.content
    if mode == "token":
        c = APIClient()
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.json()['token']}")
    return c, r


def test_sample_workspace_is_off_and_read_only_by_default_in_production():
    """Import settings in a clean process: no DEBUG, no .env, no DEMO_* variables."""
    import os
    import subprocess
    import sys
    from pathlib import Path
    env = {k: v for k, v in os.environ.items() if not k.startswith(("DEMO_", "DJANGO_DEBUG"))}
    env["ALLOW_EPHEMERAL_SECRET_KEY"] = "1"
    code = ("import dotenv; dotenv.load_dotenv = lambda *a, **k: None; import config.settings as s; "
            "print(s.DEBUG, s.DEMO_WORKSPACE_ENABLED, s.DEMO_READ_ONLY)")
    out = subprocess.run(  # noqa: S603 - fixed interpreter and arguments
        [sys.executable, "-c", code], cwd=Path(__file__).resolve().parents[1], env=env,
        capture_output=True, text=True, check=True).stdout.split()
    assert out == ["False", "False", "True"]


def test_disabled_sample_cannot_be_entered(demo, settings):
    settings.DEMO_WORKSPACE_ENABLED = False
    assert APIClient().post("/api/auth/demo/", {"role": ADMIN}, format="json").status_code == 404


def test_read_only_sample_allows_reading_and_signing_out_but_no_writes(demo):
    c, r = enter()
    assert c.get("/api/auth/me/").status_code == 200
    w = c.post("/api/notifications/read/", {}, format="json")
    assert w.status_code == 403 and w.json()["code"] == "demo_read_only"
    assert c.patch("/api/org/", {"name": "Hijacked"}, format="json").status_code == 403
    assert Organization.objects.get(pk=demo[0].pk).name == "Sample (fictional)"
    assert c.post("/api/auth/logout/", {}, format="json").status_code in (200, 204)


def test_read_only_also_applies_to_bearer_tokens(demo):
    c, _ = enter("token")
    r = c.post("/api/notifications/read/", {}, format="json", HTTP_X_ORGANIZATION=demo[0].slug)
    assert r.status_code == 403 and r.json()["code"] == "demo_read_only"


def test_sample_session_is_short_lived(demo, settings):
    c, _ = enter()
    assert 0 < c.session.get_expiry_age() <= settings.DEMO_SESSION_SECONDS


def test_sandbox_allows_ordinary_writes_but_not_administration(demo, settings):
    settings.DEMO_READ_ONLY = False
    c, _ = enter()
    h = {"HTTP_X_ORGANIZATION": demo[0].slug}
    assert c.post("/api/notifications/read/", {}, format="json", **h).status_code == 200
    for method, url, body in [
        ("patch", "/api/org/", {"name": "Hijacked"}),
        ("post", "/api/invitations/", {"email": "x@example.com", "roles": [ADMIN]}),
        ("post", "/api/members/", {"email": "x@example.com"}),
        ("post", "/api/auth/password/", {"current_password": "x", "new_password": "y"}),
        ("post", "/api/auth/delete-account/", {}),
        ("post", "/api/devices/push/", {"token": "abc"}),
        ("delete", "/api/issues/1/", None),
    ]:
        r = getattr(c, method)(url, body, format="json", **h)
        assert r.status_code == 403 and r.json()["code"] == "demo_forbidden", (url, r.status_code)
    assert Organization.objects.get(pk=demo[0].pk).name == "Sample (fictional)"
    assert not Invitation.objects.filter(organization=demo[0]).exists()


def test_sandbox_limits_upload_size_and_write_volume(demo, settings):
    settings.DEMO_READ_ONLY = False
    settings.DEMO_UPLOAD_MAX_BYTES = 1024
    settings.DEMO_WRITES_PER_HOUR = 3
    c, _ = enter()
    h = {"HTTP_X_ORGANIZATION": demo[0].slug}
    big = c.post("/api/notifications/read/", {"pad": "x" * 4096}, format="json", **h)
    assert big.status_code == 413
    codes = [c.post("/api/notifications/read/", {}, format="json", **h).status_code for _ in range(4)]
    assert codes[:3] == [200, 200, 200] and codes[3] == 429


def test_sandbox_caps_stored_evidence(demo, settings):
    settings.DEMO_READ_ONLY = False
    settings.DEMO_MAX_EVIDENCE_FILES = 0
    c, _ = enter()
    r = c.post("/api/evidence/", {}, format="multipart", HTTP_X_ORGANIZATION=demo[0].slug)
    assert r.status_code == 429 and r.json()["code"] == "demo_quota"
    assert not EvidenceFile.objects.filter(organization=demo[0]).exists()


def test_sample_session_cannot_reach_a_real_workspace(demo, institution, settings):
    settings.DEMO_READ_ONLY = False
    real = institution("Real College")
    c, _ = enter()
    h = {"HTTP_X_ORGANIZATION": real["org"].slug}
    assert c.get("/api/sites/", **h).status_code in (403, 404)
    assert c.get("/api/evidence/", **h).status_code in (403, 404)
    assert c.post("/api/notifications/read/", {}, format="json", **h).status_code in (403, 404)


def test_people_with_a_real_membership_are_never_entered_as_sample_users(demo, institution, settings):
    real = institution("Real College")
    org, sample_user = demo
    Membership.objects.filter(user=sample_user).delete()
    Membership.objects.create(user=real["admin"].user, organization=org, roles=[ADMIN])
    r = APIClient().post("/api/auth/demo/", {"role": ADMIN}, format="json")
    assert r.status_code == 404


def test_sample_and_real_workspaces_cannot_be_joined_by_invitation(demo, institution):
    org, sample_user = demo
    _, raw = Invitation.issue(organization=org, email="person@example.com", roles=[ADMIN], invited_by=sample_user)
    person = User.objects.create_user("person@example.com", "correct-horse-battery-9")
    c = APIClient()
    c.force_authenticate(person)
    r = c.post("/api/auth/accept-invite/", {"token": raw}, format="json")
    assert r.status_code == 400
    assert not Membership.objects.filter(user=person, organization=org).exists()


def test_maintenance_rebuilds_an_expired_sample_only(demo, settings, monkeypatch):
    from datetime import timedelta

    from django.core.management import call_command
    from django.utils import timezone

    from apps.core.management.commands import run_maintenance

    calls = []
    monkeypatch.setattr(run_maintenance, "call_command", lambda name, **kw: calls.append((name, kw.get("reset"))))
    settings.DEMO_RESET_HOURS = 24
    call_command("run_maintenance")
    assert calls == []
    Organization.objects.filter(pk=demo[0].pk).update(created_at=timezone.now() - timedelta(hours=25))
    call_command("run_maintenance")
    assert calls == [("seed_demo", True)]
    settings.DEMO_RESET_HOURS = 0
    call_command("run_maintenance")
    assert len(calls) == 1
