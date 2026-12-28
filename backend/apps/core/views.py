import logging
from datetime import timedelta
from decimal import Decimal

from django.db import connection, transaction
from django.db.models import Count, Q, Sum
from django.utils import timezone
from rest_framework import exceptions, permissions
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.response import Response

from .audit import record
from .models import AuditEvent, Notification, Revision, Site, SyncReceipt
from .permissions import OrgScopedViewSet, has_capability, resolve_membership
from .serializers import AuditEventSerializer, NotificationSerializer, RevisionSerializer, SiteSerializer

log = logging.getLogger(__name__)


class SiteViewSet(OrgScopedViewSet):
    queryset = Site.objects.all()
    serializer_class = SiteSerializer
    site_field = None
    capabilities = {"read": "sites.view", "write": "sites.manage", "layers": "sites.view", "detail_panel": "sites.view"}

    def get_queryset(self):
        qs = super().get_queryset()
        scope = self.membership.scope_site
        if scope:
            # Jurisdiction users see their subtree plus its ancestors (for navigation context only).
            ancestors = [scope.path[: i + 1] for i, ch in enumerate(scope.path) if ch == "/"]
            qs = qs.filter(Q(path__startswith=scope.path) | Q(path__in=ancestors))
        p = self.request.query_params
        if p.get("kind"):
            qs = qs.filter(kind__in=p["kind"].split(","))
        if p.get("parent"):
            qs = qs.filter(parent=p["parent"])
        if p.get("q"):
            qs = qs.filter(Q(name__icontains=p["q"]) | Q(code__icontains=p["q"]))
        return qs

    def perform_create(self, serializer):
        parent = serializer.validated_data.get("parent")
        scope = self.membership.scope_site
        if scope and (parent is None or not parent.path.startswith(scope.path)):
            raise exceptions.PermissionDenied("New sites must be inside your jurisdiction.")
        super().perform_create(serializer)

    def perform_destroy(self, instance):
        if instance.children.exists() or instance.readings.exists() or instance.assets.exists():
            raise exceptions.ValidationError({"detail": "This site has child sites, readings or assets. Mark it inactive instead."})
        super().perform_destroy(instance)

    @action(detail=False, methods=["get"])
    def layers(self, request):
        """Per-site values for map/plan layers: consumption, open issues, maintenance, accessibility, service status."""
        from apps.care.models import Issue
        from apps.decisions.models import ServiceRequirement
        from apps.operations.models import Asset, Reading

        since = timezone.localdate() - timedelta(days=365)
        sites = list(self.get_queryset())
        out = {s.id: {"kwh": 0.0, "water_kl": 0.0, "open_issues": 0, "assets_faulty": 0, "assets": 0, "accessible": s.is_accessible,
                      "service_fail": 0, "service_unknown": 0, "service_pass": 0} for s in sites}
        by_path = {s.path: s.id for s in sites}

        def owner(path):
            # Attribute values to the deepest visible site on the path, then roll up to ancestors.
            ids, prefix = [], ""
            for part in path.strip("/").split("/"):
                prefix += part + "/"
                if prefix in by_path:
                    ids.append(by_path[prefix])
            return ids

        readings = Reading.objects.filter(organization=self.org, period_end__gte=since, indicator__code__in=["ENV.ELEC.GRID", "ENV.WATER.SUPPLY"]).exclude(status="rejected")
        for path, code, total in readings.values_list("site__path", "indicator__code").annotate(t=Sum("value")):
            for sid in owner(path):
                out[sid]["kwh" if code == "ENV.ELEC.GRID" else "water_kl"] += float(total or 0)
        if has_capability(self.membership, "care.view_all"):
            for path, n in Issue.objects.filter(organization=self.org).exclude(status__in=["verified", "rejected"]).values_list("site__path").annotate(n=Count("id")):
                for sid in owner(path):
                    out[sid]["open_issues"] += n
        for path, status, n in Asset.objects.filter(organization=self.org).values_list("site__path", "status").annotate(n=Count("id")):
            for sid in owner(path):
                out[sid]["assets"] += n
                if status in ("faulty", "maintenance"):
                    out[sid]["assets_faulty"] += n
        for r in ServiceRequirement.objects.filter(organization=self.org, site__isnull=False).select_related("site"):
            for sid in owner(r.site.path):
                out[sid][f"service_{r.status}"] += 1
        return Response(out)

    @action(detail=True, methods=["get"])
    def detail_panel(self, request, pk=None):
        from apps.care.models import Issue
        from apps.decisions.models import ServiceRequirement
        from apps.operations.models import Asset, Reading

        site = self.get_object()
        sub = Q(site__path__startswith=site.path)
        data = SiteSerializer(site, context=self.get_serializer_context()).data
        data["children"] = SiteSerializer(site.children.all(), many=True, context=self.get_serializer_context()).data
        data["assets"] = list(Asset.objects.filter(sub, organization=self.org).values("id", "name", "category", "status", "tag")[:30])
        data["services"] = [{"id": r.id, "name": r.name, "status": r.status, "floor": float(r.floor_value), "baseline": float(r.baseline_value) if r.baseline_value is not None else None, "unit": r.unit}
                            for r in ServiceRequirement.objects.filter(sub, organization=self.org)]
        data["recent_readings"] = list(Reading.objects.filter(sub, organization=self.org).order_by("-period_end").values("id", "indicator__name", "value", "unit", "period_end", "status", "quality")[:12])
        if has_capability(self.membership, "care.view_all"):
            data["open_issues"] = list(Issue.objects.filter(sub, organization=self.org).exclude(status__in=["verified", "rejected"]).values("id", "reference", "title", "priority", "status")[:20])
        return Response(data)


class AuditViewSet(OrgScopedViewSet):
    queryset = AuditEvent.objects.all()
    serializer_class = AuditEventSerializer
    site_field = None
    http_method_names = ["get", "head", "options"]
    capabilities = {"read": "audit.view"}

    def get_queryset(self):
        qs = super().get_queryset().select_related("actor")
        p = self.request.query_params
        if p.get("action"):
            qs = qs.filter(action__startswith=p["action"])
        if p.get("object_type"):
            qs = qs.filter(object_type=p["object_type"], object_id=p.get("object_id", ""))
        return qs


class RevisionViewSet(OrgScopedViewSet):
    queryset = Revision.objects.all()
    serializer_class = RevisionSerializer
    site_field = None
    http_method_names = ["get", "head", "options"]
    capabilities = {"read": "audit.view"}

    def get_queryset(self):
        qs = super().get_queryset()
        p = self.request.query_params
        if p.get("object_type"):
            qs = qs.filter(object_type=p["object_type"])
        if p.get("object_id"):
            qs = qs.filter(object_id=p["object_id"])
        return qs


@api_view(["GET"])
def notifications(request):
    m = resolve_membership(request)
    qs = Notification.objects.filter(organization=m.organization, recipient=request.user)
    return Response({"unread": qs.filter(read_at__isnull=True).count(), "items": NotificationSerializer(qs[:50], many=True).data})


@api_view(["POST"])
def notifications_read(request):
    m = resolve_membership(request)
    ids = request.data.get("ids")
    qs = Notification.objects.filter(organization=m.organization, recipient=request.user, read_at__isnull=True)
    if ids:
        qs = qs.filter(id__in=ids)
    return Response({"marked": qs.update(read_at=timezone.now())})


SYNC_KINDS = {"reading", "issue", "inspection_result", "maintenance", "fuel_log"}


@api_view(["POST"])
def sync(request):
    """Offline queue endpoint. Each item: {client_uuid, kind, payload, base_version?, target_id?}.

    Responses per item: created (new), duplicate (already received, same object returned), conflict (server changed since
    the client's base version; nothing overwritten) or error (validation message). The batch is never all-or-nothing,
    so one bad draft cannot block the rest of the queue.
    """
    m = resolve_membership(request)
    items = request.data.get("items") or []
    if not isinstance(items, list) or len(items) > 100:
        raise exceptions.ValidationError({"items": "Send 1-100 queued items."})
    results = []
    for item in items:
        cu = item.get("client_uuid")
        kind = item.get("kind")
        try:
            if not cu or kind not in SYNC_KINDS:
                raise exceptions.ValidationError(f"Unknown kind '{kind}' or missing client_uuid.")
            existing = SyncReceipt.objects.filter(organization=m.organization, client_uuid=cu).first()
            if existing:
                existing.attempts += 1
                existing.save(update_fields=["attempts"])
                results.append({"client_uuid": cu, "status": "duplicate", "id": existing.object_id})
                continue
            with transaction.atomic():
                obj_id, extra = _apply(request, m, kind, item)
                SyncReceipt.objects.create(organization=m.organization, client_uuid=cu, kind=kind, object_id=str(obj_id), user=request.user)
            results.append({"client_uuid": cu, "status": "created", "id": obj_id, **extra})
        except _Conflict as c:
            results.append({"client_uuid": cu, "status": "conflict", "server": c.server, "detail": str(c)})
        except exceptions.APIException as exc:
            results.append({"client_uuid": cu, "status": "error", "detail": exc.detail})
        except (ValueError, KeyError, TypeError):
            log.warning("Sync item %s (%s) rejected", cu, kind, exc_info=True)
            results.append({"client_uuid": cu, "status": "error", "detail": "This item is missing a required value or has a value in the wrong format."})
    record(request, "sync.batch", None, {"items": len(items), "created": sum(r["status"] == "created" for r in results)}, organization=m.organization)
    return Response({"results": results, "server_time": timezone.now()})


class _Conflict(Exception):
    def __init__(self, msg, server):
        super().__init__(msg)
        self.server = server


def _apply(request, m, kind, item):
    """Route a queued item through the same serializers and permission checks as the online API."""
    payload = item.get("payload") or {}
    ctx = {"request": request, "organization": m.organization}
    if kind == "reading":
        if not has_capability(m, "readings.manage"):
            raise exceptions.PermissionDenied("Your role cannot submit readings.")
        from apps.operations.analytics import check_reading
        from apps.operations.models import Reading
        from apps.operations.views import ReadingSerializer

        s = ReadingSerializer(data=payload, context=ctx)
        s.is_valid(raise_exception=True)
        site = s.validated_data["site"]
        if m.scope_site and not site.path.startswith(m.scope_site.path):
            raise exceptions.PermissionDenied("That site is outside your jurisdiction.")
        r = Reading(**s.validated_data, organization=m.organization, created_by=request.user, source="sync", status="confirmed")
        if Reading.objects.filter(organization=m.organization, row_key=r.compute_row_key()).exclude(status="rejected").exists():
            raise exceptions.ValidationError("A reading for this site, indicator and period already exists. Open it to correct the value.")
        r.flags = check_reading(r)
        r.save()
        return r.pk, {"flags": r.flags}
    if kind == "issue":
        from apps.care.views import IssueSerializer, IssueViewSet

        if not has_capability(m, "care.report"):
            raise exceptions.PermissionDenied()
        s = IssueSerializer(data=payload, context={**ctx, "membership": m})
        s.is_valid(raise_exception=True)
        view = IssueViewSet(request=request, format_kwarg=None)
        view.request, view.payload_override = request, payload
        request._membership = m
        view.perform_create(s)
        return s.instance.pk, {"reference": s.instance.reference}
    if kind == "fuel_log":
        from apps.fleet.views import FuelLogSerializer

        if not has_capability(m, "fleet.log"):
            raise exceptions.PermissionDenied("Your role cannot log fuel.")
        s = FuelLogSerializer(data=payload, context=ctx)
        s.is_valid(raise_exception=True)
        vehicle = s.validated_data["vehicle"]
        if m.scope_site and not vehicle.office.path.startswith(m.scope_site.path):
            raise exceptions.PermissionDenied("That vehicle is outside your jurisdiction.")
        obj = s.save(organization=m.organization, created_by=request.user)
        return obj.pk, {"flags": obj.flags}
    if kind == "maintenance":
        from apps.operations.views import MaintenanceSerializer

        if not has_capability(m, "assets.manage"):
            raise exceptions.PermissionDenied()
        s = MaintenanceSerializer(data=payload, context=ctx)
        s.is_valid(raise_exception=True)
        obj = s.save(organization=m.organization, created_by=request.user)
        return obj.pk, {}
    if kind == "inspection_result":
        from apps.esg.models import Inspection

        insp = Inspection.objects.filter(organization=m.organization, pk=item.get("target_id")).first()
        if insp is None:
            raise exceptions.NotFound("Inspection not found.")
        if insp.completed_at:
            raise _Conflict("This inspection was already submitted on the server.", {"completed_at": insp.completed_at.isoformat(), "score_pct": insp.score_pct})
        if item.get("base_version") is not None and int(item["base_version"]) != insp.version:
            raise _Conflict("The inspection changed on the server since you downloaded it.", {"version": insp.version})
        insp.results = payload.get("results") or {}
        insp.version += 1
        insp.save()
        return insp.pk, {"note": "Saved as a draft result; open the inspection to submit it."}
    raise exceptions.ValidationError("Unsupported kind.")


@api_view(["GET"])
def search(request):
    """Command-palette search across records the caller can see."""
    from apps.care.models import Issue
    from apps.decisions.models import Candidate
    from apps.delivery.models import Project
    from apps.evidence.models import EvidenceFile
    from apps.operations.models import Asset

    m = resolve_membership(request)
    q = str(request.query_params.get("q", "")).strip()
    if len(q) < 2:
        return Response([])
    org, out = m.organization, []
    scope = m.scope_site

    def scoped(qs, field="site"):
        return qs.filter(**{f"{field}__path__startswith": scope.path}) if scope else qs

    sites = Site.objects.filter(organization=org).filter(Q(name__icontains=q) | Q(code__icontains=q))
    if scope:
        sites = sites.filter(path__startswith=scope.path)
    for s in sites[:5]:
        out.append({"type": "site", "id": s.id, "label": s.name, "sub": s.get_kind_display(), "link": f"/explorer?site={s.id}"})
    if has_capability(m, "assets.view"):
        for a in scoped(Asset.objects.filter(organization=org).filter(Q(name__icontains=q) | Q(tag__iexact=q)))[:5]:
            out.append({"type": "asset", "id": a.id, "label": a.name, "sub": a.tag, "link": f"/assets?asset={a.id}"})
    ev = EvidenceFile.objects.filter(organization=org, deleted_at__isnull=True).filter(Q(title__icontains=q) | Q(original_name__icontains=q) | Q(ocr_text__icontains=q))
    if not has_capability(m, "evidence.view_all"):
        ev = ev.filter(created_by=request.user)
    for e in scoped(ev)[:5]:
        out.append({"type": "evidence", "id": e.id, "label": str(e), "sub": e.get_status_display(), "link": f"/evidence/{e.id}"})
    if has_capability(m, "projects.view"):
        for p in Project.objects.filter(organization=org, title__icontains=q)[:5]:
            out.append({"type": "project", "id": p.id, "label": p.title, "sub": p.get_status_display(), "link": f"/projects/{p.id}"})
    iss = Issue.objects.filter(organization=org).filter(Q(title__icontains=q) | Q(reference__iexact=q))
    if not has_capability(m, "care.view_all"):
        iss = iss.filter(created_by=request.user)
    for i in scoped(iss)[:5]:
        out.append({"type": "issue", "id": i.id, "label": i.title, "sub": i.reference, "link": f"/care/{i.id}"})
    if has_capability(m, "decisions.view"):
        for c in Candidate.objects.filter(organization=org, title__icontains=q)[:5]:
            out.append({"type": "candidate", "id": c.id, "label": c.title, "sub": "Candidate project", "link": f"/decisions?candidate={c.id}"})
    return Response(out)


@api_view(["GET"])
def command_centre(request):
    """Role-aware 'what needs me today' summary."""
    from apps.care.models import Issue
    from apps.decisions.models import PlanRun, ServiceRequirement
    from apps.delivery.models import Project, Task
    from apps.evidence.models import EvidenceFile
    from apps.finance.models import Budget
    from apps.operations import analytics

    m = resolve_membership(request)
    org, user, today = m.organization, request.user, timezone.localdate()
    out = {"organization": org.name, "is_demo": org.is_demo, "roles": m.roles, "cards": {}, "actions": []}
    tasks = Task.objects.filter(organization=org, assignee=user).exclude(status="done")
    out["cards"]["my_tasks"] = {"open": tasks.count(), "overdue": tasks.filter(due_date__lt=today).count()}
    for t in tasks.filter(due_date__lt=today)[:5]:
        out["actions"].append({"kind": "task_overdue", "title": t.title, "why": f"Due {t.due_date:%d %b}", "link": f"/projects?task={t.id}", "urgency": 3})
    mine = Issue.objects.filter(organization=org, assignee=user).exclude(status__in=["verified", "rejected", "resolved"])
    for i in mine[:5]:
        out["actions"].append({"kind": "work_order", "title": f"{i.reference}: {i.title}", "why": i.get_priority_display() + " priority", "link": f"/care/{i.id}",
                               "urgency": 3 if i.due_at and i.due_at < timezone.now() else 2})
    if has_capability(m, "evidence.verify"):
        pending = EvidenceFile.objects.filter(organization=org, status="confirmed").exclude(created_by=user).exclude(confirmed_by=user)
        out["cards"]["evidence_to_verify"] = pending.count()
        if pending.exists():
            out["actions"].append({"kind": "verify_evidence", "title": f"{pending.count()} evidence item(s) awaiting your verification", "why": "Unverified figures cannot be reported as verified.", "link": "/evidence?status=confirmed", "urgency": 2})
    if has_capability(m, "decisions.approve"):
        plans = PlanRun.objects.filter(organization=org, status="submitted").exclude(created_by=user)
        for p in plans[:3]:
            out["actions"].append({"kind": "approve_plan", "title": f"Approve plan: {p.scenario.name}", "why": "Submitted for decision", "link": f"/decisions?run={p.id}", "urgency": 2})
    if has_capability(m, "services.view"):
        reqs = list(ServiceRequirement.objects.filter(organization=org, protected=True))
        out["cards"]["mission_guard"] = {"pass": sum(r.status == "pass" for r in reqs), "fail": sum(r.status == "fail" for r in reqs), "unknown": sum(r.status == "unknown" for r in reqs)}
        for r in [r for r in reqs if r.status == "fail"][:4]:
            out["actions"].append({"kind": "service_gap", "title": f"Service below minimum: {r.name}", "why": f"{r.baseline_value.normalize():f} vs required {r.floor_value.normalize():f} {r.unit}", "link": "/missionguard", "urgency": 3})
    if has_capability(m, "care.view_all"):
        open_issues = Issue.objects.filter(organization=org).exclude(status__in=["verified", "rejected"])
        out["cards"]["issues"] = {"open": open_issues.count(), "overdue": open_issues.filter(due_at__lt=timezone.now()).exclude(status="resolved").count(),
                                  "unassigned": open_issues.filter(assignee__isnull=True).count()}
    if has_capability(m, "projects.view"):
        projects = Project.objects.filter(organization=org).exclude(status__in=["cancelled"])
        out["cards"]["projects"] = {s: projects.filter(status=s).count() for s in ("approved", "in_progress", "completed", "verified", "reopened")}
    if has_capability(m, "finance.view"):
        soon = Budget.objects.filter(organization=org, expires_on__isnull=False, expires_on__lte=today + timedelta(days=60), expires_on__gte=today)
        for b in soon:
            if b.available() > 0:
                out["actions"].append({"kind": "funds_expiring", "title": f"₹{b.available():,.0f} unreserved in {b.name}", "why": f"Expires {b.expires_on:%d %b %Y}", "link": "/finance", "urgency": 2})
        out["cards"]["funds"] = {"budget": float(sum((b.amount for b in Budget.objects.filter(organization=org)), Decimal(0))),
                                 "reserved": float(sum((b.reserved() for b in Budget.objects.filter(organization=org)), Decimal(0)))}
    if has_capability(m, "readings.view"):
        start = (today.replace(day=1) - timedelta(days=330)).replace(day=1)  # 12 whole months including the current one
        elec = analytics.period_totals(org, "ENV.ELEC.GRID", start, today, m.scope_site)
        water = analytics.period_totals(org, "ENV.WATER.SUPPLY", start, today, m.scope_site)
        em = analytics.emissions(org, start, today, m.scope_site)
        out["cards"]["environment"] = {"kwh_by_month": {k: float(v["value"]) for k, v in elec["months"].items()},
                                       "water_by_month": {k: float(v["value"]) for k, v in water["months"].items()},
                                       "t_co2e": float(em["total_kg_co2e"]) / 1000}
    if "field_staff" in m.roles or "office_manager" in m.roles:
        from apps.brsr.views import monthly_checklist

        out["cards"]["monthly"] = monthly_checklist(org, m.scope_site or m.department, today)
    my_reports = Issue.objects.filter(organization=org, created_by=user).order_by("-updated_at")[:5]
    out["my_reports"] = [{"id": i.id, "reference": i.reference, "title": i.title, "status": i.get_status_display()} for i in my_reports]
    out["actions"].sort(key=lambda a: -a["urgency"])
    return Response(out)


@api_view(["GET"])
@permission_classes([permissions.AllowAny])
def health(request):
    try:
        with connection.cursor() as c:
            c.execute("SELECT 1")
        db = "ok"
    except Exception:  # noqa: BLE001
        db = "error"
    return Response({"status": "ok" if db == "ok" else "degraded", "database": db, "time": timezone.now()}, status=200 if db == "ok" else 503)

