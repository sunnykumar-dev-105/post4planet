import secrets

from django.conf import settings
from django.db import models

from apps.core.models import TenantModel

U = settings.AUTH_USER_MODEL


class Feedback(TenantModel):
    """Stakeholder feedback. Anonymous responses store no author link."""

    site = models.ForeignKey("core.Site", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    topic = models.CharField(max_length=30, choices=[("service", "Service quality"), ("comfort", "Comfort"), ("safety", "Safety"), ("accessibility", "Accessibility"),
                                                     ("inclusion", "Inclusion"), ("wellbeing", "Wellbeing"), ("other", "Other")])
    stakeholder = models.CharField(max_length=20, choices=[("customer", "Customer"), ("staff", "Staff"), ("community", "Community"), ("contractor", "Contractor")])
    rating = models.PositiveSmallIntegerField()
    comment = models.TextField(blank=True)
    anonymous = models.BooleanField(default=False)


class Policy(TenantModel):
    title = models.CharField(max_length=200)
    area = models.CharField(max_length=40)
    owner = models.ForeignKey(U, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    summary = models.TextField(blank=True)
    effective_from = models.DateField()
    review_due = models.DateField()
    evidence_requirement = models.TextField(blank=True)
    status = models.CharField(max_length=10, choices=[("draft", "Draft"), ("active", "Active"), ("retired", "Retired")], default="active")
    document = models.ForeignKey("evidence.EvidenceFile", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")


class Risk(TenantModel):
    site = models.ForeignKey("core.Site", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    title = models.CharField(max_length=200)
    category = models.CharField(max_length=30, choices=[("environmental", "Environmental"), ("safety", "Safety"), ("financial", "Financial"),
                                                        ("compliance", "Compliance"), ("service", "Service continuity"), ("reputational", "Reputational")])
    likelihood = models.PositiveSmallIntegerField(help_text="1-5")
    impact = models.PositiveSmallIntegerField(help_text="1-5")
    owner = models.ForeignKey(U, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    mitigation = models.TextField(blank=True)
    status = models.CharField(max_length=10, choices=[("open", "Open"), ("mitigating", "Mitigating"), ("closed", "Closed")], default="open")
    review_due = models.DateField(null=True, blank=True)

    @property
    def score(self):
        return self.likelihood * self.impact


class InspectionTemplate(TenantModel):
    name = models.CharField(max_length=200)
    area = models.CharField(max_length=40)
    items = models.JSONField(help_text="[{key, label, type: yes_no|number|text, required, fail_value?}]")


class Inspection(TenantModel):
    template = models.ForeignKey(InspectionTemplate, on_delete=models.PROTECT, related_name="inspections")
    site = models.ForeignKey("core.Site", on_delete=models.PROTECT, related_name="inspections")
    inspector = models.ForeignKey(U, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    scheduled_for = models.DateField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    results = models.JSONField(default=dict, blank=True)
    score_pct = models.PositiveSmallIntegerField(null=True, blank=True)
    findings = models.JSONField(default=list, blank=True)
    evidence = models.ManyToManyField("evidence.EvidenceFile", blank=True, related_name="+")
    client_uuid = models.UUIDField(null=True, blank=True)


def tracking_code():
    return "G-" + secrets.token_hex(4).upper()


class Grievance(TenantModel):
    """Confidential route. Identity is visible only to grievance handlers, and not stored at all when anonymous."""

    tracking_code = models.CharField(max_length=12, unique=True, default=tracking_code)
    category = models.CharField(max_length=30, choices=[("harassment", "Harassment"), ("discrimination", "Discrimination"), ("safety", "Safety"),
                                                        ("accessibility", "Accessibility"), ("governance", "Governance / integrity"), ("other", "Other")])
    description = models.TextField()
    anonymous = models.BooleanField(default=False)
    status = models.CharField(max_length=14, choices=[("received", "Received"), ("investigating", "Investigating"), ("resolved", "Resolved"), ("closed", "Closed")], default="received")
    handler = models.ForeignKey(U, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    response = models.TextField(blank=True)
    resolved_at = models.DateTimeField(null=True, blank=True)
    sla_days = models.PositiveSmallIntegerField(default=30)


class AuditFinding(TenantModel):
    title = models.CharField(max_length=200)
    area = models.CharField(max_length=40)
    severity = models.CharField(max_length=8, choices=[("low", "Low"), ("medium", "Medium"), ("high", "High")])
    description = models.TextField()
    object_type = models.CharField(max_length=40, blank=True)
    object_id = models.CharField(max_length=64, blank=True)
    owner = models.ForeignKey(U, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    due_date = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=10, choices=[("open", "Open"), ("responded", "Responded"), ("closed", "Closed")], default="open")
    response = models.TextField(blank=True)
