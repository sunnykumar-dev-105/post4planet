"""Create the public sample workspace: a fictional postal network with clearly synthetic data.

All office names, coordinates, readings and people are invented. The research scenario (research/scenario.json) is mapped
onto five offices so the sample Decision Studio reproduces the published synthetic study through the product itself.
Usage: python manage.py seed_demo [--reset] [--no-ocr]
"""
import io
import json
import random
from datetime import date, timedelta
from decimal import Decimal as D

from django.conf import settings
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import Membership, Organization, User
from apps.core.models import Site

DEMO_NAME = "Demo Postal Network (Fictional sample)"
DOMAIN = "@demo.p4p.local"

PEOPLE = [
    ("central_admin", "Rhea Kapoor (demo central administration)", ["central_admin"], None),
    ("circle_admin", "Imran Qureshi (demo circle administrator)", ["circle_admin"], "C-NP"),
    ("divisional_officer", "Savitri Nair (demo divisional officer)", ["divisional_officer"], "D-NP1"),
    ("office_manager", "Tenzin Dorje (demo office manager)", ["office_manager"], "NP1-HO"),
    ("field_staff", "Mohan Lal (demo field staff)", ["field_staff"], "NP1-B1"),
    ("finance", "Anita Pillai (demo finance)", ["finance"], None),
    ("sustainability_officer", "Joseph Mathew (demo sustainability officer)", ["sustainability_officer"], None),
    ("auditor", "Lakshmi Iyer (demo auditor)", ["auditor"], None),
    ("maintenance", "Ravi Kumar (demo maintenance)", ["maintenance"], "D-NP1"),
]

# Fictional places. Coordinates are approximate regional centres used only to draw a map.
NETWORK = {
    "C-NP": ("Northern Plains Circle", "composite", (26.85, 80.95), {
        "R-NP": ("Gangetic Region", {
            "D-NP1": ("Amberpur Division", ["Amberpur", "Belagaon", "Chandrapur", "Dhanpur", "Elakuri", "Fatehnagar"]),
            "D-NP2": ("Kesarganj Division", ["Kesarganj", "Lalpur", "Madhoganj", "Nawada Kalan", "Ompura", "Pipariya"]),
        }),
    }),
    "C-CO": ("Coastal Circle", "warm_humid", (20.30, 85.82), {
        "R-CO": ("Delta Region", {
            "D-CO1": ("Sagarpur Division", ["Sagarpur", "Tarini", "Udaypur Tat", "Velapalli", "Wadi", "Yamunatat"]),
            "D-CO2": ("Kantha Division", ["Kantha", "Lavanpur", "Marikal", "Nandighat", "Oriapalli", "Puri Khas"]),
        }),
    }),
}
# Office kinds per division slot: head, 2 sub, 3 branch.
SLOTS = [("HO", "head_office"), ("S1", "sub_office"), ("S2", "sub_office"), ("B1", "branch_office"), ("B2", "branch_office"), ("B3", "branch_office")]
# Research scenario sites -> sample offices (scenario.json is fictional; this mapping is for demonstration).
SCENARIO_MAP = {"R1": "NP1-B1", "R2": "NP1-B2", "U1": "NP1-HO", "U2": "NP1-S1", "H1": "HUB-NP"}


class Command(BaseCommand):
    help = "Seed the fictional public sample workspace."

    def add_arguments(self, parser):
        parser.add_argument("--reset", action="store_true")
        parser.add_argument("--no-ocr", action="store_true")

    def handle(self, *args, **opts):
        existing = Organization.objects.filter(is_demo=True)
        if existing.exists() and not opts["reset"]:
            self.stdout.write("Sample workspace already exists. Use --reset to rebuild.")
            return
        from apps.core.purge import purge_organization

        for org in existing:
            purge_organization(org)
        User.objects.filter(email__endswith=DOMAIN).delete()
        self.rng = random.Random(2024)
        with transaction.atomic():
            self.build(opts["no_ocr"])
        self.stdout.write(self.style.SUCCESS(f"Seeded '{DEMO_NAME}'."))

    def site(self, code):
        return Site.objects.get(organization=self.org, code=code)

    def build(self, no_ocr):
        from apps.brsr.views import seed_brsr
        from apps.operations.analytics import seed_defaults
        from apps.research.views import ensure_research_workspace

        self.org = Organization.objects.create(name=DEMO_NAME, kind="postal_network", state="Fictional", is_demo=True,
                                               settings={"banner": "All offices, people and figures in this workspace are fictional. Not India Post data."})
        self.u = {}
        for key, name, _roles, _scope in PEOPLE:
            u = User.objects.create_user(f"{key}{DOMAIN}", None, display_name=name)
            u.set_unusable_password()
            u.save()
            self.u[key] = u
        seed_defaults(self.org, self.u["central_admin"])
        seed_brsr(self.org, self.u["central_admin"])
        self.network()
        for key, name, roles, scope in PEOPLE:
            Membership.objects.create(user=self.u[key], organization=self.org, roles=roles, title=name.split("(")[1].rstrip(")"),
                                      scope_site=self.site(scope) if scope else None, department=self.site(scope) if scope else None,
                                      backup=self.u["divisional_officer"] if key == "maintenance" else None)
        self.readings()
        self.fleet()
        self.resilience()
        self.services_and_plan()
        self.finance_and_field()
        self.brsr()
        self.esg()
        if not no_ocr:
            self.evidence()
        ensure_research_workspace(self.org, self.u["sustainability_officer"])

    # ------------------------------------------------------------------ network
    def network(self):
        from apps.network.models import OfficeProfile

        admin = self.u["central_admin"]
        hq = Site.objects.create(organization=self.org, kind="central", name="Demo Postal Network HQ", code="HQ", created_by=admin, latitude=D("28.61"), longitude=D("77.21"))
        self.offices = []
        for ccode, (cname, climate, (lat, lng), regions) in NETWORK.items():
            circle = Site.objects.create(organization=self.org, parent=hq, kind="circle", name=cname, code=ccode, created_by=admin, latitude=D(str(lat)), longitude=D(str(lng)))
            for rcode, (rname, divisions) in regions.items():
                region = Site.objects.create(organization=self.org, parent=circle, kind="region", name=rname, code=rcode, created_by=admin)
                for di, (dcode, (dname, towns)) in enumerate(divisions.items()):
                    division = Site.objects.create(organization=self.org, parent=region, kind="division", name=dname, code=dcode, created_by=admin)
                    prefix = dcode.replace("D-", "")
                    for (slot, kind), town in zip(SLOTS, towns, strict=True):
                        o = Site.objects.create(
                            organization=self.org, parent=division, kind=kind, name=f"{town} {'HO' if kind == 'head_office' else 'SO' if kind == 'sub_office' else 'BO'}",
                            code=f"{prefix}-{slot}", created_by=admin, area_m2=D({"head_office": 620, "sub_office": 210, "branch_office": 55}[kind] * self.rng.uniform(0.8, 1.25)).quantize(D("1")),
                            latitude=D(str(round(lat + (di - 0.5) * 0.9 + self.rng.uniform(-0.45, 0.45), 4))), longitude=D(str(round(lng + self.rng.uniform(-0.9, 0.9), 4))),
                            is_accessible=None if slot == "B3" else not (slot == "B2" and prefix == "NP1") and self.rng.random() > 0.25)
                        rural = kind == "branch_office" or (kind == "sub_office" and self.rng.random() < 0.4)
                        OfficeProfile.objects.create(
                            organization=self.org, site=o, setting="rural" if rural else ("urban" if kind == "head_office" else "semi_urban"), climate_zone=climate,
                            ownership="owned" if kind == "branch_office" and self.rng.random() < 0.3 else ("rented" if self.rng.random() < 0.75 else "owned"),
                            monthly_transactions={"head_office": 38000, "sub_office": 11000, "branch_office": 1200}[kind] + self.rng.randint(-800, 2500) * (3 if kind != "branch_office" else 0) + self.rng.randint(-300, 600),
                            weekly_operating_hours={"head_office": D(54), "sub_office": D(48), "branch_office": D(self.rng.choice([18, 24, 30]))}[kind],
                            staff_count={"head_office": 24, "sub_office": 7, "branch_office": 2}[kind], has_solar=self.rng.random() < 0.2,
                            has_generator=kind != "branch_office", backup_hours=D({"head_office": 8, "sub_office": 4, "branch_office": self.rng.choice([0, 0, 2])}[kind]),
                            connectivity={"head_office": "fibre", "sub_office": "broadband", "branch_office": self.rng.choice(["mobile", "mobile", "vsat"])}[kind],
                            essential_services=["mail", "savings_bank"] + (["insurance", "passport_assist"] if kind == "head_office" else []), created_by=admin)
                        self.offices.append(o)
        hub_div = self.site("D-NP1")
        hub = Site.objects.create(organization=self.org, parent=hub_div, kind="sorting_hub", name="Amberpur Mail Hub", code="HUB-NP", area_m2=D(1800),
                                  latitude=D("26.70"), longitude=D("80.60"), is_accessible=True, created_by=admin)
        OfficeProfile.objects.create(organization=self.org, site=hub, setting="urban", climate_zone="composite", ownership="owned", monthly_transactions=0,
                                     weekly_operating_hours=D(112), staff_count=40, has_generator=True, backup_hours=D(12), connectivity="fibre", created_by=admin)
        self.offices.append(hub)
        # Research mapping: R1 has an unreliable supply (no backup), R2 is not step-free.
        p = self.site("NP1-B1").office_profile
        p.backup_hours, p.weekly_operating_hours = D(0), D(18)
        p.save()

    def readings(self):
        from apps.operations.models import Indicator, Meter, Reading

        ind = {i.code: i for i in Indicator.objects.filter(organization=self.org)}
        today = timezone.localdate()
        first = (today.replace(day=1) - timedelta(days=370)).replace(day=1)
        months, cur = [], first
        while cur < today.replace(day=1):
            nxt = (cur + timedelta(days=32)).replace(day=1)
            months.append((cur, nxt - timedelta(days=1)))
            cur = nxt
        rows = []
        for o in self.offices:
            prof = o.office_profile
            base = {"head_office": 4300, "sub_office": 1250, "branch_office": 160, "sorting_hub": 9500}[o.kind] * (1.25 if prof.climate_zone == "warm_humid" else 1.0)
            if o.code == "NP2-S2":
                base *= 1.9  # An unusually high sub office for the fair-comparison demo.
            m = Meter.objects.create(organization=self.org, site=o, kind="electricity", identifier=f"P4P-E-{o.code}", unit="kWh", indicator=ind["ENV.ELEC.GRID"])
            for i, (a, b) in enumerate(months):
                if o.kind == "branch_office" and o.code.endswith("B3") and i >= len(months) - 2:
                    continue  # Recent months not yet reported: shows as a coverage gap.
                season = 1 + 0.3 * (a.month in (4, 5, 6)) + (0.15 if prof.climate_zone == "warm_humid" and a.month in (7, 8, 9) else 0)
                v = D(round(base * season * self.rng.uniform(0.9, 1.1)))
                rows.append(Reading(organization=self.org, site=o, indicator=ind["ENV.ELEC.GRID"], meter=m, period_start=a, period_end=b, value=v, unit="kWh",
                                    cost=(v * D("8.5")).quantize(D("1")), quality="estimated" if o.kind == "branch_office" and i % 4 == 0 else "measured",
                                    status="verified" if i < len(months) - 2 else "confirmed", source="import", created_by=self.u["sustainability_officer"]))
                if prof.has_generator:
                    rows.append(Reading(organization=self.org, site=o, indicator=ind["ENV.FUEL.DIESEL"], period_start=a, period_end=b,
                                        value=D(round({"head_office": 70, "sub_office": 25, "sorting_hub": 160}.get(o.kind, 10) * self.rng.uniform(0.4, 1.6))), unit="L",
                                        quality="measured", status="confirmed", source="manual", created_by=self.u["office_manager"]))
                if prof.has_solar:
                    rows.append(Reading(organization=self.org, site=o, indicator=ind["ENV.ELEC.SOLAR"], period_start=a, period_end=b, value=D(round(base * 0.18 * self.rng.uniform(0.8, 1.1))),
                                        unit="kWh", quality="measured", status="verified", source="device", created_by=self.u["office_manager"]))
                if o.kind in ("head_office", "sorting_hub"):
                    rows.append(Reading(organization=self.org, site=o, indicator=ind["ENV.WATER.SUPPLY"], period_start=a, period_end=b, value=D(round(60 * self.rng.uniform(0.8, 1.2))), unit="kL",
                                        quality="measured", status="confirmed", source="manual", created_by=self.u["office_manager"]))
                    rows.append(Reading(organization=self.org, site=o, indicator=ind["ENV.WASTE.TOTAL"], period_start=a, period_end=b, value=D(round(420 * self.rng.uniform(0.8, 1.2))), unit="kg",
                                        quality="estimated", status="confirmed", source="manual", created_by=self.u["office_manager"]))
            if o.kind == "head_office":
                for a, b in months[-6:]:
                    rows.append(Reading(organization=self.org, site=o, indicator=ind["SOC.WELLBEING.TRAINING"], period_start=a, period_end=b, value=D(self.rng.randint(0, 6)), unit="count",
                                        quality="measured", status="confirmed", source="manual", created_by=self.u["office_manager"]))
                    rows.append(Reading(organization=self.org, site=o, indicator=ind["GOV.GRIEVANCE.RESOLVED"], period_start=a, period_end=b, value=D(self.rng.randint(78, 97)), unit="%",
                                        quality="measured", status="confirmed", source="import", created_by=self.u["office_manager"]))
        for r in rows:
            r.row_key = r.compute_row_key()
        Reading.objects.bulk_create(rows)

    def fleet(self):
        from apps.fleet.models import Route, Vehicle
        from apps.fleet.views import FuelLogSerializer

        today = timezone.localdate()
        specs = [("NP1-HO", "UP-00-AA-0001", "van", "diesel", 11.5), ("NP2-HO", "UP-00-AA-0002", "van", "diesel", 10.8), ("HUB-NP", "UP-00-AB-0003", "truck", "diesel", 6.2),
                 ("NP1-S1", "UP-00-AC-0004", "two_wheeler", "petrol", 45.0), ("CO1-HO", "OD-00-BA-0005", "van", "diesel", 11.0), ("CO2-S1", "OD-00-BB-0006", "two_wheeler", "petrol", 42.0)]
        for code, reg, kind, fuel, kmpl in specs:
            v = Vehicle.objects.create(organization=self.org, office=self.site(code), registration=reg, kind=kind, fuel=fuel, created_by=self.u["office_manager"])
            odo = self.rng.randint(20000, 80000)
            for week in range(26, 0, -1):
                litres = D(str(round(self.rng.uniform(25, 45) if kind != "two_wheeler" else self.rng.uniform(3, 6), 2)))
                km = int(float(litres) * kmpl * self.rng.uniform(0.9, 1.1)) if not (code == "HUB-NP" and week == 3) else int(float(litres) * kmpl * 0.35)
                odo += km
                s = FuelLogSerializer(data={"vehicle": v.id, "date": (today - timedelta(days=7 * week)).isoformat(), "litres": str(litres),
                                            "cost": str((litres * (D("92") if fuel == "diesel" else D("104"))).quantize(D("1"))), "odometer_km": odo},
                                      context={"organization": self.org})
                s.is_valid(raise_exception=True)
                s.save(organization=self.org, created_by=self.u["field_staff"])
        for code, name, km, trips, rural in [("NP1-HO", "Amberpur - Belagaon - Elakuri loop", 64, 6, True), ("NP1-HO", "Amberpur town beats", 22, 12, False),
                                             ("HUB-NP", "Hub to divisional offices", 140, 6, False), ("CO1-HO", "Sagarpur coastal villages", 88, 5, True)]:
            Route.objects.create(organization=self.org, office=self.site(code), name=name, km_per_trip=D(km), trips_per_week=trips, rural=rural, essential=True,
                                 vehicle=Vehicle.objects.filter(organization=self.org, office=self.site(code)).first(), created_by=self.u["office_manager"])

    def resilience(self):
        from apps.resilience.models import HazardAssessment

        today = timezone.localdate()
        for o in self.offices:
            if o.code.endswith("B3"):
                continue  # Not yet assessed: shows coverage gaps.
            coastal = o.code.startswith("CO")
            for hz, exp, vul in [("flood", 4 if coastal else 2, 4 if o.kind == "branch_office" else 2), ("heat", 2 if coastal else 4, 3), ("outage", 4 if o.kind == "branch_office" else 3, 5 if not o.office_profile.backup_hours else 2),
                                 ("connectivity", 3 if o.kind == "branch_office" else 1, 4 if o.office_profile.connectivity == "mobile" else 2)]:
                HazardAssessment.objects.create(organization=self.org, site=o, hazard=hz, exposure=exp, vulnerability=vul, assessed_on=today - timedelta(days=self.rng.randint(20, 300)),
                                                typical_duration_hours=D(self.rng.choice([4, 8, 24, 48])) if hz in ("outage", "flood") else None,
                                                recommended_action="Solar with storage or repaired backup" if hz == "outage" and vul >= 4 else "", created_by=self.u["divisional_officer"])

    # ------------------------------------------------------------------ service protection and the research scenario
    def services_and_plan(self):
        from apps.decisions import optimizer as opt
        from apps.decisions.models import Candidate, PlanRun, Scenario, ServiceRequirement
        from apps.decisions.views import build_inputs, jsonable, problem_from_inputs

        cfg = json.loads((settings.RESEARCH_SOURCE / "scenario.json").read_text(), parse_float=D)
        today = timezone.localdate()
        cat = {"available_hours": "operating_hours", "on_time_pct": "delivery_reliability", "accessible": "accessibility"}
        unit = {"available_hours": "h/week", "on_time_pct": "%", "accessible": "step-free (1 = yes)"}
        rules = {}
        for s in cfg["sites"]:
            office = self.site(SCENARIO_MAP[s["id"]])
            for k, floor in s["floor"].items():
                rules[f"{s['id']}:{k}"] = ServiceRequirement.objects.create(
                    organization=self.org, site=office, category=cat[k], name=f"{office.name}: {k.replace('_', ' ')}", metric=k.replace("_", " "), unit=unit[k],
                    baseline_value=D(s["baseline"][k]), floor_value=D(floor), source="Fictional research scenario floor (research/scenario.json)",
                    approved_by=self.u["circle_admin"], last_checked=today - timedelta(days=15), review_date=today + timedelta(days=180), created_by=self.u["circle_admin"])
        for c in self.offices:
            if c.kind == "branch_office" and c.office_profile.setting == "rural" and c.code not in SCENARIO_MAP.values():
                ServiceRequirement.objects.create(organization=self.org, site=c, category="rural_access", name=f"{c.name}: counter days per week", metric="Days open per week",
                                                  unit="days", baseline_value=D(6), floor_value=D(6), source="Fictional circle order", approved_by=self.u["circle_admin"],
                                                  created_by=self.u["circle_admin"])
        cands = []
        for a in cfg["actions"]:
            s = next(x for x in cfg["sites"] if x["id"] == a["site"])
            gross = D(a["kwh"]) * D(s["electricity_inr_per_kwh"]) + D(a["litres"]) * D(s["diesel_inr_per_litre"])
            cands.append(Candidate.objects.create(
                organization=self.org, site=self.site(SCENARIO_MAP[a["site"]]), title=f"{a['name']} ({a['id']})", category="energy" if a["kwh"] else "fleet" if a["litres"] else "accessibility",
                exclusive_group=a["group"], capital_cost=D(a["cost"]), annual_benefit=gross, annual_om=D(a["om"]), lifetime_years=int(cfg["horizon_years"]),
                downside_factor=D(a["down"]), staff_hours=a["staff"], energy_kwh_year=D(a["kwh"]), fuel_litres_year=D(a["litres"]),
                service_effects={str(rules[f"{a['site']}:{k}"].id): str(v) for k, v in a["service"].items()}, evidence_status="assumed", source="research",
                source_ref=a["id"], description=f"From the fictional research scenario. Projected effects are invented to test decision logic. {cfg['disclaimer']}",
                created_by=self.u["sustainability_officer"]))
        sc = Scenario.objects.create(organization=self.org, name="Amberpur Division cycle (research scenario)", budget=D(cfg["budget_inr"]), staff_hours=cfg["staff_hours"],
                                     horizon_years=cfg["horizon_years"], discount_rate=D(cfg["discount_rate"]), objective="npv", created_by=self.u["divisional_officer"],
                                     description="Reproduces the published synthetic study: ₹6 lakh, 130 staff hours, 8 years at 8%.")
        sc.candidates.set(cands)
        robust = Scenario.objects.create(organization=self.org, name="Same cycle, downside-aware", budget=D(cfg["budget_inr"]), staff_hours=cfg["staff_hours"],
                                         horizon_years=cfg["horizon_years"], discount_rate=D(cfg["discount_rate"]), objective="robust", created_by=self.u["divisional_officer"])
        robust.candidates.set(cands)
        tight = Scenario.objects.create(organization=self.org, name="Tight budget (₹1.5 lakh)", budget=D(150000), staff_hours=cfg["staff_hours"], horizon_years=cfg["horizon_years"],
                                        discount_rate=D(cfg["discount_rate"]), objective="npv", created_by=self.u["divisional_officer"])
        tight.candidates.set(cands)
        for s in (sc, robust):
            inputs, digest = build_inputs(s)
            result = opt.optimise(problem_from_inputs(inputs), count=True)
            run = PlanRun.objects.create(organization=self.org, scenario=s, inputs=inputs, inputs_hash=digest, result=jsonable(result), solver_status=result["status"],
                                         created_by=self.u["divisional_officer"], status="draft")
            if s is robust:
                run.status, run.submitted_by = "submitted", self.u["divisional_officer"]
                run.save()
        self.robust_run = run

    def finance_and_field(self):
        from apps.care.models import Issue, IssueEvent, RoutingRule
        from apps.delivery.models import Milestone, Project, Task
        from apps.finance.models import Budget

        today = timezone.localdate()
        Budget.objects.create(organization=self.org, name="Division capital FY 2026-27 (fictional)", fiscal_year="2026-27", amount=D(600000), created_by=self.u["finance"])
        Budget.objects.create(organization=self.org, name="Allied and inclusive works (fictional, restricted)", fiscal_year="2026-27", amount=D(400000), restricted=True,
                              eligible_categories=["accessibility", "energy"], expires_on=today + timedelta(days=50), created_by=self.u["finance"])
        p = Project.objects.create(organization=self.org, site=self.site("CO1-B1"), title="Replace failed inverter battery, Velapalli-equivalent branch (fictional)",
                                   category="resilience", owner=self.u["divisional_officer"], status="in_progress", budget_amount=D(48000), start_date=today - timedelta(days=12),
                                   due_date=today + timedelta(days=20), projected={"capital": "48000", "annual_benefit": "0", "service": {}, "reason": "Urgent continuity repair"},
                                   created_by=self.u["circle_admin"])
        t1 = Task.objects.create(organization=self.org, project=p, title="Get two quotes", assignee=self.u["finance"], status="done", completed_at=timezone.now())
        t2 = Task.objects.create(organization=self.org, project=p, title="Install and test backup", assignee=self.u["maintenance"], status="todo", due_date=today - timedelta(days=2))
        t2.depends_on.set([t1])
        Milestone.objects.create(organization=self.org, project=p, title="Counter open through a 4-hour outage test", due_date=today + timedelta(days=21))
        RoutingRule.objects.create(organization=self.org, category="power_outage", assignee=self.u["maintenance"], default_priority="high")
        RoutingRule.objects.create(organization=self.org, category="connectivity", assignee=self.u["maintenance"], default_priority="high")
        RoutingRule.objects.create(organization=self.org, category="accessibility", assignee=self.u["divisional_officer"], default_priority="high")
        now = timezone.now()
        for i, (who, code, cat, title, status, prio, hours) in enumerate([
            ("field_staff", "NP1-B1", "power_outage", "Grid supply off since morning; counter closed after 11:00", "assigned", "high", 5),
            ("field_staff", "NP1-B1", "connectivity", "Mobile data too weak for counter software", "in_progress", "high", 30),
            ("office_manager", "NP1-HO", "vehicle", "Mail van brake noise; trip to Elakuri postponed", "resolved", "normal", 70),
            ("office_manager", "NP1-B2", "accessibility", "Three steps at entrance; wheelchair users served at the door", "assigned", "high", 300),
            ("office_manager", "NP1-S1", "energy_waste", "Lights left on in the sorting area overnight", "verified", "normal", 200),
        ]):
            created = now - timedelta(hours=hours)
            assignee = self.u["divisional_officer"] if cat == "accessibility" else self.u["maintenance"]
            iss = Issue(organization=self.org, created_by=self.u[who], site=self.site(code), category=cat, title=title, priority=prio, status=status,
                        reference=f"FO-DEMO-{i + 1:03d}", assignee=assignee)
            iss.created_at = created
            iss.set_due()
            if status in ("resolved", "verified"):
                iss.resolved_by, iss.resolved_at, iss.resolution_note = self.u["maintenance"], created + timedelta(hours=20), "Repaired and tested."
            if status == "verified":
                iss.verified_by, iss.verified_at, iss.reporter_rating = self.u["office_manager"], created + timedelta(hours=30), 5
            if cat == "accessibility":
                iss.interim_measure = "Staff serve customers at the entrance with a portable counter."
            iss.save()
            Issue.objects.filter(pk=iss.pk).update(created_at=created)
            IssueEvent.objects.create(issue=iss, actor=self.u[who], kind="reported", note="Reported from the field app.", at=created)
            IssueEvent.objects.create(issue=iss, kind="assigned", note=f"Routed to {assignee.display_name}.", at=created + timedelta(minutes=1))

    def brsr(self):
        from apps.brsr.models import BrsrReport, Indicator, Response
        from apps.brsr.views import compute_indicators

        today = timezone.localdate()
        fy = date(today.year if today.month >= 4 else today.year - 1, 4, 1)
        hq = self.site("HQ")
        texts = {"P5-E2": ("Grievances can be raised at any counter, by post or online; confidential cases go to a designated officer. (Fictional sample text.)", "approved"),
                 "P1-E1": ("Two medium findings on fuel receipts were closed after log-book reconciliation. (Fictional.)", "submitted"),
                 "P4-E1": ("Quarterly meetings with village representatives in two divisions. (Fictional.)", "draft")}
        for code, (text, status) in texts.items():
            ind = Indicator.objects.get(organization=self.org, code=code)
            Response.objects.create(organization=self.org, indicator=ind, site=hq, period_start=fy, period_end=date(fy.year + 1, 3, 31), text=text, status=status,
                                    reviewed_by=self.u["central_admin"] if status == "approved" else None, created_by=self.u["sustainability_officer"])
        data = compute_indicators(self.org, hq, fy, today)
        BrsrReport.objects.create(organization=self.org, site=hq, period_start=fy, period_end=today, data=data, coverage=data["coverage_pct"], created_by=self.u["sustainability_officer"])

    def esg(self):
        from apps.esg.models import AuditFinding, Feedback, Inspection, InspectionTemplate, Policy, Risk

        today = timezone.localdate()
        for _ in range(30):
            Feedback.objects.create(organization=self.org, site=self.rng.choice(self.offices), topic=self.rng.choice(["service", "accessibility", "comfort", "safety"]),
                                    stakeholder=self.rng.choice(["community", "community", "staff"]), rating=self.rng.choice([2, 3, 4, 4, 5]), anonymous=True)
        for title, area, due in [("Energy and fuel conservation policy", "energy", 150), ("Accessible service policy", "accessibility", -20), ("Fleet safety and maintenance policy", "fleet", 90)]:
            Policy.objects.create(organization=self.org, title=title, area=area, owner=self.u["sustainability_officer"], effective_from=today - timedelta(days=400),
                                  review_due=today + timedelta(days=due), summary="Fictional sample policy.", created_by=self.u["central_admin"])
        for title, cat, lk, im in [("Rural branches lose counter hours in outages", "service", 4, 5), ("Lease ends before solar payback at rented offices", "financial", 3, 3),
                                   ("Coastal offices flooded during cyclone season", "service", 3, 5), ("Fuel receipts not reconciled with log books", "compliance", 3, 2)]:
            Risk.objects.create(organization=self.org, title=title, category=cat, likelihood=lk, impact=im, owner=self.u["divisional_officer"], created_by=self.u["central_admin"])
        tpl = InspectionTemplate.objects.create(organization=self.org, name="Branch inspection", area="operations", created_by=self.u["central_admin"], items=[
            {"key": "counter_open", "label": "Counter open at the notified hours", "type": "yes_no", "required": True},
            {"key": "step_free", "label": "Step-free entrance or assisted access available", "type": "yes_no", "required": True},
            {"key": "backup", "label": "Backup power tested this month", "type": "yes_no", "required": True},
            {"key": "meter", "label": "Electricity meter reading recorded", "type": "yes_no", "required": False},
            {"key": "notes", "label": "Notes", "type": "text", "required": False}])
        Inspection.objects.create(organization=self.org, template=tpl, site=self.site("NP1-B2"), inspector=self.u["office_manager"], scheduled_for=today - timedelta(days=9),
                                  completed_at=timezone.now() - timedelta(days=9), results={"counter_open": True, "step_free": False, "backup": False}, score_pct=33,
                                  findings=[{"key": "step_free", "label": "Step-free entrance or assisted access available"}, {"key": "backup", "label": "Backup power tested this month"}],
                                  created_by=self.u["office_manager"])
        Inspection.objects.create(organization=self.org, template=tpl, site=self.site("NP1-B1"), inspector=self.u["field_staff"], scheduled_for=today + timedelta(days=3), created_by=self.u["office_manager"])
        AuditFinding.objects.create(organization=self.org, title="Generator diesel entries without receipts", area="evidence", severity="medium", owner=self.u["office_manager"],
                                    description="Three months of generator fuel at Amberpur HO have no receipts attached.", due_date=today + timedelta(days=30), created_by=self.u["auditor"])

    def evidence(self):
        from PIL import Image, ImageDraw, ImageFont
        from rest_framework.test import APIClient

        def png(lines):
            img = Image.new("RGB", (1000, 520), "white")
            d = ImageDraw.Draw(img)
            try:
                font = ImageFont.truetype("DejaVuSans.ttf", 30)
            except OSError:
                try:
                    font = ImageFont.truetype("arial.ttf", 30)
                except OSError:
                    font = ImageFont.load_default(size=30)
            for i, t in enumerate(lines):
                d.text((40, 36 + i * 72), t, fill=(25, 25, 25), font=font)
            buf = io.BytesIO()
            img.save(buf, "PNG")
            return buf.getvalue()

        today = timezone.localdate()
        last = today.replace(day=1) - timedelta(days=1)
        # Seed uploads go through the real API. Use a host the deployment accepts, so this also works when
        # ALLOWED_HOSTS does not include Django's default "testserver".
        hosts = [h.lstrip(".") for h in settings.ALLOWED_HOSTS if h and h != "*"]
        client = APIClient(HTTP_HOST=hosts[0] if hosts else "localhost")
        mgr, aud = self.u["office_manager"], self.u["auditor"]
        bill = ["SAMPLE POWER UTILITY - FICTIONAL", "Consumer No: 5520098811", f"Billing Period: {last.replace(day=1):%d-%m-%Y} to {last:%d-%m-%Y}",
                "Units Consumed: 4,180 kWh", "Amount Payable: Rs 35,530.00"]
        client.force_authenticate(mgr)
        r = client.post("/api/evidence/", {"file": SimpleUploadedFile("sample-bill.png", png(bill), content_type="image/png"), "kind": "electricity_bill",
                                           "site": self.site("NP1-HO").id, "title": "Amberpur HO electricity bill (fictional)"}, HTTP_X_ORGANIZATION=self.org.slug, format="multipart")
        if r.status_code == 201:
            ev = r.json()
            fields = {f["key"]: f["value"] for f in ev["fields_extracted"]}
            client.post(f"/api/evidence/{ev['id']}/confirm/", {"fields": fields, "site": self.site("NP1-HO").id}, HTTP_X_ORGANIZATION=self.org.slug, format="json")
            client.force_authenticate(aud)
            client.post(f"/api/evidence/{ev['id']}/review/", {"decision": "verify", "note": "Matched to the bill."}, HTTP_X_ORGANIZATION=self.org.slug, format="json")
        client.force_authenticate(self.u["field_staff"])
        receipt = ["FICTIONAL FUEL STATION", f"Date: {today - timedelta(days=2):%d-%m-%Y}", "Product: Diesel", "Qty: 32.00 L", "Rate: 92.00", "Amount: 2944.00"]
        client.post("/api/evidence/", {"file": SimpleUploadedFile("sample-fuel.png", png(receipt), content_type="image/png"), "kind": "fuel_receipt",
                                       "site": self.site("NP1-B1").id, "title": "Van fuel receipt (fictional)"}, HTTP_X_ORGANIZATION=self.org.slug, format="multipart")
