"""BRSR Intelligence Studio. BRSR-adapted research software: not an official filing, assurance or certification."""
import csv
import json
from datetime import date, timedelta
from decimal import Decimal

from django.db.models import Sum
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import exceptions, serializers
from rest_framework.decorators import action, api_view
from rest_framework.response import Response as R

from apps.core.audit import record
from apps.core.models import Site
from apps.core.permissions import OrgScopedViewSet, require
from apps.core.serializers import OrgSerializer
from apps.operations.models import EmissionFactor, Reading

from .models import BrsrReport, Indicator, Principle, Response

PRINCIPLES = [
    (1, "Ethics, transparency and accountability", "Approval trails, audit records, conflicts of interest and corrective action"),
    (2, "Safe and sustainable goods and services", "Packaging and materials, safe processes, service continuity"),
    (3, "Employee well-being", "Staff welfare, safety, training, safe routes and working conditions"),
    (4, "Stakeholder responsiveness", "Consultation, service feedback and responses"),
    (5, "Human rights", "Accessibility, non-discrimination and grievance safeguards"),
    (6, "Environment", "Energy, fuel, emissions, water, waste and resilience"),
    (7, "Responsible policy engagement", "Disclosed, accountable policy commitments"),
    (8, "Inclusive growth", "Rural reach, underserved communities and assisted financial access"),
    (9, "Customer value", "Reliability, accessibility, complaints and fair service"),
]

INDICATORS = [
    # code, principle, title, kind, unit, sources, applicability, evidence, method
    ("P6-E1", 6, "Total electricity consumed (grid + on-site solar)", "quantitative", "kWh", ["ENV.ELEC.GRID", "ENV.ELEC.SOLAR"], {}, "Utility bills or meter readings per office", "Sum of confirmed and verified readings in the period"),
    ("P6-E2", 6, "Share of electricity from on-site renewables", "quantitative", "%", ["CALC.RENEWABLE_SHARE"], {}, "Solar generation meter logs", "Solar ÷ (grid + solar)"),
    ("P6-E3", 6, "Fuel consumed by vehicles and generators", "quantitative", "L", ["ENV.FUEL.DIESEL", "ENV.FUEL.PETROL"], {}, "Fuel receipts and log books", "Sum of fuel readings, including fleet fuel logs"),
    ("P6-E4", 6, "Scope 1 and 2 greenhouse gas emissions", "quantitative", "tCO2e", ["CALC.GHG"], {}, "Activity data plus a verified emission factor", "Activity × factor; gross, no offsets"),
    ("P6-E5", 6, "Water withdrawal", "quantitative", "kL", ["ENV.WATER.SUPPLY", "ENV.WATER.GROUND"], {"kinds": ["head_office", "sorting_hub"]}, "Water bills or meter logs", "Applies to offices with metered water"),
    ("P6-E6", 6, "Waste generated and share diverted from landfill", "quantitative", "kg", ["ENV.WASTE.TOTAL"], {"kinds": ["head_office", "sorting_hub"]}, "Weighbridge or collection receipts", "Diversion requires destination receipts"),
    ("P6-L1", 6, "Offices with a documented climate-resilience assessment", "quantitative", "%", ["CALC.RESILIENCE_COVERAGE"], {}, "Assessment records", "Offices assessed in the last 12 months ÷ offices"),
    ("P3-E1", 3, "Staff trained in safety or well-being", "quantitative", "count", ["SOC.WELLBEING.TRAINING"], {}, "Attendance records", "Sum in period"),
    ("P3-E2", 3, "Recorded safety incidents", "quantitative", "count", ["SOC.SAFETY.INCIDENTS"], {}, "Incident register", "Sum in period"),
    ("P5-E1", 5, "Offices with step-free customer access", "quantitative", "%", ["CALC.ACCESSIBLE_OFFICES"], {}, "Accessibility inspection", "Offices recorded accessible ÷ offices assessed"),
    ("P5-E2", 5, "Grievance mechanism and safeguards", "qualitative", "", [], {}, "Policy document and grievance statistics", "Describe channels, confidentiality and resolution times"),
    ("P8-E1", 8, "Share of offices serving rural areas", "quantitative", "%", ["CALC.RURAL_SHARE"], {}, "Office registry", "Rural office profiles ÷ all office profiles"),
    ("P8-E2", 8, "Assisted financial and citizen services in underserved areas", "qualitative", "", [], {"settings": ["rural", "semi_urban"]}, "Service records (aggregate only)", "Describe services, without customer-level data"),
    ("P9-E1", 9, "Grievances resolved within the service standard", "quantitative", "%", ["GOV.GRIEVANCE.RESOLVED"], {}, "Grievance system export", "Mean of recorded shares"),
    ("P9-E2", 9, "Customer satisfaction", "quantitative", "score 1-5", ["SOC.FEEDBACK.SCORE"], {}, "Feedback responses", "Mean rating"),
    ("P1-E1", 1, "Audit findings raised and closed", "qualitative", "", [], {}, "Audit finding register", "Describe significant findings and corrective actions"),
    ("P2-E1", 2, "Sustainable procurement and packaging practices", "qualitative", "", [], {}, "Procurement records", "Describe criteria and share of eligible spend"),
    ("P4-E1", 4, "Stakeholder engagement processes", "qualitative", "", [], {}, "Meeting records", "Describe groups consulted and how feedback changed decisions"),
    ("P7-E1", 7, "Public policy positions and memberships", "qualitative", "", [], {}, "Board-approved positions", "State positions and governance of advocacy"),
]


def seed_brsr(org, user=None):
    pmap = {}
    for n, title, mapping in PRINCIPLES:
        pmap[n], _ = Principle.objects.get_or_create(organization=org, number=n, defaults={"title": title, "postal_mapping": mapping, "created_by": user})
    for code, pn, title, kind, unit, sources, appl, evid, method in INDICATORS:
        Indicator.objects.get_or_create(organization=org, code=code, defaults=dict(principle=pmap[pn], title=title, kind=kind, unit=unit, source_codes=sources,
                                                                                    applicability=appl, evidence_requirement=evid, method=method, created_by=user,
                                                                                    level="leadership" if code.split("-")[1].startswith("L") else "essential"))


def applicable_offices(indicator, offices, profiles):
    rule = indicator.applicability or {}
    out = []
    for s in offices:
        if rule.get("kinds") and s.kind not in rule["kinds"]:
            continue
        p = profiles.get(s.id)
        if rule.get("settings") and (p is None or p.setting not in rule["settings"]):
            continue
        out.append(s)
    return out


def compute_indicators(org, scope, start, end):
    """Every indicator with its value, coverage, missing offices and status for a scope and period."""
    from apps.network.models import OfficeProfile
    from apps.resilience.models import HazardAssessment

    offices = list(Site.objects.filter(organization=org, kind__in=Site.OFFICE_KINDS, active=True, path__startswith=scope.path))
    profiles = {p.site_id: p for p in OfficeProfile.objects.filter(organization=org, site__in=offices)}
    readings = Reading.objects.filter(organization=org, period_end__gte=start, period_start__lte=end, site__path__startswith=scope.path).exclude(status="rejected")
    factors = {f.activity: (f.factor, f.status) for f in EmissionFactor.objects.filter(organization=org)}
    rows = []
    for ind in Indicator.objects.filter(organization=org, active=True).select_related("principle"):
        appl = applicable_offices(ind, offices, profiles)
        row = {"code": ind.code, "principle": ind.principle.number, "principle_title": ind.principle.title, "title": ind.title, "kind": ind.kind, "level": ind.level,
               "unit": ind.unit, "method": ind.method, "evidence_requirement": ind.evidence_requirement, "applicable_offices": len(appl),
               "value": None, "verified_share": None, "coverage": None, "missing_offices": [], "status": "missing", "notes": []}
        if not appl:
            row["status"] = "not_applicable"
            rows.append(row)
            continue
        if ind.kind == "qualitative":
            resp = Response.objects.filter(organization=org, indicator=ind, site=scope, period_start__lte=end, period_end__gte=start).order_by("-updated_at").first()
            row["response"] = resp and {"id": resp.id, "status": resp.status, "text": resp.text, "evidence": resp.evidence.count()}
            row["status"] = {"approved": "complete", "submitted": "in_review"}.get(resp.status, "draft") if resp else "missing"
            rows.append(row)
            continue
        codes = ind.source_codes
        appl_ids = {s.id for s in appl}
        if any(c.startswith("CALC.") for c in codes):
            calc = codes[0]
            if calc == "CALC.GHG":
                total = Decimal(0)
                for code, activity in (("ENV.ELEC.GRID", "electricity_grid"), ("ENV.FUEL.DIESEL", "diesel"), ("ENV.FUEL.PETROL", "petrol")):
                    qty = readings.filter(indicator__code=code).aggregate(s=Sum("value"))["s"] or 0
                    f = factors.get(activity)
                    if f:
                        total += Decimal(qty) * f[0]
                        if f[1] != "verified":
                            row["notes"].append(f"{activity.replace('_', ' ')} factor is illustrative")
                row["value"] = round(float(total) / 1000, 2)
            elif calc == "CALC.RENEWABLE_SHARE":
                grid = readings.filter(indicator__code="ENV.ELEC.GRID").aggregate(s=Sum("value"))["s"] or 0
                solar = readings.filter(indicator__code="ENV.ELEC.SOLAR").aggregate(s=Sum("value"))["s"] or 0
                row["value"] = round(100 * float(solar) / float(grid + solar), 1) if (grid + solar) else None
            elif calc == "CALC.RURAL_SHARE":
                known = [p for sid, p in profiles.items() if sid in appl_ids]
                row["value"] = round(100 * sum(p.setting == "rural" for p in known) / len(known), 1) if known else None
                row["missing_offices"] = [s.name for s in appl if s.id not in profiles][:10]
            elif calc == "CALC.ACCESSIBLE_OFFICES":
                assessed = [s for s in appl if s.is_accessible is not None]
                row["value"] = round(100 * sum(bool(s.is_accessible) for s in assessed) / len(assessed), 1) if assessed else None
                row["missing_offices"] = [s.name for s in appl if s.is_accessible is None][:10]
            elif calc == "CALC.RESILIENCE_COVERAGE":
                since = end - timedelta(days=365)
                done = set(HazardAssessment.objects.filter(organization=org, site_id__in=appl_ids, assessed_on__gte=since).values_list("site_id", flat=True))
                row["value"] = round(100 * len(done) / len(appl), 1)
                row["missing_offices"] = [s.name for s in appl if s.id not in done][:10]
            reporting = len(appl) - len(row["missing_offices"]) if row["missing_offices"] else len(appl)
            row["coverage"] = round(reporting / len(appl), 3)
        else:
            qs = readings.filter(indicator__code__in=codes, site_id__in=appl_ids)
            total = qs.aggregate(s=Sum("value"))["s"]
            verified = qs.filter(status="verified").aggregate(s=Sum("value"))["s"] or 0
            agg_mean = codes[0] in ("GOV.GRIEVANCE.RESOLVED", "SOC.FEEDBACK.SCORE")
            if total is not None:
                row["value"] = round(float(total) / max(1, qs.count()), 2) if agg_mean else round(float(total), 2)
                row["verified_share"] = round(float(verified) / float(total), 3) if total else None
            reporting = set(qs.values_list("site_id", flat=True))
            row["coverage"] = round(len(reporting) / len(appl), 3)
            row["missing_offices"] = [s.name for s in appl if s.id not in reporting][:10]
            row["unavailable_readings"] = qs.filter(quality="unavailable").count()
        row["status"] = "complete" if row["value"] is not None and (row["coverage"] or 0) >= 0.95 else "partial" if row["value"] is not None else "missing"
        rows.append(row)
    done = sum(r["status"] == "complete" for r in rows if r["status"] != "not_applicable")
    applicable = sum(1 for r in rows if r["status"] != "not_applicable")
    return {"scope": {"id": scope.id, "name": scope.name, "kind": scope.kind}, "period": {"start": start.isoformat(), "end": end.isoformat()},
            "indicators": rows, "coverage_pct": round(100 * done / applicable, 1) if applicable else 0,
            "framing": "BRSR-adapted disclosure prepared with Post4Planet research software. Not an official SEBI filing, assurance or certification; applicability to India Post is not assumed."}


def _scope_and_period(request, m):
    sid = request.query_params.get("scope")
    scope = Site.objects.filter(organization=m.organization, pk=sid).first() if sid else None
    scope = scope or m.scope_site or Site.objects.filter(organization=m.organization, parent__isnull=True).first()
    if m.scope_site and not scope.path.startswith(m.scope_site.path):
        raise exceptions.PermissionDenied("That scope is outside your jurisdiction.")
    today = timezone.localdate()
    fy = today.year if today.month >= 4 else today.year - 1
    try:
        start = date.fromisoformat(request.query_params.get("start") or f"{fy}-04-01")
        end = date.fromisoformat(request.query_params.get("end") or today.isoformat())
    except ValueError as exc:
        raise exceptions.ValidationError({"detail": "Dates must be YYYY-MM-DD."}) from exc
    return scope, start, end


@api_view(["GET"])
def compute(request):
    m = require(request, "brsr.view")
    scope, start, end = _scope_and_period(request, m)
    return R(compute_indicators(m.organization, scope, start, end))


def simple(model_cls, extra_fields=None):
    meta = type("Meta", (), {"model": model_cls, "fields": "__all__"})
    return type(f"{model_cls.__name__}Serializer", (OrgSerializer,), {"Meta": meta, **(extra_fields or {})})


class PrincipleViewSet(OrgScopedViewSet):
    queryset = Principle.objects.all()
    serializer_class = simple(Principle)
    site_field = None
    capabilities = {"read": "brsr.view", "write": "brsr.approve"}


class IndicatorViewSet(OrgScopedViewSet):
    queryset = Indicator.objects.all()
    serializer_class = simple(Indicator)
    site_field = None
    capabilities = {"read": "brsr.view", "write": "brsr.approve"}


class ResponseSerializer(OrgSerializer):
    indicator_code = serializers.CharField(source="indicator.code", read_only=True)
    site_name = serializers.CharField(source="site.name", read_only=True)

    class Meta:
        model = Response
        fields = "__all__"
        read_only_fields = ["status", "reviewed_by", "review_note"]


class ResponseViewSet(OrgScopedViewSet):
    queryset = Response.objects.all()
    serializer_class = ResponseSerializer
    capabilities = {"read": "brsr.view", "write": "brsr.respond", "submit": "brsr.respond", "review": "brsr.approve", "attach": "brsr.respond"}

    def perform_update(self, serializer):
        if serializer.instance.status in ("submitted", "approved"):
            raise exceptions.ValidationError({"detail": "Submitted responses are locked. Ask a reviewer to return it."})
        super().perform_update(serializer)

    @action(detail=True, methods=["post"])
    def submit(self, request, pk=None):
        r = self.get_object()
        if not r.text and r.value is None:
            raise exceptions.ValidationError({"detail": "Write the response before submitting."})
        r.status = "submitted"
        r.save()
        record(request, "brsr.submit", r)
        return R(self.get_serializer(r).data)

    @action(detail=True, methods=["post"])
    def review(self, request, pk=None):
        r = self.get_object()
        if r.created_by_id == request.user.id:
            raise exceptions.PermissionDenied("Responses must be approved by someone other than their author.")
        decision = request.data.get("decision")
        if decision not in ("approve", "return") or r.status != "submitted":
            raise exceptions.ValidationError({"detail": "Approve or return a submitted response."})
        if decision == "return" and not request.data.get("note"):
            raise exceptions.ValidationError({"note": "Say what needs to change."})
        r.status = "approved" if decision == "approve" else "returned"
        r.reviewed_by, r.review_note = request.user, str(request.data.get("note", ""))
        r.save()
        record(request, f"brsr.{decision}", r)
        return R(self.get_serializer(r).data)

    @action(detail=True, methods=["post"])
    def attach(self, request, pk=None):
        from apps.evidence.models import EvidenceFile

        r = self.get_object()
        ev = EvidenceFile.objects.filter(organization=self.org, pk=request.data.get("evidence")).first()
        if ev is None:
            raise exceptions.ValidationError({"evidence": "Unknown evidence."})
        r.evidence.add(ev)
        return R(self.get_serializer(r).data)


class BrsrReportSerializer(OrgSerializer):
    site_name = serializers.CharField(source="site.name", read_only=True)
    approved_by_name = serializers.CharField(source="approved_by.display_name", default=None, read_only=True)

    class Meta:
        model = BrsrReport
        fields = "__all__"
        read_only_fields = ["data", "coverage", "status", "approved_by", "approved_at", "previous"]


class BrsrReportViewSet(OrgScopedViewSet):
    queryset = BrsrReport.objects.all()
    serializer_class = BrsrReportSerializer
    http_method_names = ["get", "post", "head", "options"]
    capabilities = {"read": "brsr.view", "create": "brsr.respond", "approve": "brsr.approve", "export": "brsr.view"}

    def perform_create(self, serializer):
        site = serializer.validated_data["site"]
        self.check_site_in_scope(site)
        data = compute_indicators(self.org, site, serializer.validated_data["period_start"], serializer.validated_data["period_end"])
        previous = BrsrReport.objects.filter(organization=self.org, site=site, period_start=serializer.validated_data["period_start"],
                                             period_end=serializer.validated_data["period_end"]).first()
        obj = serializer.save(organization=self.org, created_by=self.request.user, data=data, coverage=data["coverage_pct"], previous=previous)
        if previous and previous.status == "approved":
            previous.status = "superseded"
            previous.save()
        record(self.request, "brsr.report_create", obj, {"coverage": data["coverage_pct"]})

    @action(detail=True, methods=["post"])
    def approve(self, request, pk=None):
        r = self.get_object()
        if r.created_by_id == request.user.id:
            raise exceptions.PermissionDenied("Reports must be approved by someone other than their preparer.")
        if r.status != "draft":
            raise exceptions.ValidationError({"detail": "Only drafts can be approved."})
        r.status, r.approved_by, r.approved_at = "approved", request.user, timezone.now()
        r.save()
        record(request, "brsr.report_approve", r)
        return R(self.get_serializer(r).data)

    @action(detail=True, methods=["get"])
    def export(self, request, pk=None):
        r = self.get_object()
        if request.query_params.get("format") == "csv":
            resp = HttpResponse(content_type="text/csv")
            resp["Content-Disposition"] = f'attachment; filename="brsr-adapted-{r.site.code}-{r.period_end}.csv"'
            w = csv.writer(resp)
            w.writerow(["principle", "code", "title", "value", "unit", "coverage", "verified_share", "status", "missing_offices", "report_status"])
            for i in r.data["indicators"]:
                w.writerow([i["principle"], i["code"], i["title"], i["value"] if i["kind"] == "quantitative" else (i.get("response") or {}).get("text", ""),
                            i["unit"], i["coverage"], i["verified_share"], i["status"], "; ".join(i["missing_offices"]), r.status])
            return resp
        resp = HttpResponse(json.dumps({"status": r.status, **r.data}, indent=2, default=str), content_type="application/json")
        resp["Content-Disposition"] = f'attachment; filename="brsr-adapted-{r.site.code}-{r.period_end}.json"'
        return resp


def monthly_checklist(org, site, today):
    """What an office must report this month, in plain language. Done means a record exists for last month."""
    from apps.fleet.models import FuelLog, Vehicle

    if site is None:
        return {"items": [], "month": today.strftime("%B %Y")}
    last_end = today.replace(day=1) - timedelta(days=1)
    last_start = last_end.replace(day=1)
    sub = Reading.objects.filter(organization=org, site__path__startswith=site.path, period_end__gte=last_start, period_start__lte=last_end)
    has_vehicle = Vehicle.objects.filter(organization=org, office__path__startswith=site.path).exists()
    items = [
        {"key": "electricity", "label": f"Electricity bill or meter reading for {last_start:%B}", "done": sub.filter(indicator__code="ENV.ELEC.GRID").exists(), "link": "/evidence/capture"},
        {"key": "fuel", "label": f"Generator diesel used in {last_start:%B}", "done": sub.filter(indicator__code="ENV.FUEL.DIESEL").exists(), "link": "/environment?add=1"},
    ]
    if has_vehicle:
        items.append({"key": "vehicle", "label": f"Vehicle fuel logs for {last_start:%B}", "done": FuelLog.objects.filter(organization=org, vehicle__office__path__startswith=site.path, date__gte=last_start, date__lte=last_end).exists(), "link": "/fleet"})
    return {"month": today.strftime("%B %Y"), "due_by": (today.replace(day=10)).isoformat(), "items": items, "done": sum(i["done"] for i in items), "total": len(items)}


@api_view(["GET"])
def checklist(request):
    m = require(request, "readings.view")
    site = Site.objects.filter(organization=m.organization, pk=request.query_params.get("office")).first() or m.scope_site or m.department
    if site and m.scope_site and not site.path.startswith(m.scope_site.path):
        raise exceptions.PermissionDenied()
    return R(monthly_checklist(m.organization, site, timezone.localdate()))
