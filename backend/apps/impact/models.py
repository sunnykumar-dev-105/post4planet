from django.db import models

from apps.core.models import TenantModel


class Baseline(TenantModel):
    site = models.ForeignKey("core.Site", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    indicator = models.ForeignKey("operations.Indicator", on_delete=models.PROTECT, related_name="baselines")
    period_start = models.DateField()
    period_end = models.DateField()
    value = models.DecimalField(max_digits=16, decimal_places=4)
    method = models.TextField(blank=True, help_text="Boundary, exclusions and normalisation")
    frozen = models.BooleanField(default=False, help_text="Frozen baselines cannot be edited; corrections create a new baseline")


class Target(TenantModel):
    site = models.ForeignKey("core.Site", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    indicator = models.ForeignKey("operations.Indicator", on_delete=models.PROTECT, related_name="targets")
    baseline = models.ForeignKey(Baseline, null=True, blank=True, on_delete=models.SET_NULL, related_name="targets")
    target_value = models.DecimalField(max_digits=16, decimal_places=4)
    target_date = models.DateField()
    description = models.CharField(max_length=300, blank=True)


class Outcome(TenantModel):
    """An observed result for a project. Projections live on the project snapshot and are never mixed in here."""

    STATUS = [("measured", "Measured"), ("verified", "Independently verified"), ("inconclusive", "Inconclusive"), ("negative", "Negative result")]
    project = models.ForeignKey("delivery.Project", on_delete=models.CASCADE, related_name="outcomes")
    indicator = models.ForeignKey("operations.Indicator", null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    metric = models.CharField(max_length=120, help_text="e.g. 'grid electricity', 'accessible route available', 'annual savings'")
    unit = models.CharField(max_length=30)
    before_value = models.DecimalField(max_digits=16, decimal_places=4, null=True, blank=True)
    after_value = models.DecimalField(max_digits=16, decimal_places=4, null=True, blank=True)
    comparison_before = models.DecimalField(max_digits=16, decimal_places=4, null=True, blank=True, help_text="Similar unchanged area, before")
    comparison_after = models.DecimalField(max_digits=16, decimal_places=4, null=True, blank=True)
    before_period = models.CharField(max_length=60, blank=True)
    after_period = models.CharField(max_length=60, blank=True)
    uncertainty_pct = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    financial_saving = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True, help_text="Observed annualised saving")
    status = models.CharField(max_length=12, choices=STATUS, default="measured")
    method = models.TextField(blank=True)
    evidence = models.ManyToManyField("evidence.EvidenceFile", blank=True, related_name="outcomes")
    verified_by = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    verified_at = models.DateTimeField(null=True, blank=True)

    def change(self):
        if self.before_value is None or self.after_value is None:
            return None
        return self.after_value - self.before_value

    def difference_in_differences(self):
        """Change beyond the comparison area's change. Assumes parallel trends; shown with that caveat."""
        if None in (self.before_value, self.after_value, self.comparison_before, self.comparison_after):
            return None
        return (self.after_value - self.before_value) - (self.comparison_after - self.comparison_before)
