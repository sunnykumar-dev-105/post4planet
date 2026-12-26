"""Tested financial calculations. Money uses Decimal; every function documents its convention.

Conventions (matching the research reproduction):
- Annual net benefits arrive at the end of each year (t = 1..n); capital is spent at t = 0.
- Discount rates are real rates expressed as fractions (0.08 = 8%).
"""
from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal, getcontext

getcontext().prec = 28
D = Decimal


def _d(x) -> Decimal:
    return x if isinstance(x, Decimal) else D(str(x))


def annuity_factor(rate, years: int) -> Decimal:
    """Present value of 1 per year for `years` years at `rate`."""
    rate = _d(rate)
    if years <= 0:
        return D(0)
    if rate == 0:
        return D(years)
    return sum((D(1) + rate) ** -t for t in range(1, years + 1))


def npv(rate, cashflows) -> Decimal:
    """NPV of cashflows where cashflows[0] occurs at t=0."""
    rate = _d(rate)
    return sum((_d(cf) / (D(1) + rate) ** t for t, cf in enumerate(cashflows)), D(0))


def project_npv(capital, annual_net_benefit, years: int, rate, salvage=0) -> Decimal:
    flows = [-_d(capital)] + [_d(annual_net_benefit)] * years
    if years > 0 and salvage:
        flows[-1] += _d(salvage)
    return npv(rate, flows)


def simple_payback(capital, annual_net_benefit) -> Decimal | None:
    """Years to recover capital from constant annual net benefit. None when benefit is zero or negative."""
    benefit = _d(annual_net_benefit)
    if benefit <= 0:
        return None
    return _d(capital) / benefit


def discounted_payback(capital, annual_net_benefit, rate, max_years=50) -> Decimal | None:
    remaining = _d(capital)
    rate = _d(rate)
    for t in range(1, max_years + 1):
        pv = _d(annual_net_benefit) / (D(1) + rate) ** t
        if pv <= 0:
            return None
        if pv >= remaining:
            return D(t - 1) + remaining / pv
        remaining -= pv
    return None


def irr(cashflows, lo=-0.99, hi=10.0, tol=1e-10) -> Decimal | None:
    """Internal rate of return by bisection. None when the cashflows do not change sign."""
    flows = [float(c) for c in cashflows]
    if not (any(c < 0 for c in flows) and any(c > 0 for c in flows)):
        return None

    def f(r):
        return sum(c / (1 + r) ** t for t, c in enumerate(flows))

    flo, fhi = f(lo), f(hi)
    if flo * fhi > 0:
        return None
    for _ in range(300):
        mid = (lo + hi) / 2
        fm = f(mid)
        if abs(fm) < tol:
            break
        if flo * fm < 0:
            hi, fhi = mid, fm
        else:
            lo, flo = mid, fm
    return D(str(round((lo + hi) / 2, 8)))


def lifecycle_cost(capital, annual_operating, years: int, rate, replacements=None, salvage=0, disposal=0) -> dict:
    """Present-value life-cycle cost. `replacements` is {year: cost}. Lower is better."""
    rate = _d(rate)
    pv_op = _d(annual_operating) * annuity_factor(rate, years)
    pv_rep = sum((_d(c) / (D(1) + rate) ** int(y) for y, c in (replacements or {}).items() if 0 < int(y) <= years), D(0))
    pv_end = (_d(disposal) - _d(salvage)) / (D(1) + rate) ** years if years else D(0)
    total = _d(capital) + pv_op + pv_rep + pv_end
    return {"capital": _d(capital), "pv_operating": pv_op, "pv_replacements": pv_rep, "pv_end_of_life": pv_end, "total": total}


def compare_alternatives(alternatives, years: int, rate) -> list[dict]:
    """Rank alternatives (keep, repair, replace...) by life-cycle cost over a common period."""
    out = []
    for alt in alternatives:
        lcc = lifecycle_cost(alt.get("capital", 0), alt.get("annual_operating", 0), years, rate,
                             alt.get("replacements"), alt.get("salvage", 0), alt.get("disposal", 0))
        out.append({"name": alt["name"], **{k: money(v) for k, v in lcc.items()}})
    out.sort(key=lambda a: a["total"])
    base = out[0]["total"] if out else D(0)
    for a in out:
        a["extra_vs_best"] = money(a["total"] - base)
    return out


def switching_value(capital, annual_net_benefit, years: int, rate) -> dict:
    """Break-even points: the benefit and capital at which NPV crosses zero."""
    af = annuity_factor(rate, years)
    return {"min_annual_benefit_for_npv0": money(_d(capital) / af) if af else None,
            "max_capital_for_npv0": money(_d(annual_net_benefit) * af),
            "benefit_fraction_for_npv0": (_d(capital) / af / _d(annual_net_benefit)).quantize(D("0.0001")) if _d(annual_net_benefit) > 0 and af else None}


def money(x) -> Decimal:
    return _d(x).quantize(D("0.01"), rounding=ROUND_HALF_UP)


def appraise(capital, annual_benefit, annual_om, years: int, rate, downside_factor=1) -> dict:
    net = _d(annual_benefit) - _d(annual_om)
    down_net = _d(annual_benefit) * _d(downside_factor) - _d(annual_om)
    pb = simple_payback(capital, net)
    return {
        "annual_net_benefit": money(net),
        "npv": money(project_npv(capital, net, years, rate)),
        "npv_downside": money(project_npv(capital, down_net, years, rate)),
        "simple_payback_years": pb.quantize(D("0.01")) if pb is not None else None,
        "discounted_payback_years": (lambda v: v.quantize(D("0.01")) if v is not None else None)(discounted_payback(capital, net, rate)),
        "irr": irr([-_d(capital)] + [net] * years),
        **switching_value(capital, net, years, rate),
    }
