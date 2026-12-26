import uuid

from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone
from rest_framework import exceptions, serializers
from rest_framework.decorators import action, api_view
from rest_framework.response import Response

from apps.accounts.models import Membership
from apps.core.audit import notify, record
from apps.core.models import SyncReceipt
from apps.core.permissions import OrgScopedViewSet, has_capability, require
from apps.core.serializers import OrgSerializer
from apps.evidence.models import EvidenceFile

from .models import CATEGORIES, SLA_HOURS, Issue, IssueEvent, RoutingRule


class IssueEventSerializer(serializers.ModelSerializer):
    actor_name = serializers.SerializerMethodField()

    class Meta:
        model = IssueEvent
        fields = ["kind", "note", "at", "public", "actor_name"]

    def get_actor_name(self, obj):
        return obj.actor.display_name if obj.actor else None


class IssueSerializer(OrgSerializer):
    site_name = serializers.CharField(source="site.name", read_only=True)
    assignee_name = serializers.CharField(source="assignee.display_name", default=None, read_only=True)
    reporter_name = serializers.SerializerMethodField()
    is_mine = serializers.SerializerMethodField()
    overdue = serializers.SerializerMethodField()
    timeline = serializers.SerializerMethodField()
    evidence_ids = serializers.PrimaryKeyRelatedField(source="evidence", many=True, read_only=True)

    class Meta:
        model = Issue
        fields = "__all__"
        read_only_fields = ["reference", "status", "due_at", "sla_breached", "escalated_at", "resolved_by", "resolved_at", "verified_by",
                            "verified_at", "reopen_count", "reporter_rating", "reporter_feedback", "evidence", "department", "assignee"]

    def _viewer(self):
        return self.context.get("membership")

    def get_reporter_name(self, obj):
        m = self._viewer()
        if obj.confidential and not (m and has_capability(m, "care.triage")) and obj.created_by_id != getattr(self.context.get("request").user, "id", None):
            return "Confidential reporter"
        return obj.created_by.display_name if obj.created_by else None

    def get_is_mine(self, obj):
        return obj.created_by_id == self.context["request"].user.id

    def get_overdue(self, obj):
        return bool(obj.due_at and obj.status not in ("verified", "rejected", "resolved") and obj.due_at < timezone.now())

    def get_timeline(self, obj):
        events = obj.events.select_related("actor")
        m = self._viewer()
        if not (m and has_capability(m, "care.view_all")):
            events = events.filter(public=True)
        return IssueEventSerializer(events, many=True).data

    def validate(self, attrs):
        cat = attrs.get("category")
        if cat in ("accessibility", "unsafe") and attrs.get("priority") in (None, "low"):
            attrs["priority"] = "high"
        return attrs


def route(issue):
    rules = RoutingRule.objects.filter(organization=issue.organization, category=issue.category).select_related("site")
    best = None
    for rule in rules:
        if rule.site is None or issue.site.path.startswith(rule.site.path):
            if best is None or (rule.site and (best.site is None or len(rule.site.path) > len(best.site.path))):
                best = rule
    return best


class IssueViewSet(OrgScopedViewSet):
    queryset = Issue.objects.all()
    serializer_class = IssueSerializer
    capabilities = {"read": None, "create": "care.report", "update": "care.triage", "partial_update": "care.triage", "destroy": "org.manage",
                    "assign": "care.triage", "start": None, "resolve": None, "verify": "care.verify", "reopen": None, "feedback": None,
                    "attach": None, "summary": None, "mark_duplicate": "care.triage"}

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        try:
            ctx["membership"] = self.membership
        except exceptions.APIException:
            pass
        return ctx

    def get_queryset(self):
        qs = super().get_queryset().select_related("site", "assignee", "created_by").prefetch_related("evidence")
        if not has_capability(self.membership, "care.view_all"):
            qs = qs.filter(Q(created_by=self.request.user) | Q(assignee=self.request.user))
        p = self.request.query_params
        for key in ("status", "category", "priority", "site"):
            if p.get(key):
                qs = qs.filter(**{key: p[key]})
        if p.get("mine") == "1":
            qs = qs.filter(Q(created_by=self.request.user) | Q(assignee=self.request.user))
        if p.get("open") == "1":
            qs = qs.exclude(status__in=["verified", "rejected"])
        return qs

    def _event(self, issue, kind, note="", public=True):
        IssueEvent.objects.create(issue=issue, actor=self.request.user, kind=kind, note=note, public=public)

    @transaction.atomic
    def perform_create(self, serializer):
        data = getattr(self, "payload_override", None) or self.request.data
        cu = data.get("client_uuid")
        if cu and SyncReceipt.objects.filter(organization=self.org, client_uuid=cu).exists():
            serializer.instance = Issue.objects.get(organization=self.org, client_uuid=cu)
            return
        self.check_site_in_scope(serializer.validated_data["site"])
        reference = f"FO-{timezone.now():%y%m}-{uuid.uuid4().hex[:6].upper()}"
        issue = Issue(**serializer.validated_data, organization=self.org, created_by=self.request.user, reference=reference)
        rule = route(issue)
        if rule:
            issue.department, issue.assignee = rule.department, rule.assignee
            if "priority" not in data:
                issue.priority = rule.default_priority
        issue.created_at = timezone.now()
        issue.set_due()
        issue.status = "assigned" if issue.assignee_id else "reported"
        issue.save()
        ev_ids = data.get("evidence") or []
        if isinstance(ev_ids, (str, int)):
            ev_ids = [ev_ids]
        issue.evidence.set(EvidenceFile.objects.filter(organization=self.org, pk__in=ev_ids, created_by=self.request.user))
        if cu:
            SyncReceipt.objects.create(organization=self.org, client_uuid=cu, kind="issue", object_id=str(issue.pk), user=self.request.user)
        serializer.instance = issue
        self._event(issue, "reported", f"Reported in {issue.site.name}.")
        if issue.assignee_id:
            self._event(issue, "assigned", f"Routed automatically to {issue.assignee.display_name}.")
            notify(self.org, [issue.assignee], "care.assigned", f"Work order {issue.reference}: {issue.title}", link=f"/care/{issue.pk}")
        else:
            triagers = [m.user for m in Membership.objects.filter(organization=self.org, active=True) if has_capability(m, "care.triage")]
            notify(self.org, triagers[:10], "care.new", f"New issue needs triage: {issue.title}", link=f"/care/{issue.pk}")
        record(self.request, "issue.create", issue, {"category": issue.category, "priority": issue.priority})

    def _transition(self, issue, allowed, new, note="", public=True, **extra):
        if issue.status not in allowed:
            raise exceptions.ValidationError({"detail": f"An issue that is '{issue.get_status_display()}' cannot be moved to '{new}'."})
        issue.status = new
        for k, v in extra.items():
            setattr(issue, k, v)
        issue.version += 1
        issue.save()
        self._event(issue, new, note, public)
        record(self.request, f"issue.{new}", issue, {"note": note[:200]})
        return Response(self.get_serializer(issue).data)

    @action(detail=True, methods=["post"])
    def assign(self, request, pk=None):
        issue = self.get_object()
        from apps.accounts.models import User

        user = User.objects.filter(pk=request.data.get("assignee"), memberships__organization=self.org, memberships__active=True).first()
        if user is None:
            raise exceptions.ValidationError({"assignee": "Choose a member of this organization."})
        member = Membership.objects.get(organization=self.org, user=user)
        if not has_capability(member, "care.resolve"):
            raise exceptions.ValidationError({"assignee": "This person's role cannot resolve work orders."})
        priority = request.data.get("priority", issue.priority)
        if priority not in SLA_HOURS:
            raise exceptions.ValidationError({"priority": "Unknown priority."})
        issue.priority = priority
        issue.set_due()
        resp = self._transition(issue, ("reported", "assigned", "reopened", "in_progress"), "assigned", f"Assigned to {user.display_name}.",
                                assignee=user, interim_measure=request.data.get("interim_measure", issue.interim_measure))
        notify(self.org, [user], "care.assigned", f"Work order {issue.reference}: {issue.title}", link=f"/care/{issue.pk}")
        notify(self.org, [issue.created_by], "care.update", f"Your report {issue.reference} has been assigned", link=f"/care/{issue.pk}")
        return resp

    @action(detail=True, methods=["post"])
    def start(self, request, pk=None):
        issue = self.get_object()
        if issue.assignee_id != request.user.id:
            raise exceptions.PermissionDenied("Only the assigned worker can start this work order.")
        return self._transition(issue, ("assigned", "reopened"), "in_progress", "Work started.")

    @action(detail=True, methods=["post"])
    def resolve(self, request, pk=None):
        issue = self.get_object()
        if issue.assignee_id != request.user.id:
            raise exceptions.PermissionDenied("Only the assigned worker can submit a resolution.")
        note = str(request.data.get("note", "")).strip()
        ev_ids = request.data.get("evidence") or []
        evidence = list(EvidenceFile.objects.filter(organization=self.org, pk__in=ev_ids, deleted_at__isnull=True))
        if not note or not evidence:
            raise exceptions.ValidationError({"detail": "Describe the repair and attach an after photo or other evidence."})
        issue.evidence.add(*evidence)
        resp = self._transition(issue, ("in_progress", "assigned"), "resolved", note, resolved_by=request.user, resolved_at=timezone.now(),
                                resolution_note=note, sla_breached=issue.sla_breached or bool(issue.due_at and timezone.now() > issue.due_at))
        verifiers = [m.user for m in Membership.objects.filter(organization=self.org, active=True) if has_capability(m, "care.verify") and m.user_id != request.user.id]
        notify(self.org, verifiers[:10], "care.resolved", f"Verify repair {issue.reference}", note, f"/care/{issue.pk}")
        return resp

    @action(detail=True, methods=["post"])
    def verify(self, request, pk=None):
        issue = self.get_object()
        if request.user.id == issue.resolved_by_id:
            raise exceptions.PermissionDenied("The person who did the repair cannot verify it.")
        if issue.category == "accessibility" and not request.data.get("journey_checked"):
            raise exceptions.ValidationError({"journey_checked": "Confirm the complete route was checked during normal use. A completion photo alone cannot close an access barrier."})
        note = str(request.data.get("note", "Verified on inspection.")).strip()
        resp = self._transition(issue, ("resolved",), "verified", note, verified_by=request.user, verified_at=timezone.now())
        notify(self.org, [issue.created_by], "care.update", f"Your report {issue.reference} is resolved", "Tell us if the problem is really fixed.", f"/care/{issue.pk}")
        return resp

    @action(detail=True, methods=["post"])
    def reopen(self, request, pk=None):
        issue = self.get_object()
        allowed = issue.created_by_id == request.user.id or has_capability(self.membership, "care.verify")
        if not allowed:
            raise exceptions.PermissionDenied("Only the reporter or a verifier can reopen this issue.")
        note = str(request.data.get("note", "")).strip()
        if not note:
            raise exceptions.ValidationError({"note": "Tell us what is still wrong."})
        resp = self._transition(issue, ("resolved", "verified", "rejected"), "reopened", note, reopen_count=issue.reopen_count + 1, verified_at=None)
        if issue.assignee_id:
            notify(self.org, [issue.assignee], "care.reopened", f"Reopened: {issue.reference}", note, f"/care/{issue.pk}")
        return resp

    @action(detail=True, methods=["post"])
    def feedback(self, request, pk=None):
        issue = self.get_object()
        if issue.created_by_id != request.user.id:
            raise exceptions.PermissionDenied("Only the reporter can rate the resolution.")
        try:
            rating = int(request.data.get("rating"))
            assert 1 <= rating <= 5
        except (TypeError, ValueError, AssertionError) as exc:
            raise exceptions.ValidationError({"rating": "Rate from 1 to 5."}) from exc
        if issue.status not in ("verified", "resolved"):
            raise exceptions.ValidationError({"detail": "Feedback opens once the issue is resolved."})
        issue.reporter_rating, issue.reporter_feedback = rating, str(request.data.get("comment", ""))[:2000]
        issue.save()
        self._event(issue, "feedback", f"Reporter rated {rating}/5.")
        return Response(self.get_serializer(issue).data)

    @action(detail=True, methods=["post"])
    def attach(self, request, pk=None):
        issue = self.get_object()
        ev = EvidenceFile.objects.filter(organization=self.org, pk=request.data.get("evidence"), created_by=request.user).first()
        if ev is None:
            raise exceptions.ValidationError({"evidence": "Unknown evidence."})
        issue.evidence.add(ev)
        self._event(issue, "evidence", "Photo added.")
        return Response(self.get_serializer(issue).data)

    @action(detail=True, methods=["post"])
    def mark_duplicate(self, request, pk=None):
        issue = self.get_object()
        original = Issue.objects.filter(organization=self.org, pk=request.data.get("original")).exclude(pk=issue.pk).first()
        if original is None:
            raise exceptions.ValidationError({"original": "Choose the original issue."})
        notify(self.org, [issue.created_by], "care.update", f"{issue.reference} merged into {original.reference}", link=f"/care/{original.pk}")
        return self._transition(issue, ("reported", "assigned", "reopened"), "rejected", f"Duplicate of {original.reference}.", duplicate_of=original)

    @action(detail=False, methods=["get"])
    def summary(self, request):
        qs = self.get_queryset()
        now = timezone.now()
        open_qs = qs.exclude(status__in=["verified", "rejected"])
        closed = qs.filter(status="verified", resolved_at__isnull=False)
        hours = [(i.resolved_at - i.created_at).total_seconds() / 3600 for i in closed[:500]]
        return Response({
            "open": open_qs.count(), "overdue": open_qs.filter(due_at__lt=now).exclude(status="resolved").count(),
            "awaiting_verification": qs.filter(status="resolved").count(),
            "by_category": list(open_qs.values("category").annotate(n=Count("id")).order_by("-n")),
            "by_status": list(qs.values("status").annotate(n=Count("id"))),
            "median_hours_to_resolve": sorted(hours)[len(hours) // 2] if hours else None,
            "sla_met_pct": round(100 * sum(1 for i in closed if not i.sla_breached) / closed.count(), 1) if closed.exists() else None,
            "mean_rating": round(sum(i.reporter_rating for i in closed if i.reporter_rating) / max(1, sum(1 for i in closed if i.reporter_rating)), 2) if closed.exists() else None,
            "categories": CATEGORIES,
        })


class RoutingRuleSerializer(OrgSerializer):
    class Meta:
        model = RoutingRule
        fields = "__all__"


class RoutingRuleViewSet(OrgScopedViewSet):
    queryset = RoutingRule.objects.all()
    serializer_class = RoutingRuleSerializer
    capabilities = {"read": "care.triage", "write": "care.triage"}

    def scope_queryset(self, qs):
        return qs


def escalate_overdue_issues(org):
    now = timezone.now()
    out = []
    for issue in Issue.objects.filter(organization=org, due_at__lt=now, escalated_at__isnull=True).exclude(status__in=["resolved", "verified", "rejected"]):
        mem = Membership.objects.filter(organization=org, user=issue.assignee).first() if issue.assignee_id else None
        targets = [mem.backup] if mem and mem.backup else [m.user for m in Membership.objects.filter(organization=org, active=True) if has_capability(m, "care.triage")]
        notify(org, targets, "care.overdue", f"SLA breached: {issue.reference} {issue.title}", link=f"/care/{issue.pk}")
        issue.escalated_at, issue.sla_breached = now, True
        issue.save(update_fields=["escalated_at", "sla_breached"])
        IssueEvent.objects.create(issue=issue, kind="escalated", note="Response time exceeded; escalated.", public=False)
        out.append(issue.id)
    return out


@api_view(["POST"])
def escalate(request):
    m = require(request, "care.triage")
    return Response({"escalated": escalate_overdue_issues(m.organization)})

