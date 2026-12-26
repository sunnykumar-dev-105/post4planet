from datetime import timedelta

from django.conf import settings
from django.db import models
from django.utils import timezone

from apps.core.models import TenantModel

CATEGORIES = [
    ("power_outage", "Power outage"),
    ("connectivity", "Connectivity failure"),
    ("vehicle", "Vehicle breakdown"),
    ("counter_service", "Counter service disruption"),
    ("energy_waste", "Energy waste"),
    ("water_leak", "Water leakage"),
    ("waste", "Waste management"),
    ("damaged_equipment", "Damaged equipment"),
    ("sanitation", "Sanitation"),
    ("accessibility", "Accessibility barrier"),
    ("unsafe", "Unsafe infrastructure"),
    ("maintenance", "Maintenance"),
    ("other", "Other"),
]
SLA_HOURS = {"critical": 4, "high": 24, "normal": 72, "low": 168}


class RoutingRule(TenantModel):
    category = models.CharField(max_length=20, choices=CATEGORIES)
    site = models.ForeignKey("core.Site", null=True, blank=True, on_delete=models.CASCADE, related_name="+", help_text="Applies within this subtree; blank = everywhere")
    department = models.ForeignKey("core.Site", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    assignee = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    default_priority = models.CharField(max_length=8, default="normal")


class Issue(TenantModel):
    STATUS = [
        ("reported", "Reported"),
        ("assigned", "Assigned"),
        ("in_progress", "Work in progress"),
        ("resolved", "Resolved - awaiting verification"),
        ("verified", "Verified and closed"),
        ("reopened", "Reopened"),
        ("rejected", "Not actionable"),
    ]
    reference = models.CharField(max_length=20, unique=True)
    site = models.ForeignKey("core.Site", on_delete=models.PROTECT, related_name="issues")
    asset = models.ForeignKey("operations.Asset", null=True, blank=True, on_delete=models.SET_NULL, related_name="issues")
    category = models.CharField(max_length=20, choices=CATEGORIES)
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    priority = models.CharField(max_length=8, choices=[(k, k.title()) for k in SLA_HOURS], default="normal")
    status = models.CharField(max_length=12, choices=STATUS, default="reported", db_index=True)
    confidential = models.BooleanField(default=False, help_text="Hide the reporter's identity from workers")
    department = models.ForeignKey("core.Site", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    assignee = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="care_assignments")
    due_at = models.DateTimeField(null=True, blank=True)
    sla_breached = models.BooleanField(default=False)
    escalated_at = models.DateTimeField(null=True, blank=True)
    interim_measure = models.TextField(blank=True, help_text="Temporary safeguard or alternative (required for accessibility and safety)")
    resolution_note = models.TextField(blank=True)
    resolved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    resolved_at = models.DateTimeField(null=True, blank=True)
    verified_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    verified_at = models.DateTimeField(null=True, blank=True)
    reporter_rating = models.PositiveSmallIntegerField(null=True, blank=True)
    reporter_feedback = models.TextField(blank=True)
    reopen_count = models.PositiveSmallIntegerField(default=0)
    duplicate_of = models.ForeignKey("self", null=True, blank=True, on_delete=models.SET_NULL, related_name="duplicates")
    evidence = models.ManyToManyField("evidence.EvidenceFile", blank=True, related_name="issues")
    estimated_cost = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    service_requirement = models.ForeignKey("decisions.ServiceRequirement", null=True, blank=True, on_delete=models.SET_NULL, related_name="issues")
    client_uuid = models.UUIDField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def set_due(self):
        self.due_at = (self.created_at or timezone.now()) + timedelta(hours=SLA_HOURS.get(self.priority, 72))


class IssueEvent(models.Model):
    issue = models.ForeignKey(Issue, on_delete=models.CASCADE, related_name="events")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    kind = models.CharField(max_length=30)
    note = models.TextField(blank=True)
    public = models.BooleanField(default=True, help_text="Visible to the reporter")
    at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["at"]
