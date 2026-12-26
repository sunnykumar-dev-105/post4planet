"""Acceptance 5-9 and 22: evidence capture, real OCR, failure fallback, duplicates, review segregation, revisions."""
from django.core.files.uploadedfile import SimpleUploadedFile

from apps.core.models import Site
from apps.operations.models import Reading

from .conftest import ELECTRICITY_BILL, bill_png


def upload(actor, content, name="bill.png", kind="electricity_bill", **extra):
    return actor.post("/api/evidence/", {"file": SimpleUploadedFile(name, content, content_type="image/png"), "kind": kind, **extra}, fmt="multipart")


def test_real_ocr_extracts_bill_fields(campus):
    so = campus["sustainability_officer"]
    r = upload(so, bill_png(ELECTRICITY_BILL), site=campus["root"].id)
    assert r.status_code == 201, r.content
    ev = r.json()
    assert ev["status"] == "extracted" and ev["ocr_engine"] == "rapidocr-onnx"
    fields = {f["key"]: f for f in ev["fields_extracted"]}
    assert fields["units"]["value"] == "4210"
    assert fields["amount"]["value"] == "37469.00"
    assert fields["period"]["value"] == "2026-04-01/2026-04-30"
    assert fields["consumer_number"]["value"] == "7740012345"
    assert ev["quality"]["width"] == 1000
    assert len(ev["sha256"]) == 64


def test_confirm_with_correction_creates_reading_and_keeps_original(campus):
    so = campus["sustainability_officer"]
    ev = upload(so, bill_png(ELECTRICITY_BILL)).json()
    fields = {f["key"]: f["value"] for f in ev["fields_extracted"]}
    fields["units"] = "4200"  # Human correction
    r = so.post(f"/api/evidence/{ev['id']}/confirm/", {"fields": fields, "site": campus["root"].id})
    assert r.status_code == 200, r.content
    body = r.json()
    assert body["status"] == "confirmed"
    units = next(f for f in body["fields_extracted"] if f["key"] == "units")
    assert units["corrected"] and units["original_value"] == "4210" and units["value"] == "4200"
    reading = Reading.objects.get(evidence_id=ev["id"])
    assert reading.value == 4200 and reading.status == "confirmed" and reading.quality == "measured"
    # Readings disagree with billed units now, so validation flags it for the reviewer.
    assert body["readings"][0]["status"] == "confirmed"
    hist = so.get(f"/api/evidence/{ev['id']}/history/").json()
    assert hist and "units" in hist[-1]["changes"]["corrected_fields"]


def test_ocr_failure_falls_back_to_manual_entry(campus):
    so = campus["sustainability_officer"]
    blank = bill_png([" "], size=(800, 600))
    ev = upload(so, blank).json()
    assert ev["status"] == "extraction_failed"
    assert ev["ocr_error"]
    assert {f["key"] for f in ev["fields_extracted"]} >= {"units", "period", "amount"}
    r = so.post(f"/api/evidence/{ev['id']}/confirm/", {"fields": {"units": "900", "period": "2026-05-01/2026-05-31", "amount": "8000"}, "site": campus["root"].id})
    assert r.status_code == 200
    assert Reading.objects.get(evidence_id=ev["id"]).source == "manual"


def test_exact_duplicate_detected_and_not_reprocessed(campus):
    so = campus["sustainability_officer"]
    content = bill_png(ELECTRICITY_BILL)
    first = upload(so, content).json()
    second = upload(campus["facility_manager"], content, name="again.png").json()
    assert second["status"] == "duplicate" and second["duplicate_of"] == first["id"]
    assert second["fields_extracted"] == []
    assert "Exact copy" in second["flags"][0]


def test_similar_image_flagged(campus):
    so = campus["sustainability_officer"]
    upload(so, bill_png(ELECTRICITY_BILL)).json()
    near = upload(so, bill_png(ELECTRICITY_BILL, blur=0.6), name="near.png").json()
    assert near["status"] != "duplicate"
    assert near["similar"], "a near-identical photo should be flagged as similar"


def test_review_requires_different_person_and_verified_propagates(campus):
    so, auditor = campus["sustainability_officer"], campus["auditor"]
    ev = upload(so, bill_png(ELECTRICITY_BILL)).json()
    fields = {f["key"]: f["value"] for f in ev["fields_extracted"]}
    so.post(f"/api/evidence/{ev['id']}/confirm/", {"fields": fields, "site": campus["root"].id})
    # The submitter holds evidence.verify but still cannot verify their own submission.
    assert so.post(f"/api/evidence/{ev['id']}/review/", {"decision": "verify"}).status_code == 403
    # Students lack the capability entirely.
    assert campus["student"].post(f"/api/evidence/{ev['id']}/review/", {"decision": "verify"}).status_code in (403, 404)
    r = auditor.post(f"/api/evidence/{ev['id']}/review/", {"decision": "verify", "note": "matches"})
    assert r.status_code == 200 and r.json()["status"] == "verified"
    assert Reading.objects.get(evidence_id=ev["id"]).status == "verified"
    assert r.json()["completeness"]["score"] == 100


def test_reject_requires_note(campus):
    so, auditor = campus["sustainability_officer"], campus["auditor"]
    ev = upload(so, bill_png(ELECTRICITY_BILL)).json()
    assert auditor.post(f"/api/evidence/{ev['id']}/review/", {"decision": "reject"}).status_code == 400
    assert auditor.post(f"/api/evidence/{ev['id']}/review/", {"decision": "reject", "note": "Wrong campus"}).json()["status"] == "rejected"


def test_upload_validation_errors(campus):
    so = campus["sustainability_officer"]
    r = so.post("/api/evidence/", {"file": SimpleUploadedFile("x.exe", b"MZ\x90\x00", content_type="application/octet-stream")}, fmt="multipart")
    assert r.status_code == 400 and "not accepted" in str(r.json())
    r = so.post("/api/evidence/", {"file": SimpleUploadedFile("fake.png", b"%PDF-1.4 not png", content_type="image/png")}, fmt="multipart")
    assert r.status_code == 400 and "does not match" in str(r.json())
    r = so.post("/api/evidence/", {"file": SimpleUploadedFile("broken.pdf", b"%PDF-1.4\nnot really", content_type="application/pdf")}, fmt="multipart")
    assert r.status_code == 400


def test_students_see_only_own_evidence_and_download_is_authorised(campus, institution):
    s, fm = campus["student"], campus["facility_manager"]
    mine = upload(s, bill_png(["My photo of a leaking tap"]), kind="issue_photo").json()
    theirs = upload(fm, bill_png(["Facility record"]), kind="document").json()
    ids = [e["id"] for e in s.get("/api/evidence/").json()["results"]]
    assert mine["id"] in ids and theirs["id"] not in ids
    assert s.get(f"/api/evidence/{theirs['id']}/download/").status_code == 404
    resp = s.get(f"/api/evidence/{mine['id']}/download/")
    assert resp.status_code == 200 and resp["Cache-Control"] == "private, no-store"
    other = institution("Other College", roles=["auditor"])
    assert other["auditor"].get(f"/api/evidence/{mine['id']}/download/").status_code == 404


def test_offline_upload_retry_is_idempotent(campus):
    so = campus["sustainability_officer"]
    cu = "7a0f7c6e-1111-4b8e-9a5e-123456789abc"
    a = upload(so, bill_png(ELECTRICITY_BILL), client_uuid=cu)
    b = upload(so, bill_png(ELECTRICITY_BILL), client_uuid=cu)
    assert a.status_code == 201 and b.status_code == 200 and b.json()["replayed"]
    assert a.json()["id"] == b.json()["id"]


def test_pdf_text_extraction(campus):
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas
    import io

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    for i, line in enumerate(ELECTRICITY_BILL):
        c.drawString(60, 780 - i * 24, line)
    c.save()
    so = campus["sustainability_officer"]
    r = so.post("/api/evidence/", {"file": SimpleUploadedFile("bill.pdf", buf.getvalue(), content_type="application/pdf"), "kind": "electricity_bill"}, fmt="multipart")
    ev = r.json()
    assert ev["ocr_engine"] == "pdf-text"
    assert {f["key"]: f["value"] for f in ev["fields_extracted"]}["units"] == "4210"


def test_soft_delete_and_retention_purge(campus, settings):
    from datetime import timedelta

    from django.utils import timezone

    from apps.evidence.models import EvidenceFile
    from apps.evidence.views import purge_expired

    so, admin = campus["sustainability_officer"], campus["admin"]
    ev = upload(so, bill_png(["delete me"]), kind="document").json()
    assert so.delete(f"/api/evidence/{ev['id']}/").status_code == 403
    assert admin.delete(f"/api/evidence/{ev['id']}/").status_code == 204
    assert so.get(f"/api/evidence/{ev['id']}/").status_code == 404
    assert purge_expired() == 0
    assert purge_expired(now=timezone.now() + timedelta(days=settings.EVIDENCE_RETENTION_DAYS + 1)) == 1
    assert not EvidenceFile.objects.filter(pk=ev["id"]).exists()


def test_site_link_must_be_same_org(campus, institution):
    other = institution("Elsewhere College")
    foreign = Site.objects.create(organization=other["org"], parent=other["root"], kind="head_office", name="F", code="F1")
    r = upload(campus["sustainability_officer"], bill_png(["x"]), kind="document", site=foreign.id)
    assert r.status_code == 400


def test_scoped_user_sees_own_unassigned_upload(campus):
    from apps.accounts.models import Membership

    fm = campus["facility_manager"]
    m = Membership.objects.get(user=fm.user)
    m.scope_site = Site.objects.create(organization=campus["org"], parent=campus["root"], kind="head_office", name="Scope", code="SCOPE")
    m.save()
    ev = upload(fm, bill_png(["scoped upload"]), kind="document").json()
    assert fm.get(f"/api/evidence/{ev['id']}/").status_code == 200
    other = upload(campus["sustainability_officer"], bill_png(["someone else"]), kind="document").json()
    assert fm.get(f"/api/evidence/{other['id']}/").status_code == 404
