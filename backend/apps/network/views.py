from datetime import timedelta

from django.db.models import Count, Sum
from django.utils import timezone
from rest_framework import exceptions, serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.core.models import Site
from apps.core.permissions import OrgScopedViewSet, has_capability, require
from apps.core.serializers import OrgSerializer
from apps.operations.models import EmissionFactor, Reading

from . import benchmark
from .models import OfficeProfile


class OfficeProfileSerializer(OrgSerializer):
    office_name = serializers.CharField(source="site.name", read_only=True)
    office_kind = serializers.CharField(source="site.kind", read_only=True)
    office_code = serializers.CharField(source="site.code", read_only=True)

    class Meta:
        model = OfficeProfile
        fields = "__all__"

    def validate_site(self, site):
        if site.kind not in Site.OFFICE_KINDS:
            raise serializers.ValidationError("Profiles apply to offices and hubs only.")
        return site


class OfficeProfileViewSet(OrgScopedViewSet):
    queryset = OfficeProfile.objects.all()
    serializer_class = OfficeProfileSerializer
    capabilities = {"read": "sites.view", "write": "sites.manage"}

    def get_queryset(self):
        qs = super().get_queryset().select_related("site")
        if self.request.query_params.get("site"):
            qs = qs.filter(site=self.request.query_params["site"])
        return qs


def _scope_root(m, request):
    root = m.scope_site
    if request.query_params.get("root"):
        node = Site.objects.filter(organization=m.organization, pk=request.query_params["root"]).first()
        if node is None or (root and not node.path.startswith(root.path)):
            raise exceptions.NotFound("Unknown or out-of-jurisdiction node.")
        root = node
    return root


@api_view(["GET"])
def tree(request):
    """Hierarchy with roll-ups: every node aggregates its descendants. Drill down with ?root=<site id>."""
    from apps.care.models import Issue
    from apps.decisions.models import ServiceRequirement

    m = require(request, "sites.view")
    org = m.organization
    root = _scope_root(m, request)
    sites = Site.objects.filter(organization=org, active=True)
    if root:
        sites = sites.filter(path__startswith=root.path)
    sites = list(sites.order_by("path"))
    since = timezone.localdate() - timedelta(days=365)
    last_month = timezone.localdate().replace(day=1) - timedelta(days=1)
    nodes = {s.path: {"id": s.id, "name": s.name, "code": s.code, "kind": s.kind, "path": s.path, "depth": s.path.count("/") - 1, "parent": s.parent_id,
                      "kwh": 0.0, "diesel_l": 0.0, "offices": 0, "rural_offices": 0, "reporting_offices": 0, "open_issues": 0, "service_fail": 0, "service_unknown": 0}
             for s in sites}

    def ancestors(path):
        parts = path.strip("/").split("/")
        for i in range(len(parts)):
            p = "/".join(parts[: i + 1]) + "/"
            if p in nodes:
                yield nodes[p]

    profiles = {p.site_id: p for p in OfficeProfile.objects.filter(organization=org)}
    reporting = set(Reading.objects.filter(organization=org, period_end__gte=last_month.replace(day=1)).values_list("site_id", flat=True))
    for s in sites:
        if s.kind in Site.OFFICE_KINDS:
            for n in ancestors(s.path):
                n["offices"] += 1
                n["rural_offices"] += 1 if profiles.get(s.id) and profiles[s.id].setting == "rural" else 0
                n["reporting_offices"] += 1 if s.id in reporting else 0
    for path, code, total in Reading.objects.filter(organization=org, period_end__gte=since, indicator__code__in=["ENV.ELEC.GRID", "ENV.FUEL.DIESEL"]).exclude(status="rejected").values_list("site__path", "indicator__code").annotate(t=Sum("value")):
        for n in ancestors(path):
            n["kwh" if code == "ENV.ELEC.GRID" else "diesel_l"] += float(total or 0)
    if has_capability(m, "care.view_all"):
        for path, cnt in Issue.objects.filter(organization=org).exclude(status__in=["verified", "rejected"]).values_list("site__path").annotate(n=Count("id")):
            for n in ancestors(path):
                n["open_issues"] += cnt
    for r in ServiceRequirement.objects.filter(organization=org, site__isnull=False).select_related("site"):
        for n in ancestors(r.site.path):
            if r.status in ("fail", "unknown"):
                n[f"service_{r.status}"] += 1
    factors = {f.activity: float(f.factor) for f in EmissionFactor.objects.filter(organization=org)}
    for n in nodes.values():
        n["t_co2e"] = round((n["kwh"] * factors.get("electricity_grid", 0) + n["diesel_l"] * factors.get("diesel", 0)) / 1000, 2)
        n["reporting_share"] = round(n["reporting_offices"] / n["offices"], 2) if n["offices"] else None
    return Response({"root": root.id if root else None, "nodes": list(nodes.values()), "period_start": since,
                     "note": "Totals roll up from offices to every parent node. Reporting share counts offices with a reading last month."})


@api_view(["GET"])
def map_points(request):
    m = require(request, "sites.view")
    org = m.organization
    qs = Site.objects.filter(organization=org, kind__in=Site.OFFICE_KINDS, latitude__isnull=False)
    if m.scope_site:
        qs = qs.filter(path__startswith=m.scope_site.path)
    energy = benchmark.annual_energy(org)
    profiles = {p.site_id: p for p in OfficeProfile.objects.filter(organization=org)}
    out = []
    for s in qs:
        p = profiles.get(s.id)
        out.append({"id": s.id, "name": s.name, "code": s.code, "kind": s.kind, "lat": float(s.latitude), "lng": float(s.longitude),
                    "setting": p.setting if p else None, "kwh": float(energy.get(s.id, {}).get("kwh", 0)), "backup_hours": float(p.backup_hours) if p else None})
    return Response(out)


@api_view(["GET"])
def benchmark_view(request):
    m = require(request, "readings.view")
    site = Site.objects.filter(organization=m.organization, pk=request.query_params.get("office")).first()
    if site is None or (m.scope_site and not site.path.startswith(m.scope_site.path)):
        raise exceptions.NotFound("Unknown office.")
    result = benchmark.compare(m.organization, site)
    profile = OfficeProfile.objects.filter(site=site).first()
    result["profile"] = OfficeProfileSerializer(profile, context={"organization": m.organization}).data if profile else None
    since = timezone.localdate() - timedelta(days=365)
    monthly = {}
    for r in Reading.objects.filter(organization=m.organization, site=site, indicator__code="ENV.ELEC.GRID", period_end__gte=since).order_by("period_end"):
        monthly[r.period_end.strftime("%Y-%m")] = float(r.value) if r.value is not None else None
    result["monthly_kwh"] = monthly
    result["office"] = {"id": site.id, "name": site.name, "kind": site.kind, "area_m2": float(site.area_m2) if site.area_m2 else None,
                        "path": [{"id": a.id, "name": a.name, "kind": a.kind} for a in Site.objects.filter(organization=m.organization, path__in=_ancestor_paths(site.path))]}
    return Response(result)


def _ancestor_paths(path):
    parts = path.strip("/").split("/")
    return ["/".join(parts[: i + 1]) + "/" for i in range(len(parts) - 1)]
