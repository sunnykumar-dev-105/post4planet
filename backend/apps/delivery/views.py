from datetime import date, timedelta
from decimal import Decimal

from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone
from rest_framework import exceptions, serializers
from rest_framework.decorators import action, api_view
from rest_framework.response import Response

from apps.accounts.models import Membership
from apps.core.audit import notify, record
from apps.core.permissions import OrgScopedViewSet, has_capability, require
from apps.core.serializers import OrgSerializer

from .models import Comment, Expense, Milestone, Portfolio, Project, Task


class PortfolioSerializer(OrgSerializer):
    summary = serializers.SerializerMethodField()

    class Meta:
        model = Portfolio
        fields = "__all__"

    def get_summary(self, obj):
        projects = obj.projects.all()
        spent = Expense.objects.filter(project__portfolio=obj).aggregate(s=Sum("amount"))["s"] or 0
        return {"projects": projects.count(), "by_status": {s: projects.filter(status=s).count() for s, _ in Project.STATUS},
                "budget": float(projects.aggregate(s=Sum("budget_amount"))["s"] or 0), "spent": float(spent)}


class MilestoneSerializer(OrgSerializer):
    class Meta:
        model = Milestone
        fields = "__all__"


class ProjectSerializer(OrgSerializer):
    owner_name = serializers.CharField(source="owner.display_name", default=None, read_only=True)
    site_name = serializers.CharField(source="site.name", default=None, read_only=True)
    spent = serializers.SerializerMethodField()
    reserved = serializers.SerializerMethodField()
    task_counts = serializers.SerializerMethodField()
    milestones = MilestoneSerializer(many=True, read_only=True)

    class Meta:
        model = Project
        fields = "__all__"
        read_only_fields = ["status", "completed_by", "completed_at", "verified_by", "verified_at", "reopen_count", "projected"]

    def get_spent(self, obj):
        return float(obj.expenses.aggregate(s=Sum("amount"))["s"] or 0)

    def get_reserved(self, obj):
        return float(obj.reservations.filter(status__in=["reserved", "committed"]).aggregate(s=Sum("amount"))["s"] or 0)

    def get_task_counts(self, obj):
        return {s: obj.tasks.filter(status=s).count() for s, _ in Task.STATUS}


class TaskSerializer(OrgSerializer):
    assignee_name = serializers.CharField(source="assignee.display_name", default=None, read_only=True)
    project_title = serializers.CharField(source="project.title", default=None, read_only=True)
    overdue = serializers.SerializerMethodField()
    blocked_by = serializers.SerializerMethodField()

    class Meta:
        model = Task
        fields = "__all__"
        read_only_fields = ["completed_at", "escalated_at"]

    def get_overdue(self, obj):
        return bool(obj.due_date and obj.status != "done" and obj.due_date < timezone.localdate())

    def get_blocked_by(self, obj):
        return [{"id": t.id, "title": t.title} for t in obj.depends_on.all() if t.status != "done"]

    def validate(self, attrs):
        org = self.context.get("organization")
        assignee = attrs.get("assignee")
        if assignee and not Membership.objects.filter(organization=org, user=assignee, active=True).exists():
            raise serializers.ValidationError({"assignee": "Assignee is not a member of this organization."})
        deps = attrs.get("depends_on") or []
        if self.instance and any(d.pk == self.instance.pk for d in deps):
            raise serializers.ValidationError({"depends_on": "A task cannot depend on itself."})
        if self.instance and deps and _creates_cycle(self.instance, deps):
            raise serializers.ValidationError({"depends_on": "This dependency would create a cycle."})
        return attrs

    def get_fields(self):
        fields = super().get_fields()
        from apps.accounts.models import User

        org = self.context.get("organization")
        fields["assignee"].queryset = User.objects.filter(memberships__organization=org, memberships__active=True) if org else User.objects.none()
        return fields


def _creates_cycle(task, deps):
    stack, seen = list(deps), set()
    while stack:
        t = stack.pop()
        if t.pk == task.pk:
            return True
        if t.pk in seen:
            continue
        seen.add(t.pk)
        stack.extend(t.depends_on.all())
    return False


class CommentSerializer(OrgSerializer):
    author_name = serializers.CharField(source="created_by.display_name", default=None, read_only=True)

    class Meta:
        model = Comment
        fields = "__all__"


class ExpenseSerializer(OrgSerializer):
    class Meta:
        model = Expense
        fields = "__all__"

    def validate_amount(self, v):
        if v <= 0:
            raise serializers.ValidationError("Amount must be positive.")
        return v


class PortfolioViewSet(OrgScopedViewSet):
    queryset = Portfolio.objects.all()
    serializer_class = PortfolioSerializer
    site_field = None
    capabilities = {"read": "projects.view", "write": "projects.manage"}


class ProjectViewSet(OrgScopedViewSet):
    queryset = Project.objects.all()
    serializer_class = ProjectSerializer
    capabilities = {"read": "projects.view", "write": "projects.manage", "start": "projects.manage", "complete": "projects.manage",
                    "verify": "projects.verify", "reopen": "projects.verify", "cancel": "projects.manage", "timeline": "projects.view",
                    "attach": "tasks.work"}

    def scope_queryset(self, qs):
        scope = self.membership.scope_site
        return qs.filter(Q(site__path__startswith=scope.path)) if scope else qs

    def get_queryset(self):
        qs = super().get_queryset().select_related("owner", "site").prefetch_related("milestones")
        p = self.request.query_params
        for key in ("status", "portfolio", "category"):
            if p.get(key):
                qs = qs.filter(**{key: p[key]})
        if p.get("mine") == "1":
            qs = qs.filter(Q(owner=self.request.user) | Q(team=self.request.user)).distinct()
        return qs

    def _transition(self, project, allowed, new, request, note_field=None, **extra):
        if project.status not in allowed:
            raise exceptions.ValidationError({"detail": f"A {project.get_status_display().lower()} project cannot move to '{new}'."})
        project.status = new
        for k, v in extra.items():
            setattr(project, k, v)
        project.version += 1
        project.save()
        record(request, f"project.{new}", project, {"note": (request.data.get("note") or "")[:200]})
        return Response(self.get_serializer(project).data)

    @action(detail=True, methods=["post"])
    def start(self, request, pk=None):
        p = self.get_object()
        return self._transition(p, ("approved", "reopened"), "in_progress", request, start_date=p.start_date or timezone.localdate())

    @action(detail=True, methods=["post"])
    def complete(self, request, pk=None):
        p = self.get_object()
        open_tasks = p.tasks.exclude(status="done").count()
        if open_tasks:
            raise exceptions.ValidationError({"detail": f"{open_tasks} task(s) are still open."})
        if not p.evidence.exists() and not Task.objects.filter(project=p, evidence__isnull=False).exists():
            raise exceptions.ValidationError({"detail": "Attach completion evidence (photos, invoice, handover note) first."})
        note = str(request.data.get("note", "")).strip()
        if not note:
            raise exceptions.ValidationError({"note": "Describe what was delivered and any difference from the approved scope."})
        resp = self._transition(p, ("in_progress",), "completed", request, completion_note=note, completed_by=request.user, completed_at=timezone.now())
        verifiers = [m.user for m in self.org.memberships.filter(active=True) if has_capability(m, "projects.verify") and m.user_id != request.user.id]
        notify(self.org, verifiers[:10], "project.completed", f"Verify completion: {p.title}", note, f"/projects/{p.pk}")
        return resp

    @action(detail=True, methods=["post"])
    def verify(self, request, pk=None):
        p = self.get_object()
        if request.user.id in (p.completed_by_id, p.owner_id):
            raise exceptions.PermissionDenied("Completion must be verified by someone other than the project owner or completer.")
        note = str(request.data.get("note", "")).strip()
        if not note:
            raise exceptions.ValidationError({"note": "Record what you inspected to verify completion."})
        resp = self._transition(p, ("completed",), "verified", request, verified_by=request.user, verified_at=timezone.now(), verification_note=note)
        notify(self.org, [p.owner], "project.verified", f"Project verified: {p.title}", note, f"/projects/{p.pk}")
        return resp

    @action(detail=True, methods=["post"])
    def reopen(self, request, pk=None):
        p = self.get_object()
        note = str(request.data.get("note", "")).strip()
        if not note:
            raise exceptions.ValidationError({"note": "Explain why the project is reopened (failed result, defect, service gap)."})
        resp = self._transition(p, ("completed", "verified"), "reopened", request, reopen_count=p.reopen_count + 1, verified_at=None, verified_by=None)
        notify(self.org, [p.owner], "project.reopened", f"Project reopened: {p.title}", note, f"/projects/{p.pk}")
        return resp

    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        p = self.get_object()
        p.reservations.filter(status="reserved").update(status="released")
        return self._transition(p, ("proposed", "approved", "in_progress", "reopened"), "cancelled", request)

    @action(detail=True, methods=["post"])
    def attach(self, request, pk=None):
        from apps.evidence.models import EvidenceFile

        p = self.get_object()
        ev = EvidenceFile.objects.filter(organization=self.org, pk=request.data.get("evidence"), deleted_at__isnull=True).first()
        if ev is None:
            raise exceptions.ValidationError({"evidence": "Unknown evidence."})
        p.evidence.add(ev)
        record(request, "project.attach_evidence", p, {"evidence": ev.pk})
        return Response(self.get_serializer(p).data)

    @action(detail=True, methods=["get"])
    def timeline(self, request, pk=None):
        from apps.core.models import AuditEvent

        p = self.get_object()
        events = AuditEvent.objects.filter(organization=self.org, object_type="project", object_id=str(p.pk)).select_related("actor")[:200]
        return Response([{"action": e.action, "at": e.at, "actor": e.actor.display_name if e.actor else None, "data": e.data} for e in events])


class MilestoneViewSet(OrgScopedViewSet):
    queryset = Milestone.objects.all()
    serializer_class = MilestoneSerializer
    site_field = "project__site"
    capabilities = {"read": "projects.view", "write": "projects.manage"}


class TaskViewSet(OrgScopedViewSet):
    queryset = Task.objects.all()
    serializer_class = TaskSerializer
    site_field = None
    capabilities = {"read": None, "write": "tasks.work", "move": None, "attach": None}

    def get_queryset(self):
        qs = super().get_queryset().select_related("assignee", "project").prefetch_related("depends_on")
        if not has_capability(self.membership, "projects.view"):
            # Field staff see only their own assigned tasks.
            qs = qs.filter(assignee=self.request.user)
        scope = self.membership.scope_site
        if scope:
            qs = qs.filter(Q(project__site__path__startswith=scope.path) | Q(site__path__startswith=scope.path))
        p = self.request.query_params
        for key in ("project", "status", "assignee"):
            if p.get(key):
                qs = qs.filter(**{key: p[key]})
        if p.get("mine") == "1":
            qs = qs.filter(assignee=self.request.user)
        return qs

    def perform_create(self, serializer):
        if not (has_capability(self.membership, "projects.manage") or has_capability(self.membership, "care.triage")):
            raise exceptions.PermissionDenied("Your role cannot create tasks.")
        obj = serializer.save(organization=self.org, created_by=self.request.user)
        if obj.assignee_id and obj.assignee_id != self.request.user.id:
            notify(self.org, [obj.assignee], "task.assigned", f"New task: {obj.title}", link=f"/tasks/{obj.pk}")
        record(self.request, "task.create", obj)

    def get_permissions(self):
        if self.action == "create":
            from rest_framework import permissions as p

            return [p.IsAuthenticated()]
        return super().get_permissions()

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def move(self, request, pk=None):
        """Kanban move: change status and/or position. Dependencies must be done before work starts."""
        task = Task.objects.select_for_update().get(pk=self.get_object().pk)
        if not (has_capability(self.membership, "tasks.work") or task.assignee_id == request.user.id):
            raise exceptions.PermissionDenied("Only the assignee or project staff can move this task.")
        status = request.data.get("status", task.status)
        if status not in dict(Task.STATUS):
            raise exceptions.ValidationError({"status": "Unknown status."})
        pending = [t.title for t in task.depends_on.all() if t.status != "done"]
        if status in ("doing", "review", "done") and pending:
            raise exceptions.ValidationError({"status": f"Blocked by unfinished task(s): {', '.join(pending)}."})
        old = task.status
        task.status = status
        if "order" in request.data:
            task.order = max(0, int(request.data["order"]))
        task.completed_at = timezone.now() if status == "done" else None
        task.version += 1
        task.save()
        record(request, "task.move", task, {"from": old, "to": status})
        return Response(self.get_serializer(task).data)

    @action(detail=True, methods=["post"])
    def attach(self, request, pk=None):
        from apps.evidence.models import EvidenceFile

        task = self.get_object()
        ev = EvidenceFile.objects.filter(organization=self.org, pk=request.data.get("evidence"), deleted_at__isnull=True).first()
        if ev is None:
            raise exceptions.ValidationError({"evidence": "Unknown evidence."})
        task.evidence.add(ev)
        return Response(self.get_serializer(task).data)


class CommentViewSet(OrgScopedViewSet):
    queryset = Comment.objects.all()
    serializer_class = CommentSerializer
    site_field = None
    http_method_names = ["get", "post", "delete", "head", "options"]
    capabilities = {"read": None, "create": None, "destroy": None}

    def get_queryset(self):
        p = self.request.query_params
        if not p.get("target_type") or not p.get("target_id"):
            raise exceptions.ValidationError({"detail": "Specify target_type and target_id."})
        self._check_target(p["target_type"], p["target_id"])
        return super().get_queryset().filter(target_type=p["target_type"], target_id=p["target_id"]).select_related("created_by")

    def _check_target(self, kind, pk):
        """Comments inherit the visibility of what they are attached to."""
        from apps.care.models import Issue
        from apps.decisions.models import PlanRun

        model = {"project": Project, "task": Task, "issue": Issue, "plan": PlanRun}.get(kind)
        if model is None or not model.objects.filter(organization=self.org, pk=pk).exists():
            raise exceptions.NotFound()
        if kind == "issue" and not has_capability(self.membership, "care.view_all"):
            if not Issue.objects.filter(organization=self.org, pk=pk, created_by=self.request.user).exists():
                raise exceptions.NotFound()
        if kind in ("project", "plan") and not has_capability(self.membership, "projects.view"):
            raise exceptions.NotFound()

    def perform_create(self, serializer):
        self._check_target(serializer.validated_data["target_type"], serializer.validated_data["target_id"])
        obj = serializer.save(organization=self.org, created_by=self.request.user)
        record(self.request, "comment.create", obj, {"target": f"{obj.target_type}:{obj.target_id}"})

    def perform_destroy(self, instance):
        if instance.created_by_id != self.request.user.id:
            raise exceptions.PermissionDenied("You can only delete your own comments.")
        super().perform_destroy(instance)


class ExpenseViewSet(OrgScopedViewSet):
    queryset = Expense.objects.all()
    serializer_class = ExpenseSerializer
    site_field = "project__site"
    capabilities = {"read": "finance.view", "write": "expenses.record"}

    def get_queryset(self):
        qs = super().get_queryset()
        if self.request.query_params.get("project"):
            qs = qs.filter(project=self.request.query_params["project"])
        return qs.order_by("-date")

    @transaction.atomic
    def perform_create(self, serializer):
        project = serializer.validated_data["project"]
        if project.status in ("cancelled",):
            raise exceptions.ValidationError({"project": "Cannot record spending on a cancelled project."})
        reservation = serializer.validated_data.get("reservation") or project.reservations.filter(status__in=["reserved", "committed"]).first()
        obj = serializer.save(organization=self.org, created_by=self.request.user, reservation=reservation)
        if reservation and reservation.status == "reserved":
            reservation.status = "committed"
            reservation.save(update_fields=["status"])
        spent = project.expenses.aggregate(s=Sum("amount"))["s"] or Decimal(0)
        data = {"amount": str(obj.amount)}
        if spent > project.budget_amount:
            data["overrun"] = str(spent - project.budget_amount)
            notify(self.org, [project.owner], "project.overrun", f"Cost overrun on {project.title}", f"Spent ₹{spent:,.2f} of ₹{project.budget_amount:,.2f}.")
        record(self.request, "expense.create", obj, data)


@api_view(["GET"])
def calendar(request):
    m = require(request, "tasks.work")
    try:
        start = date.fromisoformat(request.query_params.get("start", (timezone.localdate() - timedelta(days=30)).isoformat()))
        end = date.fromisoformat(request.query_params.get("end", (timezone.localdate() + timedelta(days=90)).isoformat()))
    except ValueError as exc:
        raise exceptions.ValidationError({"detail": "Dates must be YYYY-MM-DD."}) from exc
    items = []
    for t in Task.objects.filter(organization=m.organization, due_date__range=(start, end)).select_related("project", "assignee"):
        items.append({"type": "task", "id": t.id, "title": t.title, "date": t.due_date, "status": t.status, "project": t.project.title if t.project else None,
                      "assignee": t.assignee.display_name if t.assignee else None})
    for ms in Milestone.objects.filter(organization=m.organization, due_date__range=(start, end)).select_related("project"):
        items.append({"type": "milestone", "id": ms.id, "title": ms.title, "date": ms.due_date, "status": "done" if ms.done_at else "open", "project": ms.project.title})
    for p in Project.objects.filter(organization=m.organization, due_date__range=(start, end)):
        items.append({"type": "project_due", "id": p.id, "title": p.title, "date": p.due_date, "status": p.status})
    return Response(sorted(items, key=lambda i: i["date"]))


def escalate_overdue(org, now=None):
    """Notify the assignee's designated backup (or project owner) about overdue tasks, once per task."""
    today = (now or timezone.now()).date()
    escalated = []
    for t in Task.objects.filter(organization=org, due_date__lt=today, escalated_at__isnull=True).exclude(status="done").select_related("assignee", "project__owner"):
        backup = None
        if t.assignee_id:
            mem = Membership.objects.filter(organization=org, user=t.assignee).first()
            backup = mem.backup if mem else None
        target = backup or (t.project.owner if t.project else None)
        notify(org, [u for u in (target, t.assignee) if u], "task.overdue", f"Overdue: {t.title}", f"Due {t.due_date:%d %b %Y}.", f"/tasks/{t.pk}")
        t.escalated_at = timezone.now()
        t.save(update_fields=["escalated_at"])
        escalated.append(t.id)
    return escalated


@api_view(["POST"])
def escalate(request):
    m = require(request, "projects.manage")
    ids = escalate_overdue(m.organization)
    record(request, "tasks.escalate", None, {"tasks": ids}, organization=m.organization)
    return Response({"escalated": ids})
