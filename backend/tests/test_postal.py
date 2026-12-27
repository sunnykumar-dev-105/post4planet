"""Post4Planet-specific modules: hierarchy, fair comparison, BRSR studio, fleet, resilience, monthly checklist."""
import uuid
from datetime import date, timedelta
from decimal import Decimal as D

import pytest
from django.utils import timezone

from apps.accounts.models import Membership
from apps.core.models import Site
from apps.network.models import OfficeProfile
from apps.operations.models import Indicator, Reading


@pytest.fixture
def network(institution):
    """HQ -> circle -> 2 divisions; each division has 1 head office, 1 sub office and 3 rural branch offices."""
    p = institution("Network One", roles=["director", "sustainability_officer", "facility_manager", "finance", "student", "auditor", "maintenance", "staff"])
    org, hq = p["org"], p["root"]
    circle = Site.objects.create(organization=org, parent=hq, kind="circle", name="Circle A", code="CA")
    p["divisions"] = []
    elec = Indicator.objects.get(organization=org, code="ENV.ELEC.GRID")
    start = (timezone.localdate().replace(day=1) - timedelta(days=200)).replace(day=1)
    for d in (1, 2):
        div = Site.objects.create(organization=org, parent=circle, kind="division", name=f"Division {d}", code=f"D{d}")
        p["divisions"].append(div)
        for slot, kind, setting, kwh, area, tx in [("HO", "head_office", "urban", 4000, 600, 38000), ("SO", "sub_office", "semi_urban", 1200, 200, 11000),
                                                    ("B1", "branch_office", "rural", 150, 50, 900), ("B2", "branch_office", "rural", 160, 50, 1100), ("B3", "branch_office", "rural", 155, 50, 1000)]:
            s = Site.objects.create(organization=org, parent=div, kind=kind, name=f"{slot} {d}", code=f"D{d}-{slot}", area_m2=area, latitude=D("26.1"), longitude=D("80.1"))
            OfficeProfile.objects.create(organization=org, site=s, setting=setting, climate_zone="composite", ownership="rented", monthly_transactions=tx,
                                         weekly_operating_hours=D(48 if kind != "branch_office" else 24), backup_hours=D(4 if kind != "branch_office" else 0),
                                         connectivity="mobile" if kind == "branch_office" else "fibre")
            for i in range(6):
                a = (start + timedelta(days=32 * i)).replace(day=1)
                b = (a + timedelta(days=32)).replace(day=1) - timedelta(days=1)
                v = kwh * (4 if s.code == "D2-B3" else 1)  # One branch with very high use.
                Reading.objects.create(organization=org, site=s, indicator=elec, period_start=a, period_end=b, value=v, unit="kWh", status="verified" if i < 3 else "confirmed")
    return p


def test_tree_rolls_up_and_jurisdiction_limits_it(network):
    tree = network["director"].get("/api/network/tree/").json()
    nodes = {n["code"]: n for n in tree["nodes"]}
    assert nodes["HQ"]["offices"] == 10 and nodes["CA"]["rural_offices"] == 6
    assert nodes["D1"]["kwh"] == pytest.approx(sum(nodes[f"D1-{x}"]["kwh"] for x in ("HO", "SO", "B1", "B2", "B3")))
    assert nodes["HQ"]["t_co2e"] > 0
    m = Membership.objects.get(user=network["facility_manager"].user)
    m.scope_site = network["divisions"][0]
    m.save()
    scoped = {n["code"] for n in network["facility_manager"].get("/api/network/tree/").json()["nodes"]}
    assert "D1-HO" in scoped and "D2-HO" not in scoped
    other = Site.objects.get(code="D2", organization=network["org"])
    assert network["facility_manager"].get(f"/api/network/tree/?root={other.id}").status_code == 404


def test_fair_comparison_uses_peer_groups_and_refuses_small_groups(network):
    org = network["org"]
    hot = Site.objects.get(organization=org, code="D2-B3")
    r = network["director"].get(f"/api/network/benchmark/?office={hot.id}").json()
    assert r["available"] and r["peer_count"] == 6 and r["criteria"][:2] == ["kind", "setting"]
    assert r["comparisons"]["kwh_per_m2"]["verdict"] == "unusually high"
    assert any("rural" in n.lower() for n in r["notes"])
    normal = Site.objects.get(organization=org, code="D1-B1")
    assert network["director"].get(f"/api/network/benchmark/?office={normal.id}").json()["comparisons"]["kwh_per_m2"]["verdict"] == "within the usual range"
    ho = Site.objects.get(organization=org, code="D1-HO")
    small = network["director"].get(f"/api/network/benchmark/?office={ho.id}").json()
    assert small["available"] is False and "misleading" in small["reason"]


def test_brsr_quantitative_coverage_and_missing_offices(network):
    r = network["director"].get("/api/brsr/compute/?start=2000-01-01").json()
    assert "not an official" in r["framing"].lower()
    ind = {i["code"]: i for i in r["indicators"]}
    energy = ind["P6-E1"]
    assert energy["status"] == "complete" and energy["coverage"] == 1.0 and energy["value"] > 0
    assert 0 < energy["verified_share"] < 1
    assert ind["P8-E1"]["value"] == 60.0  # 6 of 10 offices rural
    assert ind["P6-E5"]["applicable_offices"] == 2  # water applies to head offices and hubs only
    assert ind["P6-E5"]["status"] == "missing"
    assert ind["P5-E1"]["status"] in ("missing", "partial") and ind["P5-E1"]["missing_offices"]


def test_brsr_qualitative_response_review_and_report(network):
    so, director = network["sustainability_officer"], network["director"]
    hq = network["root"]
    from apps.brsr.models import Indicator as BI

    ind = BI.objects.get(organization=network["org"], code="P5-E2")
    resp = so.post("/api/brsr/responses/", {"indicator": ind.id, "site": hq.id, "period_start": "2026-04-01", "period_end": "2027-03-31", "text": "Channels…"}).json()
    assert so.post(f"/api/brsr/responses/{resp['id']}/submit/").json()["status"] == "submitted"
    assert so.patch(f"/api/brsr/responses/{resp['id']}/", {"text": "edit"}).status_code == 400  # locked once submitted
    assert director.post(f"/api/brsr/responses/{resp['id']}/review/", {"decision": "approve"}).json()["status"] == "approved"
    rep = so.post("/api/brsr/reports/", {"site": hq.id, "period_start": "2026-04-01", "period_end": "2027-03-31"}).json()
    assert rep["status"] == "draft" and float(rep["coverage"]) > 0
    assert so.post(f"/api/brsr/reports/{rep['id']}/approve/").status_code == 403
    assert director.post(f"/api/brsr/reports/{rep['id']}/approve/").json()["status"] == "approved"
    csv = so.get(f"/api/brsr/reports/{rep['id']}/export/?format=csv")
    assert csv.status_code == 200 and b"P6-E1" in csv.content


def test_fuel_logs_create_readings_and_flag_problems(network):
    org = network["org"]
    office = Site.objects.get(organization=org, code="D1-HO")
    fm = network["facility_manager"]
    v = fm.post("/api/vehicles/", {"office": office.id, "registration": "TEST-01", "kind": "van", "fuel": "diesel"}).json()
    staff = network["student"]  # field staff
    base = date.today() - timedelta(days=60)
    odo = 10000
    for i in range(4):
        odo += 400
        r = staff.post("/api/fuel-logs/", {"vehicle": v["id"], "date": (base + timedelta(days=7 * i)).isoformat(), "litres": "36", "odometer_km": odo})
        assert r.status_code == 201, r.content
    log = r.json()
    assert log["km_per_litre"] == pytest.approx(11.11, abs=0.01)
    assert Reading.objects.filter(organization=org, indicator__code="ENV.FUEL.DIESEL", site=office).count() == 4
    bad = staff.post("/api/fuel-logs/", {"vehicle": v["id"], "date": (base + timedelta(days=40)).isoformat(), "litres": "36", "odometer_km": odo + 60}).json()
    assert bad["flags"] and "usual" in bad["flags"][0]
    back = staff.post("/api/fuel-logs/", {"vehicle": v["id"], "date": (base + timedelta(days=45)).isoformat(), "litres": "10", "odometer_km": 5}).json()
    assert "lower than the previous" in back["flags"][0]
    ev = fm.post("/api/vehicles/", {"office": office.id, "registration": "EV-01", "kind": "ev", "fuel": "electric"}).json()
    assert staff.post("/api/fuel-logs/", {"vehicle": ev["id"], "date": base.isoformat(), "litres": "5"}).status_code == 400
    summary = network["director"].get("/api/fleet/summary/").json()
    by_reg = {x["registration"]: x for x in summary["vehicles"]}
    assert summary["totals"]["litres"] > 0
    assert by_reg["TEST-01"]["flags"] >= 2 and by_reg["EV-01"]["litres"] == 0
    assert [x["registration"] for x in summary["vehicles"]] == sorted(by_reg)  # deterministic order


def test_fuel_log_edit_move_delete_keep_readings_consistent(network):
    org = network["org"]
    fm, staff, other_staff = network["facility_manager"], network["student"], network["maintenance"]  # maintenance: fleet.log but not fleet.manage
    d1 = Site.objects.get(organization=org, code="D1-HO")
    d2 = Site.objects.get(organization=org, code="D2-HO")
    v1 = fm.post("/api/vehicles/", {"office": d1.id, "registration": "MOVE-01", "kind": "van", "fuel": "diesel"}).json()
    v2 = fm.post("/api/vehicles/", {"office": d2.id, "registration": "MOVE-02", "kind": "van", "fuel": "petrol"}).json()
    log = staff.post("/api/fuel-logs/", {"vehicle": v1["id"], "date": date.today().isoformat(), "litres": "20", "cost": "1800"}).json()
    reading = Reading.objects.get(fuel_log__id=log["id"])
    reading.status = "verified"
    reading.save()
    # Edit: the linked reading follows and loses its verification.
    upd = staff.patch(f"/api/fuel-logs/{log['id']}/", {"litres": "25", "version": log["version"]})
    assert upd.status_code == 200, upd.content
    reading.refresh_from_db()
    assert reading.value == 25 and reading.status == "confirmed" and reading.indicator.code == "ENV.FUEL.DIESEL"
    # Move to another vehicle: site and fuel indicator move with it.
    staff.patch(f"/api/fuel-logs/{log['id']}/", {"vehicle": v2["id"], "version": upd.json()["version"]})
    reading.refresh_from_db()
    assert reading.site_id == d2.id and reading.indicator.code == "ENV.FUEL.PETROL"
    # Another field worker cannot change or delete it.
    assert other_staff.delete(f"/api/fuel-logs/{log['id']}/").status_code in (403, 404)
    totals_before = network["director"].get("/api/fleet/summary/").json()["totals"]["litres"]
    assert staff.delete(f"/api/fuel-logs/{log['id']}/").status_code == 204
    assert not Reading.objects.filter(pk=reading.pk).exists()
    assert network["director"].get("/api/fleet/summary/").json()["totals"]["litres"] == totals_before - 25


def test_offline_fuel_log_sync_is_idempotent(network):
    office = Site.objects.get(organization=network["org"], code="D1-SO")
    v = network["facility_manager"].post("/api/vehicles/", {"office": office.id, "registration": "TEST-02", "kind": "two_wheeler", "fuel": "petrol"}).json()
    item = {"client_uuid": str(uuid.uuid4()), "kind": "fuel_log", "payload": {"vehicle": v["id"], "date": date.today().isoformat(), "litres": "4.5", "odometer_km": 1200}}
    first = network["student"].post("/api/sync/", {"items": [item]}).json()["results"][0]
    again = network["student"].post("/api/sync/", {"items": [item]}).json()["results"][0]
    assert first["status"] == "created" and again["status"] == "duplicate" and str(first["id"]) == str(again["id"])


def test_resilience_simulation_uses_recorded_backup(network):
    sim = network["director"].post("/api/resilience/simulate/", {"hazard": "outage", "hours": 6}).json()
    by = {r["name"]: r for r in sim["results"]}
    assert by["HO 1"]["hours_lost"] == 2.0  # 4 h backup
    assert by["B1 1"]["hours_lost"] == 6.0  # no backup
    assert sim["rural_offices_disrupted"] == 6 and sim["suggestions"]
    assert network["director"].post("/api/resilience/simulate/", {"hazard": "meteor"}).status_code == 400
    ho = Site.objects.get(organization=network["org"], code="D1-HO")
    assert network["facility_manager"].post("/api/hazards/", {"site": ho.id, "hazard": "flood", "exposure": 7, "vulnerability": 2, "assessed_on": "2026-06-01"}).status_code == 400
    ok = network["facility_manager"].post("/api/hazards/", {"site": ho.id, "hazard": "flood", "exposure": 4, "vulnerability": 4, "assessed_on": "2026-06-01"})
    assert ok.status_code == 201 and ok.json()["score"] == 16
    flood = network["director"].post("/api/resilience/simulate/", {"hazard": "flood", "hours": 24}).json()
    assert [r["name"] for r in flood["results"]] == ["HO 1"]
    assert network["director"].get("/api/resilience/summary/").json()["by_hazard"]["flood"]["high"] == 1


def test_monthly_checklist_for_office_staff(network):
    org = network["org"]
    office = Site.objects.get(organization=org, code="D1-B1")
    m = Membership.objects.get(user=network["student"].user)
    m.scope_site = office
    m.save()
    chk = network["student"].get("/api/brsr/checklist/").json()
    keys = {i["key"]: i for i in chk["items"]}
    assert "electricity" in keys and "fuel" in keys
    assert keys["fuel"]["done"] is False
    cc = network["student"].get("/api/command-centre/").json()
    assert cc["cards"]["monthly"]["total"] == chk["total"]
