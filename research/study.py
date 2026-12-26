"""Small reproducible research model. Run with Python 3.10+; no dependencies."""
from __future__ import annotations
from dataclasses import dataclass
from itertools import combinations
from pathlib import Path
from decimal import Decimal
import argparse, csv, json
D = Decimal
HERE = Path(__file__).resolve().parent

def read_scenario():
    return json.loads((HERE / "scenario.json").read_text(), parse_float=D)

@dataclass(frozen=True)
class Plan:
    ids: tuple[str, ...]
    cost: int
    staff: int
    base_npv: Decimal
    downside_npv: Decimal
    base_saving: Decimal
    downside_saving: Decimal
    kwh: int
    litres: int
    service_gaps: tuple[str, ...]

def evaluate(config, actions):
    sites = {s["id"]: s for s in config["sites"]}
    service = {k: s["baseline"].copy() for k, s in sites.items()}
    cost = sum(a["cost"] for a in actions)
    staff = sum(a["staff"] for a in actions)
    base_saving = downside_saving = D(0)
    kwh = litres = 0
    for a in actions:
        site = sites[a["site"]]
        gross = a["kwh"] * site["electricity_inr_per_kwh"] + a["litres"] * site["diesel_inr_per_litre"]
        base_saving += D(gross) - a["om"]
        downside_saving += D(gross) * a["down"] - a["om"]
        kwh += a["kwh"]
        litres += a["litres"]
        for k, delta in a["service"].items():
            service[a["site"]][k] += delta
    gaps = tuple(f"{sid}:{k}" for sid, s in sites.items() for k, value in s["floor"].items()
                 if service[sid][k] < max(value, s["baseline"][k]))
    pv = sum((D(1) + config["discount_rate"]) ** -t for t in range(1, config["horizon_years"]+1))
    return Plan(tuple(sorted(a["id"] for a in actions)), cost, staff, pv * base_saving - cost,
                pv * downside_saving - cost, base_saving, downside_saving, kwh, litres, gaps)

def enumerate_plans(config):
    actions = config["actions"]
    for n in range(len(actions) + 1):
        for choice in combinations(actions, n):
            if len({a["group"] for a in choice}) != n:
                continue
            if sum(a["cost"] for a in choice) > config["budget_inr"]:
                continue
            if sum(a["staff"] for a in choice) > config["staff_hours"]:
                continue
            yield evaluate(config, choice)

def scorecard_greedy(config, safe=False):
    """If safe, first reserve cheapest feasible groups to meet service floors."""
    chosen = []
    if safe:
        eligible = [p for p in enumerate_plans(config) if not p.service_gaps]
        if not eligible:
            return None
        reserve = min(eligible, key=lambda p: (p.cost,p.staff,p.ids))
        selected = set(reserve.ids)
        chosen = [a for a in config["actions"] if a["id"] in selected]
    def payback(a):
        cash = evaluate(config, [a]).base_saving
        return D(a["cost"]) / cash if cash > 0 else D("Infinity")
    for a in sorted(config["actions"], key=lambda a:(payback(a),a["id"])):
        if not payback(a).is_finite() or a["group"] in {x["group"] for x in chosen}:
            continue
        plan = evaluate(config, chosen + [a])
        if plan.cost <= config["budget_inr"] and plan.staff <= config["staff_hours"] and (not safe or not plan.service_gaps):
            chosen.append(a)
    return evaluate(config, chosen)

def analyze(config):
    all_plans = list(enumerate_plans(config))
    feasible = [p for p in all_plans if not p.service_gaps]
    choose = lambda ps, f: max(ps, key=lambda p: (f(p), -p.cost, -p.staff, p.ids)) if ps else None
    return len(all_plans), len(feasible), {
        "payback_only": scorecard_greedy(config),
        "npv_only": choose(all_plans, lambda p:p.base_npv),
        "service_first_payback": scorecard_greedy(config, True),
        "service_constrained_npv": choose(feasible, lambda p:p.base_npv),
        "service_constrained_downside": choose(feasible, lambda p:min(p.base_npv,p.downside_npv)),
    }

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--budget",type=int)
    parser.add_argument("--staff-hours",type=int)
    parser.add_argument("--csv",type=Path)
    args=parser.parse_args()
    config=read_scenario()
    if args.budget is not None: config["budget_inr"]=args.budget
    if args.staff_hours is not None: config["staff_hours"]=args.staff_hours
    if min(config["budget_inr"],config["staff_hours"])<0: parser.error("Limits must be nonnegative.")
    n,f,plans=analyze(config)
    print(f"{n} portfolios within budget and staff limits; {f} meet all service requirements.")
    rows=[]
    for method,p in plans.items():
        if p is None:
            print(method,"INFEASIBLE")
            rows.append(dict(method=method,projects="",cost_inr="",staff_hours="",base_net_annual_inr="",downside_net_annual_inr="",base_npv_inr="",downside_npv_inr="",kwh_year="",litres_year="",service_gaps="",status="INFEASIBLE"))
            continue
        rows.append(dict(method=method,projects=" ".join(p.ids),cost_inr=p.cost,staff_hours=p.staff,
                         base_net_annual_inr=round(p.base_saving,2),downside_net_annual_inr=round(p.downside_saving,2),
                         base_npv_inr=round(p.base_npv,2),downside_npv_inr=round(p.downside_npv,2),
                         kwh_year=p.kwh,litres_year=p.litres,service_gaps="; ".join(p.service_gaps),
                         status="SERVICE FAIL" if p.service_gaps else "SERVICE PASS"))
        print(rows[-1])
    if args.csv:
        with args.csv.open("w",newline="",encoding="utf-8") as f:
            writer=csv.DictWriter(f,fieldnames=list(rows[0]))
            writer.writeheader(); writer.writerows(rows)

if __name__=="__main__": main()
