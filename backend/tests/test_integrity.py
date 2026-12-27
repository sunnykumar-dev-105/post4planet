"""Security and integrity regressions: cross-tenant references, malformed optimizer input, jurisdiction,
tokens, audit immutability and sensitive-field exposure."""
from datetime import timedelta

from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import ApiToken, Membership
from apps.core.models import AuditEvent, Site
from apps.operations.models import Indicator, Meter

from .conftest import PASSWORD
from .test_workflows import build_plan


def approved_plan(campus):
    run, c = build_plan(campus)
    so, director = campus["sustainability_officer"], campus["director"]
    assert so.post(f"/api/plans/{run['id']}/submit/").status_code == 200
    assert director.post(f"/api/plans/{run['id']}/approve/", {"note": "ok"}).status_code == 200
    return run


def test_plan_conversion_refuses_owner_from_another_tenant(campus, institution):
    other = institution("Other Org")
    run = approved_plan(campus)
    director = campus["director"]
    for bad in (other["admin"].user.id, "abc", 10**9):
        r = director.post(f"/api/plans/{run['id']}/convert/", {"owner": bad})
        assert r.status_code == 400 and "owner" in str(r.json()), (bad, r.content)
    assert director.post(f"/api/plans/{run['id']}/convert/", {"budget": "not-a-number"}).status_code == 400
    ok = director.post(f"/api/plans/{run['id']}/convert/", {"owner": campus["finance"].user.id})
    assert ok.status_code == 201, ok.content
    owners = {p["owner"] for p in director.get("/api/projects/").json()["results"]}
    assert owners == {campus["finance"].user.id}


def test_plan_cannot_be_converted_twice(campus):
    run = approved_plan(campus)
    director = campus["director"]
    assert director.post(f"/api/plans/{run['id']}/convert/").status_code == 201
    assert director.post(f"/api/plans/{run['id']}/convert/").status_code == 400
    assert director.post(f"/api/plans/{run['id']}/reject/", {"note": "late"}).status_code == 400


def test_candidate_input_validation(campus):
    so = campus["sustainability_officer"]
    base = {"title": "X", "category": "energy", "capital_cost": 1000}
    for extra, field in [({"capital_cost": -1}, "capital_cost"), ({"annual_om": -5}, "annual_om"),
                         ({"lifetime_years": 0}, "lifetime_years"), ({"social_score": 50}, "social_score"),
                         ({"capital_profile": {"x": 10}}, "Capital profile"), ({"capital_profile": {"0": -10}}, "Capital profile"),
                         ({"capital_profile": {"0": "NaN"}}, "Capital profile"), ({"capital_profile": [1, 2]}, "Capital profile")]:
        r = so.post("/api/candidates/", {**base, **extra})
        assert r.status_code == 400 and field in str(r.json()), (extra, r.content)
    good = so.post("/api/candidates/", {**base, "capital_profile": {"0": 600, "1": "400.0"}})
    assert good.status_code == 201, good.content


def test_dependency_cycles_are_refused(campus):
    so = campus["sustainability_officer"]
    a = so.post("/api/candidates/", {"title": "A", "category": "energy", "capital_cost": 1}).json()
    b = so.post("/api/candidates/", {"title": "B", "category": "energy", "capital_cost": 1, "depends_on": [a["id"]]}).json()
    r = so.patch(f"/api/candidates/{a['id']}/", {"depends_on": [b["id"]]})
    assert r.status_code == 400 and "cycle" in str(r.json())
    r = so.patch(f"/api/candidates/{a['id']}/", {"depends_on": [a["id"]]})
    assert r.status_code == 400


def test_scenario_input_validation_and_weighted_run(campus):
    so = campus["sustainability_officer"]
    so.post("/api/candidates/", {"title": "LED", "category": "energy", "capital_cost": 1000, "annual_benefit": 400, "energy_kwh_year": 900})
    for extra, field in [({"budget": -1}, "budget"), ({"horizon_years": 0}, "horizon_years"), ({"benefit_factor": -1}, "benefit_factor"),
                         ({"weights": {"bogus": 1}}, "weights"), ({"weights": {"npv": "abc"}}, "weights"),
                         ({"budgets_by_year": {"0": -100}}, "Yearly budget"), ({"discount_rate": 3}, "discount_rate")]:
        r = so.post("/api/scenarios/", {"name": "S", "objective": "npv", **extra})
        assert r.status_code == 400 and field in str(r.json()), (extra, r.content)
    sc = so.post("/api/scenarios/", {"name": "W", "objective": "weighted", "budget": 5000, "weights": {"npv": 1, "energy": "0.5"}})
    assert sc.status_code == 201, sc.content
    run = so.post(f"/api/scenarios/{sc.json()['id']}/run/")
    assert run.status_code in (200, 201) and run.json()["solver_status"] == "OPTIMAL", run.content


def test_meters_outside_jurisdiction_cannot_be_used(campus):
    org, root = campus["org"], campus["root"]
    a = Site.objects.create(organization=org, parent=root, kind="building", name="A", code="A")
    b = Site.objects.create(organization=org, parent=root, kind="building", name="B", code="B")
    elec = Indicator.objects.get(organization=org, code="ENV.ELEC.GRID")
    meter_b = Meter.objects.create(organization=org, site=b, kind="electricity", identifier="M-B", unit="kWh", indicator=elec)
    meter_a = Meter.objects.create(organization=org, site=a, kind="electricity", identifier="M-A", unit="kWh", indicator=elec)
    fm = campus["facility_manager"]
    Membership.objects.filter(user=fm.user, organization=org).update(scope_site=a)
    assert fm.post("/api/devices/", {"meter": meter_b.id, "name": "Logger"}).status_code == 403
    assert fm.post("/api/devices/", {"meter": "x", "name": "Logger"}).status_code == 400
    assert fm.post("/api/devices/", {"meter": meter_a.id, "name": "Logger"}).status_code == 201


def test_expired_and_unknown_tokens_are_rejected(campus):
    user = campus["student"].user
    raw = ApiToken.issue(user, days=1)
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {raw}", HTTP_X_ORGANIZATION=campus["org"].slug)
    assert c.get("/api/auth/me/").status_code == 200
    ApiToken.objects.filter(user=user).update(expires_at=timezone.now() - timedelta(seconds=1))
    assert c.get("/api/auth/me/").status_code == 401
    c.credentials(HTTP_AUTHORIZATION="Bearer not-a-token")
    assert c.get("/api/auth/me/").status_code == 401
    assert not ApiToken.objects.filter(key_hash=raw).exists()  # stored hashed, never raw


def test_audit_log_is_read_only(campus):
    admin = campus["admin"]
    admin.patch("/api/org/", {"name": "Alpha Renamed"})
    ev = AuditEvent.objects.filter(organization=campus["org"]).first()
    assert ev is not None
    assert admin.patch(f"/api/audit/{ev.id}/", {"summary": "tampered"}).status_code == 405
    assert admin.delete(f"/api/audit/{ev.id}/").status_code == 405
    assert admin.post("/api/audit/", {"action": "fake"}).status_code == 405
    assert campus["student"].get("/api/audit/").status_code == 403


def test_member_and_me_payloads_do_not_expose_secrets(campus):
    admin = campus["admin"]
    body = str(admin.get("/api/members/").json()) + str(admin.get("/api/auth/me/").json())
    for secret in ("password", "pbkdf2", "key_hash", "token_hash", PASSWORD):
        assert secret not in body
