"""Deterministic environmental calculations. Every figure carries its method, factor and data quality."""
from __future__ import annotations

from collections import defaultdict
from decimal import Decimal
from statistics import median

from django.db.models import Q

from .models import EmissionFactor, Indicator, Reading

# Indicators seeded for every new organization. Units are explicit; methods are documented in RESEARCH.md.
DEFAULT_INDICATORS = [
    ("ENV.ELEC.GRID", "Grid electricity purchased", "environmental", "energy", "kWh", "Sum of billed or metered grid kWh for the period.", "lower", "sum"),
    ("ENV.ELEC.SOLAR", "On-site solar generation", "environmental", "renewable", "kWh", "Inverter or generation meter export to office loads.", "higher", "sum"),
    ("ENV.FUEL.DIESEL", "Diesel consumed", "environmental", "transport_fuel", "L", "Litres from receipts or generator logs.", "lower", "sum"),
    ("ENV.FUEL.PETROL", "Petrol consumed", "environmental", "transport_fuel", "L", "Litres from receipts.", "lower", "sum"),
    ("ENV.FUEL.LPG", "LPG consumed", "environmental", "energy", "kg", "Kilograms from cylinder purchase records.", "lower", "sum"),
    ("ENV.WATER.SUPPLY", "Water supplied", "environmental", "water", "kL", "Municipal bill or bulk meter volume.", "neutral", "sum"),
    ("ENV.WATER.GROUND", "Groundwater abstracted", "environmental", "water", "kL", "Borewell meter volume.", "lower", "sum"),
    ("ENV.WASTE.TOTAL", "Waste generated", "environmental", "waste", "kg", "Weighed at collection point.", "lower", "sum"),
    ("ENV.WASTE.DIVERTED", "Waste diverted from landfill", "environmental", "waste", "kg", "Reuse + recycling + compost with destination receipts.", "higher", "sum"),
    ("ENV.PROC.GREEN", "Sustainable procurement share", "environmental", "procurement", "%", "Spend meeting the institution's green criteria / total eligible spend.", "higher", "mean"),
    ("SOC.ACCESS.ROUTES", "Accessible routes passing inspection", "social", "accessibility", "%", "Passed route checks / routes inspected.", "higher", "last"),
    ("SOC.SAFETY.INCIDENTS", "Safety incidents", "social", "safety", "count", "Recorded incidents in the period.", "lower", "sum"),
    ("SOC.FEEDBACK.SCORE", "Stakeholder satisfaction", "social", "feedback", "score 1-5", "Mean rating from feedback responses.", "higher", "mean"),
    ("SOC.SERVICE.SESSIONS", "Scheduled sessions delivered", "social", "service_quality", "%", "Delivered / scheduled teaching and lab sessions.", "higher", "mean"),
    ("SOC.WELLBEING.TRAINING", "Staff trained", "social", "wellbeing", "count", "Staff completing safety or wellbeing training.", "higher", "sum"),
    ("GOV.INSPECTIONS.DONE", "Inspections completed on time", "governance", "inspections", "%", "Completed by due date / scheduled.", "higher", "mean"),
    ("GOV.GRIEVANCE.RESOLVED", "Grievances resolved within SLA", "governance", "grievance", "%", "Resolved within SLA / closed.", "higher", "mean"),
    ("ECO.OPEX.UTILITIES", "Utility operating expenditure", "economic", "opex", "INR", "Sum of utility bill amounts.", "lower", "sum"),
]

# Illustrative defaults. Each must be checked against the current official source before use in a report.
DEFAULT_FACTORS = [
    ("electricity_grid", "0.716", "kgCO2e/kWh", "kWh", "2", "Illustrative value in the range of CEA CO2 Baseline Database national grid averages; replace with the current edition's figure.", "India", "verify", "10"),
    ("diesel", "2.68", "kgCO2/L", "L", "1", "Illustrative IPCC 2006 default-based conversion for diesel combustion; verify density and NCV assumptions.", "Global", "2006", "5"),
    ("petrol", "2.31", "kgCO2/L", "L", "1", "Illustrative IPCC 2006 default-based conversion for motor gasoline; verify density and NCV assumptions.", "Global", "2006", "5"),
    ("lpg", "2.98", "kgCO2/kg", "kg", "1", "Illustrative IPCC 2006 default-based conversion for LPG; verify NCV assumptions.", "Global", "2006", "5"),
]
FACTOR_FOR_INDICATOR = {"ENV.ELEC.GRID": "electricity_grid", "ENV.FUEL.DIESEL": "diesel", "ENV.FUEL.PETROL": "petrol", "ENV.FUEL.LPG": "lpg"}


def seed_defaults(org, user=None):
    for code, name, cat, sub, unit, method, direction, agg in DEFAULT_INDICATORS:
        Indicator.objects.get_or_create(organization=org, code=code, defaults=dict(
            name=name, category=cat, subcategory=sub, unit=unit, method=method, direction=direction, aggregation=agg, created_by=user))
    for activity, factor, unit, aunit, scope, source, region, year, unc in DEFAULT_FACTORS:
        EmissionFactor.objects.get_or_create(organization=org, activity=activity, defaults=dict(
            factor=Decimal(factor), unit=unit, activity_unit=aunit, scope=scope, source=source, region=region, year=year,
            uncertainty_pct=Decimal(unc), created_by=user))


def daily_rate(reading):
    days = (reading.period_end - reading.period_start).days + 1
    return Decimal(reading.value) / days if reading.value is not None and days > 0 else None


def robust_anomaly(history: list[Decimal], value: Decimal, threshold=Decimal("3.5")):
    """Median/MAD z-score against prior comparable periods. Needs at least 4 observations."""
    if value is None or len(history) < 4:
        return None
    med = Decimal(median(history))
    mad = Decimal(median([abs(h - med) for h in history]))
    if mad == 0:
        if med == 0:
            return None
        ratio = value / med
        return {"z": None, "median": med, "ratio": ratio} if ratio > Decimal("2.5") or ratio < Decimal("0.4") else None
    z = Decimal("0.6745") * (value - med) / mad
    return {"z": round(z, 2), "median": round(med, 3), "ratio": round(value / med, 3) if med else None} if abs(z) > threshold else None


def check_reading(reading) -> list[str]:
    """Cross-record validation for a new reading against history at the same site and indicator."""
    flags = []
    prior = Reading.objects.filter(organization=reading.organization, site=reading.site, indicator=reading.indicator,
                                   status__in=["confirmed", "verified"]).exclude(pk=reading.pk)
    overlap = prior.filter(Q(meter=reading.meter) if reading.meter_id else Q(meter__isnull=True)).filter(
        period_start__lte=reading.period_end, period_end__gte=reading.period_start)
    if overlap.exists():
        flags.append(f"Overlaps {overlap.count()} existing reading(s) for the same period - possible double counting.")
    if reading.unit != reading.indicator.unit:
        flags.append(f"Unit '{reading.unit}' differs from the indicator unit '{reading.indicator.unit}'.")
    rate = daily_rate(reading)
    history = [r for r in (daily_rate(p) for p in prior.order_by("-period_end")[:24]) if r is not None]
    anomaly = robust_anomaly(history, rate) if rate is not None else None
    if anomaly:
        flags.append(f"Daily rate is {anomaly['ratio']}× the usual median for this site. Check the reading or explain the change.")
    return flags


def period_totals(org, indicator_code, start, end, site=None, statuses=("confirmed", "verified")):
    """Totals by month with quality breakdown. Readings spanning months are pro-rated by day."""
    qs = Reading.objects.filter(organization=org, indicator__code=indicator_code, status__in=statuses,
                                period_end__gte=start, period_start__lte=end)
    if site is not None:
        qs = qs.filter(site__path__startswith=site.path)
    months = defaultdict(lambda: {"value": Decimal(0), "cost": Decimal(0), "measured": Decimal(0), "estimated": Decimal(0), "verified": Decimal(0), "n": 0})
    unavailable = 0
    import datetime as dt

    for r in qs:
        if r.value is None:
            unavailable += 1
            continue
        days = (r.period_end - r.period_start).days + 1
        cur = max(r.period_start, start)
        while cur <= min(r.period_end, end):
            nxt = (cur.replace(day=1) + dt.timedelta(days=32)).replace(day=1)
            seg_end = min(nxt - dt.timedelta(days=1), r.period_end, end)
            share = Decimal((seg_end - cur).days + 1) / days
            m = months[cur.strftime("%Y-%m")]
            v = Decimal(r.value) * share
            m["value"] += v
            m["cost"] += Decimal(r.cost or 0) * share
            m["measured" if r.quality == "measured" else "estimated"] += v
            if r.status == "verified":
                m["verified"] += v
            m["n"] += 1
            cur = seg_end + dt.timedelta(days=1)
    return {"months": {k: {kk: (round(vv, 3) if isinstance(vv, Decimal) else vv) for kk, vv in v.items()} for k, v in sorted(months.items())},
            "unavailable_readings": unavailable}


def emissions(org, start, end, site=None):
    """Scope 1 and 2 inventory for the period, with the factor and its status shown for every line."""
    lines = []
    for code, activity in FACTOR_FOR_INDICATOR.items():
        factor = EmissionFactor.objects.filter(organization=org, activity=activity).order_by("-valid_from", "-id").first()
        totals = period_totals(org, code, start, end, site)
        activity_total = sum((Decimal(m["value"]) for m in totals["months"].values()), Decimal(0))
        if activity_total == 0 and not totals["unavailable_readings"]:
            continue
        line = {"indicator": code, "activity": activity, "activity_total": round(activity_total, 3),
                "unavailable_readings": totals["unavailable_readings"]}
        if factor is None:
            line.update(kg_co2e=None, status="unavailable", note="No emission factor configured.")
        else:
            line.update(kg_co2e=round(activity_total * factor.factor, 2), scope=factor.scope, factor=str(factor.factor),
                        factor_unit=factor.unit, factor_source=factor.source, factor_status=factor.status,
                        uncertainty_pct=str(factor.uncertainty_pct) if factor.uncertainty_pct is not None else None,
                        status="calculated")
        lines.append(line)
    total = sum((Decimal(line["kg_co2e"]) for line in lines if line.get("kg_co2e") is not None), Decimal(0))
    by_scope = defaultdict(Decimal)
    for line in lines:
        if line.get("kg_co2e") is not None:
            by_scope[line["scope"]] += Decimal(line["kg_co2e"])
    return {"lines": lines, "total_kg_co2e": round(total, 2), "by_scope": {k: round(v, 2) for k, v in by_scope.items()},
            "method": "Activity data × emission factor. Gross emissions; no offsets. Avoided emissions from projects are reported separately."}


def intensity(value, denominator):
    if value is None or not denominator:
        return None
    return round(Decimal(value) / Decimal(denominator), 4)
