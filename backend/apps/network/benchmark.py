"""Fair branch comparisons.

An office is compared only with offices of the same type, setting and climate (relaxing ownership first, then climate,
when groups are small). Intensity is reported per m², per staffed operating hour and per 1,000 transactions, because each
normalisation is unfair to some offices: per-transaction intensity punishes low-demand rural offices that must stay open.
Below a minimum group size no ranking is produced.
"""
from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from statistics import median

from django.db.models import Sum
from django.utils import timezone

from apps.core.models import Site
from apps.operations.models import Reading

from .models import OfficeProfile

MIN_PEERS = 4
RELAXATION = [("kind", "setting", "climate_zone", "ownership"), ("kind", "setting", "climate_zone"), ("kind", "setting")]


def annual_energy(org, since=None):
    """{site_id: {"kwh": ..., "diesel_l": ..., "months": n}} from confirmed/verified readings in the last 12 months."""
    since = since or timezone.localdate() - timedelta(days=365)
    out = {}
    rows = Reading.objects.filter(organization=org, period_end__gte=since, indicator__code__in=["ENV.ELEC.GRID", "ENV.FUEL.DIESEL"]).exclude(status="rejected")
    for site_id, code, total in rows.values_list("site_id", "indicator__code").annotate(t=Sum("value")):
        d = out.setdefault(site_id, {"kwh": Decimal(0), "diesel_l": Decimal(0)})
        d["kwh" if code == "ENV.ELEC.GRID" else "diesel_l"] += Decimal(total or 0)
    return out


def metrics(profile: OfficeProfile, energy):
    e = energy.get(profile.site_id)
    if not e or not e["kwh"]:
        return None
    kwh = e["kwh"]
    area = profile.site.area_m2
    hours = (profile.weekly_operating_hours or 0) * 52
    tx = (profile.monthly_transactions or 0) * 12
    return {
        "kwh": float(kwh),
        "kwh_per_m2": float(kwh / area) if area else None,
        "kwh_per_operating_hour": float(kwh / Decimal(hours)) if hours else None,
        "kwh_per_1000_transactions": float(kwh / Decimal(tx) * 1000) if tx else None,
    }


def _quartiles(values):
    v = sorted(values)
    if len(v) < 2:
        return None
    mid = len(v) // 2
    lower, upper = v[:mid], v[mid + (len(v) % 2):]
    return median(lower) if lower else v[0], median(v), median(upper) if upper else v[-1]


def peer_group(profile: OfficeProfile, profiles):
    for criteria in RELAXATION:
        def key(p, criteria=criteria):
            return tuple(p.site.kind if c == "kind" else getattr(p, c) for c in criteria)

        group = [p for p in profiles if key(p) == key(profile)]
        if len(group) >= MIN_PEERS:
            return group, criteria
    return [p for p in profiles if p.site.kind == profile.site.kind and p.setting == profile.setting], RELAXATION[-1]


def compare(org, site: Site):
    profiles = list(OfficeProfile.objects.filter(organization=org).select_related("site"))
    profile = next((p for p in profiles if p.site_id == site.id), None)
    if profile is None:
        return {"available": False, "reason": "Add an office profile (type, setting, climate, demand, hours) to compare fairly."}
    energy = annual_energy(org)
    mine = metrics(profile, energy)
    if mine is None:
        return {"available": False, "reason": "No electricity readings in the last 12 months."}
    group, criteria = peer_group(profile, profiles)
    peers = [(p, metrics(p, energy)) for p in group]
    peers = [(p, m) for p, m in peers if m]
    if len(peers) < MIN_PEERS:
        return {"available": False, "reason": f"Only {len(peers)} comparable office(s) with data ({', '.join(criteria)}). A ranking would be misleading.",
                "criteria": list(criteria), "metrics": mine}
    out = {"available": True, "criteria": list(criteria), "peer_count": len(peers), "metrics": mine, "comparisons": {}, "notes": []}
    for key in ("kwh_per_m2", "kwh_per_operating_hour", "kwh_per_1000_transactions"):
        vals = [m[key] for _, m in peers if m[key] is not None]
        if mine[key] is None or len(vals) < MIN_PEERS:
            continue
        q1, q2, q3 = _quartiles(vals)
        iqr = q3 - q1
        position = sum(1 for v in vals if v <= mine[key]) / len(vals)
        verdict = "unusually high" if mine[key] > q3 + 1.5 * iqr else "unusually low" if mine[key] < q1 - 1.5 * iqr else "within the usual range"
        out["comparisons"][key] = {"value": mine[key], "peer_median": q2, "q1": q1, "q3": q3, "percentile": round(position, 2), "verdict": verdict}
    if profile.setting == "rural" and (profile.monthly_transactions or 0) < 1500:
        out["notes"].append("Low-demand rural office: per-transaction intensity is not a fair measure of efficiency. Rural access must be preserved regardless of volume.")
    if profile.ownership == "rented":
        out["notes"].append("Rented premises: check lease horizon and landlord consent before capital works.")
    return out


def naive_vs_fair(org):
    """Research helper: rank all offices by kWh per transaction (naive) and flag those the fair method does not flag."""
    profiles = list(OfficeProfile.objects.filter(organization=org).select_related("site"))
    energy = annual_energy(org)
    rows = []
    for p in profiles:
        m = metrics(p, energy)
        if not m or m["kwh_per_1000_transactions"] is None:
            continue
        rows.append((p, m))
    if not rows:
        return []
    rows.sort(key=lambda r: -r[1]["kwh_per_1000_transactions"])
    worst = {p.site_id for p, _ in rows[: max(1, len(rows) // 4)]}
    out = []
    for p, m in rows:
        fair = compare(org, p.site)
        flagged_fair = fair.get("available") and any(c["verdict"] == "unusually high" for c in fair["comparisons"].values())
        out.append({"office": p.site.name, "kind": p.site.kind, "setting": p.setting, "kwh_per_1000_tx": round(m["kwh_per_1000_transactions"], 1),
                    "naive_worst_quartile": p.site_id in worst, "fair_flag": bool(flagged_fair), "fair_available": bool(fair.get("available"))})
    return out
