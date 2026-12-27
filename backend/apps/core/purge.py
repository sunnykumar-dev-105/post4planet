"""Organization deletion: removes every tenant record, respecting PROTECT foreign keys, then the organization.

Stored files (evidence originals, thumbnails, generated reports) are deleted from storage once the database
transaction commits, so a reset or account deletion never leaves orphaned personal documents on disk.
"""
from django.apps import apps
from django.db import models as dj
from django.db import transaction
from django.db.models.deletion import ProtectedError, RestrictedError


@transaction.atomic
def purge_organization(org):
    models = [m for m in apps.get_models() if any(f.name == "organization" and f.is_relation for f in m._meta.fields) and m._meta.label != "accounts.Membership"]
    files = []
    for model in models:
        fields = [f.name for f in model._meta.fields if isinstance(f, dj.FileField)]
        for row in model.objects.filter(organization=org).only("pk", *fields):
            for name in fields:
                f = getattr(row, name)
                if f and f.name:
                    files.append((f.storage, f.name))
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

    def remove_files():
        for storage, name in files:
            try:
                storage.delete(name)
            except OSError:
                pass

    transaction.on_commit(remove_files)
    return len(files)
