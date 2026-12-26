from decimal import Decimal

from django.db.models import Q
from django.utils import timezone
from rest_framework import exceptions, serializers
from rest_framework.decorators import action, api_view
from rest_framework.response import Response

from apps.core.audit import record
from apps.core.permissions import OrgScopedViewSet, require
from apps.core.serializers import OrgSerializer
from apps.delivery.models import Project

from .models import Baseline, Outcome, Target


class BaselineSerializer(OrgSerializer):
    indicator_name = serializers.CharField(source="indicator.name", read_only=True)

    class Meta:
        model = Baseline
        fields = "__all__"


class TargetSerializer(OrgSerializer):
    indicator_name = serializers.CharField(source="indicator.name", read_only=True)

    class Meta:
        model = Target
        fields = "__all__"


class OutcomeSerializer(OrgSerializer):
    change = serializers.SerializerMethodField()
    did = serializers.SerializerMethodField()
    project_title = serializers.CharField(source="project.title", read_only=True)
    projected = serializers.JSONField(source="project.projected", read_only=True)

    class Meta:
        model = Outcome
        fields = "__all__"
        read_only_fields = ["verified_by", "verified_at"]

    def get_change(self, obj):
        c = obj.change()
        return float(c) if c is not None else None

    def get_did(self, obj):
        d = obj.difference_in_differences()
        return float(d) if d is not None else None

    def validate(self, attrs):
        if attrs.get("status") == "verified":
            raise serializers.ValidationError({"status": "Use the verify action; verification needs a different reviewer."})
        return attrs


class BaselineViewSet(OrgScopedViewSet):
    queryset = Baseline.objects.all()
    serializer_class = BaselineSerializer
    capabilities = {"read": "impact.view", "write": "impact.record"}

    def scope_queryset(self, qs):
        scope = self.membership.scope_site
        return qs.filter(site__path__startswith=scope.path) if scope else qs

    def perform_update(self, serializer):
        if serializer.instance.frozen:
            raise exceptions.ValidationError({"detail": "This baseline is frozen. Create a corrected baseline instead; the original is preserved."})
        super().perform_update(serializer)


class TargetViewSet(BaselineViewSet):
    queryset = Target.objects.all()
    serializer_class = TargetSerializer

    def perform_update(self, serializer):
        OrgScopedViewSet.perform_update(self, serializer)


class OutcomeViewSet(OrgScopedViewSet):
    queryset = Outcome.objects.all()
    serializer_class = OutcomeSerializer
    site_field = "project__site"
    capabilities = {"read": "impact.view", "write": "impact.record", "verify": "projects.verify"}

    def scope_queryset(self, qs):
        scope = self.membership.scope_site
        return qs.filter(project__site__path__startswith=scope.path) if scope else qs

    def get_queryset(self):
        qs = super().get_queryset().select_related("project")
        if self.request.query_params.get("project"):
            qs = qs.filter(project=self.request.query_params["project"])
        return qs

    def perform_create(self, serializer):
        project = serializer.validated_data["project"]
        if project.status not in ("completed", "verified", "reopened", "in_progress"):
            raise exceptions.ValidationError({"project": "Record outcomes after work has started."})
        obj = serializer.save(organization=self.org, created_by=self.request.user)
        record(self.request, "outcome.create", obj)
        if obj.status == "negative" and project.status == "verified":
            project.status = "reopened"
            project.reopen_count += 1
            project.save()
            record(self.request, "project.reopened", project, {"reason": "Negative measured outcome", "outcome": obj.pk})

    @action(detail=True, methods=["post"])
    def verify(self, request, pk=None):
        o = self.get_object()
        if o.created_by_id == request.user.id:
            raise exceptions.PermissionDenied("Outcomes must be verified by someone other than the person who recorded them.")
        if not o.evidence.exists():
            raise exceptions.ValidationError({"detail": "Link the measurement evidence before verification."})
        o.status, o.verified_by, o.verified_at = "verified", request.user, timezone.now()
        o.save()
        record(request, "outcome.verify", o)
        return Response(self.get_serializer(o).data)

    @action(detail=True, methods=["post"])
    def attach(self, request, pk=None):
        from apps.evidence.models import EvidenceFile

        o = self.get_object()
        ev = EvidenceFile.objects.filter(organization=self.org, pk=request.data.get("evidence")).first()
        if ev is None:
            raise exceptions.ValidationError({"evidence": "Unknown evidence."})
        o.evidence.add(ev)
        return Response(self.get_serializer(o).data)


@api_view(["GET"])
def impact_summary(request):
    """Projected vs observed, side by side and never summed together."""
    m = require(request, "impact.view")
    rows = []
    qs = Project.objects.filter(organization=m.organization).exclude(status__in=["proposed", "cancelled"]).prefetch_related("outcomes")
    if m.scope_site:
        qs = qs.filter(Q(site__path__startswith=m.scope_site.path))
    totals = {"projected_annual_benefit": Decimal(0), "observed_financial_saving": Decimal(0), "projected_kwh": Decimal(0),
              "observed_kwh_change": Decimal(0), "projects_with_outcomes": 0, "projects_verified_outcomes": 0, "negative_results": 0}
    for p in qs:
        outs = list(p.outcomes.all())
        proj = p.projected or {}
        pab = Decimal(str(proj.get("annual_benefit") or 0)) - Decimal(str(proj.get("annual_om") or 0))
        totals["projected_annual_benefit"] += pab
        totals["projected_kwh"] += Decimal(str(proj.get("kwh") or 0))
        obs_saving = sum((o.financial_saving for o in outs if o.financial_saving is not None), Decimal(0))
        kwh_out = [o for o in outs if o.indicator and o.indicator.code == "ENV.ELEC.GRID" and o.change() is not None]
        obs_kwh = sum((-(o.difference_in_differences() if o.difference_in_differences() is not None else o.change()) for o in kwh_out), Decimal(0))
        if outs:
            totals["projects_with_outcomes"] += 1
            totals["observed_financial_saving"] += obs_saving
            totals["observed_kwh_change"] += obs_kwh
        if any(o.status == "verified" for o in outs):
            totals["projects_verified_outcomes"] += 1
        totals["negative_results"] += sum(1 for o in outs if o.status == "negative")
        rows.append({"id": p.id, "title": p.title, "status": p.status, "projected_net_annual": float(pab), "projected_kwh": float(Decimal(str(proj.get("kwh") or 0))),
                     "observed_financial_saving": float(obs_saving) if outs else None, "observed_kwh_reduction": float(obs_kwh) if kwh_out else None,
                     "outcomes": [{"metric": o.metric, "status": o.status, "change": float(o.change()) if o.change() is not None else None,
                                   "did": float(o.difference_in_differences()) if o.difference_in_differences() is not None else None,
                                   "unit": o.unit, "uncertainty_pct": float(o.uncertainty_pct) if o.uncertainty_pct is not None else None} for o in outs]})
    return Response({"totals": {k: float(v) if isinstance(v, Decimal) else v for k, v in totals.items()}, "projects": rows,
                     "note": "Projected values come from the approved plan snapshot. Observed values come only from recorded outcomes and are never filled from projections."})
