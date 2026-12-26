from django.db import models

from apps.core.models import TenantModel

HAZARDS = [
    ("flood", "Flood exposure"),
    ("heat", "Extreme heat"),
    ("outage", "Electricity outages"),
    ("connectivity", "Connectivity failures"),
    ("transport", "Transport disruption"),
    ("infrastructure", "Building / infrastructure risk"),
]


class HazardAssessment(TenantModel):
    """A manually recorded assessment. No external hazard feeds are used unless an authorised integration is configured."""

    site = models.ForeignKey("core.Site", on_delete=models.CASCADE, related_name="hazard_assessments")
    hazard = models.CharField(max_length=16, choices=HAZARDS)
    exposure = models.PositiveSmallIntegerField(help_text="1 (rare) - 5 (frequent/severe)")
    vulnerability = models.PositiveSmallIntegerField(help_text="1 (well protected) - 5 (no protection)")
    typical_duration_hours = models.DecimalField(max_digits=6, decimal_places=1, null=True, blank=True)
    current_measures = models.TextField(blank=True)
    recommended_action = models.TextField(blank=True)
    assessed_on = models.DateField()
    evidence = models.ForeignKey("evidence.EvidenceFile", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["-assessed_on"]

    @property
    def score(self):
        return self.exposure * self.vulnerability
