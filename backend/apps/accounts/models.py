import hashlib
import secrets
from datetime import timedelta

from django.contrib.auth.models import AbstractBaseUser, BaseUserManager, PermissionsMixin
from django.db import models
from django.utils import timezone
from django.utils.text import slugify


class UserManager(BaseUserManager):
    def create_user(self, email, password=None, **extra):
        if not email:
            raise ValueError("Email is required")
        user = self.model(email=self.normalize_email(email).lower(), **extra)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, email, password, **extra):
        return self.create_user(email, password, is_staff=True, is_superuser=True, **extra)


class User(AbstractBaseUser, PermissionsMixin):
    email = models.EmailField(unique=True)
    display_name = models.CharField(max_length=120)
    preferred_language = models.CharField(max_length=8, default="en", choices=[("en", "English"), ("hi", "हिन्दी")])
    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(default=False)
    date_joined = models.DateTimeField(default=timezone.now)
    # Directory visibility is opt-in.
    directory_visible = models.BooleanField(default=False)

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["display_name"]
    objects = UserManager()

    def __str__(self):
        return self.display_name or self.email


class Organization(models.Model):
    KINDS = [("postal_network", "Postal network"), ("circle", "Postal circle"), ("division", "Postal division"), ("other", "Other service network")]
    name = models.CharField(max_length=200)
    slug = models.SlugField(unique=True, max_length=80)
    kind = models.CharField(max_length=20, choices=KINDS, default="postal_network")
    state = models.CharField(max_length=80, blank=True)
    currency = models.CharField(max_length=3, default="INR")
    financial_year_start_month = models.PositiveSmallIntegerField(default=4)
    is_demo = models.BooleanField(default=False, help_text="Public sample workspace with fictional data.")
    settings = models.JSONField(default=dict, blank=True)
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(default=timezone.now)

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        if not self.slug:
            base = slugify(self.name)[:60] or "org"
            slug, n = base, 1
            while Organization.objects.filter(slug=slug).exclude(pk=self.pk).exists():
                n += 1
                slug = f"{base}-{n}"
            self.slug = slug
        super().save(*args, **kwargs)


class Membership(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="memberships")
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="memberships")
    roles = models.JSONField(default=list)
    title = models.CharField(max_length=120, blank=True)
    department = models.ForeignKey("core.Site", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    # Jurisdiction: when set, site-linked records outside this subtree are invisible.
    scope_site = models.ForeignKey("core.Site", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    backup = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    active = models.BooleanField(default=True)
    joined_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = [("user", "organization")]

    @classmethod
    def with_role(cls, organization, role, exclude_user=None):
        """Active members holding `role`. Filtered in Python so it works on SQLite and PostgreSQL alike."""
        qs = cls.objects.select_related("user").filter(organization=organization, active=True, user__is_active=True)
        if exclude_user is not None:
            qs = qs.exclude(user=exclude_user)
        return [m for m in qs if role in (m.roles or [])]

    def has_role(self, *roles):
        return bool(set(roles) & set(self.roles or []))


def _hash(raw):
    return hashlib.sha256(raw.encode()).hexdigest()


class Invitation(models.Model):
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="invitations")
    email = models.EmailField()
    roles = models.JSONField(default=list)
    scope_site = models.ForeignKey("core.Site", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    token_hash = models.CharField(max_length=64, unique=True)
    invited_by = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, related_name="+")
    expires_at = models.DateTimeField()
    accepted_at = models.DateTimeField(null=True, blank=True)
    revoked = models.BooleanField(default=False)
    created_at = models.DateTimeField(default=timezone.now)

    @classmethod
    def issue(cls, **kwargs):
        raw = secrets.token_urlsafe(24)
        inv = cls.objects.create(token_hash=_hash(raw), expires_at=timezone.now() + timedelta(days=7), **kwargs)
        return inv, raw

    @classmethod
    def find(cls, raw):
        return cls.objects.filter(token_hash=_hash(raw), revoked=False, accepted_at__isnull=True, expires_at__gt=timezone.now()).first()


class ApiToken(models.Model):
    """Bearer tokens for the Flutter app. Only a hash is stored; tokens expire and can be revoked."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="api_tokens")
    key_hash = models.CharField(max_length=64, unique=True)
    label = models.CharField(max_length=80, default="mobile")
    created_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField()
    last_used_at = models.DateTimeField(null=True, blank=True)

    @classmethod
    def issue(cls, user, label="mobile", days=30):
        raw = secrets.token_urlsafe(32)
        cls.objects.create(user=user, key_hash=_hash(raw), label=label, expires_at=timezone.now() + timedelta(days=days))
        return raw

    @classmethod
    def authenticate(cls, raw):
        tok = cls.objects.select_related("user").filter(key_hash=_hash(raw), expires_at__gt=timezone.now()).first()
        if tok and tok.user.is_active:
            cls.objects.filter(pk=tok.pk).update(last_used_at=timezone.now())
            return tok
        return None
