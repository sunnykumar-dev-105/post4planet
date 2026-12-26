from django.db import models

from apps.core.models import TenantModel


class OfficeProfile(TenantModel):
    """Operating context for one office. Fair comparisons use these fields to pick comparable peers."""

    SETTINGS = [("rural", "Rural"), ("semi_urban", "Semi-urban"), ("urban", "Urban")]
    CLIMATES = [("hot_dry", "Hot and dry"), ("warm_humid", "Warm and humid"), ("composite", "Composite"), ("temperate", "Temperate"), ("cold", "Cold")]
    OWNERSHIP = [("owned", "Departmental building"), ("rented", "Rented"), ("shared", "Shared premises")]

    site = models.OneToOneField("core.Site", on_delete=models.CASCADE, related_name="office_profile")
    setting = models.CharField(max_length=12, choices=SETTINGS)
    climate_zone = models.CharField(max_length=12, choices=CLIMATES)
    ownership = models.CharField(max_length=8, choices=OWNERSHIP, default="owned")
    lease_end = models.DateField(null=True, blank=True, help_text="Permanent works may not pay back before a lease ends")
    monthly_transactions = models.PositiveIntegerField(null=True, blank=True, help_text="Counter + digital transactions (service demand)")
    weekly_operating_hours = models.DecimalField(max_digits=5, decimal_places=1, null=True, blank=True)
    staff_count = models.PositiveSmallIntegerField(null=True, blank=True)
    population_served = models.PositiveIntegerField(null=True, blank=True)
    has_solar = models.BooleanField(default=False)
    has_generator = models.BooleanField(default=False)
    backup_hours = models.DecimalField(max_digits=5, decimal_places=1, default=0, help_text="Hours of operation possible during a grid outage")
    connectivity = models.CharField(max_length=12, choices=[("fibre", "Fibre"), ("broadband", "Broadband"), ("mobile", "Mobile data"), ("vsat", "VSAT"), ("none", "None")], default="broadband")
    essential_services = models.JSONField(default=list, blank=True, help_text="e.g. ['mail', 'savings_bank', 'insurance', 'aadhaar_assist']")

    class Meta:
        ordering = ["site__path"]
