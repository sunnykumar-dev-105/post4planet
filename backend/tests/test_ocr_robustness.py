"""OCR robustness on diverse SYNTHETIC documents (generated here; no real bills).

These tests check behaviour, not accuracy: degraded images must produce quality warnings or uncertain
fields, inconsistent values must be flagged, missing fields must fall back to manual entry, and nothing
becomes a reading until a person confirms it. They are not a measure of real-world OCR accuracy.
"""
import io

from django.core.files.uploadedfile import SimpleUploadedFile

from apps.operations.models import Reading

from .conftest import ELECTRICITY_BILL

FUEL = ["SAMPLE FUEL STATION - FICTIONAL", "Date: 12-05-2026", "Product: DIESEL", "Qty: 40.00 L", "Rate: 92.50", "Amount: 3700.00"]


def render(lines, size=(1000, 560), ink=(25, 25, 25), paper=(255, 255, 255), blur=0, rotate=0, noise=0):
    from PIL import Image, ImageDraw, ImageFilter, ImageFont

    img = Image.new("RGB", size, paper)
    d = ImageDraw.Draw(img)
    font = None
    for name in ("arial.ttf", "DejaVuSans.ttf"):
        try:
            font = ImageFont.truetype(name, 30)
            break
        except OSError:
            continue
    font = font or ImageFont.load_default(size=30)
    for i, t in enumerate(lines):
        d.text((40, 36 + i * 72), t, fill=ink, font=font)
    if noise:
        import random
        rng = random.Random(7)
        px = img.load()
        for _ in range(noise):
            x, y = rng.randrange(size[0]), rng.randrange(size[1])
            px[x, y] = (0, 0, 0)
    if blur:
        img = img.filter(ImageFilter.GaussianBlur(blur))
    if rotate:
        img = img.rotate(rotate, expand=True, fillcolor=paper)
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def upload(actor, content, kind="electricity_bill", name="synthetic.png"):
    r = actor.post("/api/evidence/", {"file": SimpleUploadedFile(name, content, content_type="image/png"), "kind": kind}, fmt="multipart")
    assert r.status_code == 201, r.content
    return r.json()


def fields(ev):
    return {f["key"]: f for f in ev["fields_extracted"]}


def test_nothing_becomes_a_reading_without_human_confirmation(campus):
    so = campus["sustainability_officer"]
    ev = upload(so, render(ELECTRICITY_BILL))
    assert ev["status"] == "extracted"
    assert not Reading.objects.filter(evidence_id=ev["id"]).exists()


def test_low_contrast_is_warned_and_flagged_or_still_read(campus):
    so = campus["sustainability_officer"]
    ev = upload(so, render(ELECTRICITY_BILL, ink=(222, 222, 222)))
    assert any("contrast" in w.lower() for w in ev["quality"]["warnings"]), ev["quality"]
    f = fields(ev)
    units = f.get("units", {})
    # Either the value is right, or it is marked uncertain for the person confirming: never silently wrong.
    assert units.get("value") == "4210" or units.get("uncertain", True)


def test_heavy_blur_is_warned_and_does_not_produce_confident_wrong_values(campus):
    so = campus["sustainability_officer"]
    ev = upload(so, render(ELECTRICITY_BILL, blur=5))
    assert any("blur" in w.lower() for w in ev["quality"]["warnings"]), ev["quality"]
    expected = {"units": "4210", "amount": "37469.00", "consumer_number": "7740012345"}
    for key, f in fields(ev).items():
        if key in expected and f["value"] and f["value"] != expected[key]:
            assert f["uncertain"], (key, f)


def test_rotated_scan_can_be_reread_after_user_rotation(campus):
    so = campus["sustainability_officer"]
    ev = upload(so, render(ELECTRICITY_BILL, rotate=90))
    again = so.post(f"/api/evidence/{ev['id']}/reextract/", {"rotate": 90})
    assert again.status_code == 200, again.content
    assert fields(again.json())["units"]["value"] == "4210"
    assert so.post(f"/api/evidence/{ev['id']}/reextract/", {"rotate": "sideways"}).status_code == 400
    assert so.post(f"/api/evidence/{ev['id']}/reextract/", {"crop": [0.5, 0.5, 0.2, 0.9]}).status_code == 400


def test_inconsistent_values_are_flagged_not_fixed(campus):
    so = campus["sustainability_officer"]
    bad = ["SAMPLE POWER UTILITY - FICTIONAL", "Consumer No: 7740012345", "Billing Period: 01-04-2026 to 30-04-2026",
           "Previous Reading: 41250", "Current Reading: 45460", "Units Consumed: 9,999 kWh", "Amount Payable: Rs 120.00"]
    f = fields(upload(so, render(bad)))
    assert f["units"]["value"] == "9999"  # read as printed, not "corrected" by the software
    assert any("differ" in m for m in f["units"]["messages"]) and f["units"]["uncertain"]
    assert any("rate" in m.lower() for m in f["amount"]["messages"]) and f["amount"]["uncertain"]


def test_future_or_reversed_periods_are_flagged(campus):
    so = campus["sustainability_officer"]
    lines = list(ELECTRICITY_BILL)
    lines[2] = "Billing Period: 30-04-2026 to 01-04-2026"
    f = fields(upload(so, render(lines)))
    assert any("before its start" in m for m in f["period"]["messages"]) and f["period"]["uncertain"]


def test_missing_fields_fall_back_to_manual_entry(campus):
    so = campus["sustainability_officer"]
    partial = [line for line in ELECTRICITY_BILL if not line.startswith("Amount")]
    ev = upload(so, render(partial))
    f = fields(ev)
    assert "amount" in f and not f["amount"]["value"] and f["amount"]["uncertain"]
    r = so.post(f"/api/evidence/{ev['id']}/confirm/", {"fields": {"amount": "37469.00"}, "site": campus["root"].id})
    assert r.status_code == 200, r.content
    amount = fields(r.json())["amount"]
    assert amount["value"] == "37469.00" and amount["corrected"]


def test_fuel_receipt_arithmetic_mismatch_is_flagged(campus):
    so = campus["sustainability_officer"]
    good = fields(upload(so, render(FUEL), kind="fuel_receipt"))
    assert good["volume"]["value"] == "40.00" and not good["amount"]["messages"]
    wrong = list(FUEL)
    wrong[-1] = "Amount: 5200.00"
    f = fields(upload(so, render(wrong), kind="fuel_receipt", name="other.png"))
    assert any("does not match" in m for m in f["amount"]["messages"]) and f["amount"]["uncertain"]


def test_speckle_noise_does_not_break_extraction(campus):
    so = campus["sustainability_officer"]
    ev = upload(so, render(ELECTRICITY_BILL, noise=6000))
    assert ev["status"] in ("extracted", "extraction_failed")
    f = fields(ev)
    assert f["units"]["value"] in ("4210", "") or f["units"]["uncertain"]
