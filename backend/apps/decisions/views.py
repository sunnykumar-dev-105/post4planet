import hashlib
import json
import time
from datetime import timedelta
from decimal import Decimal

from django.db import transaction
from django.utils import timezone
from rest_framework import exceptions, serializers
from rest_framework.decorators import action
from rest_framework.response import Response

from apps.core.audit import notify, record
from apps.core.permissions import OrgScopedViewSet, has_capability
from apps.core.serializers import OrgSerializer
from apps.delivery.models import Milestone, Portfolio, Project
from apps.finance.calc import appraise
from apps.finance.models import Budget, BudgetReservation
from apps.operations.models import EmissionFactor

from . import optimizer as opt
from .models import Candidate, PlanRun, Scenario, ServiceRequirement


def jsonable(obj):
    if isinstance(obj, Decimal):
        return float(obj)
    if isinstance(obj, dict):
        return {str(k): jsonable(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [jsonable(v) for v in obj]
    return obj


WEIGHT_KEYS = {"npv", "npv_downside", "energy", "carbon", "water", "social", "governance", "min_cost"}


def _finite(v, what):
    try:
        d = Decimal(str(v))
    except Exception as exc:  # noqa: BLE001
        raise serializers.ValidationError(f"{what} must be a number.") from exc
    if not d.is_finite():
        raise serializers.ValidationError(f"{what} must be a finite number.")
    return d


def _for_field(field, fn, *args):
    """Run a validator and attach its message to `field` so the form highlights the right input."""
    try:
        return fn(*args)
    except serializers.ValidationError as exc:
        raise serializers.ValidationError({field: exc.detail}) from exc


def _year_amounts(value, what, horizon=60):
    """{year_index: non-negative amount}, with year indices 0..horizon."""
    if value in (None, ""):
        return {}
    if not isinstance(value, dict):
        raise serializers.ValidationError(f"{what} must map year numbers to amounts.")
    out = {}
    for k, v in value.items():
        if not str(k).isdigit() or int(k) > horizon:
            raise serializers.ValidationError(f"{what}: year '{k}' must be a whole number from 0 to {horizon}.")
        d = _finite(v, f"{what} for year {k}")
        if d < 0:
            raise serializers.ValidationError(f"{what} for year {k} cannot be negative.")
        out[str(int(k))] = str(d)
    return out


class ServiceRequirementSerializer(OrgSerializer):
    status = serializers.CharField(read_only=True)
    site_name = serializers.CharField(source="site.name", default=None, read_only=True)

    class Meta:
        model = ServiceRequirement
        fields = "__all__"


class CandidateSerializer(OrgSerializer):
    site_name = serializers.CharField(source="site.name", default=None, read_only=True)
    appraisal = serializers.SerializerMethodField()
    co2_kg_year_effective = serializers.SerializerMethodField()

    class Meta:
        model = Candidate
        fields = "__all__"

    def validate_service_effects(self, value):
        org = self.context.get("organization")
        valid = {str(i) for i in ServiceRequirement.objects.filter(organization=org).values_list("id", flat=True)}
        for key, v in (value or {}).items():
            if str(key) not in valid:
                raise serializers.ValidationError(f"Unknown service requirement {key}.")
            try:
                Decimal(str(v))
            except Exception as exc:  # noqa: BLE001
                raise serializers.ValidationError(f"Effect for {key} must be a number.") from exc
        return {str(k): str(v) for k, v in (value or {}).items()}

    def validate(self, attrs):
        if attrs.get("mandatory") and attrs.get("locked_out"):
            raise serializers.ValidationError("A project cannot be both mandatory and locked out.")
        for name in ("capital_cost", "annual_om", "staff_hours"):
            v = attrs.get(name)
            if v is not None and v < 0:
                raise serializers.ValidationError({name: "Cannot be negative."})
        if attrs.get("lifetime_years") is not None and not (1 <= attrs["lifetime_years"] <= 60):
            raise serializers.ValidationError({"lifetime_years": "Use a lifetime between 1 and 60 years."})
        for name in ("social_score", "governance_score"):
            v = attrs.get(name)
            if v is not None and not (-10 <= v <= 10):
                raise serializers.ValidationError({name: "Use a score between -10 and 10."})
        if "capital_profile" in attrs:
            attrs["capital_profile"] = _for_field("capital_profile", _year_amounts, attrs["capital_profile"], "Capital profile")
        deps = attrs.get("depends_on") or []
        me = getattr(self.instance, "pk", None)
        if me is not None:
            seen, stack = set(), [d.pk for d in deps]
            while stack:
                cur = stack.pop()
                if cur == me:
                    raise serializers.ValidationError({"depends_on": "Dependencies cannot form a cycle."})
                if cur not in seen:
                    seen.add(cur)
                    stack.extend(Candidate.objects.filter(pk=cur).values_list("depends_on", flat=True).exclude(depends_on=None))
        df = attrs.get("downside_factor")
        if df is not None and not (0 <= df <= 1.5):
            raise serializers.ValidationError({"downside_factor": "Use a share between 0 and 1.5."})
        return attrs

    def get_co2_kg_year_effective(self, obj):
        return float(effective_co2(obj, factor_map(obj.organization)))

    def get_appraisal(self, obj):
        return jsonable(appraise(obj.capital_cost, obj.annual_benefit, obj.annual_om, obj.lifetime_years, Decimal("0.08"), obj.downside_factor))


def factor_map(org):
    return {f.activity: f.factor for f in EmissionFactor.objects.filter(organization=org)}


def effective_co2(c, factors):
    if c.co2_kg_year is not None:
        return Decimal(c.co2_kg_year)
    return Decimal(c.energy_kwh_year) * factors.get("electricity_grid", Decimal(0)) + Decimal(c.fuel_litres_year) * factors.get("diesel", Decimal(0))


class ServiceRequirementViewSet(OrgScopedViewSet):
    queryset = ServiceRequirement.objects.all()
    serializer_class = ServiceRequirementSerializer
    capabilities = {"read": "services.view", "write": "services.manage", "board": "services.view"}

    def scope_queryset(self, qs):
        scope = self.membership.scope_site
        return qs.filter(site__path__startswith=scope.path) if scope else qs

    def perform_create(self, serializer):
        self.check_site_in_scope(serializer.validated_data.get("site"))
        obj = serializer.save(organization=self.org, created_by=self.request.user, approved_by=self.request.user)
        record(self.request, "service_requirement.create", obj)

    @action(detail=False, methods=["get"])
    def board(self, request):
        items = self.get_serializer(self.get_queryset().select_related("site"), many=True).data
        summary = {s: sum(1 for i in items if i["status"] == s) for s in ("pass", "fail", "unknown")}
        return Response({"summary": summary, "requirements": items})


class CandidateViewSet(OrgScopedViewSet):
    queryset = Candidate.objects.all()
    serializer_class = CandidateSerializer
    capabilities = {"read": "decisions.view", "write": "decisions.model"}

    def scope_queryset(self, qs):
        scope = self.membership.scope_site
        return qs.filter(site__path__startswith=scope.path) if scope else qs

    def get_queryset(self):
        qs = super().get_queryset().select_related("site").prefetch_related("depends_on")
        if self.request.query_params.get("status"):
            qs = qs.filter(status=self.request.query_params["status"])
        return qs


class ScenarioSerializer(OrgSerializer):
    latest_run = serializers.SerializerMethodField()

    class Meta:
        model = Scenario
        fields = "__all__"

    def validate_objective(self, value):
        if value not in opt.OBJECTIVES:
            raise serializers.ValidationError(f"Choose one of {', '.join(opt.OBJECTIVES)}.")
        return value

    def validate(self, attrs):
        if attrs.get("budget") is not None and attrs["budget"] < 0:
            raise serializers.ValidationError({"budget": "Cannot be negative."})
        if attrs.get("horizon_years") is not None and not (1 <= attrs["horizon_years"] <= 60):
            raise serializers.ValidationError({"horizon_years": "Use a horizon between 1 and 60 years."})
        bf = attrs.get("benefit_factor")
        if bf is not None and not (0 <= bf <= 5):
            raise serializers.ValidationError({"benefit_factor": "Use a factor between 0 and 5."})
        if "budgets_by_year" in attrs:
            attrs["budgets_by_year"] = _for_field("budgets_by_year", _year_amounts, attrs["budgets_by_year"], "Yearly budget")
        if "weights" in attrs:
            w = attrs["weights"] or {}
            if not isinstance(w, dict):
                raise serializers.ValidationError({"weights": "Weights must map objectives to numbers."})
            bad = sorted(set(map(str, w)) - WEIGHT_KEYS)
            if bad:
                raise serializers.ValidationError({"weights": f"Unknown objective(s): {', '.join(bad)}."})
            attrs["weights"] = {str(k): str(_for_field("weights", _finite, v, f"Weight for {k}")) for k, v in w.items()}
        return attrs

    def validate_discount_rate(self, value):
        if not (Decimal("-0.05") <= value <= Decimal("0.5")):
            raise serializers.ValidationError("Use a real discount rate between -5% and 50% (as a fraction).")
        return value

    def get_latest_run(self, obj):
        run = obj.runs.first()
        return run and {"id": run.id, "status": run.status, "solver_status": run.solver_status, "created_at": run.created_at}


class PlanRunSerializer(OrgSerializer):
    scenario_name = serializers.CharField(source="scenario.name", read_only=True)
    created_by_name = serializers.CharField(source="created_by.display_name", default=None, read_only=True)
    decided_by_name = serializers.CharField(source="decided_by.display_name", default=None, read_only=True)
    inputs_current = serializers.SerializerMethodField()

    class Meta:
        model = PlanRun
        fields = "__all__"

    def get_inputs_current(self, obj):
        inputs, digest = build_inputs(obj.scenario)
        return digest == obj.inputs_hash


def num(x):
    """Canonical decimal text, so 1000000 and 1000000.00 hash identically."""
    return format(Decimal(str(x)).normalize(), "f")


def build_inputs(scenario):
    """Snapshot of every value the solver sees. The hash lets approval detect later edits to quotes or rules."""
    org = scenario.organization
    # An unsaved scenario (for example the research budget sweep) cannot touch its many-to-many
    # relation; Django raises ValueError. It has no chosen candidates, so it means "all ready".
    chosen = scenario.candidates.all() if scenario.pk is not None else None
    cands = chosen if chosen is not None and chosen.exists() else Candidate.objects.filter(organization=org, status="ready")
    factors = factor_map(org)
    options = []
    for c in cands.prefetch_related("depends_on").order_by("id"):
        options.append({
            "id": str(c.id), "name": c.title, "capital": num(c.capital_cost), "staff": c.staff_hours, "annual_benefit": num(c.annual_benefit),
            "annual_om": num(c.annual_om), "downside_factor": num(c.downside_factor), "kwh": num(c.energy_kwh_year), "water": num(c.water_kl_year),
            "co2_kg": num(effective_co2(c, factors)), "social": c.social_score, "governance": c.governance_score,
            "group": c.exclusive_group or None, "depends_on": [str(d.id) for d in c.depends_on.all()], "service": c.service_effects,
            "mandatory": c.mandatory, "locked_out": c.locked_out, "capital_profile": {str(k): num(v) for k, v in c.capital_profile.items()},
            "category": c.category, "site": c.site.name if c.site else "", "version": c.version, "evidence_status": c.evidence_status,
        })
    rules = []
    if scenario.include_service_rules:
        for r in ServiceRequirement.objects.filter(organization=org, protected=True).order_by("id"):
            rules.append({"id": str(r.id), "name": r.name, "baseline": num(r.baseline_value if r.baseline_value is not None else r.floor_value),
                          "floor": num(r.floor_value), "unit": r.unit, "site": r.site.name if r.site else "", "baseline_known": r.baseline_value is not None,
                          "version": r.version})
    inputs = {"options": options, "rules": rules, "budget": num(scenario.budget) if scenario.budget is not None else None,
              "budgets_by_year": {str(k): num(v) for k, v in scenario.budgets_by_year.items()}, "staff_hours": scenario.staff_hours,
              "max_projects": scenario.max_projects, "years": scenario.horizon_years, "rate": num(scenario.discount_rate),
              "objective": scenario.objective, "weights": scenario.weights, "benefit_factor": num(scenario.benefit_factor)}
    digest = hashlib.sha256(json.dumps(inputs, sort_keys=True).encode()).hexdigest()
    return inputs, digest


def problem_from_inputs(inputs):
    D = Decimal
    options = [opt.Option(id=o["id"], name=o["name"], capital=D(o["capital"]), staff=int(o["staff"]), annual_benefit=D(o["annual_benefit"]),
                          annual_om=D(o["annual_om"]), downside_factor=D(o["downside_factor"]), kwh=D(o["kwh"]), water=D(o["water"]),
                          co2_kg=D(o["co2_kg"]), social=int(o["social"]), governance=int(o["governance"]), group=o["group"],
                          depends_on=o["depends_on"], service={k: D(str(v)) for k, v in o["service"].items()}, mandatory=o["mandatory"],
                          locked_out=o["locked_out"], capital_profile={int(k): D(v) for k, v in o["capital_profile"].items()},
                          category=o["category"], site=o["site"]) for o in inputs["options"]]
    rules = [opt.ServiceRule(r["id"], r["name"], D(r["baseline"]), D(r["floor"]), r["unit"], r["site"]) for r in inputs["rules"]]
    return opt.Problem(options=options, rules=rules, budget=D(inputs["budget"]) if inputs["budget"] is not None else None,
                       budgets_by_year={int(k): D(v) for k, v in inputs["budgets_by_year"].items()}, staff_hours=inputs["staff_hours"],
                       max_projects=inputs["max_projects"], years=int(inputs["years"]), rate=D(inputs["rate"]), objective=inputs["objective"],
                       weights=inputs["weights"], benefit_factor=D(inputs["benefit_factor"]))


class ScenarioViewSet(OrgScopedViewSet):
    queryset = Scenario.objects.all()
    serializer_class = ScenarioSerializer
    site_field = None
    capabilities = {"read": "decisions.view", "write": "decisions.model", "run": "decisions.model"}

    @action(detail=True, methods=["post"])
    def run(self, request, pk=None):
        scenario = self.get_object()
        inputs, digest = build_inputs(scenario)
        if not inputs["options"]:
            raise exceptions.ValidationError({"detail": "Add at least one candidate project marked 'ready' before planning."})
        unknown = [r["name"] for r in inputs["rules"] if not r["baseline_known"]]
        started = time.perf_counter()
        problem = problem_from_inputs(inputs)
        result = opt.optimise(problem, count=len(problem.options) <= 24 and request.data.get("count", True))
        if unknown:
            result["warnings"] = [f"Baseline unknown for '{n}'; the floor was used as the starting level. Confirm it before approval." for n in unknown]
        run = PlanRun.objects.create(organization=self.org, created_by=request.user, scenario=scenario, inputs=inputs, inputs_hash=digest,
                                     result=jsonable(result), solver_status=result["status"], runtime_ms=int((time.perf_counter() - started) * 1000))
        record(request, "plan.run", run, {"status": result["status"], "hash": digest[:12]})
        return Response(PlanRunSerializer(run, context=self.get_serializer_context()).data, status=201)


class PlanRunViewSet(OrgScopedViewSet):
    queryset = PlanRun.objects.all()
    serializer_class = PlanRunSerializer
    site_field = None
    http_method_names = ["get", "post", "head", "options"]
    capabilities = {"read": "decisions.view", "create": "decisions.model", "submit": "decisions.model", "approve": "decisions.approve",
                    "reject": "decisions.approve", "convert": "decisions.approve"}

    def get_queryset(self):
        qs = super().get_queryset().select_related("scenario", "created_by", "decided_by")
        if self.request.query_params.get("scenario"):
            qs = qs.filter(scenario=self.request.query_params["scenario"])
        return qs

    def create(self, request, *args, **kwargs):
        raise exceptions.MethodNotAllowed("POST", "Run a scenario to create a plan.")

    @action(detail=True, methods=["post"])
    def submit(self, request, pk=None):
        run = self.get_object()
        if run.status != "draft":
            raise exceptions.ValidationError({"detail": "Only draft plans can be submitted."})
        if "plan" not in run.result:
            raise exceptions.ValidationError({"detail": "This run has no feasible plan to submit."})
        run.status, run.submitted_by = "submitted", request.user
        run.save()
        approvers = [m.user for m in self.org.memberships.filter(active=True) if has_capability(m, "decisions.approve") and m.user_id != request.user.id]
        notify(self.org, approvers, "plan.submitted", f"Plan awaiting approval: {run.scenario.name}", link=f"/decisions/runs/{run.pk}")
        record(request, "plan.submit", run)
        return Response(self.get_serializer(run).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def approve(self, request, pk=None):
        run = PlanRun.objects.select_for_update().get(pk=self.get_object().pk)
        if run.status != "submitted":
            raise exceptions.ValidationError({"detail": "Only submitted plans can be approved."})
        if request.user.id in (run.created_by_id, run.submitted_by_id):
            raise exceptions.PermissionDenied("A plan must be approved by someone other than its author.")
        _, digest = build_inputs(run.scenario)
        if digest != run.inputs_hash:
            raise exceptions.ValidationError({"detail": "Quotes, projects or service rules changed after this plan was computed. Re-run the scenario before approval.", "stale": True})
        plan = run.result.get("plan") or {}
        if plan.get("service_gaps"):
            raise exceptions.ValidationError({"detail": "This plan breaches protected services and cannot be approved."})
        run.status, run.decided_by, run.decided_at = "approved", request.user, timezone.now()
        run.decision_note = str(request.data.get("note", ""))[:4000]
        run.dissent = str(request.data.get("dissent", ""))[:4000]
        run.save()
        PlanRun.objects.filter(scenario=run.scenario, status="approved").exclude(pk=run.pk).update(status="superseded")
        record(request, "plan.approve", run, {"ids": plan.get("ids"), "hash": run.inputs_hash[:12]})
        return Response(self.get_serializer(run).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def reject(self, request, pk=None):
        run = PlanRun.objects.select_for_update().get(pk=self.get_object().pk)
        if run.status != "submitted":
            raise exceptions.ValidationError({"detail": "Only submitted plans can be rejected."})
        note = str(request.data.get("note", "")).strip()
        if not note:
            raise exceptions.ValidationError({"note": "Give a reason so the planner can revise the scenario."})
        run.status, run.decided_by, run.decided_at, run.decision_note = "rejected", request.user, timezone.now(), note
        run.save()
        record(request, "plan.reject", run, {"note": note[:200]})
        return Response(self.get_serializer(run).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def convert(self, request, pk=None):
        """Approved plan -> portfolio of projects with budget reservations. No data is re-entered."""
        run = PlanRun.objects.select_for_update().get(pk=self.get_object().pk)
        if run.status != "approved":
            raise exceptions.ValidationError({"detail": "Only approved plans can become a project portfolio."})
        budget = None
        if request.data.get("budget"):
            budget_id = str(request.data["budget"])
            budget = Budget.objects.select_for_update().filter(organization=self.org, pk=budget_id).first() if budget_id.isdigit() else None
            if budget is None:
                raise exceptions.ValidationError({"budget": "Unknown budget."})
        ids = run.result["plan"]["ids"]
        cands = {str(c.id): c for c in Candidate.objects.filter(organization=self.org, id__in=ids)}
        total = sum((Decimal(o["capital"]) for o in run.inputs["options"] if o["id"] in ids), Decimal(0))
        if budget is not None:
            if budget.restricted and budget.eligible_categories:
                bad = [c.title for c in cands.values() if c.category not in budget.eligible_categories]
                if bad:
                    raise exceptions.ValidationError({"budget": f"Not eligible for this restricted fund: {', '.join(bad)}."})
            if budget.available() < total:
                raise exceptions.ValidationError({"budget": f"Only ₹{budget.available():,.2f} remains unreserved; the plan needs ₹{total:,.2f}."})
        portfolio = Portfolio.objects.create(organization=self.org, created_by=request.user, plan_run=run,
                                             name=request.data.get("name") or f"{run.scenario.name} portfolio", fiscal_year=budget.fiscal_year if budget else "")
        expl = {e["id"]: e for e in run.result.get("explanations", [])}
        owner_id = request.data.get("owner")
        if owner_id:
            # The owner must be an active member of this organisation, never a user id from another tenant.
            owner_id = str(owner_id)
            if not (owner_id.isdigit() and self.org.memberships.filter(user_id=int(owner_id), active=True).exists()):
                raise exceptions.ValidationError({"owner": "Choose an active member of this organisation."})
        created = []
        for o in run.inputs["options"]:
            if o["id"] not in ids:
                continue
            c = cands.get(o["id"])
            p = Project.objects.create(
                organization=self.org, created_by=request.user, portfolio=portfolio, candidate=c, site=c.site if c else None,
                title=o["name"], description=(c.description if c else ""), category=o["category"], status="approved",
                owner_id=owner_id or request.user.id, budget_amount=Decimal(o["capital"]),
                projected={"capital": o["capital"], "annual_benefit": o["annual_benefit"], "annual_om": o["annual_om"], "kwh": o["kwh"],
                           "co2_kg": o["co2_kg"], "water": o["water"], "service": o["service"], "reason": expl.get(o["id"], {}).get("reason", ""),
                           "plan_run": run.id, "inputs_hash": run.inputs_hash},
            )
            if budget is not None and Decimal(o["capital"]) > 0:
                BudgetReservation.objects.create(organization=self.org, created_by=request.user, budget=budget, project=p, amount=Decimal(o["capital"]))
            Milestone.objects.create(organization=self.org, created_by=request.user, project=p, title="Handover and first use confirmed",
                                     due_date=timezone.localdate() + timedelta(days=90))
            created.append(p.id)
        run.status = "converted"
        run.save()
        record(request, "plan.convert", run, {"portfolio": portfolio.id, "projects": created, "reserved": str(total) if budget else "0"})
        return Response({"portfolio": portfolio.id, "projects": created, "reserved": float(total) if budget else 0}, status=201)

