"""Research reproduction for Post4Planet (SIH1754 extension) through the Research Lab."""
import pytest

from apps.research.algorithms import REGISTRY


@pytest.mark.parametrize("algo", ["p4p.study_reproduction", "p4p.budget_boundary", "p4p.public_evidence_audit"])
def test_reproductions_pass_all_reference_checks(algo, db):
    fn, _, defaults = REGISTRY[algo]
    out = fn(**defaults)
    assert out["checks"]
    failed = [c for c in out["checks"] if not c["pass"]]
    assert not failed, failed


def test_study_headline_numbers():
    r = REGISTRY["p4p.study_reproduction"][0]()["results"]
    assert (r["feasible_portfolios"], r["service_feasible"]) == (307, 61)
    assert r["methods"]["service_constrained_npv"]["projects"] == "H1A R1A R2A U1A U2A"
    assert r["methods"]["service_constrained_npv"]["base_npv_inr"] == 823731.92
    assert r["methods"]["payback_only"]["status"] == "SERVICE FAIL"


def test_tighter_staff_limit_changes_the_answer():
    r = REGISTRY["p4p.study_reproduction"][0](staff_hours=60)["results"]
    assert r["service_feasible"] < 61
    assert r["methods"]["service_constrained_npv"]["status"] == "SERVICE PASS"


def test_sync_simulation_idempotency_prevents_duplicates():
    out = REGISTRY["sync.reliability"][0](records=300, failure_rate=0.4)["results"]
    assert out["idempotent"]["duplicates"] == 0 and out["naive"]["duplicates"] > 0


def test_research_lab_api_runs_and_exports(campus):
    so = campus["sustainability_officer"]
    exps = so.get("/api/research/experiments/").json()["results"]
    exp = next(e for e in exps if e["algorithm"] == "p4p.study_reproduction")
    run = so.post(f"/api/research/experiments/{exp['id']}/run/").json()
    assert run["status"] == "ok" and run["checks"] and all(c["pass"] for c in run["checks"])
    csv = so.get(f"/api/research/runs/{run['id']}/export/?format=csv")
    assert csv.status_code == 200 and b"check,expected,got,pass" in csv.content
    assert campus["student"].get("/api/research/experiments/").status_code == 403
