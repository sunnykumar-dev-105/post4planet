from django.db import models

from apps.core.models import TenantModel


class Vehicle(TenantModel):
    office = models.ForeignKey("core.Site", on_delete=models.PROTECT, related_name="vehicles")
    registration = models.CharField(max_length=20)
    kind = models.CharField(max_length=12, choices=[("two_wheeler", "Two-wheeler"), ("van", "Mail van"), ("truck", "Truck"), ("car", "Car"), ("ev", "Electric vehicle")])
    fuel = models.CharField(max_length=10, choices=[("diesel", "Diesel"), ("petrol", "Petrol"), ("cng", "CNG"), ("electric", "Electric")])
    capacity_kg = models.PositiveIntegerField(null=True, blank=True)
    status = models.CharField(max_length=12, choices=[("active", "In service"), ("repair", "Under repair"), ("retired", "Retired")], default="active")
    asset = models.OneToOneField("operations.Asset", null=True, blank=True, on_delete=models.SET_NULL, related_name="vehicle")

    class Meta:
        unique_together = [("organization", "registration")]


class Route(TenantModel):
    office = models.ForeignKey("core.Site", on_delete=models.PROTECT, related_name="routes")
    name = models.CharField(max_length=120)
    km_per_trip = models.DecimalField(max_digits=7, decimal_places=1)
    trips_per_week = models.PositiveSmallIntegerField()
    rural = models.BooleanField(default=False)
    essential = models.BooleanField(default=True, help_text="Serves households that depend on this trip; cannot be cut for savings")
    vehicle = models.ForeignKey(Vehicle, null=True, blank=True, on_delete=models.SET_NULL, related_name="routes")


class FuelLog(TenantModel):
    vehicle = models.ForeignKey(Vehicle, on_delete=models.PROTECT, related_name="fuel_logs")
    date = models.DateField()
    litres = models.DecimalField(max_digits=8, decimal_places=2)
    cost = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    odometer_km = models.PositiveIntegerField(null=True, blank=True)
    evidence = models.ForeignKey("evidence.EvidenceFile", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    reading = models.OneToOneField("operations.Reading", null=True, blank=True, on_delete=models.SET_NULL, related_name="fuel_log")
    km_since_last = models.PositiveIntegerField(null=True, blank=True)
    flags = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ["-date", "-id"]
