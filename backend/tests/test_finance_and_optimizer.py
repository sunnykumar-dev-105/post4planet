"""Acceptance 10, 12-14: financial calculations, optimization correctness, infeasibility, mandatory service protection."""
from decimal import Decimal as D

import pytest

from apps.decisions import optimizer as opt
from apps.finance import calc


def test_simple_payback_and_non_positive_benefit():
    assert calc.simple_payback(90000, 11340) == D(90000) / D(11340)
    assert calc.simple_payback(1000, 0) is None
    assert calc.simple_payback(1000, -5) is None


def test_npv_matches_research_reference():
    # F01 from the SIH1372 research: ₹579,000 capital, ₹94,297/yr, 10 years at 8% -> ₹53,740.55
    assert calc.money(calc.project_npv(579000, 94297, 10, "0.08")) == D("53740.55")


def test_annuity_factor_zero_rate_and_irr():
    assert calc.annuity_factor(0, 5) == 5
    r = calc.irr([-1000, 600, 600])
    assert abs(float(r) - 0.1306623) < 1e-5
    assert calc.irr([100, 100]) is None


def test_discounted_payback_longer_than_simple():
    simple = calc.simple_payback(100000, 25000)
    disc = calc.discounted_payback(100000, 25000, "0.08")
    assert disc > simple and disc < 6


def test_lifecycle_comparison_ranks_cheapest_first():
    alts = [{"name": "Keep", "annual_operating": 20000}, {"name": "Replace now", "capital": 60000, "annual_operating": 9000},
            {"name": "Repair", "capital": 8000, "annual_operating": 16000}]
    out = calc.compare_alternatives(alts, 10, "0.08")
    # PV over 10y at 8%: repair 8,000 + 16,000×6.71 < replace 60,000 + 9,000×6.71 < keep 20,000×6.71.
    assert [a["name"] for a in out] == ["Repair", "Replace now", "Keep"]
    assert out[0]["extra_vs_best"] == 0


def test_switching_value_breakeven():
    sv = calc.switching_value(100000, 20000, 10, "0.08")
    assert calc.project_npv(100000, sv["min_annual_benefit_for_npv0"], 10, "0.08").quantize(D("1")) == 0


def opt_(oid, cap, ben=0, **kw):
    return opt.Option(oid, oid, D(cap), kw.pop("staff", 0), D(ben), **kw)


def test_optimizer_chooses_true_optimum_not_greedy():
    # Greedy by payback picks A (best ratio) and then cannot fit B; the optimum is B + C.
    options = [opt_("A", 60, 30), opt_("B", 50, 22), opt_("C", 50, 22)]
    p = opt.Problem(options, budget=D(100), years=5, rate=D(0))
    status, ids = opt._solve(p)
    assert status == "OPTIMAL" and ids == ["B", "C"]


def test_constraints_budget_staff_groups_dependencies_and_count():
    options = [opt_("LED", 100, 50, staff=10), opt_("SENSOR", 40, 30, staff=5, depends_on=["LED"]),
               opt_("FAN_NOW", 80, 40, group="fans"), opt_("FAN_FAIL", 20, 15, group="fans"), opt_("SOLAR", 300, 200, staff=50)]
    p = opt.Problem(options, budget=D(250), staff_hours=20, max_projects=3, years=10, rate=D("0.08"))
    status, ids = opt._solve(p)
    m = opt.evaluate(p, ids)
    assert m.capital <= 250 and m.staff <= 20 and len(ids) <= 3
    assert not ({"FAN_NOW", "FAN_FAIL"} <= set(ids))
    assert "SENSOR" not in ids or "LED" in ids
    # Exhaustive check that the solver's answer is the best feasible set.
    import itertools

    best = max((c for n in range(4) for c in itertools.combinations([o.id for o in options], n)
                if _feasible(p, c)), key=lambda c: opt.evaluate(p, c).npv)
    assert opt.evaluate(p, ids).npv == opt.evaluate(p, best).npv


def _feasible(p, ids):
    m = opt.evaluate(p, ids)
    byid = {o.id: o for o in p.options}
    groups = [byid[i].group for i in ids if byid[i].group]
    deps_ok = all(d in ids for i in ids for d in byid[i].depends_on)
    return m.capital <= p.budget and m.staff <= p.staff_hours and len(ids) <= p.max_projects and len(groups) == len(set(groups)) and deps_ok and not m.gaps


def test_service_floor_blocks_harmful_savings_and_forces_protective_work():
    rules = [opt.ServiceRule("lab", "Lab sessions %", D(85), D(95)), opt.ServiceRule("access", "Accessible route", D(0), D(1))]
    options = [opt_("CUT_LAB", 0, 50000, service={"lab": D(-10)}), opt_("REPAIR_LAB", 130, 0, service={"lab": D(12)}),
               opt_("RAMP", 320, 0, service={"access": D(1)}), opt_("LED", 210, 62000)]
    p = opt.Problem(options, rules, budget=D(1000), years=10, rate=D("0.08"))
    result = opt.optimise(p, with_pareto=False, with_sensitivity=False)
    assert result["status"] == "OPTIMAL"
    ids = result["plan"]["ids"]
    assert "CUT_LAB" not in ids and {"REPAIR_LAB", "RAMP"} <= set(ids)
    assert result["plan"]["service_gaps"] == []
    # The financial-only comparison makes the cost of protection visible and shows the breach.
    assert "CUT_LAB" in result["financial_only"]["ids"] and result["financial_only"]["service_gaps"]
    reasons = {e["id"]: e["reason"] for e in result["explanations"]}
    assert "breach protected service" in reasons["CUT_LAB"]


def test_infeasible_plan_is_reported_with_minimal_conflict_and_shortfall():
    rules = [opt.ServiceRule("access", "Accessible route", D(0), D(1)), opt.ServiceRule("water", "Water hours", D(14), D(18))]
    options = [opt_("RAMP", 320000, service={"access": D(1)}), opt_("PIPE", 280000, service={"water": D(6)}), opt_("LED", 210000, 62000)]
    p = opt.Problem(options, rules, budget=D(500000), years=10, rate=D("0.08"))
    result = opt.optimise(p)
    assert result["status"] == "INFEASIBLE" and "plan" not in result
    inf = result["infeasibility"]
    labels = [c["id"] for c in inf["conflicting_constraints"]]
    assert set(labels) == {"budget", "service:access", "service:water"}
    assert inf["minimum_budget"] == D("600000.00") and inf["budget_shortfall"] == D("100000.00")


def test_mandatory_and_locked_out_respected():
    options = [opt_("MUST", 100, 0, mandatory=True), opt_("GOOD", 100, 90), opt_("LOCKED", 10, 1000, locked_out=True)]
    p = opt.Problem(options, budget=D(150), years=5, rate=D(0))
    status, ids = opt._solve(p)
    assert ids == ["MUST"]  # GOOD cannot fit with mandatory MUST; LOCKED is never chosen.


def test_robust_objective_prefers_resilient_plan():
    options = [opt_("RISKY", 100, 60, downside_factor=D("0.2")), opt_("STEADY", 100, 40, downside_factor=D(1))]
    p = opt.Problem(options, budget=D(100), years=5, rate=D(0), objective="npv")
    assert opt._solve(p)[1] == ["RISKY"]
    p.objective = "robust"
    assert opt._solve(p)[1] == ["STEADY"]


def test_pareto_and_sensitivity_produce_tradeoffs():
    options = [opt_("CASH", 100, 60, co2_kg=D(10)), opt_("GREEN", 100, 30, co2_kg=D(500))]
    p = opt.Problem(options, budget=D(100), years=5, rate=D(0))
    front = opt.pareto(p, "carbon", steps=4)
    assert {tuple(x["ids"]) for x in front} == {("CASH",), ("GREEN",)}
    sens = opt.sensitivity(p, ["CASH"])
    assert any(s["changed"] for s in sens["budget"]) or sens["switching"]


def test_count_feasible_matches_enumeration():
    options = [opt_(str(i), 10 * (i + 1), 5 * (i + 1)) for i in range(8)]
    p = opt.Problem(options, budget=D(100), max_projects=3, years=5, rate=D(0))
    import itertools

    brute = sum(1 for n in range(4) for c in itertools.combinations(range(8), n) if sum(10 * (i + 1) for i in c) <= 100)
    assert opt.count_feasible(p)["count"] == brute


@pytest.mark.parametrize("budget,expected", [(184999, "INFEASIBLE"), (185000, "OPTIMAL")])
def test_boundary_budget(budget, expected):
    rules = [opt.ServiceRule("r1", "R1 hours", D(18), D(24)), opt.ServiceRule("r2", "R2 access", D(0), D(1))]
    options = [opt_("R1A", 85000, service={"r1": D(6)}), opt_("R2A", 100000, service={"r2": D(1)})]
    assert opt._solve(opt.Problem(options, rules, budget=D(budget)))[0] == expected
