"""Resilience Centre: recorded hazard assessments and deterministic continuity scenarios (no external data services)."""
from decimal import Decimal

from rest_framework import exceptions, serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.core.models import Site
from apps.core.permissions import OrgScopedViewSet, require
from apps.core.serializers import OrgSerializer

from .models import HAZARDS, HazardAssessment


class HazardSerializer(OrgSerializer):
    score = serializers.IntegerField(read_only=True)
    site_name = serializers.CharField(source="site.name", read_only=True)

    class Meta:
        model = HazardAssessment
        fields = "__all__"

    def validate(self, attrs):
        for f in ("exposure", "vulnerability"):
            if f in attrs and not 1 <= attrs[f] <= 5:
                raise serializers.ValidationError({f: "Use a 1-5 scale."})
        return attrs


class HazardViewSet(OrgScopedViewSet):
    queryset = HazardAssessment.objects.all()
    serializer_class = HazardSerializer
    capabilities = {"read": "resilience.view", "write": "resilience.assess"}

    def get_queryset(self):
        qs = super().get_queryset().select_related("site")
        p = self.request.query_params
        if p.get("hazard"):
            qs = qs.filter(hazard=p["hazard"])
        if p.get("site"):
            qs = qs.filter(site=p["site"])
        return qs


def _offices(m):
    qs = Site.objects.filter(organization=m.organization, kind__in=Site.OFFICE_KINDS, active=True)
    return qs.filter(path__startswith=m.scope_site.path) if m.scope_site else qs


@api_view(["GET"])
def summary(request):
    from apps.network.models import OfficeProfile

    m = require(request, "resilience.view")
    offices = list(_offices(m))
    latest = {}
    for a in HazardAssessment.objects.filter(organization=m.organization, site__in=offices).order_by("assessed_on"):
        latest[(a.site_id, a.hazard)] = a
    by_hazard = {h: {"label": label, "assessed": 0, "high": 0} for h, label in HAZARDS}
    office_scores = {}
    for (sid, hz), a in latest.items():
        by_hazard[hz]["assessed"] += 1
        by_hazard[hz]["high"] += 1 if a.score >= 15 else 0
        office_scores[sid] = max(office_scores.get(sid, 0), a.score)
    profiles = {p.site_id: p for p in OfficeProfile.objects.filter(organization=m.organization, site__in=offices)}
    names = {s.id: s.name for s in offices}
    top = sorted(office_scores.items(), key=lambda x: -x[1])[:10]
    return Response({
        "offices": len(offices), "assessed_offices": len({sid for sid, _ in latest}),
        "by_hazard": by_hazard,
        "highest_risk": [{"id": sid, "name": names[sid], "score": sc, "setting": profiles[sid].setting if sid in profiles else None,
                          "backup_hours": float(profiles[sid].backup_hours) if sid in profiles else None} for sid, sc in top],
        "without_backup": sum(1 for p in profiles.values() if not p.backup_hours),
        "note": "Scores are exposure × vulnerability from recorded assessments. They are prioritisation aids, not forecasts.",
    })


@api_view(["POST"])
def simulate(request):
    """What-if: a hazard of a given duration hits the selected offices. Uses only recorded profiles and assessments."""
    from apps.network.models import OfficeProfile

    m = require(request, "resilience.view")
    hazard = request.data.get("hazard", "outage")
    if hazard not in dict(HAZARDS):
        raise exceptions.ValidationError({"hazard": "Unknown hazard."})
    try:
        hours = Decimal(str(request.data.get("hours", 8)))
        assert Decimal(0) < hours <= Decimal(240)
    except Exception as exc:  # noqa: BLE001
        raise exceptions.ValidationError({"hours": "Use 1-240 hours."}) from exc
    offices = _offices(m)
    if request.data.get("scope"):
        scope = Site.objects.filter(organization=m.organization, pk=request.data["scope"]).first()
        if scope is None or (m.scope_site and not scope.path.startswith(m.scope_site.path)):
            raise exceptions.NotFound()
        offices = offices.filter(path__startswith=scope.path)
    min_exposure = int(request.data.get("min_exposure", 3))
    assessed = {a.site_id: a for a in HazardAssessment.objects.filter(organization=m.organization, hazard=hazard).order_by("assessed_on")}
    profiles = {p.site_id: p for p in OfficeProfile.objects.filter(organization=m.organization)}
    results, lost_total, rural_hit = [], Decimal(0), 0
    for s in offices:
        p = profiles.get(s.id)
        a = assessed.get(s.id)
        if hazard in ("flood", "transport", "infrastructure", "heat") and (a is None or a.exposure < min_exposure):
            continue  # Only offices recorded as exposed are affected in these scenarios.
        if p is None:
            results.append({"id": s.id, "name": s.name, "status": "unknown", "hours_lost": None, "reason": "No office profile recorded."})
            continue
        if hazard == "outage":
            lost = max(Decimal(0), hours - p.backup_hours)
            reason = f"{p.backup_hours} h of backup power" if p.backup_hours else "No backup power"
        elif hazard == "connectivity":
            lost = hours
            reason = f"{p.get_connectivity_display()} link down: digital services stop; counter work falls back to manual procedures where permitted"
        elif hazard == "heat":
            lost = hours / 2 if (a and a.vulnerability >= 4) else Decimal(0)
            reason = "Reduced hours to protect staff and customers" if lost else "Cooling or shading recorded"
        else:
            lost = hours
            reason = f"Recorded exposure {a.exposure}/5"
        week = p.weekly_operating_hours or Decimal(48)
        share = min(Decimal(1), lost / week) if week else None
        results.append({"id": s.id, "name": s.name, "kind": s.kind, "setting": p.setting, "status": "disrupted" if lost else "continues",
                        "hours_lost": float(lost), "share_of_weekly_hours": float(round(share, 3)) if share is not None else None, "reason": reason,
                        "essential_services": p.essential_services})
        lost_total += lost
        rural_hit += 1 if lost and p.setting == "rural" else 0
    disrupted = [r for r in results if r["status"] == "disrupted"]
    suggestions = []
    if hazard == "outage":
        no_backup = [r for r in disrupted if r["reason"] == "No backup power"]
        if no_backup:
            suggestions.append(f"{len(no_backup)} disrupted office(s) have no backup power. Candidate actions: solar with storage or repaired backup, prioritising rural offices.")
    if hazard == "connectivity":
        suggestions.append("Confirm offline fallback procedures for counter services in disrupted offices.")
    return Response({"hazard": hazard, "hours": float(hours), "offices_considered": len(results), "offices_disrupted": len(disrupted),
                     "rural_offices_disrupted": rural_hit, "service_hours_lost": float(lost_total), "results": sorted(results, key=lambda r: -(r["hours_lost"] or 0)),
                     "suggestions": suggestions,
                     "assumptions": "Deterministic scenario from recorded backup hours, connectivity and assessments. It is not a forecast of real events."})
