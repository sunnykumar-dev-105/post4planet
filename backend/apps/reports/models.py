from django.db import models

from apps.core.models import TenantModel


class Report(TenantModel):
    """A frozen snapshot of report data. Corrections create a new version linked to the previous one."""

    title = models.CharField(max_length=200)
    kind = models.CharField(max_length=30, default="sustainability")
    period_start = models.DateField()
    period_end = models.DateField()
    data = models.JSONField()
    status = models.CharField(max_length=10, choices=[("draft", "Draft"), ("approved", "Approved"), ("superseded", "Superseded")], default="draft")
    approved_by = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    approved_at = models.DateTimeField(null=True, blank=True)
    previous = models.ForeignKey("self", null=True, blank=True, on_delete=models.SET_NULL, related_name="next_versions")
    correction_reason = models.TextField(blank=True)

    class Meta:
        ordering = ["-created_at"]
