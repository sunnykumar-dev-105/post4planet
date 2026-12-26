import datetime
import decimal
import hashlib

from django.conf import settings

from .models import AuditEvent, Notification, Revision


def _jsonable(value):
    if isinstance(value, (datetime.date, datetime.datetime)):
        return value.isoformat()
    if isinstance(value, decimal.Decimal):
        return str(value)
    if hasattr(value, "pk"):
        return value.pk
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    if isinstance(value, dict):
        return {k: _jsonable(v) for k, v in value.items()}
    if hasattr(value, "all") and callable(value.all):
        return [o.pk for o in value.all()]
    return value


def _ip_hash(request):
    ip = request.META.get("REMOTE_ADDR", "") if request else ""
    # Store a keyed hash, not the raw address (privacy-conscious logging).
    return hashlib.sha256(f"{settings.SECRET_KEY[:16]}{ip}".encode()).hexdigest()[:32] if ip else ""


def record(request, action, obj=None, data=None, organization=None, summary=""):
    org = organization or getattr(obj, "organization", None)
    if org is None and request is not None and hasattr(request, "_membership"):
        org = request._membership.organization
    actor = request.user if request is not None and request.user.is_authenticated else None
    return AuditEvent.objects.create(
        organization=org,
        actor=actor,
        action=action,
        object_type=obj._meta.model_name if obj is not None else "",
        object_id=str(obj.pk) if obj is not None else "",
        summary=summary or (str(obj)[:300] if obj is not None else ""),
        data=_jsonable(data or {}),
        ip_hash=_ip_hash(request),
    )


def save_revision(request, obj, before, after, reason=""):
    changes = {k: {"from": _jsonable(before[k]), "to": _jsonable(after[k])} for k in before if before[k] != after[k]}
    if not changes:
        return None
    return Revision.objects.create(
        organization=obj.organization,
        object_type=obj._meta.model_name,
        object_id=str(obj.pk),
        version=getattr(obj, "version", 1),
        changes=changes,
        reason=reason[:300],
        actor=request.user if request and request.user.is_authenticated else None,
    )


def notify(organization, recipients, kind, title, body="", link=""):
    seen = set()
    created = []
    for user in recipients:
        if user is None or user.pk in seen:
            continue
        seen.add(user.pk)
        created.append(Notification(organization=organization, recipient=user, kind=kind, title=title[:200], body=body, link=link))
    Notification.objects.bulk_create(created)
    return created
