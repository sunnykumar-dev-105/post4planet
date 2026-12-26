"""Acceptance 5, 10, 11, 15-18, 20-21: plans, approval, delivery, outcomes, care, engage, sync, reports, assets."""
import uuid
from datetime import date, timedelta

from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone

from apps.core.models import Site
from apps.operations.models import Indicator, Reading

from .conftest import bill_png


def site(campus, code="BLK", kind="head_office", **kw):
    return Site.objects.create(organization=campus["org"], parent=campus["root"], kind=kind, name=code, code=code, **kw)


def build_plan(campus, budget=1000000):
    so, director = campus["sustainability_officer"], campus["director"]
    lab = site(campus, "LAB2", "sub_office")
    sr = director.post("/api/services/", {"site": lab.id, "category": "accessibility", "name": "Step-free entrance", "metric": "route", "baseline_value": 0, "floor_value": 1}).json()
    ramp = so.post("/api/candidates/", {"title": "Ramp", "capital_cost": 320000, "category": "accessibility", "service_effects": {str(sr["id"]): "1"}}).json()
    led = so.post("/api/candidates/", {"title": "LED", "capital_cost": 210000, "annual_benefit": 62000, "energy_kwh_year": 6900, "category": "energy"}).json()
    cut = so.post("/api/candidates/", {"title": "Close lab", "capital_cost": 0, "annual_benefit": 30000, "service_effects": {str(sr["id"]): "-1"}}).json()
    sc = so.post("/api/scenarios/", {"name": "FY plan", "budget": budget, "staff_hours": 200, "objective": "npv"}).json()
    run = so.post(f"/api/scenarios/{sc['id']}/run/").json()
    return run, {"ramp": ramp, "led": led, "cut": cut, "sr": sr, "scenario": sc, "lab": lab}


def test_plan_run_respects_missionguard_and_stores_frozen_inputs(campus):
    run, c = build_plan(campus)
    assert run["solver_status"] == "OPTIMAL"
    ids = run["result"]["plan"]["ids"]
    assert str(c["ramp"]["id"]) in ids and str(c["cut"]["id"]) not in ids
    assert run["inputs_hash"] and run["inputs_current"]
    assert run["result"]["feasible_portfolios"]["exact"]


def test_plan_approval_segregation_staleness_and_conversion(campus):
    run, c = build_plan(campus)
    so, director, finance = campus["sustainability_officer"], campus["director"], campus["finance"]
    assert director.post(f"/api/plans/{run['id']}/approve/").status_code == 400  # not submitted
    assert so.post(f"/api/plans/{run['id']}/submit/").status_code == 200
    assert so.post(f"/api/plans/{run['id']}/approve/").status_code == 403  # author lacks approve capability
    # A changed quotation makes the plan stale; approval is refused until re-run.
    so.patch(f"/api/candidates/{c['led']['id']}/", {"capital_cost": 250000})
    r = director.post(f"/api/plans/{run['id']}/approve/")
    assert r.status_code == 400 and r.json().get("stale")
    run2 = so.post(f"/api/scenarios/{c['scenario']['id']}/run/").json()
    so.post(f"/api/plans/{run2['id']}/submit/")
    assert director.post(f"/api/plans/{run2['id']}/approve/", {"note": "ok"}).json()["status"] == "approved"
    budget = finance.post("/api/budgets/", {"name": "Capex", "fiscal_year": "2026-27", "amount": 400000}).json()
    too_small = director.post(f"/api/plans/{run2['id']}/convert/", {"budget": budget["id"]})
    assert too_small.status_code == 400 and "remains unreserved" in str(too_small.json())
    finance.patch(f"/api/budgets/{budget['id']}/", {"amount": 900000})
    conv = director.post(f"/api/plans/{run2['id']}/convert/", {"budget": budget["id"]})
    assert conv.status_code == 201
    assert finance.get(f"/api/budgets/{budget['id']}/").json()["reserved"] == conv.json()["reserved"]
    projects = director.get("/api/projects/").json()["results"]
    assert {p["title"] for p in projects} == {"Ramp", "LED"}
    assert all(p["projected"]["inputs_hash"] == run2["inputs_hash"] for p in projects)
    # Budget cannot be cut below reservations.
    assert finance.patch(f"/api/budgets/{budget['id']}/", {"amount": 1000}).status_code == 400


def test_infeasible_scenario_explained(campus):
    run, c = build_plan(campus, budget=100000)
    assert run["solver_status"] == "INFEASIBLE"
    msg = run["result"]["infeasibility"]["message"]
    assert "Step-free entrance" in msg and "short by" in msg
    assert campus["sustainability_officer"].post(f"/api/plans/{run['id']}/submit/").status_code == 400


def test_project_task_execution_and_verification(campus):
    fm, mw, auditor, so = campus["facility_manager"], campus["maintenance"], campus["auditor"], campus["sustainability_officer"]
    p = so.post("/api/projects/", {"title": "Fix pump", "owner": fm.user.id, "budget_amount": 50000}).json()
    assert so.post(f"/api/projects/{p['id']}/start/").json()["status"] == "in_progress"
    t1 = fm.post("/api/tasks/", {"project": p["id"], "title": "Buy parts", "assignee": mw.user.id}).json()
    t2 = fm.post("/api/tasks/", {"project": p["id"], "title": "Install", "assignee": mw.user.id, "depends_on": [t1["id"]]}).json()
    blocked = mw.post(f"/api/tasks/{t2['id']}/move/", {"status": "doing"})
    assert blocked.status_code == 400 and "Blocked" in str(blocked.json())
    assert fm.patch(f"/api/tasks/{t1['id']}/", {"depends_on": [t2["id"]]}).status_code == 400  # cycle
    assert mw.post(f"/api/tasks/{t1['id']}/move/", {"status": "done"}).status_code == 200
    assert mw.post(f"/api/tasks/{t2['id']}/move/", {"status": "done"}).status_code == 200
    assert so.post(f"/api/projects/{p['id']}/complete/", {"note": "done"}).status_code == 400  # no evidence
    ev = mw.post("/api/evidence/", {"file": SimpleUploadedFile("after.png", bill_png(["after photo"]), content_type="image/png"), "kind": "after_photo"}, fmt="multipart").json()
    so.post(f"/api/projects/{p['id']}/attach/", {"evidence": ev["id"]})
    assert so.post(f"/api/projects/{p['id']}/complete/", {"note": "Pump replaced"}).json()["status"] == "completed"
    assert fm.post(f"/api/projects/{p['id']}/verify/", {"note": "x"}).status_code == 403  # owner
    assert auditor.post(f"/api/projects/{p['id']}/verify/", {"note": "Inspected"}).json()["status"] == "verified"
    reopened = auditor.post(f"/api/projects/{p['id']}/reopen/", {"note": "Leak returned"})
    assert reopened.json()["status"] == "reopened" and reopened.json()["reopen_count"] == 1
    comment = so.post("/api/comments/", {"target_type": "project", "target_id": p["id"], "body": "Supplier contacted"})
    assert comment.status_code == 201
    assert campus["student"].get(f"/api/comments/?target_type=project&target_id={p['id']}").status_code == 404


def test_expenses_and_overrun_and_calendar_and_escalation(campus):
    from apps.core.models import Notification

    so, finance, mw, fm = campus["sustainability_officer"], campus["finance"], campus["maintenance"], campus["facility_manager"]
    m = mw.user.memberships.first()
    m.backup = fm.user
    m.save()
    p = so.post("/api/projects/", {"title": "Roof", "owner": so.user.id, "budget_amount": 1000}).json()
    finance.post("/api/expenses/", {"project": p["id"], "amount": 1200, "date": "2026-06-01"})
    assert Notification.objects.filter(recipient=so.user, kind="project.overrun").exists()
    so.post("/api/tasks/", {"project": p["id"], "title": "Late", "assignee": mw.user.id, "due_date": (timezone.localdate() - timedelta(days=2)).isoformat()})
    r = so.post("/api/tasks-escalate/")
    assert len(r.json()["escalated"]) == 1
    assert Notification.objects.filter(recipient=fm.user, kind="task.overdue").exists()
    assert len(so.post("/api/tasks-escalate/").json()["escalated"]) == 0  # once only
    cal = so.get("/api/tasks-calendar/").json()
    assert any(i["title"] == "Late" for i in cal)


def test_outcome_recording_keeps_projection_separate(campus):
    so, auditor = campus["sustainability_officer"], campus["auditor"]
    p = so.post("/api/projects/", {"title": "LED wing", "budget_amount": 1000}).json()
    so.post(f"/api/projects/{p['id']}/start/")
    elec = Indicator.objects.get(organization=campus["org"], code="ENV.ELEC.GRID")
    o = so.post("/api/outcomes/", {"project": p["id"], "indicator": elec.id, "metric": "kWh", "unit": "kWh", "before_value": 1000, "after_value": 800,
                                   "comparison_before": 1000, "comparison_after": 900, "financial_saving": 1000}).json()
    assert o["change"] == -200 and o["did"] == -100
    assert so.post("/api/outcomes/", {"project": p["id"], "metric": "x", "unit": "u", "status": "verified"}).status_code == 400
    assert auditor.post(f"/api/outcomes/{o['id']}/verify/").status_code == 400  # no evidence
    ev = so.post("/api/evidence/", {"file": SimpleUploadedFile("m.png", bill_png(["meter"]), content_type="image/png"), "kind": "meter_photo"}, fmt="multipart").json()
    so.post(f"/api/outcomes/{o['id']}/attach/", {"evidence": ev["id"]})
    assert so.post(f"/api/outcomes/{o['id']}/verify/").status_code == 403
    assert auditor.post(f"/api/outcomes/{o['id']}/verify/").json()["status"] == "verified"
    summary = so.get("/api/impact/summary/").json()
    row = next(r for r in summary["projects"] if r["id"] == p["id"])
    assert row["observed_kwh_reduction"] == 100.0 and row["projected_kwh"] == 0.0


def test_campus_care_full_cycle(campus):
    student, fm, mw = campus["student"], campus["facility_manager"], campus["maintenance"]
    hostel = site(campus, "HOST", "branch_office")
    fm.post("/api/routing-rules/", {"category": "water_leak", "assignee": mw.user.id, "default_priority": "high"})
    photo = student.post("/api/evidence/", {"file": SimpleUploadedFile("leak.png", bill_png(["leak"]), content_type="image/png"), "kind": "issue_photo"}, fmt="multipart").json()
    issue = student.post("/api/issues/", {"site": hostel.id, "category": "water_leak", "title": "Tap leaking", "evidence": [photo["id"]]}).json()
    assert issue["status"] == "assigned" and issue["assignee"] == mw.user.id and issue["priority"] == "high"
    assert issue["due_at"]
    assert student.post(f"/api/issues/{issue['id']}/resolve/", {"note": "x"}).status_code in (403, 404)
    assert mw.post(f"/api/issues/{issue['id']}/start/").json()["status"] == "in_progress"
    assert mw.post(f"/api/issues/{issue['id']}/resolve/", {"note": "Washer replaced"}).status_code == 400  # needs evidence
    after = mw.post("/api/evidence/", {"file": SimpleUploadedFile("after.png", bill_png(["fixed"]), content_type="image/png"), "kind": "after_photo"}, fmt="multipart").json()
    assert mw.post(f"/api/issues/{issue['id']}/resolve/", {"note": "Washer replaced", "evidence": [after["id"]]}).json()["status"] == "resolved"
    assert mw.post(f"/api/issues/{issue['id']}/verify/").status_code == 403
    assert fm.post(f"/api/issues/{issue['id']}/verify/", {"note": "Checked"}).json()["status"] == "verified"
    assert student.post(f"/api/issues/{issue['id']}/feedback/", {"rating": 4}).status_code == 200
    reopened = student.post(f"/api/issues/{issue['id']}/reopen/", {"note": "Dripping again"}).json()
    assert reopened["status"] == "reopened" and reopened["reopen_count"] == 1
    timeline_kinds = [e["kind"] for e in reopened["timeline"]]
    assert timeline_kinds[:2] == ["reported", "assigned"] and "reopened" in timeline_kinds
    # Roles without care.view_all (finance) cannot see another person's report.
    other = campus["finance"]
    assert other.get(f"/api/issues/{issue['id']}/").status_code == 404


def test_accessibility_issue_closure_requires_journey_check(campus):
    student, fm, mw = campus["student"], campus["facility_manager"], campus["maintenance"]
    lab = site(campus, "LABX", "sub_office")
    issue = student.post("/api/issues/", {"site": lab.id, "category": "accessibility", "title": "No ramp", "priority": "low"}).json()
    assert issue["priority"] == "high"  # access barriers are never low priority
    fm.post(f"/api/issues/{issue['id']}/assign/", {"assignee": mw.user.id, "interim_measure": "Moved class"})
    ev = mw.post("/api/evidence/", {"file": SimpleUploadedFile("r.png", bill_png(["ramp"]), content_type="image/png"), "kind": "after_photo"}, fmt="multipart").json()
    mw.post(f"/api/issues/{issue['id']}/resolve/", {"note": "Ramp built", "evidence": [ev["id"]]})
    assert fm.post(f"/api/issues/{issue['id']}/verify/").status_code == 400
    assert fm.post(f"/api/issues/{issue['id']}/verify/", {"journey_checked": True}).json()["status"] == "verified"


def test_offline_sync_dedup_conflict_and_partial_errors(campus):
    fm = campus["facility_manager"]
    blk = site(campus, "SYNC")
    elec = Indicator.objects.get(organization=campus["org"], code="ENV.ELEC.GRID")
    cu = str(uuid.uuid4())
    item = {"client_uuid": cu, "kind": "reading", "payload": {"site": blk.id, "indicator": elec.id, "period_start": "2026-03-01", "period_end": "2026-03-31", "value": "1200", "unit": "kWh"}}
    bad = {"client_uuid": str(uuid.uuid4()), "kind": "reading", "payload": {"site": blk.id, "indicator": elec.id, "period_start": "2026-04-30", "period_end": "2026-04-01", "value": "5", "unit": "kWh"}}
    r1 = fm.post("/api/sync/", {"items": [item, bad]}).json()["results"]
    assert [x["status"] for x in r1] == ["created", "error"]
    r2 = fm.post("/api/sync/", {"items": [item]}).json()["results"]
    assert r2[0]["status"] == "duplicate" and str(r2[0]["id"]) == str(r1[0]["id"])
    assert Reading.objects.filter(site=blk).count() == 1
    # A different draft for the same period is rejected instead of silently double counting.
    same_period = {**item, "client_uuid": str(uuid.uuid4())}
    assert fm.post("/api/sync/", {"items": [same_period]}).json()["results"][0]["status"] == "error"
    # Inspection conflict: the server copy was already submitted.
    from apps.esg.models import Inspection, InspectionTemplate

    tpl = InspectionTemplate.objects.create(organization=campus["org"], name="t", area="safety", items=[{"key": "a", "label": "A", "type": "yes_no", "required": True}])
    insp = Inspection.objects.create(organization=campus["org"], template=tpl, site=blk, completed_at=timezone.now())
    res = fm.post("/api/sync/", {"items": [{"client_uuid": str(uuid.uuid4()), "kind": "inspection_result", "target_id": insp.id, "payload": {"results": {"a": True}}}]}).json()
    assert res["results"][0]["status"] == "conflict"


def test_offline_issue_with_photo_via_sync(campus):
    student = campus["student"]
    blk = site(campus, "OFFL")
    ph = student.post("/api/evidence/", {"file": SimpleUploadedFile("p.png", bill_png(["leak"]), content_type="image/png"), "kind": "issue_photo", "client_uuid": str(uuid.uuid4())}, fmt="multipart").json()
    cu = str(uuid.uuid4())
    res = student.post("/api/sync/", {"items": [{"client_uuid": cu, "kind": "issue", "payload": {"site": blk.id, "category": "water_leak", "title": "Leak", "evidence": [ph["id"]]}}]}).json()
    assert res["results"][0]["status"] == "created"
    issue = student.get(f"/api/issues/{res['results'][0]['id']}/").json()
    assert issue["evidence_ids"] == [ph["id"]]


def test_assets_qr_lookup_and_unsafe_codes(campus):
    fm = campus["facility_manager"]
    blk = site(campus, "QRB")
    a = fm.post("/api/assets/", {"site": blk.id, "category": "pump", "name": "Pump", "rated_power_w": 3700, "daily_hours": 5, "install_date": "2015-01-01", "expected_life_years": 15}).json()
    assert a["tag"].startswith("A-") and a["annual_kwh_estimate"] == 5550.0 and a["replacement_due"] == "2030-01-01"
    svg = fm.get(f"/api/assets/{a['id']}/qr/")
    assert svg.status_code == 200 and b"<svg" in svg.content
    found = fm.get(f"/api/assets/lookup/?code=P4P:{a['tag']}").json()
    assert found["id"] == a["id"]
    assert fm.get("/api/assets/lookup/?code=https://evil.example/hook").status_code == 400
    fm.post("/api/maintenance/", {"asset": a["id"], "date": "2026-05-01", "kind": "corrective", "description": "Seal replaced", "cost": 1500})
    assert len(fm.get(f"/api/assets/lookup/?code={a['tag']}").json()["maintenance"]) == 1


def test_readings_manual_entry_unavailable_and_version_conflict(campus):
    fm = campus["facility_manager"]
    blk = site(campus, "RB", area_m2=1000)
    water = Indicator.objects.get(organization=campus["org"], code="ENV.WATER.SUPPLY")
    assert fm.post("/api/readings/", {"site": blk.id, "indicator": water.id, "period_start": "2026-01-01", "period_end": "2026-01-31", "unit": "kL"}).status_code == 400
    u = fm.post("/api/readings/", {"site": blk.id, "indicator": water.id, "period_start": "2026-01-01", "period_end": "2026-01-31", "unit": "kL", "quality": "unavailable"}).json()
    assert u["value"] is None and u["quality"] == "unavailable"
    r = fm.post("/api/readings/", {"site": blk.id, "indicator": water.id, "period_start": "2026-02-01", "period_end": "2026-02-28", "unit": "kL", "value": 100}).json()
    ok = fm.patch(f"/api/readings/{r['id']}/", {"value": 110, "version": r["version"], "reason": "typo"})
    assert ok.status_code == 200 and ok.json()["version"] == r["version"] + 1
    stale = fm.patch(f"/api/readings/{r['id']}/", {"value": 120, "version": r["version"]})
    assert stale.status_code == 400 and "changed since" in str(stale.json())
    assert fm.post(f"/api/readings/{r['id']}/verify/", {"note": "x"}).status_code == 403  # not their capability


def test_dashboard_prorates_and_emissions_use_factors(campus):
    from apps.operations import analytics

    so = campus["sustainability_officer"]
    blk = site(campus, "DB", area_m2=2000)
    elec = Indicator.objects.get(organization=campus["org"], code="ENV.ELEC.GRID")
    Reading.objects.create(organization=campus["org"], site=blk, indicator=elec, period_start=date(2026, 1, 16), period_end=date(2026, 2, 14), value=3000, unit="kWh")
    t = analytics.period_totals(campus["org"], "ENV.ELEC.GRID", date(2026, 1, 1), date(2026, 3, 31))
    assert t["months"]["2026-01"]["value"] == 1600 and t["months"]["2026-02"]["value"] == 1400
    em = analytics.emissions(campus["org"], date(2026, 1, 1), date(2026, 3, 31))
    line = em["lines"][0]
    assert float(line["kg_co2e"]) == 3000 * 0.716 and line["factor_status"] == "illustrative"
    s = so.get("/api/environment/summary/?start=2026-01-01&end=2026-03-31").json()
    assert s["indicators"]["ENV.ELEC.GRID"]["total"] == 3000
    assert float(s["intensity"]["kwh_per_m2"]) == 1.5


def test_spreadsheet_import_preview_commit_undo(campus):
    fm = campus["facility_manager"]
    site(campus, "IMP")
    csv_bytes = (b"site_code,indicator_code,period_start,period_end,value,unit\n"
                 b"IMP,ENV.ELEC.GRID,2026-01-01,2026-01-31,1000,kWh\n"
                 b"IMP,ENV.ELEC.GRID,2026-01-01,2026-01-31,1000,kWh\n"
                 b"NOPE,ENV.ELEC.GRID,2026-02-01,2026-02-28,10,kWh\n"
                 b"IMP,ENV.ELEC.GRID,2026-03-01,2026-03-31,,kWh\n")
    ev = fm.post("/api/evidence/", {"file": SimpleUploadedFile("r.csv", csv_bytes, content_type="text/csv"), "kind": "spreadsheet"}, fmt="multipart").json()
    prev = fm.post("/api/readings-import/", {"evidence": ev["id"]}).json()
    assert (prev["rows_valid"], prev["rows_duplicate"], prev["rows_error"]) == (1, 1, 2)
    done = fm.post("/api/readings-import/", {"evidence": ev["id"], "mode": "commit"}).json()
    assert done["rows_imported"] == 1
    again = fm.post("/api/readings-import/", {"evidence": ev["id"]}).json()
    assert again["rows_valid"] == 0 and again["rows_duplicate"] == 2
    assert fm.post(f"/api/readings-import/{done['batch']}/undo/").json()["deleted"] == 1


def test_reports_build_approve_correct_and_export(campus):
    so, director = campus["sustainability_officer"], campus["director"]
    r = so.post("/api/reports/", {"title": "Annual report", "period_start": "2026-01-01", "period_end": "2026-12-31"}).json()
    assert r["status"] == "draft" and "framing" in r["data"]
    assert so.post(f"/api/reports/{r['id']}/approve/").status_code == 403
    assert director.post(f"/api/reports/{r['id']}/approve/").json()["status"] == "approved"
    for fmt, ctype in (("csv", "text/csv"), ("pdf", "application/pdf"), ("json", "application/json")):
        resp = so.get(f"/api/reports/{r['id']}/export/?format={fmt}")
        assert resp.status_code == 200 and resp["Content-Type"].startswith(ctype)
    assert so.get(f"/api/reports/{r['id']}/export/?format=pdf").content[:4] == b"%PDF"
    corr = so.post(f"/api/reports/{r['id']}/correct/", {"reason": "Late bill added"}).json()
    assert corr["previous"] == r["id"]
    assert so.get(f"/api/reports/{r['id']}/").json()["status"] == "superseded"


def test_grievance_confidential_and_feedback_suppression(campus):
    student, director = campus["student"], campus["director"]
    g = student.post("/api/grievances/", {"category": "safety", "description": "x", "anonymous": True}).json()
    assert g["created_by"] is None
    from rest_framework.test import APIClient

    assert APIClient().get(f"/api/grievances/status/{g['tracking_code']}/").json()["status"] == "received"
    assert director.post(f"/api/grievances/{g['id']}/respond/", {"status": "resolved", "response": "Fixed"}).status_code == 200
    for _ in range(3):
        student.post("/api/feedback/", {"topic": "service", "stakeholder": "customer", "rating": 4})
    s = director.get("/api/feedback/summary/").json()
    assert s["by_topic"] == [] and s["overall"]["mean"] is None  # fewer than 5 responses are hidden


def test_command_centre_is_role_aware(campus):
    st = campus["student"].get("/api/command-centre/").json()
    assert "funds" not in st["cards"] and "monthly" in st["cards"]
    di = campus["director"].get("/api/command-centre/").json()
    assert "mission_guard" in di["cards"] and "projects" in di["cards"]


def test_assistant_grounded_without_provider(campus):
    run, _ = build_plan(campus)
    r = campus["director"].post("/api/assistant/ask/", {"question": "Why was this plan selected?"}).json()
    assert r["mode"] == "grounded-rules" and not r["provider_configured"]
    assert any(c["type"] == "plan" for c in r["citations"])
    student = campus["student"].post("/api/assistant/ask/", {"question": "Why was this plan selected?"}).json()
    assert not any(c["type"] == "plan" for c in student["citations"])  # students cannot see plans
    hi = campus["student"].post("/api/assistant/ask/", {"question": "bill कैसे दर्ज करें help", "language": "hi"}).json()
    assert "बिल" in hi["answer"]


def test_health_and_search(campus):
    from rest_framework.test import APIClient

    assert APIClient().get("/api/health/").json()["database"] == "ok"
    site(campus, "SRCH")
    assert any(i["type"] == "site" for i in campus["student"].get("/api/search/?q=SRCH").json())


def test_input_hash_is_stable_across_decimal_formatting(campus):
    from decimal import Decimal

    from apps.decisions.models import Scenario
    from apps.decisions.views import build_inputs

    s = Scenario.objects.create(organization=campus["org"], name="h", budget=Decimal("1000000"), discount_rate=Decimal("0.08"))
    in_memory = build_inputs(s)[1]
    assert build_inputs(Scenario.objects.get(pk=s.pk))[1] == in_memory
