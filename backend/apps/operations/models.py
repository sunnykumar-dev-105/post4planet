import hashlib
import secrets

from django.db import models

from apps.core.models import TenantModel

CATEGORY = [("environmental", "Environmental"), ("social", "Social"), ("governance", "Governance"), ("economic", "Economic")]
QUALITY = [
    ("measured", "Measured"),
    ("calculated", "Calculated"),
    ("estimated", "Estimated"),
    ("unavailable", "Unavailable"),
]
STATUS = [("draft", "Draft"), ("confirmed", "Confirmed by submitter"), ("verified", "Verified by reviewer"), ("rejected", "Rejected")]


class Indicator(TenantModel):
    code = models.CharField(max_length=60)
    name = models.CharField(max_length=200)
    category = models.CharField(max_length=20, choices=CATEGORY)
    subcategory = models.CharField(max_length=40)
    unit = models.CharField(max_length=30)
    method = models.TextField(blank=True, help_text="How the value is measured or calculated.")
    direction = models.CharField(max_length=12, choices=[("lower", "Lower is better"), ("higher", "Higher is better"), ("neutral", "Context")], default="lower")
    aggregation = models.CharField(max_length=10, choices=[("sum", "Sum"), ("mean", "Mean"), ("last", "Latest")], default="sum")
    active = models.BooleanField(default=True)

    class Meta:
        unique_together = [("organization", "code")]
        ordering = ["category", "subcategory", "name"]

    def __str__(self):
        return f"{self.name} ({self.unit})"


class Meter(TenantModel):
    KINDS = [("electricity", "Electricity"), ("water", "Water"), ("fuel", "Fuel"), ("solar", "Solar generation"), ("gas", "Gas")]
    site = models.ForeignKey("core.Site", on_delete=models.PROTECT, related_name="meters")
    kind = models.CharField(max_length=20, choices=KINDS)
    identifier = models.CharField(max_length=80, help_text="Consumer number or meter serial")
    unit = models.CharField(max_length=20)
    indicator = models.ForeignKey(Indicator, on_delete=models.PROTECT, related_name="meters")
    shared_allocation = models.JSONField(default=dict, blank=True, help_text="{site_id: share} for shared meters")
    multiplier = models.DecimalField(max_digits=8, decimal_places=3, default=1)
    last_index = models.DecimalField(max_digits=16, decimal_places=3, null=True, blank=True)
    last_index_date = models.DateField(null=True, blank=True)

    class Meta:
        unique_together = [("organization", "identifier")]


class ImportBatch(TenantModel):
    evidence = models.ForeignKey("evidence.EvidenceFile", null=True, on_delete=models.SET_NULL, related_name="+")
    mapping = models.JSONField(default=dict)
    rows_total = models.PositiveIntegerField(default=0)
    rows_imported = models.PositiveIntegerField(default=0)
    rows_duplicate = models.PositiveIntegerField(default=0)
    rows_error = models.PositiveIntegerField(default=0)
    errors = models.JSONField(default=list, blank=True)
    undone = models.BooleanField(default=False)


class Reading(TenantModel):
    SOURCES = [("ocr", "Document extraction"), ("manual", "Manual entry"), ("import", "Spreadsheet import"), ("sync", "Offline sync"), ("device", "Device integration"), ("calculated", "Calculation")]
    site = models.ForeignKey("core.Site", on_delete=models.PROTECT, related_name="readings")
    indicator = models.ForeignKey(Indicator, on_delete=models.PROTECT, related_name="readings")
    meter = models.ForeignKey(Meter, null=True, blank=True, on_delete=models.SET_NULL, related_name="readings")
    period_start = models.DateField()
    period_end = models.DateField()
    value = models.DecimalField(max_digits=16, decimal_places=4, null=True, blank=True)
    unit = models.CharField(max_length=30)
    cost = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    quality = models.CharField(max_length=12, choices=QUALITY, default="measured")
    status = models.CharField(max_length=12, choices=STATUS, default="confirmed")
    source = models.CharField(max_length=12, choices=SOURCES, default="manual")
    evidence = models.ForeignKey("evidence.EvidenceFile", null=True, blank=True, on_delete=models.SET_NULL, related_name="readings")
    import_batch = models.ForeignKey(ImportBatch, null=True, blank=True, on_delete=models.SET_NULL, related_name="readings")
    verified_by = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    notes = models.TextField(blank=True)
    flags = models.JSONField(default=list, blank=True)
    row_key = models.CharField(max_length=64, blank=True, db_index=True, help_text="Dedup key: site, indicator, meter, period")

    class Meta:
        ordering = ["-period_end"]

    def compute_row_key(self):
        raw = f"{self.site_id}|{self.indicator_id}|{self.meter_id}|{self.period_start}|{self.period_end}"
        return hashlib.sha256(raw.encode()).hexdigest()[:32]

    def save(self, *args, **kwargs):
        self.row_key = self.compute_row_key()
        if self.quality == "unavailable":
            self.value = None
        super().save(*args, **kwargs)


class EmissionFactor(TenantModel):
    activity = models.CharField(max_length=40, help_text="e.g. electricity_grid, diesel, petrol, lpg")
    factor = models.DecimalField(max_digits=12, decimal_places=6)
    unit = models.CharField(max_length=40, help_text="kgCO2e per activity unit")
    activity_unit = models.CharField(max_length=20)
    scope = models.CharField(max_length=10, choices=[("1", "Scope 1"), ("2", "Scope 2"), ("3", "Scope 3")])
    source = models.CharField(max_length=300)
    region = models.CharField(max_length=60, blank=True)
    year = models.CharField(max_length=20, blank=True)
    uncertainty_pct = models.DecimalField(max_digits=5, decimal_places=1, null=True, blank=True)
    status = models.CharField(max_length=12, choices=[("illustrative", "Illustrative - verify before reporting"), ("verified", "Verified by institution")], default="illustrative")
    valid_from = models.DateField(null=True, blank=True)
    valid_to = models.DateField(null=True, blank=True)


class Asset(TenantModel):
    CATEGORIES = [("lighting", "Lighting"), ("fan", "Fan"), ("hvac", "Cooling / HVAC"), ("pump", "Pump"), ("lab_equipment", "Lab equipment"),
                  ("it", "IT equipment"), ("water_fixture", "Water fixture"), ("solar", "Solar"), ("generator", "Generator"),
                  ("vehicle", "Vehicle"), ("furniture", "Furniture"), ("accessibility", "Accessibility equipment"), ("other", "Other")]
    STATUS = [("active", "In service"), ("faulty", "Faulty"), ("maintenance", "Under maintenance"), ("retired", "Retired")]
    site = models.ForeignKey("core.Site", on_delete=models.PROTECT, related_name="assets")
    category = models.CharField(max_length=20, choices=CATEGORIES)
    name = models.CharField(max_length=200)
    tag = models.CharField(max_length=40, unique=True, help_text="Opaque QR identifier; never a URL")
    manufacturer = models.CharField(max_length=120, blank=True)
    model_number = models.CharField(max_length=120, blank=True)
    serial = models.CharField(max_length=120, blank=True)
    quantity = models.PositiveIntegerField(default=1)
    rated_power_w = models.DecimalField(max_digits=10, decimal_places=1, null=True, blank=True)
    daily_hours = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    install_date = models.DateField(null=True, blank=True)
    expected_life_years = models.PositiveSmallIntegerField(null=True, blank=True)
    purchase_cost = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    status = models.CharField(max_length=12, choices=STATUS, default="active")
    essential = models.BooleanField(default=False, help_text="Required for a protected service")
    specs = models.JSONField(default=dict, blank=True)
    meter = models.ForeignKey(Meter, null=True, blank=True, on_delete=models.SET_NULL, related_name="assets")

    def save(self, *args, **kwargs):
        if not self.tag:
            self.tag = "A-" + secrets.token_hex(5).upper()
        super().save(*args, **kwargs)


class MaintenanceRecord(TenantModel):
    asset = models.ForeignKey(Asset, on_delete=models.CASCADE, related_name="maintenance")
    date = models.DateField()
    kind = models.CharField(max_length=12, choices=[("preventive", "Preventive"), ("corrective", "Corrective"), ("inspection", "Inspection")])
    description = models.TextField()
    cost = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    downtime_hours = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    evidence = models.ForeignKey("evidence.EvidenceFile", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")


class DeviceIntegration(TenantModel):
    """Inbound-only device channel. The server never calls URLs supplied by devices or QR codes."""

    name = models.CharField(max_length=120)
    meter = models.ForeignKey(Meter, on_delete=models.CASCADE, related_name="integrations")
    key_hash = models.CharField(max_length=64, unique=True)
    active = models.BooleanField(default=True)
    last_push_at = models.DateTimeField(null=True, blank=True)

    @classmethod
    def issue(cls, **kwargs):
        raw = "dev_" + secrets.token_urlsafe(24)
        obj = cls.objects.create(key_hash=hashlib.sha256(raw.encode()).hexdigest(), **kwargs)
        return obj, raw
