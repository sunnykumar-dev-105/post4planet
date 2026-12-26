"""Shared building blocks: tenancy, the site hierarchy, audit trail, revisions and notifications."""
import uuid

from django.conf import settings
from django.db import models
from django.utils import timezone


class TenantModel(models.Model):
    """Every institutional record belongs to exactly one organization."""

    organization = models.ForeignKey("accounts.Organization", on_delete=models.CASCADE, related_name="+")
    created_at = models.DateTimeField(default=timezone.now, editable=False)
    updated_at = models.DateTimeField(auto_now=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    version = models.PositiveIntegerField(default=1)

    class Meta:
        abstract = True


class Site(TenantModel):
    """A node in the postal network: central -> circle -> region -> division -> office (head, sub, branch).

    The materialized `path` lets jurisdiction checks include all descendants with one prefix query.
    """

    KINDS = [
        ("central", "Central administration"),
        ("circle", "Circle"),
        ("region", "Region"),
        ("division", "Division"),
        ("head_office", "Head office"),
        ("sub_office", "Sub office"),
        ("branch_office", "Branch office"),
        ("sorting_hub", "Sorting / mail hub"),
        ("facility", "Other facility"),
    ]
    OFFICE_KINDS = ("head_office", "sub_office", "branch_office", "sorting_hub")
    parent = models.ForeignKey("self", null=True, blank=True, on_delete=models.CASCADE, related_name="children")
    kind = models.CharField(max_length=32, choices=KINDS)
    name = models.CharField(max_length=200)
    code = models.CharField(max_length=60)
    path = models.CharField(max_length=600, db_index=True, editable=False, default="")
    latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    # Optional schematic layout; the network view uses latitude/longitude.
    layout = models.JSONField(default=dict, blank=True)
    area_m2 = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    capacity = models.PositiveIntegerField(null=True, blank=True)
    attributes = models.JSONField(default=dict, blank=True)
    is_accessible = models.BooleanField(null=True, blank=True)
    active = models.BooleanField(default=True)

    class Meta:
        unique_together = [("organization", "code")]
        ordering = ["path"]

    def __str__(self):
        return f"{self.name} ({self.code})"

    def save(self, *args, **kwargs):
        if self.parent_id and self.parent.organization_id != self.organization_id:
            raise ValueError("Parent site belongs to another organization")
        parent_path = self.parent.path if self.parent_id else ""
        new_path = f"{parent_path}{self.code}/"
        old_path = self.path
        self.path = new_path
        super().save(*args, **kwargs)
        if old_path and old_path != new_path:
            for child in Site.objects.filter(organization=self.organization, path__startswith=old_path).exclude(pk=self.pk):
                child.path = new_path + child.path[len(old_path):]
                Site.objects.filter(pk=child.pk).update(path=child.path)

    def descendants(self):
        return Site.objects.filter(organization=self.organization, path__startswith=self.path)


class AuditEvent(models.Model):
    """Append-only record of security- and decision-relevant actions."""

    organization = models.ForeignKey("accounts.Organization", null=True, blank=True, on_delete=models.CASCADE, related_name="+")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    action = models.CharField(max_length=80, db_index=True)
    object_type = models.CharField(max_length=80, blank=True)
    object_id = models.CharField(max_length=64, blank=True)
    summary = models.CharField(max_length=300, blank=True)
    data = models.JSONField(default=dict, blank=True)
    ip_hash = models.CharField(max_length=64, blank=True)
    at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["-at"]


class Revision(models.Model):
    """Field-level change history for important records. Earlier values are never overwritten."""

    organization = models.ForeignKey("accounts.Organization", on_delete=models.CASCADE, related_name="+")
    object_type = models.CharField(max_length=80, db_index=True)
    object_id = models.CharField(max_length=64, db_index=True)
    version = models.PositiveIntegerField()
    changes = models.JSONField(default=dict)
    reason = models.CharField(max_length=300, blank=True)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["object_type", "object_id", "version"]


class Notification(models.Model):
    organization = models.ForeignKey("accounts.Organization", on_delete=models.CASCADE, related_name="+")
    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notifications")
    kind = models.CharField(max_length=60)
    title = models.CharField(max_length=200)
    body = models.TextField(blank=True)
    link = models.CharField(max_length=300, blank=True)
    read_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-created_at"]


class SyncReceipt(models.Model):
    """Idempotency ledger for offline submissions: one client UUID creates at most one record."""

    organization = models.ForeignKey("accounts.Organization", on_delete=models.CASCADE, related_name="+")
    client_uuid = models.UUIDField()
    kind = models.CharField(max_length=40)
    object_id = models.CharField(max_length=64)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    received_at = models.DateTimeField(default=timezone.now)
    attempts = models.PositiveIntegerField(default=1)

    class Meta:
        unique_together = [("organization", "client_uuid")]


def new_code():
    return uuid.uuid4().hex[:10].upper()
