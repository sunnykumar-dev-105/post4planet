from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Sum
from rest_framework import exceptions, serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.core.permissions import OrgScopedViewSet, require
from apps.core.serializers import OrgSerializer

from . import calc
from .models import Budget, BudgetReservation


class BudgetSerializer(OrgSerializer):
    reserved = serializers.SerializerMethodField()
    spent = serializers.SerializerMethodField()
    available = serializers.SerializerMethodField()

    class Meta:
        model = Budget
        fields = "__all__"

    def get_reserved(self, obj):
        return float(obj.reserved())

    def get_spent(self, obj):
        return float(obj.spent())

    def get_available(self, obj):
        return float(obj.available())

    def validate_amount(self, v):
        if v < 0:
            raise serializers.ValidationError("Budget cannot be negative.")
        return v


class BudgetViewSet(OrgScopedViewSet):
    queryset = Budget.objects.all()
    serializer_class = BudgetSerializer
    site_field = None
    capabilities = {"read": "finance.view", "write": "finance.manage"}

    @transaction.atomic
    def perform_update(self, serializer):
        # Lock the budget so a concurrent plan conversion cannot reserve against the old amount.
        Budget.objects.select_for_update().filter(pk=serializer.instance.pk).first()
        new = serializer.validated_data.get("amount")
        if new is not None and new < serializer.instance.reserved():
            raise exceptions.ValidationError({"amount": f"₹{serializer.instance.reserved():,.2f} is already reserved; the budget cannot go below that."})
        super().perform_update(serializer)


class ReservationSerializer(OrgSerializer):
    project_title = serializers.CharField(source="project.title", read_only=True)

    class Meta:
        model = BudgetReservation
        fields = "__all__"


class ReservationViewSet(OrgScopedViewSet):
    queryset = BudgetReservation.objects.all()
    serializer_class = ReservationSerializer
    site_field = None
    http_method_names = ["get", "head", "options"]
    capabilities = {"read": "finance.view"}


def _num(data, key, default=None):
    v = data.get(key, default)
    if v is None:
        raise exceptions.ValidationError({key: "Required."})
    try:
        return Decimal(str(v))
    except InvalidOperation as exc:
        raise exceptions.ValidationError({key: "Must be a number."}) from exc


@api_view(["POST"])
def appraise(request):
    """Interactive appraisal calculator: payback, NPV (base and adverse), IRR and break-even values."""
    require(request, "finance.view")
    d = request.data
    years = int(d.get("years", 10))
    if not 1 <= years <= 50:
        raise exceptions.ValidationError({"years": "Use 1-50 years."})
    res = calc.appraise(_num(d, "capital"), _num(d, "annual_benefit"), _num(d, "annual_om", 0), years, _num(d, "rate", "0.08"), _num(d, "downside_factor", 1))
    return Response({k: (float(v) if isinstance(v, Decimal) else v) for k, v in res.items()})


@api_view(["POST"])
def lifecycle(request):
    require(request, "finance.view")
    alts = request.data.get("alternatives") or []
    if not alts:
        raise exceptions.ValidationError({"alternatives": "Provide at least one alternative."})
    out = calc.compare_alternatives(alts, int(request.data.get("years", 10)), _num(request.data, "rate", "0.08"))
    return Response([{k: (float(v) if isinstance(v, Decimal) else v) for k, v in a.items()} for a in out])


@api_view(["GET"])
def summary(request):
    from apps.delivery.models import Expense, Project
    from apps.operations.models import Reading

    m = require(request, "finance.view")
    org = m.organization
    budgets = Budget.objects.filter(organization=org)
    opex = {}
    for r in Reading.objects.filter(organization=org, cost__isnull=False).exclude(status="rejected").values("period_end", "indicator__code", "cost"):
        key = r["period_end"].strftime("%Y-%m")
        opex.setdefault(key, {})
        opex[key][r["indicator__code"]] = float(opex[key].get(r["indicator__code"], 0) + float(r["cost"]))
    projects = []
    for p in Project.objects.filter(organization=org).exclude(status__in=["proposed", "cancelled"]):
        spent = p.expenses.aggregate(s=Sum("amount"))["s"] or Decimal(0)
        saving = sum((o.financial_saving for o in p.outcomes.all() if o.financial_saving is not None), Decimal(0))
        projects.append({"id": p.id, "title": p.title, "status": p.status, "budget": float(p.budget_amount), "spent": float(spent),
                         "variance": float(spent - p.budget_amount), "projected_annual_saving": float(Decimal(str(p.projected.get("annual_benefit") or 0)) - Decimal(str(p.projected.get("annual_om") or 0))),
                         "observed_annual_saving": float(saving) if p.outcomes.exists() else None})
    return Response({
        "budgets": BudgetSerializer(budgets, many=True, context={"organization": org}).data,
        "totals": {"budget": float(budgets.aggregate(s=Sum("amount"))["s"] or 0),
                   "reserved": float(sum((b.reserved() for b in budgets), Decimal(0))),
                   "spent": float(Expense.objects.filter(organization=org).aggregate(s=Sum("amount"))["s"] or 0)},
        "opex_by_month": dict(sorted(opex.items())), "projects": projects,
    })
