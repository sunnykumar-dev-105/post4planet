from django.db import models

from apps.core.models import TenantModel


class Principle(TenantModel):
    number = models.PositiveSmallIntegerField()
    title = models.CharField(max_length=200)
    postal_mapping = models.TextField(blank=True)

    class Meta:
        unique_together = [("organization", "number")]
        ordering = ["number"]


class Indicator(TenantModel):
    """A BRSR-adapted disclosure item. Quantitative items are computed from operational data; qualitative items need a response."""

    principle = models.ForeignKey(Principle, on_delete=models.PROTECT, related_name="indicators")
    code = models.CharField(max_length=30)
    title = models.CharField(max_length=300)
    kind = models.CharField(max_length=12, choices=[("quantitative", "Quantitative"), ("qualitative", "Qualitative")])
    level = models.CharField(max_length=10, choices=[("essential", "Essential"), ("leadership", "Leadership")], default="essential")
    unit = models.CharField(max_length=30, blank=True)
    definition = models.TextField(blank=True)
    method = models.TextField(blank=True)
    source_codes = models.JSONField(default=list, blank=True, help_text="Operational indicator codes summed, or CALC.* derived measures")
    applicability = models.JSONField(default=dict, blank=True, help_text='{"kinds": [...], "settings": [...]}; empty = all offices')
    evidence_requirement = models.TextField(blank=True)
    active = models.BooleanField(default=True)

    class Meta:
        unique_together = [("organization", "code")]
        ordering = ["principle__number", "code"]


class Response(TenantModel):
    STATUS = [("draft", "Draft"), ("submitted", "Submitted"), ("returned", "Returned"), ("approved", "Approved")]
    indicator = models.ForeignKey(Indicator, on_delete=models.CASCADE, related_name="responses")
    site = models.ForeignKey("core.Site", on_delete=models.PROTECT, related_name="brsr_responses")
    period_start = models.DateField()
    period_end = models.DateField()
    value = models.DecimalField(max_digits=16, decimal_places=4, null=True, blank=True)
    text = models.TextField(blank=True)
    status = models.CharField(max_length=10, choices=STATUS, default="draft")
    evidence = models.ManyToManyField("evidence.EvidenceFile", blank=True, related_name="+")
    reviewed_by = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    review_note = models.TextField(blank=True)

    class Meta:
        unique_together = [("indicator", "site", "period_start", "period_end")]


class BrsrReport(TenantModel):
    site = models.ForeignKey("core.Site", on_delete=models.PROTECT, related_name="+", help_text="Scope: network, circle, region or division")
    period_start = models.DateField()
    period_end = models.DateField()
    data = models.JSONField()
    coverage = models.DecimalField(max_digits=5, decimal_places=1)
    status = models.CharField(max_length=10, choices=[("draft", "Draft"), ("approved", "Approved"), ("superseded", "Superseded")], default="draft")
    approved_by = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    approved_at = models.DateTimeField(null=True, blank=True)
    previous = models.ForeignKey("self", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["-created_at"]
