import io

import pytest
from django.core.cache import cache
from rest_framework.test import APIClient

from apps.accounts.models import Membership, Organization, User
from apps.core.models import Site

PASSWORD = "correct-horse-battery-9"
# Test aliases -> Post4Planet roles. Aliases keep the shared core tests readable.
ALIASES = {"director": "central_admin", "facility_manager": "divisional_officer", "teacher": "maintenance", "student": "field_staff", "staff": "office_manager"}


@pytest.fixture(autouse=True)
def _clear_throttles():
    cache.clear()


@pytest.fixture(autouse=True)
def _private_media(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path / "evidence"


class Actor:
    def __init__(self, user, org):
        self.user, self.org = user, org
        self.client = APIClient()
        self.client.force_authenticate(user)
        self.client.credentials(HTTP_X_ORGANIZATION=org.slug)

    def get(self, url, **kw):
        return self.client.get(url, **kw)

    def post(self, url, data=None, fmt="json"):
        return self.client.post(url, data or {}, format=fmt)

    def patch(self, url, data):
        return self.client.patch(url, data, format="json")

    def delete(self, url):
        return self.client.delete(url)


@pytest.fixture
def institution(db):
    """Create an institution through the real onboarding endpoint, then add members for each role."""

    def make(name="Test College", roles=()):
        c = APIClient()
        email = f"admin@{name.lower().replace(' ', '')}.test"
        r = c.post("/api/auth/register/", {"email": email, "password": PASSWORD, "display_name": f"{name} Admin",
                                           "organization": {"name": name, "kind": "postal_network"}}, format="json")
        assert r.status_code == 201, r.content
        org = Organization.objects.get(slug=r.json()["memberships"][0]["organization"]["slug"])
        people = {"admin": Actor(User.objects.get(email=email), org)}
        for alias in roles:
            role = ALIASES.get(alias, alias)
            u = User.objects.create_user(f"{alias}@{org.slug}.test", PASSWORD, display_name=f"{alias.title()} of {name}")
            Membership.objects.create(user=u, organization=org, roles=[role])
            people[alias] = Actor(u, org)
        people["org"] = org
        people["root"] = Site.objects.get(organization=org, code="HQ")
        return people

    return make


@pytest.fixture
def campus(institution):
    return institution("Alpha Postal", roles=["director", "sustainability_officer", "facility_manager", "finance", "teacher", "student", "auditor", "maintenance", "staff"])


def bill_png(lines, size=(1000, 560), blur=0):
    from PIL import Image, ImageDraw, ImageFilter, ImageFont

    img = Image.new("RGB", size, "white")
    d = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("arial.ttf", 30)
    except OSError:
        try:
            font = ImageFont.truetype("DejaVuSans.ttf", 30)
        except OSError:
            font = ImageFont.load_default(size=30)
    for i, t in enumerate(lines):
        d.text((40, 36 + i * 72), t, fill=(25, 25, 25), font=font)
    if blur:
        img = img.filter(ImageFilter.GaussianBlur(blur))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    buf.seek(0)
    return buf.getvalue()


ELECTRICITY_BILL = ["SAMPLE POWER UTILITY - FICTIONAL", "Consumer No: 7740012345", "Billing Period: 01-04-2026 to 30-04-2026",
                    "Previous Reading: 41250", "Current Reading: 45460", "Units Consumed: 4,210 kWh", "Amount Payable: Rs 37,469.00"]
