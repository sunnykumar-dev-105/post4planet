"""Executable research algorithms for Post4Planet. Each returns {"results": ..., "checks": [...], "provenance": ...}.

`checks` compare outputs with the reference values published in research/ (the SIH1754 research extension).
All postal-network inputs in scenario.json are fictional; results are computational, not measured India Post performance.
"""
from __future__ import annotations

import csv
import hashlib
import json
import random
import statistics
import time
from decimal import Decimal
from pathlib import Path

from django.conf import settings

from apps.decisions import optimizer as opt
from apps.finance.calc import money

D = Decimal
SOURCE = Path(getattr(settings, "RESEARCH_SOURCE", settings.REPO_DIR / "research"))



class RunInputError(ValueError):
    """A problem with the run's parameters that the person running it can fix. Its message is shown to them."""

def checksum(name):
    return hashlib.sha256((SOURCE / name).read_bytes()).hexdigest()[:16]


def _check(label, got, expected, tol=1e-6):
    ok = abs(float(got) - float(expected)) <= tol * max(1, abs(float(expected))) if isinstance(expected, (int, float, Decimal)) else got == expected
    return {"check": label, "expected": expected, "got": got, "pass": bool(ok)}


def scenario_problem(budget=None, staff_hours=None):
    """Translate research/scenario.json into the product's optimisation model (identical semantics to study.py)."""
    cfg = json.loads((SOURCE / "scenario.json").read_text(), parse_float=D)
    sites = {s["id"]: s for s in cfg["sites"]}
    rules = [opt.ServiceRule(f"{sid}:{k}", f"{sid} {k.replace('_', ' ')}", D(s["baseline"][k]), D(v)) for sid, s in sites.items() for k, v in s["floor"].items()]
    options = []
    for a in cfg["actions"]:
        s = sites[a["site"]]
        gross = D(a["kwh"]) * D(s["electricity_inr_per_kwh"]) + D(a["litres"]) * D(s["diesel_inr_per_litre"])
        options.append(opt.Option(a["id"], a["name"], D(a["cost"]), a["staff"], gross, D(a["om"]), D(a["down"]), D(a["kwh"]), group=a["group"],
                                  service={f"{a['site']}:{k}": D(v) for k, v in a["service"].items()}, site=a["site"]))
    return opt.Problem(options, rules, budget=D(budget if budget is not None else cfg["budget_inr"]), staff_hours=int(staff_hours if staff_hours is not None else cfg["staff_hours"]),
                       years=int(cfg["horizon_years"]), rate=D(cfg["discount_rate"])), cfg


def _greedy(problem, safe=False):
    """Port of study.scorecard_greedy: payback ranking, optionally after reserving the cheapest service-feasible set."""
    chosen = []
    if safe:
        st, reserve = opt._solve_min(problem, frozenset(), lambda o: D(o.capital))
        if reserve is None:
            return None
        chosen = list(reserve)
    byid = {o.id: o for o in problem.options}

    def payback(o):
        cash = opt.net_benefit(o)
        return D(o.capital) / cash if cash > 0 else D("Infinity")

    for o in sorted(problem.options, key=lambda o: (payback(o), o.id)):
        if not payback(o).is_finite() or o.group in {byid[i].group for i in chosen}:
            continue
        m = opt.evaluate(problem, chosen + [o.id])
        if m.capital <= problem.budget and m.staff <= problem.staff_hours and (not safe or not m.gaps):
            chosen.append(o.id)
    return sorted(chosen)


def study_reproduction(budget=None, staff_hours=None, **_):
    """SIH1754 extension: five fictional facilities, eleven actions; payback vs NPV vs service-constrained plans."""
    p, cfg = scenario_problem(budget, staff_hours)
    t = time.perf_counter()
    all_count = opt.count_feasible(p, disabled=frozenset(f"service:{r.id}" for r in p.rules))["count"]
    service_count = opt.count_feasible(p)["count"]
    _, npv_only = opt._solve(p, disabled=frozenset(f"service:{r.id}" for r in p.rules), objective="npv")
    _, constrained_npv = opt._solve(p, objective="npv")
    _, constrained_robust = opt._solve(p, objective="robust")
    methods = {"payback_only": _greedy(p), "npv_only": npv_only, "service_first_payback": _greedy(p, safe=True),
               "service_constrained_npv": constrained_npv, "service_constrained_downside": constrained_robust}
    rows = {}
    for name, ids in methods.items():
        if ids is None:
            rows[name] = {"status": "INFEASIBLE"}
            continue
        m = opt.evaluate(p, ids)
        rows[name] = {"projects": " ".join(ids), "cost_inr": float(m.capital), "staff_hours": m.staff, "base_npv_inr": float(money(m.npv)),
                      "downside_npv_inr": float(money(m.npv_downside)), "service_gaps": "; ".join(m.gaps), "status": "SERVICE FAIL" if m.gaps else "SERVICE PASS"}
    checks = []
    if budget is None and staff_hours is None:
        checks += [_check("portfolios within budget and staff", all_count, 307), _check("portfolios meeting every service rule", service_count, 61)]
        with open(SOURCE / "results.csv", encoding="utf-8") as f:
            for ref in csv.DictReader(f):
                got = rows[ref["method"]]
                checks.append(_check(f"{ref['method']} projects", got.get("projects"), ref["projects"]))
                checks.append(_check(f"{ref['method']} base NPV", got.get("base_npv_inr"), float(ref["base_npv_inr"]), 1e-9))
                checks.append(_check(f"{ref['method']} service status", got.get("status"), ref["status"]))
    return {"results": {"feasible_portfolios": all_count, "service_feasible": service_count, "methods": rows, "solver_ms": round(1000 * (time.perf_counter() - t)),
                        "disclaimer": cfg["disclaimer"]},
            "checks": checks, "provenance": {"datasets": {"scenario.json": checksum("scenario.json"), "results.csv": checksum("results.csv")}, "synthetic": True}}


def budget_boundary(**_):
    """The minimum budget at which every service rule can be met (published: ₹1.85 lakh, 44 staff hours)."""
    p, _ = scenario_problem()
    st, ids = opt._solve_min(p, frozenset({"budget"}), lambda o: D(o.capital))
    m = opt.evaluate(p, ids)
    below, _ = scenario_problem(budget=int(m.capital) - 1)
    diag = opt.diagnose(below)
    checks = [_check("minimum budget (₹)", float(m.capital), 185000.0), _check("staff hours at minimum", m.staff, 44),
              _check("one rupee less is infeasible", opt._solve(below)[0], "INFEASIBLE"), _check("shortfall reported (₹)", float(diag["budget_shortfall"]), 1.0)]
    return {"results": {"minimum_budget": float(m.capital), "plan": ids, "staff_hours": m.staff, "diagnosis_below": diag["message"]}, "checks": checks,
            "provenance": {"datasets": {"scenario.json": checksum("scenario.json")}, "synthetic": True}}


def public_evidence_audit(**_):
    """Arithmetic checks of transcribed public records (research/public_evidence.csv). Not an allegation of any kind."""
    with open(SOURCE / "public_evidence.csv", encoding="utf-8") as f:
        data = list(csv.DictReader(f))
    v = {r["metric"]: D(r["value"]) for r in data}
    total = next(D(r["value"]) for r in data if r["source_id"] == "S3" and r["metric"] == "Total offices")
    rented_denom = next(D(r["value"]) for r in data if r["source_id"] == "S5" and r["metric"] == "Total offices")
    components = sum(D(r["value"]) for r in data if r["source_id"] == "S4" and r["metric"] != "Approved headline outlay")
    res = {"rural_share_pct_2025": float(round(100 * v["Rural offices"] / total, 2)), "rented_share_departmental_pct_fy2122": float(round(100 * v["Rented buildings"] / rented_denom, 2)),
           "estates_components_crore": float(components), "headline_less_components_crore": float(v["Approved headline outlay"] - components)}
    checks = [_check("rural + urban = total offices", float(v["Rural offices"] + v["Urban offices"]), 164987.0), _check("rural share %", res["rural_share_pct_2025"], 90.41),
              _check("rented share %", res["rented_share_departmental_pct_fy2122"], 77.78), _check("unreconciled difference (crore)", res["headline_less_components_crore"], 10.0)]
    return {"results": {**res, "note": "The ₹10 crore difference needs reconciliation against the detailed sanction; it is not evidence of loss or misuse."},
            "checks": checks, "provenance": {"datasets": {"public_evidence.csv": checksum("public_evidence.csv")}, "synthetic": False}}


def fair_comparison(organization=None, **_):
    """Naive network-wide ranking (kWh per transaction) vs peer-group comparison on this workspace's offices."""
    from apps.network.benchmark import naive_vs_fair

    rows = naive_vs_fair(organization)
    naive = [r for r in rows if r["naive_worst_quartile"]]
    disagree = [r for r in naive if not r["fair_flag"]]
    rural_naive = sum(1 for r in naive if r["setting"] == "rural")
    return {"results": {"offices": rows, "naive_flagged": len(naive), "naive_flagged_rural": rural_naive, "naive_flags_not_confirmed_by_peers": len(disagree),
                        "interpretation": "Offices a naive per-transaction ranking would call 'worst' but that are within the usual range for comparable offices."},
            "checks": [], "provenance": {"synthetic": True, "note": "Runs on the current workspace; in the sample workspace all offices and readings are fictional."}}


# ---------------------------------------------------------------- new measurements on synthetic documents


def _render_bill(rng, idx, degrade):
    from PIL import Image, ImageDraw, ImageFilter, ImageFont

    units = rng.randint(800, 25000)
    rate = round(rng.uniform(6.5, 11.5), 2)
    amount = round(units * rate, 2)
    m = rng.randint(1, 11)
    start, end = f"01-{m:02d}-2026", f"{28 if m == 2 else 30:02d}-{m:02d}-2026"
    consumer = f"{rng.randint(10, 99)}{rng.randint(1000000, 9999999)}"
    prev = rng.randint(10000, 90000)
    lines = [("SAMPLE ELECTRICITY BILL - FICTIONAL", None), (f"Consumer No: {consumer}", None), (f"Billing Period: {start} to {end}", None),
             (f"Previous Reading: {prev}", None), (f"Current Reading: {prev + units}", None), (f"Units Consumed: {units:,} kWh", None),
             (f"Amount Payable: Rs {amount:,.2f}", None)]
    img = Image.new("RGB", (1000, 640), "white")
    d = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("DejaVuSans.ttf", 30)
    except OSError:
        try:
            font = ImageFont.truetype("arial.ttf", 30)
        except OSError:
            font = ImageFont.load_default(size=30)
    for i, (t, _) in enumerate(lines):
        d.text((40 + rng.randint(0, 20), 40 + i * 78), t, fill=(20, 20, 20), font=font)
    if degrade >= 1:
        img = img.rotate(rng.uniform(-2.5, 2.5), expand=False, fillcolor="white")
    if degrade >= 2:
        img = img.filter(ImageFilter.GaussianBlur(1.2))
    if degrade >= 3:
        import numpy as np

        arr = np.asarray(img).astype("int16")
        arr = arr + np.random.default_rng(idx).normal(0, 28, arr.shape).astype("int16")
        img = Image.fromarray(arr.clip(0, 255).astype("uint8")).filter(ImageFilter.GaussianBlur(1.6))
    truth = {"consumer_number": consumer, "period": f"2026-{m:02d}-01/2026-{m:02d}-{28 if m == 2 else 30:02d}", "units": str(D(units)),
             "amount": str(D(f"{amount:.2f}")), "previous_reading": str(D(prev)), "current_reading": str(D(prev + units))}
    return img, truth


def ocr_field_accuracy(documents=12, seed=7, levels=(0, 1, 2, 3), **_):
    """Field-level OCR extraction accuracy on generated fictional bills at four degradation levels.

    This measures the implemented pipeline on synthetic images. It does not estimate accuracy on real bills.
    """
    from apps.evidence import pipeline

    rng = random.Random(int(seed))
    per_level = {}
    for level in levels:
        correct, total, uncertain_wrong, wrong_marked_certain, times = {}, {}, 0, 0, []
        for i in range(int(documents)):
            img, truth = _render_bill(rng, i, int(level))
            t = time.perf_counter()
            fields = pipeline.validate_fields("electricity_bill", pipeline.extract_fields("electricity_bill", pipeline.ocr_image(img)))
            times.append(time.perf_counter() - t)
            for f in fields:
                total[f.key] = total.get(f.key, 0) + 1
                ok = f.value == truth.get(f.key)
                correct[f.key] = correct.get(f.key, 0) + ok
                if not ok and f.uncertain:
                    uncertain_wrong += 1
                if not ok and not f.uncertain:
                    wrong_marked_certain += 1
        n = sum(total.values())
        errors = n - sum(correct.values())
        per_level[str(level)] = {"field_accuracy": round(sum(correct.values()) / n, 4) if n else None,
                                 "by_field": {k: round(correct[k] / total[k], 3) for k in total},
                                 "errors": errors, "errors_flagged_uncertain": uncertain_wrong, "errors_not_flagged": wrong_marked_certain,
                                 "median_seconds_per_document": round(statistics.median(times), 3) if times else None}
    return {"results": {"levels": per_level, "documents_per_level": int(documents),
                        "level_meaning": {"0": "clean", "1": "slight rotation", "2": "rotation + blur", "3": "rotation + heavy noise + blur"}},
            "checks": [], "provenance": {"synthetic": True, "seed": int(seed), "engine": "RapidOCR (PP-OCR ONNX) + rule-based field extraction",
                                         "note": "Synthetic, fictional bills rendered in code. Real-bill accuracy requires a consented, labelled dataset."}}


def sync_reliability(records=500, failure_rate=0.3, max_retries=6, seed=11, **_):
    """Simulates an offline queue over an unreliable link, comparing idempotent (client UUID) and naive submission.

    Failures are split between lost requests and lost acknowledgements (the server stored it, the client never heard).
    """
    rng = random.Random(int(seed))

    def run(idempotent):
        stored, receipts, lost, attempts = [], set(), 0, 0
        for rid in range(int(records)):
            delivered = False
            for _ in range(int(max_retries)):
                attempts += 1
                if rng.random() < failure_rate / 2:
                    continue  # request lost
                if not (idempotent and rid in receipts):
                    stored.append(rid)
                    receipts.add(rid)
                if rng.random() < failure_rate / 2:
                    continue  # acknowledgement lost, so the client retries
                delivered = True
                break
            if not delivered and rid not in receipts:
                lost += 1
        dup = len(stored) - len(set(stored))
        return {"stored_rows": len(stored), "duplicates": dup, "never_stored": lost, "attempts": attempts}

    return {"results": {"idempotent": run(True), "naive": run(False), "records": int(records), "failure_rate": failure_rate},
            "checks": [], "provenance": {"synthetic": True, "seed": int(seed),
                                         "note": "Simulation of the queue protocol; the API's SyncReceipt behaviour is separately covered by integration tests."}}


def org_portfolio(organization=None, budgets="", **_):
    """Runs the planner on this institution's own ready candidates across several budgets (live data)."""
    from apps.decisions.models import Scenario
    from apps.decisions.views import build_inputs, problem_from_inputs

    levels = []
    for b in str(budgets or "").split(","):
        b = b.strip().replace("_", "")
        if not b:
            continue
        try:
            level = D(b)
        except ArithmeticError:
            level = None
        if level is None or not level.is_finite() or level < 0:
            raise RunInputError(f"Budgets must be non-negative numbers separated by commas, for example 100000,250000 (got {b[:20]!r}).")
        levels.append(level)
    sc = Scenario(organization=organization, name="research sweep", horizon_years=10, discount_rate=D("0.08"))
    inputs, digest = build_inputs(sc)
    if not inputs["options"]:
        return {"results": {"message": "No ready candidates in this workspace."}, "checks": [], "provenance": {"synthetic": False}}
    p = problem_from_inputs(inputs)
    base = sum((o.capital for o in p.options), D(0))
    levels = levels or [money(base * f) for f in (D("0.25"), D("0.5"), D("0.75"), D(1))]
    rows = []
    for b in levels:
        p.budget = b
        st, ids = opt._solve(p)
        if ids is None:
            d = opt.diagnose(p)
            rows.append({"budget": float(b), "status": st, "shortfall": float(d.get("budget_shortfall", 0) or 0)})
        else:
            m = opt.evaluate(p, ids)
            rows.append({"budget": float(b), "status": st, "projects": len(ids), "npv": float(m.npv), "co2_kg": float(m.co2_kg), "gaps": list(m.gaps)})
    return {"results": {"sweep": rows, "inputs_hash": digest}, "checks": [], "provenance": {"synthetic": False, "note": "Live workspace data; estimates as entered."}}


REGISTRY = {
    "p4p.study_reproduction": (study_reproduction, "Reproduce the SIH1754 extension: payback vs NPV vs service-constrained plans", {}),
    "p4p.budget_boundary": (budget_boundary, "Minimum budget that protects every service (₹1.85 lakh)", {}),
    "p4p.public_evidence_audit": (public_evidence_audit, "Arithmetic audit of transcribed public postal records", {}),
    "p4p.fair_comparison": (fair_comparison, "Naive ranking vs peer-group comparison of offices", {}),
    "ocr.field_accuracy": (ocr_field_accuracy, "OCR field extraction accuracy on synthetic bills", {"documents": 12, "seed": 7}),
    "sync.reliability": (sync_reliability, "Offline sync: idempotent vs naive retries (simulation)", {"records": 500, "failure_rate": 0.3}),
    "org.portfolio_sweep": (org_portfolio, "Budget sweep on this workspace's candidates", {"budgets": ""}),
}
