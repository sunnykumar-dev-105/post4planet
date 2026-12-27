import io
from datetime import date, timedelta
from decimal import Decimal

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.http import FileResponse
from django.utils import timezone
from rest_framework import exceptions, parsers, serializers, status
from rest_framework.decorators import action
from rest_framework.response import Response

from apps.core.audit import notify, record
from apps.core.models import Revision, Site, SyncReceipt
from apps.core.permissions import OrgScopedViewSet, has_capability
from apps.core.serializers import OrgSerializer, RevisionSerializer
from apps.operations.analytics import check_reading
from apps.operations.models import Indicator, Meter, Reading

from . import pipeline
from .models import EvidenceFile, EvidenceReview, ExtractedField

KIND_INDICATOR = {
    "electricity_bill": ("ENV.ELEC.GRID", "units", "kWh"),
    "water_bill": ("ENV.WATER.SUPPLY", "volume", "kL"),
}
REQUIRED_FOR_COMPLETENESS = ["site", "fields", "confirmed", "verified"]


class FieldSerializer(serializers.ModelSerializer):
    class Meta:
        model = ExtractedField
        exclude = ["evidence"]


class EvidenceSerializer(OrgSerializer):
    fields_extracted = FieldSerializer(source="fields", many=True, read_only=True)
    submitted_by_name = serializers.CharField(source="created_by.display_name", default=None, read_only=True)
    confirmed_by_name = serializers.CharField(source="confirmed_by.display_name", default=None, read_only=True)
    verified_by_name = serializers.CharField(source="verified_by.display_name", default=None, read_only=True)
    site_name = serializers.CharField(source="site.name", default=None, read_only=True)
    completeness = serializers.SerializerMethodField()
    reviews = serializers.SerializerMethodField()
    readings = serializers.SerializerMethodField()

    class Meta:
        model = EvidenceFile
        exclude = ["file", "deleted_at"]
        read_only_fields = ["original_name", "content_type", "size", "sha256", "phash", "width", "height", "quality", "status",
                            "ocr_engine", "ocr_text", "ocr_confidence", "ocr_error", "duplicate_of", "similar", "flags",
                            "confirmed_by", "confirmed_at", "verified_by", "verified_at", "review_note"]

    def get_completeness(self, obj):
        return completeness(obj)

    def get_reviews(self, obj):
        return [{"decision": r.decision, "note": r.note, "at": r.at, "reviewer": r.reviewer.display_name if r.reviewer else None}
                for r in obj.reviews.all()]

    def get_readings(self, obj):
        return [{"id": r.id, "indicator": r.indicator.code, "value": r.value, "unit": r.unit, "status": r.status,
                 "period_start": r.period_start, "period_end": r.period_end, "flags": r.flags} for r in obj.readings.select_related("indicator")]


def completeness(ev):
    checks = {
        "Original file preserved": bool(ev.sha256),
        "Linked to a site": ev.site_id is not None,
        "Values extracted or entered": ev.fields.exclude(value="").exists() or ev.kind not in pipeline.FIELD_SPECS,
        "Confirmed by submitter": ev.status in ("confirmed", "verified"),
        "Verified by reviewer": ev.status == "verified",
        "No unresolved flags": not ev.flags,
    }
    return {"score": round(100 * sum(checks.values()) / len(checks)), "checks": checks}


class EvidenceViewSet(OrgScopedViewSet):
    queryset = EvidenceFile.objects.all()
    serializer_class = EvidenceSerializer
    parser_classes = [parsers.MultiPartParser, parsers.FormParser, parsers.JSONParser]
    owner_field = "created_by"
    view_all_capability = "evidence.view_all"
    capabilities = {"read": None, "create": "evidence.submit", "update": "evidence.submit", "partial_update": "evidence.submit",
                    "destroy": "evidence.delete", "review": "evidence.verify", "confirm": "evidence.submit",
                    "reextract": "evidence.submit", "download": None, "history": None}

    def get_throttles(self):
        if self.action == "create":
            self.throttle_scope = "upload"
        return super().get_throttles()

    def get_queryset(self):
        qs = super().get_queryset().filter(deleted_at__isnull=True).select_related("site", "created_by", "confirmed_by", "verified_by")
        p = self.request.query_params
        for key in ("status", "kind", "site", "purpose", "linked_id"):
            if p.get(key):
                qs = qs.filter(**{key: p[key]})
        if p.get("q"):
            qs = qs.filter(ocr_text__icontains=p["q"]) | qs.filter(title__icontains=p["q"]) | qs.filter(original_name__icontains=p["q"])
        return qs.prefetch_related("fields", "reviews")

    def scope_queryset(self, qs):
        # Jurisdiction users see evidence in their subtree, plus their own uploads not yet linked to a site.
        scope = self.membership.scope_site
        if not scope:
            return qs
        return qs.filter(Q(site__path__startswith=scope.path) | Q(site__isnull=True, created_by=self.request.user))

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        upload = request.FILES.get("file")
        if upload is None:
            raise exceptions.ValidationError({"file": "Attach a photo, PDF or spreadsheet."})
        kind = request.data.get("kind", "document")
        if kind not in dict(EvidenceFile.KINDS):
            raise exceptions.ValidationError({"kind": "Unknown evidence type."})
        try:
            family, digest = pipeline.validate_upload(upload)
        except pipeline.UploadRejected as exc:
            raise exceptions.ValidationError({"file": str(exc)}) from exc
        client_uuid = request.data.get("client_uuid") or None
        if client_uuid:
            receipt = SyncReceipt.objects.filter(organization=self.org, client_uuid=client_uuid).first()
            if receipt:  # Retry of an upload that already succeeded: return the original, create nothing.
                receipt.attempts += 1
                receipt.save(update_fields=["attempts"])
                ev = EvidenceFile.objects.get(pk=receipt.object_id, organization=self.org)
                return Response({**self.get_serializer(ev).data, "replayed": True}, status=200)
        site = None
        if request.data.get("site"):
            site = Site.objects.filter(organization=self.org, pk=request.data["site"]).first()
            if site is None:
                raise exceptions.ValidationError({"site": "Unknown site."})
            self.check_site_in_scope(site)
        consent = str(request.data.get("location_consent", "")).lower() in ("1", "true", "yes")
        ev = EvidenceFile(
            organization=self.org, created_by=request.user, site=site, kind=kind,
            title=str(request.data.get("title", ""))[:200], original_name=upload.name[:255],
            content_type=upload.content_type or "application/octet-stream", size=upload.size, sha256=digest,
            source=request.data.get("source", "upload") if request.data.get("source") in dict(EvidenceFile.SOURCES) else "upload",
            location_consent=consent, client_uuid=client_uuid,
            purpose=str(request.data.get("purpose", ""))[:40], linked_id=str(request.data.get("linked_id", ""))[:64],
        )
        if consent:
            ev.latitude = _decimal(request.data.get("latitude"))
            ev.longitude = _decimal(request.data.get("longitude"))
        if request.data.get("captured_at"):
            ev.captured_at = serializers.DateTimeField().to_internal_value(request.data["captured_at"])
        original = EvidenceFile.objects.filter(organization=self.org, sha256=digest, duplicate_of__isnull=True, deleted_at__isnull=True).first()
        if original:
            # Exact duplicate: keep the submission for the audit trail, but reuse the stored bytes and skip extraction.
            ev.file.name = original.file.name
            ev.duplicate_of = original
            ev.status = "duplicate"
            ev.flags = [f"Exact copy of evidence #{original.pk} submitted {original.created_at:%d %b %Y}."]
            ev.save()
        else:
            ev.file.save(upload.name, upload, save=False)
            if family == "image":
                from PIL import Image

                with ev.file.open("rb") as fh:
                    img = Image.open(io.BytesIO(fh.read()))
                    img.load()
                ev.quality = pipeline.image_quality(img)
                ev.width, ev.height = img.size
                ev.phash = pipeline.perceptual_hash(img)
                ev.similar = similar_images(self.org, ev.phash)
                if ev.similar:
                    ev.flags = [f"Looks similar to evidence #{s['id']} (distance {s['distance']}). Confirm it is a different document or photo." for s in ev.similar[:3]]
            ev.save()
            if kind in pipeline.FIELD_SPECS and family in ("image", "pdf"):
                apply_extraction(ev, pipeline.run_extraction(ev, family))
        if client_uuid:
            SyncReceipt.objects.create(organization=self.org, client_uuid=client_uuid, kind="evidence", object_id=str(ev.pk), user=request.user)
        record(request, "evidence.upload", ev, {"sha256": digest, "status": ev.status, "kind": kind})
        return Response(self.get_serializer(ev).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def reextract(self, request, pk=None):
        ev = self.get_object()
        if ev.status in ("confirmed", "verified", "duplicate"):
            raise exceptions.ValidationError({"detail": "Only unconfirmed evidence can be re-read."})
        rotate = str(request.data.get("rotate", 0) or 0)
        if rotate not in {"0", "90", "180", "270"}:
            raise exceptions.ValidationError({"rotate": "Rotate by 0, 90, 180 or 270 degrees."})
        crop = request.data.get("crop") or None
        if crop is not None:
            try:
                crop = [float(v) for v in crop]
            except (TypeError, ValueError):
                crop = []
            if len(crop) != 4 or not all(0 <= v <= 1 for v in crop) or crop[2] <= crop[0] or crop[3] <= crop[1]:
                raise exceptions.ValidationError({"crop": "Give a crop as [left, top, right, bottom] fractions between 0 and 1."})
        family = pipeline.detect_type(ev.original_name, ev.file.open("rb").read(16))
        ev.fields.all().delete()
        apply_extraction(ev, pipeline.run_extraction(ev, family, crop=crop, rotate=int(rotate)))
        record(request, "evidence.reextract", ev, {"crop": crop, "rotate": int(rotate)})
        return Response(self.get_serializer(ev).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def confirm(self, request, pk=None):
        """Human confirmation: the submitter checks every value against the original and corrects it."""
        ev = EvidenceFile.objects.select_for_update().get(pk=self.get_object().pk)
        if ev.status in ("verified", "duplicate", "rejected"):
            raise exceptions.ValidationError({"detail": f"Evidence in status '{ev.status}' cannot be confirmed."})
        values = request.data.get("fields") or {}
        site_id = request.data.get("site") or ev.site_id
        site = Site.objects.filter(organization=self.org, pk=site_id).first() if site_id else None
        if site is None:
            raise exceptions.ValidationError({"site": "Choose the site this evidence belongs to."})
        self.check_site_in_scope(site)
        meter_id = str(request.data.get("meter") or "")
        if meter_id:
            meter = Meter.objects.filter(organization=self.org, pk=meter_id).select_related("site").first() if meter_id.isdigit() else None
            if meter is None:
                raise exceptions.ValidationError({"meter": "Unknown meter."})
            self.check_site_in_scope(meter.site)
        ev.site = site
        existing = {f.key: f for f in ev.fields.all()}
        for key, label, unit, _ in pipeline.FIELD_SPECS.get(ev.kind, []):
            if key not in values:
                continue
            f = existing.get(key) or ExtractedField(evidence=ev, key=key, label=label, unit=unit)
            new = str(values[key]).strip()
            if new != f.value:
                if not f.corrected:
                    f.original_value = f.value
                f.corrected = True
                f.value = new
            f.uncertain = False
            f.save()
        readings = create_readings_from_evidence(ev, request)
        ev.status = "confirmed"
        ev.confirmed_by = request.user
        ev.confirmed_at = timezone.now()
        ev.flags = [flag for flag in ev.flags if flag.startswith("Looks similar") or flag.startswith("Exact copy")]
        for r in readings:
            ev.flags += r.flags
        ev.version += 1
        ev.save()
        corrected = list(ev.fields.filter(corrected=True).values_list("key", flat=True))
        Revision.objects.create(organization=self.org, object_type="evidencefile", object_id=str(ev.pk), version=ev.version,
                                changes={"status": {"to": "confirmed"}, "corrected_fields": corrected}, actor=request.user)
        record(request, "evidence.confirm", ev, {"corrected": corrected, "readings": [r.pk for r in readings]})
        reviewers = [m.user for m in self.org.memberships.filter(active=True) if has_capability(m, "evidence.verify") and m.user_id != request.user.id]
        notify(self.org, reviewers[:10], "evidence.review", f"Evidence awaiting verification: {ev}", link=f"/evidence/{ev.pk}")
        return Response(self.get_serializer(ev).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def review(self, request, pk=None):
        ev = EvidenceFile.objects.select_for_update().get(pk=self.get_object().pk)
        decision = request.data.get("decision")
        if decision not in ("verify", "reject", "request_changes"):
            raise exceptions.ValidationError({"decision": "Choose verify, reject or request_changes."})
        if request.user.id in (ev.created_by_id, ev.confirmed_by_id):
            raise exceptions.PermissionDenied("Evidence must be verified by someone other than the person who submitted or confirmed it.")
        if decision == "verify" and ev.status != "confirmed":
            raise exceptions.ValidationError({"detail": "Only confirmed evidence can be verified."})
        note = str(request.data.get("note", ""))[:2000]
        if decision != "verify" and not note:
            raise exceptions.ValidationError({"note": "Explain what is wrong so the submitter can fix it."})
        EvidenceReview.objects.create(evidence=ev, reviewer=request.user, decision=decision, note=note)
        ev.status = {"verify": "verified", "reject": "rejected", "request_changes": "changes_requested"}[decision]
        ev.review_note = note
        if decision == "verify":
            ev.verified_by, ev.verified_at = request.user, timezone.now()
            ev.readings.update(status="verified", verified_by=request.user)
        elif decision == "reject":
            ev.readings.update(status="rejected")
        else:
            ev.readings.update(status="draft")
        ev.version += 1
        ev.save()
        record(request, f"evidence.{decision}", ev, {"note": note[:200]})
        notify(self.org, [ev.created_by], "evidence.reviewed", f"Your evidence was {ev.get_status_display().lower()}", note, f"/evidence/{ev.pk}")
        return Response(self.get_serializer(ev).data)

    @action(detail=True, methods=["get"])
    def download(self, request, pk=None):
        ev = self.get_object()  # Organization, jurisdiction and ownership checks happen here.
        record(request, "evidence.download", ev)
        fh = ev.file.open("rb")
        inline = request.query_params.get("inline") == "1" and (ev.content_type.startswith("image/") or ev.content_type == "application/pdf")
        resp = FileResponse(fh, as_attachment=not inline, filename=ev.original_name, content_type=ev.content_type)
        resp["X-Content-Type-Options"] = "nosniff"
        resp["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"
        resp["Cache-Control"] = "private, no-store"
        return resp

    @action(detail=True, methods=["get"])
    def history(self, request, pk=None):
        ev = self.get_object()
        revs = Revision.objects.filter(organization=self.org, object_type="evidencefile", object_id=str(ev.pk))
        return Response(RevisionSerializer(revs, many=True).data)

    def perform_destroy(self, instance):
        # Retention workflow: soft delete now; `purge_evidence` removes bytes after EVIDENCE_RETENTION_DAYS.
        instance.deleted_at = timezone.now()
        instance.save(update_fields=["deleted_at"])
        record(self.request, "evidence.delete", instance, {"purge_after_days": settings.EVIDENCE_RETENTION_DAYS})


def _decimal(v):
    try:
        return Decimal(str(v)).quantize(Decimal("0.000001")) if v not in (None, "") else None
    except Exception:  # noqa: BLE001
        return None


def similar_images(org, phash, limit=2000, max_distance=8):
    out = []
    for pk, other in EvidenceFile.objects.filter(organization=org, deleted_at__isnull=True).exclude(phash="").values_list("pk", "phash")[:limit]:
        d = pipeline.hamming(phash, other)
        if d <= max_distance:
            out.append({"id": pk, "distance": d})
    return sorted(out, key=lambda s: s["distance"])[:5]


def apply_extraction(ev, result):
    ev.ocr_engine = result["engine"]
    ev.ocr_text = "\n".join(line.text for line in result["lines"])[:20000]
    ev.ocr_confidence = result["confidence"]
    ev.ocr_error = result["error"][:300]
    for f in result["fields"]:
        ExtractedField.objects.create(evidence=ev, key=f.key, label=f.label, raw_text=f.raw_text, value=f.value, unit=f.unit,
                                      confidence=f.confidence, uncertain=f.uncertain, messages=f.messages, box=f.box)
    ev.status = "extraction_failed" if result["error"] else "extracted"
    ev.save()


def _field(ev, key):
    f = ev.fields.filter(key=key).first()
    return f.value if f and f.value else None


def create_readings_from_evidence(ev, request):
    """Turn confirmed document values into readings. Confirmation is human; nothing here is 'verified'."""
    ev.readings.filter(status__in=["draft", "confirmed"]).delete()
    org = ev.organization
    created = []
    if ev.kind in KIND_INDICATOR:
        code, key, unit = KIND_INDICATOR[ev.kind]
        value, period = _field(ev, key), _field(ev, "period")
        if not value or not period:
            raise exceptions.ValidationError({"fields": f"Enter '{key}' and the billing period to record this bill."})
        start, end = (date.fromisoformat(x) for x in period.split("/"))
        if end < start:
            raise exceptions.ValidationError({"fields": "The billing period end is before its start."})
        amount = _field(ev, "amount")
        created.append(_reading(ev, request, code, Decimal(value), unit, start, end, amount))
    elif ev.kind == "fuel_receipt":
        value, day = _field(ev, "volume"), _field(ev, "date")
        if not value or not day:
            raise exceptions.ValidationError({"fields": "Enter the quantity and date to record this receipt."})
        fuel = (_field(ev, "fuel_type") or "diesel").lower()
        code = {"diesel": "ENV.FUEL.DIESEL", "petrol": "ENV.FUEL.PETROL"}.get(fuel)
        if code is None:
            raise exceptions.ValidationError({"fields": f"Fuel type '{fuel}' has no indicator. Use diesel or petrol, or record it manually."})
        d = date.fromisoformat(day)
        created.append(_reading(ev, request, code, Decimal(value), "L", d, d, _field(ev, "amount")))
    elif ev.kind == "meter_photo":
        meter_id = request.data.get("meter")
        meter = Meter.objects.filter(organization=org, pk=meter_id).first() if meter_id else None
        reading = _field(ev, "reading")
        if meter and reading:
            idx = Decimal(reading)
            today = date.fromisoformat(request.data.get("reading_date") or timezone.localdate().isoformat())
            if meter.last_index is not None and meter.last_index_date and today > meter.last_index_date:
                if idx < meter.last_index:
                    raise exceptions.ValidationError({"fields": f"Reading {idx} is below the last recorded index {meter.last_index}. Check for a meter replacement."})
                consumption = (idx - meter.last_index) * meter.multiplier
                created.append(_reading(ev, request, meter.indicator.code, consumption, meter.unit,
                                        meter.last_index_date + timedelta(days=1), today, None, meter=meter, site=meter.site))
            meter.last_index, meter.last_index_date = idx, today
            meter.save(update_fields=["last_index", "last_index_date"])
    return created


def _reading(ev, request, code, value, unit, start, end, amount, meter=None, site=None):
    indicator = Indicator.objects.filter(organization=ev.organization, code=code).first()
    if indicator is None:
        raise exceptions.ValidationError({"detail": f"Indicator {code} is not configured for this organization."})
    r = Reading(organization=ev.organization, created_by=request.user, site=site or ev.site, indicator=indicator, meter=meter,
                period_start=start, period_end=end, value=value, unit=unit, cost=Decimal(amount) if amount else None,
                quality="measured", status="confirmed", source="ocr" if ev.ocr_text else "manual", evidence=ev)
    r.flags = check_reading(r)
    r.save()
    return r


def purge_expired(now=None):
    """Hard-delete evidence soft-deleted longer than the retention period. Shared bytes survive while referenced."""
    now = now or timezone.now()
    cutoff = now - timedelta(days=settings.EVIDENCE_RETENTION_DAYS)
    purged = 0
    for ev in EvidenceFile.objects.filter(deleted_at__lt=cutoff):
        name = ev.file.name
        ev.delete()
        if name and not EvidenceFile.objects.filter(file=name).exists():
            ev.file.storage.delete(name)
        purged += 1
    return purged

