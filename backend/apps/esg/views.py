from django.db.models import Avg, Count
from django.utils import timezone
from rest_framework import exceptions, permissions, serializers
from rest_framework.decorators import action, api_view, permission_classes, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from apps.core.audit import notify, record
from apps.core.models import SyncReceipt
from apps.core.permissions import OrgScopedViewSet, has_capability, require
from apps.core.serializers import OrgSerializer

from .models import AuditFinding, Feedback, Grievance, Inspection, InspectionTemplate, Policy, Risk


def simple(model_cls, extra=None):
    meta = type("Meta", (), {"model": model_cls, "fields": "__all__"})
    return type(f"{model_cls.__name__}Serializer", (OrgSerializer,), {"Meta": meta, **(extra or {})})


class FeedbackSerializer(OrgSerializer):
    class Meta:
        model = Feedback
        exclude = ["created_by"]

    def validate_rating(self, v):
        if not 1 <= v <= 5:
            raise serializers.ValidationError("Rate from 1 to 5.")
        return v


class FeedbackViewSet(OrgScopedViewSet):
    queryset = Feedback.objects.all()
    serializer_class = FeedbackSerializer
    http_method_names = ["get", "post", "head", "options"]
    capabilities = {"read": "esg.view", "create": None, "summary": "esg.view"}

    def scope_queryset(self, qs):
        return qs

    def perform_create(self, serializer):
        anonymous = serializer.validated_data.get("anonymous", False)
        obj = serializer.save(organization=self.org, created_by=None if anonymous else self.request.user)
        record(self.request, "feedback.create", obj, {"anonymous": anonymous})

    @action(detail=False, methods=["get"])
    def summary(self, request):
        qs = self.get_queryset()
        k = 5  # Small-group suppression protects respondents from identification.
        return Response({"by_topic": list(qs.values("topic").annotate(n=Count("id"), mean=Avg("rating")).filter(n__gte=k).order_by("topic")),
                         "by_stakeholder": list(qs.values("stakeholder").annotate(n=Count("id"), mean=Avg("rating")).filter(n__gte=k)),
                         "overall": qs.aggregate(n=Count("id"), mean=Avg("rating")) if qs.count() >= k else {"n": qs.count(), "mean": None},
                         "note": f"Groups with fewer than {k} responses are hidden to protect respondents."})


class PolicyViewSet(OrgScopedViewSet):
    queryset = Policy.objects.all()
    serializer_class = simple(Policy)
    site_field = None
    capabilities = {"read": "esg.view", "write": "governance.manage"}


class RiskSerializer(OrgSerializer):
    score = serializers.IntegerField(read_only=True)

    class Meta:
        model = Risk
        fields = "__all__"

    def validate(self, attrs):
        for f in ("likelihood", "impact"):
            if f in attrs and not 1 <= attrs[f] <= 5:
                raise serializers.ValidationError({f: "Use a 1-5 scale."})
        return attrs


class RiskViewSet(OrgScopedViewSet):
    queryset = Risk.objects.all()
    serializer_class = RiskSerializer
    capabilities = {"read": "esg.view", "write": "governance.manage"}

    def scope_queryset(self, qs):
        scope = self.membership.scope_site
        return qs.filter(site__path__startswith=scope.path) if scope else qs


class TemplateViewSet(OrgScopedViewSet):
    queryset = InspectionTemplate.objects.all()
    serializer_class = simple(InspectionTemplate)
    site_field = None
    capabilities = {"read": None, "write": "governance.manage"}


class InspectionSerializer(OrgSerializer):
    site_name = serializers.CharField(source="site.name", read_only=True)
    template_name = serializers.CharField(source="template.name", read_only=True)
    inspector_name = serializers.CharField(source="inspector.display_name", default=None, read_only=True)

    class Meta:
        model = Inspection
        fields = "__all__"
        read_only_fields = ["completed_at", "score_pct", "findings", "evidence"]


class InspectionViewSet(OrgScopedViewSet):
    queryset = Inspection.objects.all()
    serializer_class = InspectionSerializer
    capabilities = {"read": "esg.view", "create": "esg.manage", "write": "esg.manage", "submit": None}

    @action(detail=True, methods=["post"])
    def submit(self, request, pk=None):
        """Guided form submission: required items, failing answers become findings (and optionally field work orders)."""
        insp = self.get_object()
        if insp.completed_at:
            raise exceptions.ValidationError({"detail": "This inspection is already submitted."})
        if insp.inspector_id and insp.inspector_id != request.user.id and not has_capability(self.membership, "governance.manage"):
            raise exceptions.PermissionDenied("This inspection is assigned to someone else.")
        results = request.data.get("results") or {}
        items = insp.template.items
        missing = [i["label"] for i in items if i.get("required") and results.get(i["key"]) in (None, "")]
        if missing:
            raise exceptions.ValidationError({"results": f"Answer required items: {', '.join(missing)}."})
        findings, passed, scored = [], 0, 0
        for i in items:
            v = results.get(i["key"])
            if i["type"] == "yes_no" and v is not None:
                scored += 1
                ok = bool(v) if i.get("fail_value", False) is False else bool(v) != bool(i["fail_value"])
                passed += ok
                if not ok:
                    findings.append({"key": i["key"], "label": i["label"], "note": results.get(f"{i['key']}_note", "")})
        insp.results, insp.findings = results, findings
        insp.score_pct = round(100 * passed / scored) if scored else None
        insp.completed_at = timezone.now()
        insp.inspector = insp.inspector or request.user
        insp.save()
        from apps.evidence.models import EvidenceFile

        insp.evidence.set(EvidenceFile.objects.filter(organization=self.org, pk__in=request.data.get("evidence") or []))
        created = []
        if request.data.get("raise_issues"):
            from apps.care.models import Issue

            for f in findings:
                issue = Issue(organization=self.org, created_by=request.user, site=insp.site, category="maintenance" if insp.template.area != "accessibility" else "accessibility",
                              title=f"Inspection finding: {f['label']}"[:200], description=f["note"], reference=f"FO-INS-{insp.pk}-{f['key']}"[:20])
                issue.created_at = timezone.now()
                issue.set_due()
                issue.save()
                created.append(issue.pk)
        record(request, "inspection.submit", insp, {"score": insp.score_pct, "findings": len(findings), "issues": created})
        return Response({**self.get_serializer(insp).data, "issues_created": created})

    def perform_create(self, serializer):
        cu = self.request.data.get("client_uuid")
        if cu and SyncReceipt.objects.filter(organization=self.org, client_uuid=cu).exists():
            serializer.instance = Inspection.objects.get(organization=self.org, client_uuid=cu)
            return
        super().perform_create(serializer)


class GrievanceSerializer(OrgSerializer):
    class Meta:
        model = Grievance
        fields = "__all__"
        read_only_fields = ["tracking_code", "status", "handler", "response", "resolved_at"]


class GrievanceViewSet(OrgScopedViewSet):
    queryset = Grievance.objects.all()
    serializer_class = GrievanceSerializer
    site_field = None
    http_method_names = ["get", "post", "head", "options"]
    capabilities = {"read": None, "create": "grievance.submit", "respond": "grievance.handle"}

    def get_queryset(self):
        qs = super().get_queryset()
        if not has_capability(self.membership, "grievance.handle"):
            qs = qs.filter(created_by=self.request.user)
        return qs

    def list(self, request, *args, **kwargs):
        data = self.get_serializer(self.get_queryset(), many=True).data
        if not has_capability(self.membership, "grievance.handle"):
            for d in data:
                d.pop("created_by", None)
        return Response(data)

    def perform_create(self, serializer):
        anonymous = serializer.validated_data.get("anonymous", False)
        obj = serializer.save(organization=self.org, created_by=None if anonymous else self.request.user)
        handlers = [m.user for m in self.org.memberships.filter(active=True) if has_capability(m, "grievance.handle")]
        notify(self.org, handlers, "grievance.new", "A confidential grievance was received", link="/governance/grievances")
        record(self.request, "grievance.create", None, {"tracking_code": obj.tracking_code}, organization=self.org)

    @action(detail=True, methods=["post"])
    def respond(self, request, pk=None):
        g = self.get_object()
        status = request.data.get("status")
        if status not in ("investigating", "resolved", "closed"):
            raise exceptions.ValidationError({"status": "Choose investigating, resolved or closed."})
        g.status, g.handler = status, request.user
        g.response = str(request.data.get("response", g.response))
        if status == "resolved":
            g.resolved_at = timezone.now()
        g.save()
        if g.created_by:
            notify(self.org, [g.created_by], "grievance.update", f"Update on {g.tracking_code}", link="/governance/grievances")
        record(request, "grievance.respond", None, {"tracking_code": g.tracking_code, "status": status}, organization=self.org)
        return Response(self.get_serializer(g).data)


class GrievanceThrottle(AnonRateThrottle):
    scope = "public"


@api_view(["GET"])
@permission_classes([permissions.AllowAny])
@throttle_classes([GrievanceThrottle])
def grievance_status(request, code):
    """Anonymous reporters check progress with their tracking code; nothing else is disclosed."""
    g = Grievance.objects.filter(tracking_code=str(code).upper()[:12]).first()
    if g is None:
        raise exceptions.NotFound()
    return Response({"tracking_code": g.tracking_code, "status": g.status, "response": g.response if g.status in ("resolved", "closed") else ""})


class FindingViewSet(OrgScopedViewSet):
    queryset = AuditFinding.objects.all()
    serializer_class = simple(AuditFinding)
    site_field = None
    capabilities = {"read": "esg.view", "write": "governance.manage"}


@api_view(["GET"])
def governance_summary(request):
    m = require(request, "esg.view")
    org = m.organization
    today = timezone.localdate()
    risks = Risk.objects.filter(organization=org).exclude(status="closed")
    heat = {}
    for r in risks:
        heat.setdefault(f"{r.likelihood}-{r.impact}", 0)
        heat[f"{r.likelihood}-{r.impact}"] += 1
    insp = Inspection.objects.filter(organization=org)
    return Response({
        "policies_due_review": Policy.objects.filter(organization=org, status="active", review_due__lte=today).count(),
        "policies_active": Policy.objects.filter(organization=org, status="active").count(),
        "risks_open": risks.count(), "risks_high": sum(1 for r in risks if r.score >= 15), "risk_heatmap": heat,
        "inspections_overdue": insp.filter(completed_at__isnull=True, scheduled_for__lt=today).count(),
        "inspections_done": insp.filter(completed_at__isnull=False).count(),
        "inspection_mean_score": insp.filter(score_pct__isnull=False).aggregate(a=Avg("score_pct"))["a"],
        "grievances_open": Grievance.objects.filter(organization=org).exclude(status__in=["resolved", "closed"]).count(),
        "findings_open": AuditFinding.objects.filter(organization=org).exclude(status="closed").count(),
    })

