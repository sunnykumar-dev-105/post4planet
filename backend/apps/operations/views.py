import csv
import hashlib
import io
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import exceptions, permissions, serializers
from rest_framework.decorators import action, api_view, permission_classes, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from apps.core.audit import record
from apps.core.models import Site
from apps.core.permissions import OrgScopedViewSet, require
from apps.core.serializers import OrgSerializer
from apps.evidence.models import EvidenceFile

from . import analytics
from .models import Asset, DeviceIntegration, EmissionFactor, ImportBatch, Indicator, MaintenanceRecord, Meter, Reading


class IndicatorSerializer(OrgSerializer):
    class Meta:
        model = Indicator
        fields = "__all__"


class MeterSerializer(OrgSerializer):
    site_name = serializers.CharField(source="site.name", read_only=True)

    class Meta:
        model = Meter
        fields = "__all__"


class ReadingSerializer(OrgSerializer):
    indicator_code = serializers.CharField(source="indicator.code", read_only=True)
    indicator_name = serializers.CharField(source="indicator.name", read_only=True)
    site_name = serializers.CharField(source="site.name", read_only=True)

    class Meta:
        model = Reading
        fields = "__all__"
        read_only_fields = ["status", "verified_by", "flags", "row_key", "import_batch"]

    def validate(self, attrs):
        start = attrs.get("period_start", getattr(self.instance, "period_start", None))
        end = attrs.get("period_end", getattr(self.instance, "period_end", None))
        if start and end and end < start:
            raise serializers.ValidationError({"period_end": "Period end must not be before period start."})
        quality = attrs.get("quality", getattr(self.instance, "quality", "measured"))
        value = attrs.get("value", getattr(self.instance, "value", None))
        if quality != "unavailable" and value is None:
            raise serializers.ValidationError({"value": "Enter a value, or mark it as unavailable. Missing is not zero."})
        if value is not None and value < 0:
            raise serializers.ValidationError({"value": "Value cannot be negative."})
        return attrs


class EmissionFactorSerializer(OrgSerializer):
    class Meta:
        model = EmissionFactor
        fields = "__all__"


class AssetSerializer(OrgSerializer):
    site_name = serializers.CharField(source="site.name", read_only=True)
    replacement_due = serializers.SerializerMethodField()
    annual_kwh_estimate = serializers.SerializerMethodField()
    maintenance_count = serializers.IntegerField(source="maintenance.count", read_only=True)

    class Meta:
        model = Asset
        fields = "__all__"
        read_only_fields = ["tag"]

    def get_replacement_due(self, obj):
        if obj.install_date and obj.expected_life_years:
            return obj.install_date.replace(year=obj.install_date.year + obj.expected_life_years)
        return None

    def get_annual_kwh_estimate(self, obj):
        # Estimated, not measured: rated power × hours × 300 operating days × quantity.
        if obj.rated_power_w and obj.daily_hours:
            return round(obj.rated_power_w * obj.daily_hours * 300 * obj.quantity / 1000, 1)
        return None


class MaintenanceSerializer(OrgSerializer):
    class Meta:
        model = MaintenanceRecord
        fields = "__all__"


class IndicatorViewSet(OrgScopedViewSet):
    queryset = Indicator.objects.all()
    serializer_class = IndicatorSerializer
    site_field = None
    capabilities = {"read": None, "write": "esg.manage"}


class MeterViewSet(OrgScopedViewSet):
    queryset = Meter.objects.all()
    serializer_class = MeterSerializer
    capabilities = {"read": "readings.view", "write": "readings.manage"}


class ReadingViewSet(OrgScopedViewSet):
    queryset = Reading.objects.all()
    serializer_class = ReadingSerializer
    capabilities = {"read": "readings.view", "write": "readings.manage", "verify": "evidence.verify"}

    def get_queryset(self):
        qs = super().get_queryset().select_related("indicator", "site")
        p = self.request.query_params
        if p.get("indicator"):
            qs = qs.filter(indicator__code=p["indicator"])
        if p.get("category"):
            qs = qs.filter(indicator__category=p["category"])
        if p.get("site"):
            site = Site.objects.filter(organization=self.org, pk=p["site"]).first()
            qs = qs.filter(site__path__startswith=site.path) if site else qs.none()
        if p.get("status"):
            qs = qs.filter(status=p["status"])
        return qs

    def perform_create(self, serializer):
        self.check_site_in_scope(serializer.validated_data.get("site"))
        r = Reading(**serializer.validated_data, organization=self.org, created_by=self.request.user)
        r.flags = analytics.check_reading(r)
        r.status = "confirmed"
        r.save()
        serializer.instance = r
        record(self.request, "reading.create", r, {"flags": r.flags})

    @action(detail=True, methods=["post"])
    def verify(self, request, pk=None):
        r = self.get_object()
        if r.created_by_id == request.user.id:
            raise exceptions.PermissionDenied("A different person must verify this reading.")
        if r.evidence_id is None and not request.data.get("note"):
            raise exceptions.ValidationError({"note": "This reading has no linked evidence. Record how you verified it."})
        r.status, r.verified_by = "verified", request.user
        r.notes = (r.notes + "\nVerified: " + str(request.data.get("note", ""))).strip()
        r.save()
        record(request, "reading.verify", r)
        return Response(self.get_serializer(r).data)


class EmissionFactorViewSet(OrgScopedViewSet):
    queryset = EmissionFactor.objects.all()
    serializer_class = EmissionFactorSerializer
    site_field = None
    capabilities = {"read": None, "write": "factors.manage"}


class AssetViewSet(OrgScopedViewSet):
    queryset = Asset.objects.all()
    serializer_class = AssetSerializer
    capabilities = {"read": "assets.view", "write": "assets.manage", "qr": "assets.view", "lookup": None}

    def get_queryset(self):
        qs = super().get_queryset().select_related("site")
        p = self.request.query_params
        for key in ("category", "status", "site"):
            if p.get(key):
                qs = qs.filter(**{key: p[key]})
        if p.get("q"):
            qs = qs.filter(name__icontains=p["q"]) | qs.filter(tag__iexact=p["q"])
        return qs

    @action(detail=True, methods=["get"])
    def qr(self, request, pk=None):
        import qrcode
        import qrcode.image.svg

        asset = self.get_object()
        # The QR payload is an opaque tag, resolved server-side after authentication. It is never a URL to call.
        img = qrcode.make(f"P4P:{asset.tag}", image_factory=qrcode.image.svg.SvgPathImage, box_size=12)
        buf = io.BytesIO()
        img.save(buf)
        return HttpResponse(buf.getvalue(), content_type="image/svg+xml")

    @action(detail=False, methods=["get"], url_path="lookup")
    def lookup(self, request):
        raw = str(request.query_params.get("code", "")).strip()
        tag = raw.split(":", 1)[1] if raw.upper().startswith("P4P:") else raw
        if raw.lower().startswith(("http:", "https:", "javascript:", "data:")):
            raise exceptions.ValidationError({"code": "This QR code contains a web link, not an asset tag. It was not opened."})
        asset = self.get_queryset().filter(tag__iexact=tag[:40]).first()
        if asset is None:
            raise exceptions.NotFound("No asset with this tag is visible to you.")
        data = self.get_serializer(asset).data
        data["maintenance"] = MaintenanceSerializer(asset.maintenance.order_by("-date")[:20], many=True, context=self.get_serializer_context()).data
        return Response(data)


class MaintenanceViewSet(OrgScopedViewSet):
    queryset = MaintenanceRecord.objects.all()
    serializer_class = MaintenanceSerializer
    site_field = "asset__site"
    capabilities = {"read": "assets.view", "write": "assets.manage"}

    def get_queryset(self):
        qs = super().get_queryset()
        if self.request.query_params.get("asset"):
            qs = qs.filter(asset=self.request.query_params["asset"])
        return qs.order_by("-date")

    def perform_create(self, serializer):
        self.check_site_in_scope(serializer.validated_data["asset"].site)
        obj = serializer.save(organization=self.org, created_by=self.request.user)
        if obj.kind == "corrective" and obj.asset.status in ("faulty", "maintenance"):
            obj.asset.status = "active"
            obj.asset.save(update_fields=["status"])
        record(self.request, "maintenance.create", obj)


# ------------------------------------------------------------------ bulk import

IMPORT_FIELDS = ["site_code", "indicator_code", "period_start", "period_end", "value", "unit", "cost", "quality", "meter"]


def _rows_from_file(evidence):
    with evidence.file.open("rb") as fh:
        data = fh.read()
    if evidence.original_name.lower().endswith(".xlsx"):
        from openpyxl import load_workbook

        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        ws = wb.worksheets[0]
        rows = [[("" if c is None else (c.isoformat() if hasattr(c, "isoformat") else str(c))) for c in row] for row in ws.iter_rows(values_only=True)]
    else:
        rows = list(csv.reader(io.StringIO(data.decode("utf-8-sig"))))
    rows = [r for r in rows if any(str(c).strip() for c in r)]
    if not rows:
        raise exceptions.ValidationError({"file": "The file has no rows."})
    return rows[0], rows[1:5001]


def _parse_row(org, header, row, mapping, sites, indicators, meters):
    get = lambda f: (row[header.index(mapping[f])].strip() if mapping.get(f) in header and header.index(mapping[f]) < len(row) else "")  # noqa: E731
    errors = []
    site = sites.get(get("site_code").upper())
    if site is None:
        errors.append(f"Unknown site code '{get('site_code')}'")
    ind = indicators.get(get("indicator_code").upper())
    if ind is None:
        errors.append(f"Unknown indicator '{get('indicator_code')}'")
    try:
        start, end = date.fromisoformat(get("period_start")[:10]), date.fromisoformat(get("period_end")[:10])
        if end < start:
            errors.append("Period end before start")
    except ValueError:
        start = end = None
        errors.append("Dates must be YYYY-MM-DD")
    quality = (get("quality") or "measured").lower()
    if quality not in ("measured", "calculated", "estimated", "unavailable"):
        errors.append(f"Unknown quality '{quality}'")
    value = None
    raw_value = get("value").replace(",", "")
    if raw_value:
        try:
            value = Decimal(raw_value)
            if value < 0:
                errors.append("Negative value")
        except InvalidOperation:
            errors.append(f"'{get('value')}' is not a number")
    elif quality != "unavailable":
        errors.append("Missing value (mark quality 'unavailable' if it is unknown)")
    unit = get("unit") or (ind.unit if ind else "")
    if ind and unit != ind.unit:
        errors.append(f"Unit '{unit}' does not match indicator unit '{ind.unit}'")
    cost = None
    if get("cost"):
        try:
            cost = Decimal(get("cost").replace(",", ""))
        except InvalidOperation:
            errors.append("Cost is not a number")
    meter = meters.get(get("meter")) if get("meter") else None
    return dict(site=site, indicator=ind, period_start=start, period_end=end, value=value, unit=unit, cost=cost, quality=quality, meter=meter), errors


@api_view(["POST"])
def import_readings(request):
    """Two-step import: `preview` validates and flags duplicates; `commit` writes in one transaction."""
    m = require(request, "readings.manage")
    org = m.organization
    evidence = EvidenceFile.objects.filter(organization=org, pk=request.data.get("evidence")).first()
    if evidence is None:
        raise exceptions.ValidationError({"evidence": "Upload the CSV/XLSX file as evidence first."})
    header, rows = _rows_from_file(evidence)
    header = [h.strip() for h in header]
    mapping = request.data.get("mapping") or {f: f for f in IMPORT_FIELDS if f in header}
    missing = [f for f in ("site_code", "indicator_code", "period_start", "period_end") if not mapping.get(f)]
    sites = {s.code.upper(): s for s in Site.objects.filter(organization=org)}
    if m.scope_site:
        sites = {k: v for k, v in sites.items() if v.path.startswith(m.scope_site.path)}
    indicators = {i.code.upper(): i for i in Indicator.objects.filter(organization=org)}
    meters = {mt.identifier: mt for mt in Meter.objects.filter(organization=org)}
    existing = set(Reading.objects.filter(organization=org).exclude(status="rejected").values_list("row_key", flat=True))
    preview, seen = [], set()
    for n, row in enumerate(rows, start=2):
        data, errors = _parse_row(org, header, row, mapping, sites, indicators, meters) if not missing else ({}, [f"Map columns: {', '.join(missing)}"])
        dup = False
        if not errors:
            key = Reading(**data).compute_row_key()
            dup = key in existing or key in seen
            seen.add(key)
        preview.append({"row": n, "errors": errors, "duplicate": dup, "data": {k: (str(v) if v is not None and not hasattr(v, "pk") else getattr(v, "code", None) or getattr(v, "identifier", None)) for k, v in data.items()}})
    summary = {"header": header, "mapping": mapping, "rows_total": len(rows), "rows_valid": sum(1 for p in preview if not p["errors"] and not p["duplicate"]),
               "rows_duplicate": sum(1 for p in preview if p["duplicate"]), "rows_error": sum(1 for p in preview if p["errors"])}
    if request.data.get("mode") != "commit":
        return Response({**summary, "preview": preview[:200]})
    with transaction.atomic():
        batch = ImportBatch.objects.create(organization=org, created_by=request.user, evidence=evidence, mapping=mapping,
                                           rows_total=len(rows), rows_duplicate=summary["rows_duplicate"], rows_error=summary["rows_error"],
                                           errors=[p for p in preview if p["errors"]][:200])
        count = 0
        for n, row in enumerate(rows, start=2):
            p = preview[n - 2]
            if p["errors"] or p["duplicate"]:
                continue
            data, _ = _parse_row(org, header, row, mapping, sites, indicators, meters)
            r = Reading(organization=org, created_by=request.user, source="import", status="confirmed", evidence=evidence, import_batch=batch, **data)
            r.flags = analytics.check_reading(r)
            r.save()
            count += 1
        batch.rows_imported = count
        batch.save()
        evidence.status = "confirmed"
        evidence.confirmed_by, evidence.confirmed_at = request.user, timezone.now()
        evidence.save()
    record(request, "import.commit", batch, summary)
    return Response({**summary, "batch": batch.pk, "rows_imported": count})


@api_view(["POST"])
@transaction.atomic
def undo_import(request, pk):
    m = require(request, "readings.manage")
    batch = ImportBatch.objects.select_for_update().filter(organization=m.organization, pk=pk, undone=False).first()
    if batch is None:
        raise exceptions.NotFound()
    verified = batch.readings.filter(status="verified").count()
    if verified:
        raise exceptions.ValidationError({"detail": f"{verified} imported readings are already verified. Reject them individually instead."})
    n, _ = batch.readings.all().delete()
    batch.undone = True
    batch.save()
    record(request, "import.undo", batch, {"deleted": n})
    return Response({"deleted": n})


@api_view(["GET"])
def import_template(request):
    require(request, "readings.view")
    resp = HttpResponse(content_type="text/csv")
    resp["Content-Disposition"] = 'attachment; filename="readings-template.csv"'
    w = csv.writer(resp)
    w.writerow(IMPORT_FIELDS)
    w.writerow(["MAIN", "ENV.ELEC.GRID", "2026-04-01", "2026-04-30", "4521", "kWh", "38450", "measured", ""])
    return resp


# ------------------------------------------------------------------ devices


class DeviceIntegrationSerializer(OrgSerializer):
    class Meta:
        model = DeviceIntegration
        exclude = ["key_hash"]


class DeviceIntegrationViewSet(OrgScopedViewSet):
    queryset = DeviceIntegration.objects.all()
    serializer_class = DeviceIntegrationSerializer
    site_field = "meter__site"
    capabilities = {"read": "readings.manage", "write": "readings.manage"}

    def create(self, request, *args, **kwargs):
        require(request, "readings.manage")
        meter_id = str(request.data.get("meter") or "")
        meter = Meter.objects.filter(organization=self.org, pk=meter_id).first() if meter_id.isdigit() else None
        if meter is None:
            raise exceptions.ValidationError({"meter": "Choose a meter."})
        self.check_site_in_scope(meter.site)
        obj, raw = DeviceIntegration.issue(organization=self.org, created_by=request.user, meter=meter, name=str(request.data.get("name", "Device"))[:120])
        record(request, "device.create", obj)
        return Response({**self.get_serializer(obj).data, "key": raw, "push_path": "/api/devices/push/"}, status=201)


class DevicePushThrottle(AnonRateThrottle):
    rate = "120/min"


@api_view(["POST"])
@permission_classes([permissions.AllowAny])
@throttle_classes([DevicePushThrottle])
def device_push(request):
    """Inbound readings from an authorised device. Stored as 'measured' but unverified; never triggers outbound calls."""
    key = request.headers.get("X-Device-Key", "")
    dev = DeviceIntegration.objects.select_related("meter", "meter__indicator", "organization").filter(
        key_hash=hashlib.sha256(key.encode()).hexdigest(), active=True).first()
    if dev is None:
        raise exceptions.AuthenticationFailed("Unknown device key.")
    try:
        value = Decimal(str(request.data["value"]))
        start = date.fromisoformat(request.data["period_start"])
        end = date.fromisoformat(request.data.get("period_end", request.data["period_start"]))
    except (KeyError, InvalidOperation, ValueError) as exc:
        raise exceptions.ValidationError({"detail": "Send value, period_start and optional period_end (YYYY-MM-DD)."}) from exc
    if value < 0 or end < start:
        raise exceptions.ValidationError({"detail": "Invalid value or period."})
    r = Reading(organization=dev.organization, site=dev.meter.site, indicator=dev.meter.indicator, meter=dev.meter, period_start=start,
                period_end=end, value=value, unit=dev.meter.unit, quality="measured", status="confirmed", source="device")
    if Reading.objects.filter(organization=dev.organization, row_key=r.compute_row_key()).exists():
        return Response({"status": "duplicate"}, status=200)
    r.flags = analytics.check_reading(r)
    r.save()
    dev.last_push_at = timezone.now()
    dev.save(update_fields=["last_push_at"])
    return Response({"status": "stored", "id": r.pk, "flags": r.flags}, status=201)


# ------------------------------------------------------------------ dashboards


def _period(request):
    today = timezone.localdate()
    try:
        end = date.fromisoformat(request.query_params.get("end", today.isoformat()))
        start = date.fromisoformat(request.query_params.get("start", (end - timedelta(days=364)).isoformat()))
    except ValueError as exc:
        raise exceptions.ValidationError({"detail": "Dates must be YYYY-MM-DD."}) from exc
    return start, end


@api_view(["GET"])
def environment_summary(request):
    m = require(request, "readings.view")
    org = m.organization
    start, end = _period(request)
    site = None
    if request.query_params.get("site"):
        site = Site.objects.filter(organization=org, pk=request.query_params["site"]).first()
    site = site or m.scope_site
    out = {"period": {"start": start, "end": end}, "indicators": {}}
    for ind in Indicator.objects.filter(organization=org, category="environmental", active=True):
        totals = analytics.period_totals(org, ind.code, start, end, site)
        values = [Decimal(v["value"]) for v in totals["months"].values()]
        if not values and not totals["unavailable_readings"]:
            continue
        total = sum(values, Decimal(0))
        verified = sum((Decimal(v["verified"]) for v in totals["months"].values()), Decimal(0))
        estimated = sum((Decimal(v["estimated"]) for v in totals["months"].values()), Decimal(0))
        out["indicators"][ind.code] = {
            "name": ind.name, "unit": ind.unit, "subcategory": ind.subcategory, "direction": ind.direction,
            "total": round(total, 2) if ind.aggregation == "sum" else (round(total / len(values), 2) if values else None),
            "verified_share": round(verified / total, 3) if total else None,
            "estimated_share": round(estimated / total, 3) if total else None,
            "unavailable_readings": totals["unavailable_readings"], "months": totals["months"],
        }
    out["emissions"] = analytics.emissions(org, start, end, site)
    area = sum((s.area_m2 or 0 for s in Site.objects.filter(organization=org, kind__in=Site.OFFICE_KINDS, path__startswith=site.path if site else "")), Decimal(0))
    elec = out["indicators"].get("ENV.ELEC.GRID", {}).get("total")
    out["intensity"] = {"kwh_per_m2": analytics.intensity(elec, area), "floor_area_m2": area,
                        "note": "Intensity uses office floor area from the network registry. Missing areas make this unavailable, not zero."}
    sites = []
    for s in Site.objects.filter(organization=org, kind__in=Site.OFFICE_KINDS, path__startswith=site.path if site else ""):
        tot = analytics.period_totals(org, "ENV.ELEC.GRID", start, end, s)
        kwh = sum((Decimal(v["value"]) for v in tot["months"].values()), Decimal(0))
        water = analytics.period_totals(org, "ENV.WATER.SUPPLY", start, end, s)
        kl = sum((Decimal(v["value"]) for v in water["months"].values()), Decimal(0))
        sites.append({"id": s.id, "name": s.name, "code": s.code, "kwh": round(kwh, 1), "water_kl": round(kl, 1),
                      "kwh_per_m2": analytics.intensity(kwh, s.area_m2) if kwh else None, "area_m2": s.area_m2})
    out["sites"] = sites
    flagged = Reading.objects.filter(organization=org, period_end__gte=start).exclude(flags=[]).select_related("indicator", "site")[:50]
    out["anomalies"] = [{"id": r.id, "site": r.site.name, "indicator": r.indicator.name, "value": r.value, "unit": r.unit,
                         "period_end": r.period_end, "flags": r.flags, "evidence": r.evidence_id} for r in flagged]
    return Response(out)
