"""Constrained project-portfolio optimisation with service protection (MissionGuard).

The model is a binary selection problem solved exactly with OR-Tools CP-SAT:

    x_i in {0,1}                                     select option i
    sum_i capital_i x_i                <= budget      (optionally per year)
    sum_i staff_i x_i                  <= staff hours
    sum_i x_i                          <= max projects
    sum_{i in group g} x_i             <= 1           mutually exclusive alternatives
    x_i <= x_j                                       i depends on j
    x_i = 1 (mandatory), x_i = 0 (locked out)
    baseline_r + sum_i effect_ri x_i  >= max(floor_r, baseline_r)   for every protected service r

Money is scaled to integer paise for the solver; reported values are recomputed exactly with Decimal.
The solver status is reported honestly: OPTIMAL only when CP-SAT proves optimality.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal
from typing import Callable

from ortools.sat.python import cp_model

from apps.finance.calc import annuity_factor, money

D = Decimal
SCALE = 100  # paise

OBJECTIVES = {
    "npv": "Net present value (base case)",
    "npv_downside": "Net present value (adverse case)",
    "robust": "Worst of base and adverse NPV",
    "energy": "Annual energy saved (kWh)",
    "carbon": "Annual emissions avoided (kgCO2e)",
    "water": "Annual water saved (kL)",
    "social": "Social benefit score",
    "weighted": "Weighted multi-objective score",
    "min_cost": "Lowest capital cost meeting all constraints",
}


@dataclass
class Option:
    id: str
    name: str = ""
    capital: Decimal = D(0)
    staff: int = 0
    annual_benefit: Decimal = D(0)
    annual_om: Decimal = D(0)
    downside_factor: Decimal = D(1)
    kwh: Decimal = D(0)
    water: Decimal = D(0)
    co2_kg: Decimal = D(0)
    social: int = 0
    governance: int = 0
    group: str | None = None
    depends_on: list = field(default_factory=list)
    service: dict = field(default_factory=dict)
    mandatory: bool = False
    locked_out: bool = False
    capital_profile: dict = field(default_factory=dict)  # {year_index: amount}; defaults to all in year 0
    category: str = ""
    site: str = ""


@dataclass
class ServiceRule:
    id: str
    name: str
    baseline: Decimal
    floor: Decimal
    unit: str = ""
    site: str = ""

    @property
    def required(self):
        return max(D(self.floor), D(self.baseline))


@dataclass
class Problem:
    options: list
    rules: list = field(default_factory=list)
    budget: Decimal | None = None
    budgets_by_year: dict = field(default_factory=dict)
    staff_hours: int | None = None
    max_projects: int | None = None
    years: int = 10
    rate: Decimal = D("0.08")
    objective: str = "npv"
    weights: dict = field(default_factory=dict)
    benefit_factor: Decimal = D(1)
    time_limit: float = 10.0


@dataclass
class Metrics:
    ids: tuple
    capital: Decimal
    staff: int
    base_net: Decimal
    downside_net: Decimal
    npv: Decimal
    npv_downside: Decimal
    kwh: Decimal
    water: Decimal
    co2_kg: Decimal
    social: int
    governance: int
    service: dict
    gaps: tuple

    def as_dict(self):
        return {
            "ids": list(self.ids), "capital": money(self.capital), "staff": self.staff,
            "annual_net_benefit": money(self.base_net), "annual_net_benefit_downside": money(self.downside_net),
            "npv": money(self.npv), "npv_downside": money(self.npv_downside), "kwh": self.kwh, "water": self.water,
            "co2_kg": self.co2_kg, "social": self.social, "governance": self.governance,
            "service": {k: {"achieved": v[0], "required": v[1], "pass": v[0] >= v[1]} for k, v in self.service.items()},
            "service_gaps": list(self.gaps),
        }


def net_benefit(o: Option, factor=D(1), downside=False):
    gross = D(o.annual_benefit) * D(factor) * (D(o.downside_factor) if downside else D(1))
    return gross - D(o.annual_om)


def evaluate(problem: Problem, ids) -> Metrics:
    """Exact Decimal evaluation of a chosen set, independent of the solver."""
    chosen = [o for o in problem.options if o.id in set(ids)]
    af = annuity_factor(problem.rate, problem.years)
    cap = sum((D(o.capital) for o in chosen), D(0))
    base = sum((net_benefit(o, problem.benefit_factor) for o in chosen), D(0))
    down = sum((net_benefit(o, problem.benefit_factor, True) for o in chosen), D(0))
    service = {}
    for r in problem.rules:
        achieved = D(r.baseline) + sum((D(o.service.get(r.id, 0)) for o in chosen), D(0))
        service[r.id] = (achieved, r.required)
    gaps = tuple(r.id for r in problem.rules if service[r.id][0] < service[r.id][1])
    return Metrics(tuple(sorted(o.id for o in chosen)), cap, sum(o.staff for o in chosen), base, down, af * base - cap, af * down - cap,
                   sum((D(o.kwh) for o in chosen), D(0)), sum((D(o.water) for o in chosen), D(0)), sum((D(o.co2_kg) for o in chosen), D(0)),
                   sum(o.social for o in chosen), sum(o.governance for o in chosen), service, gaps)


# Constraint groups that the infeasibility diagnosis can switch off one at a time.
def _groups(problem: Problem):
    g = []
    if problem.budget is not None:
        g.append(("budget", "Capital budget"))
    for y in sorted(problem.budgets_by_year):
        g.append((f"budget_y{y}", f"Year {y} budget"))
    if problem.staff_hours is not None:
        g.append(("staff", "Staff capacity"))
    if problem.max_projects is not None:
        g.append(("max_projects", "Maximum number of projects"))
    for o in problem.options:
        if o.mandatory:
            g.append((f"mandatory:{o.id}", f"Mandatory project '{o.name or o.id}'"))
        for dep in o.depends_on:
            g.append((f"dep:{o.id}:{dep}", f"'{o.name or o.id}' requires '{dep}'"))
    for r in problem.rules:
        unit = f" {r.unit}" if r.unit else ""
        g.append((f"service:{r.id}", f"Protected service '{r.name}' (≥ {r.required.normalize():f}{unit})"))
    return g


def _coefficients(problem: Problem):
    af = annuity_factor(problem.rate, problem.years)
    coef = {}
    for o in problem.options:
        npv_b = af * net_benefit(o, problem.benefit_factor) - D(o.capital)
        npv_d = af * net_benefit(o, problem.benefit_factor, True) - D(o.capital)
        coef[o.id] = {"npv": npv_b, "npv_downside": npv_d, "energy": D(o.kwh), "carbon": D(o.co2_kg), "water": D(o.water),
                      "social": D(o.social), "governance": D(o.governance), "min_cost": -D(o.capital)}
    return coef


def _build(problem: Problem, disabled=frozenset(), force=None, extra: Callable | None = None):
    m = cp_model.CpModel()
    x = {o.id: m.NewBoolVar(o.id) for o in problem.options}
    ids = set(x)
    if problem.budget is not None and "budget" not in disabled:
        m.Add(sum(int(D(o.capital) * SCALE) * x[o.id] for o in problem.options) <= int(D(problem.budget) * SCALE))
    for y, limit in problem.budgets_by_year.items():
        if f"budget_y{y}" in disabled:
            continue
        m.Add(sum(int(D(o.capital_profile.get(y, o.capital if y == 0 and not o.capital_profile else 0)) * SCALE) * x[o.id]
                  for o in problem.options) <= int(D(limit) * SCALE))
    if problem.staff_hours is not None and "staff" not in disabled:
        m.Add(sum(int(o.staff) * x[o.id] for o in problem.options) <= int(problem.staff_hours))
    if problem.max_projects is not None and "max_projects" not in disabled:
        m.Add(sum(x.values()) <= int(problem.max_projects))
    groups = {}
    for o in problem.options:
        if o.group:
            groups.setdefault(o.group, []).append(x[o.id])
        if o.mandatory and f"mandatory:{o.id}" not in disabled:
            m.Add(x[o.id] == 1)
        if o.locked_out:
            m.Add(x[o.id] == 0)
        for dep in o.depends_on:
            if dep in ids and f"dep:{o.id}:{dep}" not in disabled:
                m.Add(x[o.id] <= x[dep])
            elif dep not in ids and f"dep:{o.id}:{dep}" not in disabled:
                m.Add(x[o.id] == 0)  # Depends on something not available in this plan.
    for members in groups.values():
        if len(members) > 1:
            m.Add(sum(members) <= 1)
    for r in problem.rules:
        if f"service:{r.id}" in disabled:
            continue
        # Service quantities are scaled by 1000 to keep fractional floors exact enough for the solver.
        m.Add(int(D(r.baseline) * 1000) + sum(int(D(o.service.get(r.id, 0)) * 1000) * x[o.id] for o in problem.options)
              >= int(r.required * 1000))
    for oid, val in (force or {}).items():
        if oid in x:
            m.Add(x[oid] == int(val))
    if extra:
        extra(m, x)
    return m, x


def _objective_expr(problem: Problem, m, x, objective=None):
    objective = objective or problem.objective
    coef = _coefficients(problem)
    if objective == "robust":
        lo = -sum(abs(int(min(c["npv"], c["npv_downside"]) * SCALE)) for c in coef.values()) - 1
        hi = sum(abs(int(max(c["npv"], c["npv_downside"]) * SCALE)) for c in coef.values()) + 1
        z = m.NewIntVar(lo, hi, "worst_case")
        m.Add(z <= sum(int(coef[i]["npv"] * SCALE) * v for i, v in x.items()))
        m.Add(z <= sum(int(coef[i]["npv_downside"] * SCALE) * v for i, v in x.items()))
        return z
    if objective == "weighted":
        weights = {k: D(str(v)) for k, v in (problem.weights or {"npv": 1}).items() if D(str(v)) != 0}
        expr = 0
        for key, w in weights.items():
            scale = sum((abs(c[key]) for c in coef.values()), D(0)) or D(1)
            expr += sum(int(w * c[key] / scale * 1_000_000) * x[i] for i, c in coef.items())
        return expr
    key = {"energy": "energy", "carbon": "carbon", "water": "water", "social": "social", "npv": "npv", "npv_downside": "npv_downside", "min_cost": "min_cost"}[objective]
    mult = SCALE if key in ("npv", "npv_downside", "min_cost") else 1000
    return sum(int(coef[i][key] * mult) * v for i, v in x.items())


def _solve(problem: Problem, disabled=frozenset(), force=None, objective=None, extra=None, tiebreak=True):
    """Returns (status_name, ids or None). Ties are broken by lower capital, then fewer staff hours."""
    m, x = _build(problem, disabled, force, extra)
    expr = _objective_expr(problem, m, x, objective)
    m.Maximize(expr)
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = problem.time_limit
    solver.parameters.num_workers = 8
    st = solver.Solve(m)
    name = solver.StatusName(st)
    if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return name, None
    best = solver.ObjectiveValue()
    ids = [i for i, v in x.items() if solver.Value(v)]
    if tiebreak and st == cp_model.OPTIMAL:
        # Lexicographic refinement: keep the optimum, then minimise cost and staff.
        def keep(mm, xx):
            e = _objective_expr(problem, mm, xx, objective)
            mm.Add(e >= int(round(best)))
            if extra:
                extra(mm, xx)

        m2, x2 = _build(problem, disabled, force, keep)
        m2.Minimize(sum(int(D(o.capital) * SCALE) * 1000 * x2[o.id] + int(o.staff) * x2[o.id] for o in problem.options))
        s2 = cp_model.CpSolver()
        s2.parameters.max_time_in_seconds = problem.time_limit
        if s2.Solve(m2) == cp_model.OPTIMAL:
            ids = [i for i, v in x2.items() if s2.Value(v)]
    return name, sorted(ids)


def feasible(problem: Problem, disabled=frozenset(), force=None) -> bool:
    m, _ = _build(problem, disabled, force)
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = problem.time_limit
    return solver.Solve(m) in (cp_model.OPTIMAL, cp_model.FEASIBLE)


class _Counter(cp_model.CpSolverSolutionCallback):
    def __init__(self, limit):
        super().__init__()
        self.count, self.limit = 0, limit

    def on_solution_callback(self):
        self.count += 1
        if self.count >= self.limit:
            self.StopSearch()


def count_feasible(problem: Problem, disabled=frozenset(), limit=500_000):
    """Number of feasible portfolios (including doing nothing). Exact unless `limit` is reached."""
    m, _ = _build(problem, disabled)
    solver = cp_model.CpSolver()
    solver.parameters.enumerate_all_solutions = True
    solver.parameters.num_workers = 1
    solver.parameters.max_time_in_seconds = 120
    cb = _Counter(limit)
    st = solver.Solve(m, cb)
    return {"count": cb.count, "exact": st == cp_model.OPTIMAL and cb.count < limit}


def diagnose(problem: Problem) -> dict:
    """Explain infeasibility with a minimal set of conflicting constraint groups (deletion filter)."""
    groups = _groups(problem)
    all_ids = [g for g, _ in groups]
    if feasible(problem, disabled=frozenset(all_ids)):
        conflict = list(all_ids)
        for g in list(conflict):
            trial = [c for c in conflict if c != g]
            if not feasible(problem, disabled=frozenset(set(all_ids) - set(trial))):
                conflict = trial  # Still infeasible without g, so g is not needed to explain the conflict.
    else:
        conflict = []  # Infeasible even without optional groups: structural (exclusive mandatory options, etc.).
    labels = dict(groups)
    out = {"conflicting_constraints": [{"id": c, "label": labels[c]} for c in conflict]}
    # How much money or staff time would make the protected plan possible?
    if "budget" in all_ids:
        st, ids = _solve_min(problem, frozenset({"budget"}), lambda o: D(o.capital))
        if ids is None and "staff" in all_ids:
            st, ids = _solve_min(problem, frozenset({"budget", "staff"}), lambda o: D(o.capital))
        if ids is not None:
            need = evaluate(problem, ids).capital
            out["minimum_budget"] = money(need)
            out["budget_shortfall"] = money(max(D(0), need - D(problem.budget)))
            out["minimum_budget_plan"] = ids
    if "staff" in all_ids:
        st, ids = _solve_min(problem, frozenset({"staff", "budget"}), lambda o: o.staff)
        if ids is not None:
            need = evaluate(problem, ids).staff
            out["minimum_staff_hours"] = need
            out["staff_shortfall"] = max(0, need - int(problem.staff_hours))
    parts = [c["label"] for c in out["conflicting_constraints"]]
    msg = "No plan satisfies all constraints. " + ("These cannot all hold together: " + "; ".join(parts) + "." if parts else "")
    if out.get("budget_shortfall"):
        msg += f" Meeting every protected service needs at least ₹{out['minimum_budget']:,} (short by ₹{out['budget_shortfall']:,})."
    if out.get("staff_shortfall"):
        msg += f" It also needs {out['minimum_staff_hours']} staff hours (short by {out['staff_shortfall']})."
    out["message"] = msg.strip()
    return out


def _solve_min(problem: Problem, disabled, key):
    m, x = _build(problem, disabled)
    m.Minimize(sum(int(D(key(o)) * SCALE) * x[o.id] for o in problem.options))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = problem.time_limit
    st = solver.Solve(m)
    if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return solver.StatusName(st), None
    return solver.StatusName(st), sorted(i for i, v in x.items() if solver.Value(v))


STATUS_TEXT = {
    "OPTIMAL": "Proven best plan under the stated model and inputs.",
    "FEASIBLE": "A workable plan was found, but the time limit stopped the search before optimality was proven.",
    "INFEASIBLE": "No plan satisfies every constraint.",
    "UNKNOWN": "The search ran out of time before finding any plan. No plan is shown.",
    "MODEL_INVALID": "The model inputs are invalid.",
}


def explain(problem: Problem, ids, objective=None) -> list[dict]:
    """Per-option reasons for inclusion or exclusion, tested by forcing each decision the other way."""
    objective = objective or problem.objective
    chosen = set(ids)
    base_value = _objective_value(problem, ids, objective)
    reasons = []
    by_id = {o.id: o for o in problem.options}
    for o in problem.options:
        r = {"id": o.id, "name": o.name, "selected": o.id in chosen}
        if o.id in chosen:
            if o.mandatory:
                r["reason"] = "Mandatory: required regardless of financial return."
            else:
                st, alt = _solve(problem, force={o.id: 0}, objective=objective, tiebreak=False)
                if alt is None:
                    needed = [rule.name for rule in problem.rules if D(o.service.get(rule.id, 0)) > 0]
                    r["reason"] = "Required to keep the plan feasible" + (f": protects {', '.join(needed)}." if needed else ".")
                else:
                    loss = base_value - _objective_value(problem, alt, objective)
                    r["reason"] = f"Removing it lowers the objective by {_fmt(loss, objective)}."
                    r["objective_loss"] = loss
        else:
            if o.locked_out:
                r["reason"] = "Locked out by the planner."
            else:
                conflicts = [i for i in chosen if by_id[i].group and by_id[i].group == o.group]
                st, alt = _solve(problem, force={o.id: 1}, objective=objective, tiebreak=False)
                if alt is None:
                    harms = [rule.name for rule in problem.rules if D(o.service.get(rule.id, 0)) < 0]
                    if harms:
                        r["reason"] = f"Excluded: it would breach protected service ({', '.join(harms)})."
                    elif any(dep not in by_id for dep in o.depends_on):
                        r["reason"] = "Excluded: depends on a project that is not available."
                    else:
                        r["reason"] = "Cannot fit with the mandatory work and limits."
                else:
                    loss = base_value - _objective_value(problem, alt, objective)
                    alt_txt = f" (alternative to {', '.join(by_id[c].name or c for c in conflicts)})" if conflicts else ""
                    r["reason"] = f"Not chosen{alt_txt}: including it lowers the objective by {_fmt(loss, objective)}."
                    r["objective_loss"] = loss
        reasons.append(r)
    return reasons


def _objective_value(problem, ids, objective):
    mtr = evaluate(problem, ids)
    return {"npv": mtr.npv, "npv_downside": mtr.npv_downside, "robust": min(mtr.npv, mtr.npv_downside), "energy": mtr.kwh,
            "carbon": mtr.co2_kg, "water": mtr.water, "social": D(mtr.social), "min_cost": -mtr.capital,
            "weighted": _weighted_value(problem, ids)}[objective]


def _weighted_value(problem, ids):
    coef = _coefficients(problem)
    weights = {k: D(str(v)) for k, v in (problem.weights or {"npv": 1}).items()}
    total = D(0)
    for key, w in weights.items():
        scale = sum((abs(c[key]) for c in coef.values()), D(0)) or D(1)
        total += sum((w * coef[i][key] / scale for i in ids), D(0))
    return total


def _fmt(v, objective):
    v = D(v)
    if objective in ("npv", "npv_downside", "robust", "min_cost"):
        return f"₹{money(v):,}"
    if objective == "weighted":
        return f"{v:.4f} score points"
    return f"{v:,.1f}"


def pareto(problem: Problem, second="carbon", steps=6) -> list[dict]:
    """Epsilon-constraint trade-off curve: best NPV for increasing levels of the second objective."""
    st, top = _solve(problem, objective=second, tiebreak=False)
    if top is None:
        return []
    hi = _objective_value(problem, top, second)
    st, base = _solve(problem, objective="npv")
    lo = _objective_value(problem, base, second) if base else D(0)
    points, seen = [], set()
    coef = _coefficients(problem)
    for k in range(steps + 1):
        eps = lo + (hi - lo) * D(k) / D(steps)

        def floor(m, x, eps=eps):
            m.Add(sum(int(coef[i][second] * 1000) * v for i, v in x.items()) >= int(eps * 1000))

        st, ids = _solve(problem, objective="npv", extra=floor)
        if ids is None or tuple(ids) in seen:
            continue
        seen.add(tuple(ids))
        mtr = evaluate(problem, ids)
        points.append({"ids": ids, "npv": money(mtr.npv), second: _objective_value(problem, ids, second), "capital": money(mtr.capital)})
    return points


def sensitivity(problem: Problem, base_ids, budget_steps=(D("0.6"), D("0.8"), D("0.9"), D("1.1"), D("1.25"), D("1.5")),
                factors=(D("0.5"), D("0.75"), D("0.9"), D("1.1"), D("1.25")), switch_options=8) -> dict:
    out = {"budget": [], "benefit_factor": [], "switching": []}
    if problem.budget is not None:
        for s in budget_steps:
            p = Problem(**{**problem.__dict__, "budget": money(D(problem.budget) * s)})
            st, ids = _solve(p)
            out["budget"].append({"multiplier": s, "budget": p.budget, "status": st, "ids": ids,
                                  "npv": money(evaluate(p, ids).npv) if ids is not None else None, "changed": ids != base_ids})
    for f in factors:
        p = Problem(**{**problem.__dict__, "benefit_factor": D(problem.benefit_factor) * f})
        st, ids = _solve(p)
        out["benefit_factor"].append({"factor": f, "status": st, "ids": ids, "changed": ids != base_ids})
    # Switching points: how far can one selected option's benefit fall before the plan changes?
    for oid in [i for i in base_ids if not next(o for o in problem.options if o.id == i).mandatory][:switch_options]:
        lo, hi = D(0), D(1)
        st, ids0 = _solve(_scaled(problem, oid, D(0)))
        if ids0 == base_ids:
            out["switching"].append({"id": oid, "fraction": None, "note": "Plan unchanged even with zero benefit from this option."})
            continue
        for _ in range(14):
            mid = (lo + hi) / 2
            st, ids = _solve(_scaled(problem, oid, mid))
            if ids == base_ids:
                hi = mid
            else:
                lo = mid
        out["switching"].append({"id": oid, "fraction": hi.quantize(D("0.001")),
                                 "note": f"Plan changes if this option delivers less than {hi * 100:.1f}% of its projected benefit."})
    return out


def _scaled(problem, oid, frac):
    opts = []
    for o in problem.options:
        if o.id == oid:
            o = Option(**{**o.__dict__, "annual_benefit": D(o.annual_benefit) * frac, "kwh": D(o.kwh) * frac, "co2_kg": D(o.co2_kg) * frac})
        opts.append(o)
    return Problem(**{**problem.__dict__, "options": opts})


def optimise(problem: Problem, with_explanations=True, with_pareto=True, with_sensitivity=True, count=False) -> dict:
    status, ids = _solve(problem)
    result = {"status": status, "status_text": STATUS_TEXT.get(status, status), "objective": problem.objective,
              "objective_label": OBJECTIVES.get(problem.objective, problem.objective)}
    if count:
        result["feasible_portfolios"] = count_feasible(problem)
    if ids is None:
        if status == "INFEASIBLE":
            result["infeasibility"] = diagnose(problem)
        return result
    result["plan"] = evaluate(problem, ids).as_dict()
    # Always compare with the unconstrained-by-service financial optimum so the cost of protection is visible.
    if problem.rules:
        st, fin = _solve(problem, disabled=frozenset(f"service:{r.id}" for r in problem.rules), objective="npv")
        if fin is not None:
            result["financial_only"] = evaluate(problem, fin).as_dict()
    alternatives = []
    for obj in ("npv", "robust", "carbon", "social"):
        if obj == problem.objective:
            continue
        st, alt = _solve(problem, objective=obj)
        if alt is not None and alt != ids and all(a["ids"] != alt for a in alternatives):
            alternatives.append({"objective": obj, "label": OBJECTIVES[obj], **evaluate(problem, alt).as_dict()})
    result["alternatives"] = alternatives
    if with_explanations and len(problem.options) <= 40:
        result["explanations"] = explain(problem, ids)
    if with_pareto:
        result["pareto"] = pareto(problem)
    if with_sensitivity and len(problem.options) <= 40:
        result["sensitivity"] = sensitivity(problem, ids)
    return result
