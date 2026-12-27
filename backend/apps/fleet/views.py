from datetime import timedelta
from decimal import Decimal
from statistics import median

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework import exceptions, serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.core.audit import record
from apps.core.permissions import OrgScopedViewSet, has_capability, require
from apps.core.serializers import OrgSerializer
from apps.operations.models import EmissionFactor, Indicator, Reading

from .models import FuelLog, Route, Vehicle


class VehicleSerializer(OrgSerializer):
    office_name = serializers.CharField(source="office.name", read_only=True)

    class Meta:
        model = Vehicle
        fields = "__all__"


class RouteSerializer(OrgSerializer):
    office_name = serializers.CharField(source="office.name", read_only=True)
    km_per_year = serializers.SerializerMethodField()

    class Meta:
        model = Route
        fields = "__all__"

    def get_km_per_year(self, obj):
        return float(obj.km_per_trip * obj.trips_per_week * 52)


class FuelLogSerializer(OrgSerializer):
    vehicle_registration = serializers.CharField(source="vehicle.registration", read_only=True)
    km_per_litre = serializers.SerializerMethodField()

    class Meta:
        model = FuelLog
        fields = "__all__"
        read_only_fields = ["reading", "km_since_last", "flags"]

    def get_km_per_litre(self, obj):
        return round(obj.km_since_last / float(obj.litres), 2) if obj.km_since_last and obj.litres else None

    def validate(self, attrs):
        if attrs.get("litres") is not None and not (Decimal("0.1") <= attrs["litres"] <= Decimal("500")):
            raise serializers.ValidationError({"litres": "Enter between 0.1 and 500 litres."})
        if attrs.get("date") and attrs["date"] > timezone.localdate():
            raise serializers.ValidationError({"date": "The date cannot be in the future."})
        vehicle = attrs.get("vehicle")
        if vehicle and vehicle.fuel == "electric":
            raise serializers.ValidationError({"vehicle": "Electric vehicles are recorded as electricity, not fuel."})
        return attrs

    @transaction.atomic
    def save(self, **kwargs):
        """Saving a fuel log also records it as a fuel reading, so the emissions inventory includes fleet fuel."""
        log = super().save(**kwargs)
        flags = []
        prev = FuelLog.objects.filter(vehicle=log.vehicle, odometer_km__isnull=False, date__lte=log.date).exclude(pk=log.pk).order_by("-date", "-id").first()
        if log.odometer_km is not None and prev and prev.odometer_km is not None:
            if log.odometer_km < prev.odometer_km:
                flags.append("Odometer is lower than the previous log. Check the reading or record a meter change.")
            else:
                log.km_since_last = log.odometer_km - prev.odometer_km
                history = [f.km_since_last / float(f.litres) for f in FuelLog.objects.filter(vehicle=log.vehicle, km_since_last__isnull=False).exclude(pk=log.pk)[:20] if f.litres]
                if len(history) >= 3 and log.km_since_last:
                    kmpl = log.km_since_last / float(log.litres)
                    med = median(history)
                    if kmpl < 0.5 * med or kmpl > 2 * med:
                        flags.append(f"{kmpl:.1f} km/L is far from this vehicle's usual {med:.1f} km/L. Check litres, odometer or idling.")
        log.flags = flags
        code = {"diesel": "ENV.FUEL.DIESEL", "petrol": "ENV.FUEL.PETROL"}.get(log.vehicle.fuel)
        indicator = Indicator.objects.filter(organization=log.organization, code=code).first() if code else None
        fields = dict(site=log.vehicle.office, indicator=indicator, period_start=log.date, period_end=log.date, value=log.litres, unit="L",
                      cost=log.cost, evidence=log.evidence, notes=f"Fleet fuel log, vehicle {log.vehicle.registration}")
        if indicator and log.reading_id is None:
            log.reading = Reading.objects.create(organization=log.organization, created_by=log.created_by, quality="measured", status="confirmed",
                                                 source="manual", **fields)
        elif indicator and log.reading_id:
            # Keep the linked reading in step with the log. An edit invalidates any earlier verification.
            r = log.reading
            changed = any(getattr(r, k) != v for k, v in fields.items())
            for k, v in fields.items():
                setattr(r, k, v)
            if changed and r.status == "verified":
                r.status, r.verified_by = "confirmed", None
            r.save()
        log.save()
        return log


class VehicleViewSet(OrgScopedViewSet):
    queryset = Vehicle.objects.all()
    serializer_class = VehicleSerializer
    site_field = "office"
    capabilities = {"read": "fleet.log", "write": "fleet.manage"}


class RouteViewSet(OrgScopedViewSet):
    queryset = Route.objects.all()
    serializer_class = RouteSerializer
    site_field = "office"
    capabilities = {"read": "fleet.view", "write": "fleet.manage"}


class FuelLogViewSet(OrgScopedViewSet):
    queryset = FuelLog.objects.all()
    serializer_class = FuelLogSerializer
    site_field = "vehicle__office"
    capabilities = {"read": "fleet.log", "write": "fleet.log"}

    def get_queryset(self):
        qs = super().get_queryset().select_related("vehicle")
        if self.request.query_params.get("vehicle"):
            qs = qs.filter(vehicle=self.request.query_params["vehicle"])
        return qs

    def perform_create(self, serializer):
        self.check_site_in_scope(serializer.validated_data["vehicle"].office)
        obj = serializer.save(organization=self.org, created_by=self.request.user)
        record(self.request, "fuel_log.create", obj, {"flags": obj.flags})

    def _check_owner(self, log):
        if log.created_by_id != self.request.user.id and not has_capability(self.membership, "fleet.manage"):
            raise exceptions.PermissionDenied("Only the person who logged it or a fleet manager can change this fuel log.")

    def perform_update(self, serializer):
        self._check_owner(serializer.instance)
        vehicle = serializer.validated_data.get("vehicle", serializer.instance.vehicle)
        self.check_site_in_scope(vehicle.office)
        super().perform_update(serializer)

    @transaction.atomic
    def perform_destroy(self, instance):
        self._check_owner(instance)
        reading = instance.reading
        record(self.request, "fuel_log.delete", instance, {"litres": str(instance.litres), "reading": reading.pk if reading else None})
        instance.delete()
        if reading is not None:
            reading.delete()  # Otherwise the litres would stay in the emissions inventory.


@api_view(["GET"])
def summary(request):
    m = require(request, "fleet.view")
    org = m.organization
    since = timezone.localdate() - timedelta(days=365)
    vehicles = Vehicle.objects.filter(organization=org)
    routes = Route.objects.filter(organization=org)
    if m.scope_site:
        vehicles = vehicles.filter(office__path__startswith=m.scope_site.path)
        routes = routes.filter(office__path__startswith=m.scope_site.path)
    factors = {f.activity: float(f.factor) for f in EmissionFactor.objects.filter(organization=org)}
    rows = []
    for v in vehicles.select_related("office").order_by("registration", "id"):
        logs = FuelLog.objects.filter(vehicle=v, date__gte=since)
        litres = float(logs.aggregate(s=Sum("litres"))["s"] or 0)
        km = sum(f.km_since_last or 0 for f in logs)
        cost = float(logs.aggregate(s=Sum("cost"))["s"] or 0)
        rows.append({"id": v.id, "registration": v.registration, "kind": v.kind, "fuel": v.fuel, "office": v.office.name, "status": v.status,
                     "litres": litres, "km": km, "km_per_litre": round(km / litres, 2) if litres and km else None, "cost": cost,
                     "cost_per_km": round(cost / km, 2) if km else None, "kg_co2": round(litres * factors.get(v.fuel, 0), 1),
                     "flags": sum(len(f.flags) for f in logs)})
    route_rows = RouteSerializer(routes.select_related("office").order_by("office__path", "name"), many=True, context={"organization": org}).data
    return Response({"vehicles": rows, "routes": route_rows,
                     "totals": {"litres": sum(r["litres"] for r in rows), "km": sum(r["km"] for r in rows), "kg_co2": round(sum(r["kg_co2"] for r in rows), 1),
                                "essential_rural_routes": sum(1 for r in routes if r.rural and r.essential)},
                     "note": "Essential and rural routes are protected: savings come from idling, empty runs and maintenance, not from cutting trips people depend on."})
