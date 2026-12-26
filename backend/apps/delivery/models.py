from django.conf import settings
from django.db import models

from apps.core.models import TenantModel


class Portfolio(TenantModel):
    name = models.CharField(max_length=200)
    fiscal_year = models.CharField(max_length=9, blank=True)
    plan_run = models.OneToOneField("decisions.PlanRun", null=True, blank=True, on_delete=models.SET_NULL, related_name="portfolio")
    status = models.CharField(max_length=10, choices=[("active", "Active"), ("closed", "Closed")], default="active")


class Project(TenantModel):
    STATUS = [
        ("proposed", "Proposed"),
        ("approved", "Approved"),
        ("in_progress", "In progress"),
        ("completed", "Completed - awaiting verification"),
        ("verified", "Verified"),
        ("reopened", "Reopened"),
        ("cancelled", "Cancelled"),
    ]
    portfolio = models.ForeignKey(Portfolio, null=True, blank=True, on_delete=models.SET_NULL, related_name="projects")
    candidate = models.ForeignKey("decisions.Candidate", null=True, blank=True, on_delete=models.SET_NULL, related_name="projects")
    site = models.ForeignKey("core.Site", null=True, blank=True, on_delete=models.SET_NULL, related_name="projects")
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    category = models.CharField(max_length=40, blank=True)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="owned_projects")
    team = models.ManyToManyField(settings.AUTH_USER_MODEL, blank=True, related_name="project_teams")
    status = models.CharField(max_length=12, choices=STATUS, default="approved")
    priority = models.CharField(max_length=8, choices=[("low", "Low"), ("normal", "Normal"), ("high", "High"), ("critical", "Critical")], default="normal")
    start_date = models.DateField(null=True, blank=True)
    due_date = models.DateField(null=True, blank=True)
    budget_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    projected = models.JSONField(default=dict, blank=True, help_text="Snapshot of projected outcomes at approval. Never overwritten by actuals.")
    acceptance_criteria = models.TextField(blank=True)
    completion_note = models.TextField(blank=True)
    completed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    completed_at = models.DateTimeField(null=True, blank=True)
    verified_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    verified_at = models.DateTimeField(null=True, blank=True)
    verification_note = models.TextField(blank=True)
    reopen_count = models.PositiveSmallIntegerField(default=0)
    evidence = models.ManyToManyField("evidence.EvidenceFile", blank=True, related_name="projects")

    class Meta:
        ordering = ["-created_at"]


class Milestone(TenantModel):
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="milestones")
    title = models.CharField(max_length=200)
    due_date = models.DateField()
    done_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["due_date"]


class Task(TenantModel):
    STATUS = [("todo", "To do"), ("doing", "In progress"), ("review", "In review"), ("done", "Done"), ("blocked", "Blocked")]
    project = models.ForeignKey(Project, null=True, blank=True, on_delete=models.CASCADE, related_name="tasks")
    site = models.ForeignKey("core.Site", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    assignee = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="tasks")
    status = models.CharField(max_length=8, choices=STATUS, default="todo")
    priority = models.CharField(max_length=8, choices=[("low", "Low"), ("normal", "Normal"), ("high", "High")], default="normal")
    due_date = models.DateField(null=True, blank=True)
    estimate_hours = models.DecimalField(max_digits=6, decimal_places=1, null=True, blank=True)
    depends_on = models.ManyToManyField("self", symmetrical=False, blank=True, related_name="blocks")
    order = models.PositiveIntegerField(default=0)
    completed_at = models.DateTimeField(null=True, blank=True)
    escalated_at = models.DateTimeField(null=True, blank=True)
    evidence = models.ManyToManyField("evidence.EvidenceFile", blank=True, related_name="tasks")

    class Meta:
        ordering = ["status", "order", "id"]


class Comment(TenantModel):
    target_type = models.CharField(max_length=20, choices=[("project", "Project"), ("task", "Task"), ("issue", "Issue"), ("plan", "Plan")])
    target_id = models.PositiveIntegerField()
    body = models.TextField()

    class Meta:
        ordering = ["created_at"]
        indexes = [models.Index(fields=["organization", "target_type", "target_id"])]


class Expense(TenantModel):
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="expenses")
    reservation = models.ForeignKey("finance.BudgetReservation", null=True, blank=True, on_delete=models.SET_NULL, related_name="expenses")
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    date = models.DateField()
    vendor = models.CharField(max_length=200, blank=True)
    category = models.CharField(max_length=6, choices=[("capex", "Capital"), ("opex", "Operating")], default="capex")
    description = models.CharField(max_length=300, blank=True)
    evidence = models.ForeignKey("evidence.EvidenceFile", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
