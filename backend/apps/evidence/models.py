import uuid

from django.db import models

from apps.core.models import TenantModel


def evidence_path(instance, filename):
    ext = filename.rsplit(".", 1)[-1].lower()[:8] if "." in filename else "bin"
    return f"evidence/{instance.organization_id}/{uuid.uuid4().hex}.{ext}"


class EvidenceFile(TenantModel):
    KINDS = [
        ("electricity_bill", "Electricity bill"),
        ("water_bill", "Water bill"),
        ("fuel_receipt", "Fuel receipt"),
        ("invoice", "Invoice"),
        ("receipt", "Receipt"),
        ("meter_photo", "Meter reading photo"),
        ("inspection_photo", "Inspection photo"),
        ("before_photo", "Before photo"),
        ("after_photo", "After photo"),
        ("issue_photo", "Issue photo"),
        ("document", "Document"),
        ("spreadsheet", "Spreadsheet import"),
        ("other", "Other"),
    ]
    STATUS = [
        ("uploaded", "Uploaded"),
        ("extracted", "Extracted - awaiting confirmation"),
        ("extraction_failed", "Extraction failed - manual entry"),
        ("duplicate", "Exact duplicate"),
        ("confirmed", "Confirmed by submitter"),
        ("verified", "Verified by reviewer"),
        ("rejected", "Rejected"),
        ("changes_requested", "Changes requested"),
    ]
    SOURCES = [("camera", "Camera"), ("upload", "Upload"), ("mobile", "Mobile app"), ("import", "Import"), ("sync", "Offline sync")]

    site = models.ForeignKey("core.Site", null=True, blank=True, on_delete=models.SET_NULL, related_name="evidence")
    kind = models.CharField(max_length=24, choices=KINDS, default="document")
    title = models.CharField(max_length=200, blank=True)
    file = models.FileField(upload_to=evidence_path, max_length=300)
    original_name = models.CharField(max_length=255)
    content_type = models.CharField(max_length=100)
    size = models.PositiveIntegerField()
    sha256 = models.CharField(max_length=64, db_index=True)
    phash = models.CharField(max_length=32, blank=True)
    width = models.PositiveIntegerField(null=True, blank=True)
    height = models.PositiveIntegerField(null=True, blank=True)
    quality = models.JSONField(default=dict, blank=True)
    source = models.CharField(max_length=10, choices=SOURCES, default="upload")
    captured_at = models.DateTimeField(null=True, blank=True, help_text="Client-reported capture time (not proof)")
    location_consent = models.BooleanField(default=False)
    latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    status = models.CharField(max_length=20, choices=STATUS, default="uploaded", db_index=True)
    ocr_engine = models.CharField(max_length=60, blank=True)
    ocr_text = models.TextField(blank=True)
    ocr_confidence = models.FloatField(null=True, blank=True)
    ocr_error = models.CharField(max_length=300, blank=True)
    duplicate_of = models.ForeignKey("self", null=True, blank=True, on_delete=models.SET_NULL, related_name="duplicates")
    similar = models.JSONField(default=list, blank=True, help_text="[{id, distance}] perceptual-hash neighbours")
    flags = models.JSONField(default=list, blank=True)
    confirmed_by = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    confirmed_at = models.DateTimeField(null=True, blank=True)
    verified_by = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    verified_at = models.DateTimeField(null=True, blank=True)
    review_note = models.TextField(blank=True)
    client_uuid = models.UUIDField(null=True, blank=True)
    deleted_at = models.DateTimeField(null=True, blank=True, help_text="Retention: soft-deleted, purged later")
    purpose = models.CharField(max_length=40, blank=True, help_text="Linked workflow, e.g. care.issue, delivery.task")
    linked_id = models.CharField(max_length=64, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return self.title or self.original_name


class ExtractedField(models.Model):
    evidence = models.ForeignKey(EvidenceFile, on_delete=models.CASCADE, related_name="fields")
    key = models.CharField(max_length=40)
    label = models.CharField(max_length=80)
    raw_text = models.CharField(max_length=400, blank=True)
    value = models.CharField(max_length=200, blank=True)
    unit = models.CharField(max_length=20, blank=True)
    confidence = models.FloatField(default=0)
    uncertain = models.BooleanField(default=True)
    messages = models.JSONField(default=list, blank=True)
    box = models.JSONField(default=list, blank=True)
    corrected = models.BooleanField(default=False)
    original_value = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ["id"]


class EvidenceReview(models.Model):
    evidence = models.ForeignKey(EvidenceFile, on_delete=models.CASCADE, related_name="reviews")
    reviewer = models.ForeignKey("accounts.User", null=True, on_delete=models.SET_NULL, related_name="+")
    decision = models.CharField(max_length=20, choices=[("verify", "Verify"), ("reject", "Reject"), ("request_changes", "Request changes")])
    note = models.TextField(blank=True)
    at = models.DateTimeField(auto_now_add=True)
