"""Acceptance 1-4 and 23: registration, onboarding, roles, cross-organization isolation and API authorization."""
from rest_framework.test import APIClient

from apps.core.models import Site
from apps.operations.models import Indicator

from .conftest import PASSWORD


def test_register_creates_institution_with_admin_and_defaults(db):
    c = APIClient()
    r = c.post("/api/auth/register/", {"email": "Head@Example.test", "password": PASSWORD, "display_name": "Head",
                                       "organization": {"name": "Riverside School", "kind": "postal_network"}}, format="json")
    assert r.status_code == 201
    m = r.json()["memberships"][0]
    assert m["roles"] == ["central_admin"] and "members.manage" in m["capabilities"]
    org_slug = m["organization"]["slug"]
    assert Site.objects.filter(organization__slug=org_slug, code="HQ").exists()
    assert Indicator.objects.filter(organization__slug=org_slug, code="ENV.ELEC.GRID").exists()
    # Session persists: /me works without re-authenticating.
    assert c.get("/api/auth/me/").json()["email"] == "head@example.test"


def test_weak_password_and_duplicate_email_rejected(db):
    c = APIClient()
    bad = c.post("/api/auth/register/", {"email": "a@b.test", "password": "password", "display_name": "A", "organization": {"name": "X", "kind": "postal_network"}}, format="json")
    assert bad.status_code == 400
    ok = c.post("/api/auth/register/", {"email": "a@b.test", "password": PASSWORD, "display_name": "A", "organization": {"name": "X", "kind": "postal_network"}}, format="json")
    assert ok.status_code == 201
    dup = APIClient().post("/api/auth/register/", {"email": "A@b.test", "password": PASSWORD, "display_name": "A2", "organization": {"name": "Y", "kind": "postal_network"}}, format="json")
    assert dup.status_code == 400


def test_login_logout_and_wrong_password(campus):
    c = APIClient()
    assert c.post("/api/auth/login/", {"email": "student@alpha-postal.test", "password": "nope"}, format="json").status_code in (401, 403)
    r = c.post("/api/auth/login/", {"email": "student@alpha-postal.test", "password": PASSWORD}, format="json")
    assert r.status_code == 200
    assert c.get("/api/auth/me/").status_code == 200
    c.post("/api/auth/logout/")
    assert c.get("/api/auth/me/").content in (b"", b"null")  # anonymous: no user


def test_mobile_token_login_and_revocation(campus):
    c = APIClient()
    tok = c.post("/api/auth/login/", {"email": "maintenance@alpha-postal.test", "password": PASSWORD, "mode": "token"}, format="json").json()["token"]
    m = APIClient()
    m.credentials(HTTP_AUTHORIZATION=f"Bearer {tok}")
    assert m.get("/api/auth/me/").status_code == 200
    m.post("/api/auth/logout/")
    assert m.get("/api/auth/me/").status_code == 401  # a revoked bearer token is rejected outright


def test_invitation_flow_assigns_role(campus):
    admin = campus["admin"]
    r = admin.post("/api/invitations/", {"email": "newteacher@x.test", "roles": ["office_manager"]})
    assert r.status_code == 201
    token = r.json()["token"]
    info = APIClient().get(f"/api/auth/invitation/?token={token}").json()
    assert info["roles"] == ["office_manager"]
    c = APIClient()
    reg = c.post("/api/auth/register/", {"email": "newteacher@x.test", "password": PASSWORD, "display_name": "T", "invitation": token}, format="json")
    assert reg.status_code == 201
    assert reg.json()["memberships"][0]["roles"] == ["office_manager"]
    # One-time: the same link cannot be reused.
    again = APIClient().post("/api/auth/register/", {"email": "other@x.test", "password": PASSWORD, "display_name": "O", "invitation": token}, format="json")
    assert again.status_code == 400


def test_role_specific_access(campus):
    assert campus["student"].get("/api/budgets/").status_code == 403
    assert campus["finance"].get("/api/budgets/").status_code == 200
    assert campus["student"].get("/api/audit/").status_code == 403
    assert campus["auditor"].get("/api/audit/").status_code == 200
    assert campus["student"].post("/api/services/", {"category": "library", "name": "x", "metric": "y", "floor_value": 1}).status_code == 403
    assert campus["teacher"].post("/api/members/", {}).status_code in (403, 405)
    assert campus["student"].get("/api/brsr/compute/").status_code == 403
    assert campus["director"].get("/api/brsr/compute/").status_code == 200
    assert campus["staff"].patch(f"/api/members/{campus['admin'].user.memberships.first().id}/", {"roles": ["staff"]}).status_code == 403


def test_last_admin_cannot_be_removed(campus):
    admin = campus["admin"]
    mid = admin.user.memberships.first().id
    r = admin.patch(f"/api/members/{mid}/", {"roles": ["staff"]})
    assert r.status_code == 400


def test_cross_organization_isolation(institution):
    a = institution("Org A", roles=["facility_manager", "student"])
    b = institution("Org B", roles=["facility_manager"])
    site_a = Site.objects.create(organization=a["org"], parent=a["root"], kind="head_office", name="A Block", code="ABLK")
    asset = a["facility_manager"].post("/api/assets/", {"site": site_a.id, "category": "fan", "name": "Fan"}).json()
    # B cannot read, list, or link to A's objects, even with the right ids.
    assert b["facility_manager"].get(f"/api/assets/{asset['id']}/").status_code == 404
    assert asset["id"] not in [x["id"] for x in b["facility_manager"].get("/api/assets/").json()["results"]]
    r = b["facility_manager"].post("/api/assets/", {"site": site_a.id, "category": "fan", "name": "Sneaky"})
    assert r.status_code == 400
    # Naming the other organization in the header gives no access.
    c = APIClient()
    c.force_authenticate(b["facility_manager"].user)
    assert c.get("/api/assets/", HTTP_X_ORGANIZATION=a["org"].slug).status_code == 403
    assert b["facility_manager"].get(f"/api/assets/lookup/?code=P4P:{asset['tag']}").status_code == 404


def test_jurisdiction_scope_limits_sites(institution):
    a = institution("Scoped College", roles=["facility_manager"])
    org = a["org"]
    b1 = Site.objects.create(organization=org, parent=a["root"], kind="head_office", name="B1", code="B1")
    b2 = Site.objects.create(organization=org, parent=a["root"], kind="head_office", name="B2", code="B2")
    m = a["facility_manager"].user.memberships.get(organization=org)
    m.scope_site = b1
    m.save()
    fm = a["facility_manager"]
    assert fm.post("/api/assets/", {"site": b1.id, "category": "fan", "name": "ok"}).status_code == 201
    assert fm.post("/api/assets/", {"site": b2.id, "category": "fan", "name": "no"}).status_code == 403
    codes = [s["code"] for s in fm.get("/api/sites/").json()["results"]]
    assert "B1" in codes and "B2" not in codes


def test_unauthenticated_requests_rejected(db):
    c = APIClient()
    for url in ("/api/evidence/", "/api/command-centre/", "/api/plans/", "/api/sync/"):
        assert c.get(url).status_code in (401, 403)


def test_account_deletion_anonymises(campus):
    s = campus["student"]
    r = s.post("/api/auth/delete-account/", {"password": PASSWORD})
    assert r.status_code == 200
    s.user.refresh_from_db()
    assert not s.user.is_active and s.user.email.endswith("@invalid.local")


def test_purge_organization_removes_only_that_tenant(institution):
    from apps.accounts.models import Organization
    from apps.core.purge import purge_organization
    from apps.operations.models import Asset

    a = institution("Purge A", roles=["facility_manager"])
    b = institution("Purge B", roles=["facility_manager"])
    for x in (a, b):
        site = Site.objects.create(organization=x["org"], parent=x["root"], kind="head_office", name="B", code="B1")
        x["facility_manager"].post("/api/assets/", {"site": site.id, "category": "fan", "name": "Fan"})
    purge_organization(a["org"])
    assert not Organization.objects.filter(pk=a["org"].pk).exists()
    assert Asset.objects.filter(organization=b["org"]).count() == 1


def test_purge_organization_deletes_stored_files(institution, settings, django_capture_on_commit_callbacks):
    from django.core.files.uploadedfile import SimpleUploadedFile

    from apps.core.purge import purge_organization
    from apps.evidence.models import EvidenceFile

    from .conftest import bill_png

    settings.OCR_ENABLED = False
    a = institution("Files A")
    b = institution("Files B")
    for x in (a, b):
        r = x["admin"].post("/api/evidence/", {"file": SimpleUploadedFile("bill.png", bill_png(["SAMPLE BILL"]), content_type="image/png"),
                                               "kind": "other"}, fmt="multipart")
        assert r.status_code == 201, r.content
    mine = EvidenceFile.objects.get(organization=a["org"])
    theirs = EvidenceFile.objects.get(organization=b["org"])
    path, other_path = mine.file.path, theirs.file.path
    with django_capture_on_commit_callbacks(execute=True):
        assert purge_organization(a["org"]) >= 1
    import os
    assert not os.path.exists(path)
    assert os.path.exists(other_path)
