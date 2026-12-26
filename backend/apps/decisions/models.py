from django.db import models

from apps.core.models import TenantModel


class ServiceRequirement(TenantModel):
    """Public-service protection: a minimum postal service level that no plan may silently breach."""

    CATEGORIES = [
        ("operating_hours", "Minimum operating hours"),
        ("rural_access", "Rural accessibility"),
        ("essential_services", "Essential service availability"),
        ("coverage", "Service coverage"),
        ("delivery_reliability", "Delivery reliability"),
        ("staff_workload", "Staff workload"),
        ("accessibility", "Accessibility"),
        ("continuity", "Service continuity"),
        ("other", "Other"),
    ]
    site = models.ForeignKey("core.Site", null=True, blank=True, on_delete=models.SET_NULL, related_name="service_requirements")
    category = models.CharField(max_length=20, choices=CATEGORIES)
    name = models.CharField(max_length=200)
    metric = models.CharField(max_length=120, help_text="What is measured, e.g. 'counter hours per week'")
    unit = models.CharField(max_length=30, blank=True)
    baseline_value = models.DecimalField(max_digits=14, decimal_places=3, null=True, blank=True)
    floor_value = models.DecimalField(max_digits=14, decimal_places=3)
    protected = models.BooleanField(default=True)
    source = models.CharField(max_length=300, blank=True, help_text="Rule source, e.g. citizen charter clause or circle order")
    approved_by = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    last_checked = models.DateField(null=True, blank=True)
    review_date = models.DateField(null=True, blank=True)
    evidence = models.ForeignKey("evidence.EvidenceFile", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    interim_measure = models.TextField(blank=True, help_text="Temporary safeguard while the requirement is not met")

    @property
    def status(self):
        if self.baseline_value is None:
            return "unknown"
        return "pass" if self.baseline_value >= self.floor_value else "fail"


class Candidate(TenantModel):
    SOURCES = [("manual", "Staff proposal"), ("audit", "Energy/fuel audit"), ("care", "Field issue"), ("resilience", "Resilience assessment"), ("research", "Research case")]
    EVIDENCE = [("documented", "Documented with evidence"), ("estimated", "Estimated"), ("assumed", "Assumption - needs evidence")]
    site = models.ForeignKey("core.Site", null=True, blank=True, on_delete=models.SET_NULL, related_name="candidates")
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    category = models.CharField(max_length=40, default="energy")
    exclusive_group = models.CharField(max_length=60, blank=True, help_text="Alternatives sharing a group are mutually exclusive")
    capital_cost = models.DecimalField(max_digits=14, decimal_places=2)
    capital_profile = models.JSONField(default=dict, blank=True, help_text="{year_index: amount} for multi-year spending")
    annual_benefit = models.DecimalField(max_digits=14, decimal_places=2, default=0, help_text="Gross annual financial benefit")
    annual_om = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    lifetime_years = models.PositiveSmallIntegerField(default=10)
    downside_factor = models.DecimalField(max_digits=5, decimal_places=3, default=1, help_text="Share of benefit realised in the adverse case")
    staff_hours = models.PositiveIntegerField(default=0)
    energy_kwh_year = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    fuel_litres_year = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    water_kl_year = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    co2_kg_year = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True, help_text="Blank = calculated from energy and fuel")
    social_score = models.SmallIntegerField(default=0)
    governance_score = models.SmallIntegerField(default=0)
    service_effects = models.JSONField(default=dict, blank=True, help_text="{service_requirement_id: change}")
    depends_on = models.ManyToManyField("self", symmetrical=False, blank=True, related_name="dependents")
    mandatory = models.BooleanField(default=False)
    locked_out = models.BooleanField(default=False)
    evidence_status = models.CharField(max_length=12, choices=EVIDENCE, default="estimated")
    source = models.CharField(max_length=12, choices=SOURCES, default="manual")
    source_ref = models.CharField(max_length=64, blank=True)
    status = models.CharField(max_length=12, choices=[("draft", "Draft"), ("ready", "Ready for planning"), ("archived", "Archived")], default="ready")

    class Meta:
        ordering = ["title"]


class Scenario(TenantModel):
    name = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    budget = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    budgets_by_year = models.JSONField(default=dict, blank=True)
    staff_hours = models.PositiveIntegerField(null=True, blank=True)
    max_projects = models.PositiveIntegerField(null=True, blank=True)
    horizon_years = models.PositiveSmallIntegerField(default=10)
    discount_rate = models.DecimalField(max_digits=5, decimal_places=4, default="0.08")
    objective = models.CharField(max_length=16, default="npv")
    weights = models.JSONField(default=dict, blank=True)
    benefit_factor = models.DecimalField(max_digits=5, decimal_places=3, default=1, help_text="Scenario-wide scaling of benefits")
    candidates = models.ManyToManyField(Candidate, blank=True, help_text="Empty = all ready candidates")
    include_service_rules = models.BooleanField(default=True)


class PlanRun(TenantModel):
    STATUS = [("draft", "Draft"), ("submitted", "Submitted for approval"), ("approved", "Approved"), ("rejected", "Rejected"), ("superseded", "Superseded"), ("converted", "Converted to portfolio")]
    scenario = models.ForeignKey(Scenario, on_delete=models.CASCADE, related_name="runs")
    inputs = models.JSONField()
    inputs_hash = models.CharField(max_length=64)
    result = models.JSONField()
    solver_status = models.CharField(max_length=20)
    status = models.CharField(max_length=12, choices=STATUS, default="draft")
    submitted_by = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    decided_by = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    decided_at = models.DateTimeField(null=True, blank=True)
    decision_note = models.TextField(blank=True)
    dissent = models.TextField(blank=True)
    runtime_ms = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["-created_at"]
