"""Organization deletion: removes every tenant record, respecting PROTECT foreign keys, then the organization."""
from django.apps import apps
from django.db import transaction
from django.db.models.deletion import ProtectedError, RestrictedError


@transaction.atomic
def purge_organization(org):
    models = [m for m in apps.get_models() if any(f.name == "organization" and f.is_relation for f in m._meta.fields) and m._meta.label != "accounts.Membership"]
    remaining = models
    for _ in range(len(models) + 2):
        blocked = []
        for model in remaining:
            try:
                with transaction.atomic():
                    model.objects.filter(organization=org).delete()
            except (ProtectedError, RestrictedError):
                blocked.append(model)
        if not blocked:
            break
        remaining = blocked
    else:
        raise RuntimeError(f"Could not delete records for {org}: {[m.__name__ for m in remaining]}")
    org.memberships.all().delete()
    org.delete()
