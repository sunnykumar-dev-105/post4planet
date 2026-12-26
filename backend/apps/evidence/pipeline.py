"""Evidence processing: validate -> fingerprint -> quality check -> OCR -> extract -> normalise -> validate.

Nothing here marks evidence as verified. Extracted values are suggestions until a person confirms them
and a different authorised reviewer verifies them.
"""
from __future__ import annotations

import hashlib
import io
import logging
import re
import threading
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal, InvalidOperation

from django.conf import settings

log = logging.getLogger(__name__)

ALLOWED = {
    "jpg": "image", "jpeg": "image", "png": "image", "webp": "image",
    "pdf": "pdf", "csv": "csv", "xlsx": "xlsx",
}
MAGIC = {
    "image": [b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n", b"RIFF"],
    "pdf": [b"%PDF-"],
    "xlsx": [b"PK\x03\x04"],
}


class UploadRejected(ValueError):
    pass


def detect_type(name: str, head: bytes) -> str:
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    family = ALLOWED.get(ext)
    if family is None:
        raise UploadRejected(f"File type .{ext or '?'} is not accepted. Use JPG, PNG, WebP, PDF, CSV or XLSX.")
    if family == "csv":
        try:
            head.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise UploadRejected("CSV files must be UTF-8 text.") from exc
        if b"\x00" in head:
            raise UploadRejected("This CSV file contains binary content.")
        return family
    if not any(head.startswith(m) for m in MAGIC[family]):
        raise UploadRejected("The file content does not match its extension.")
    if family == "image" and head.startswith(b"RIFF") and head[8:12] != b"WEBP":
        raise UploadRejected("The file content does not match its extension.")
    return family


def validate_upload(uploaded) -> tuple[str, str]:
    """Return (family, sha256). Raises UploadRejected with a user-facing message."""
    if uploaded.size == 0:
        raise UploadRejected("The file is empty.")
    if uploaded.size > settings.EVIDENCE_MAX_BYTES:
        raise UploadRejected(f"The file is larger than {settings.EVIDENCE_MAX_BYTES // (1024 * 1024)} MB.")
    uploaded.seek(0)
    head = uploaded.read(4096)
    family = detect_type(uploaded.name, head)
    uploaded.seek(0)
    digest = hashlib.sha256()
    for chunk in uploaded.chunks():
        digest.update(chunk)
    uploaded.seek(0)
    if family == "image":
        from PIL import Image

        try:
            with Image.open(uploaded) as img:
                img.verify()
        except Exception as exc:  # noqa: BLE001 - any decoder failure means an unusable image
            raise UploadRejected("The image could not be read. It may be corrupted.") from exc
        finally:
            uploaded.seek(0)
    if family == "pdf":
        from pypdf import PdfReader

        try:
            reader = PdfReader(uploaded)
            if reader.is_encrypted:
                raise UploadRejected("Password-protected PDFs cannot be processed. Upload an unprotected copy.")
            if len(reader.pages) > 50:
                raise UploadRejected("PDFs are limited to 50 pages.")
        except UploadRejected:
            raise
        except Exception as exc:  # noqa: BLE001
            raise UploadRejected("The PDF could not be read. It may be corrupted.") from exc
        finally:
            uploaded.seek(0)
    return family, digest.hexdigest()


# ---------------------------------------------------------------- image quality


def image_quality(pil_image) -> dict:
    import numpy as np

    img = pil_image.convert("L")
    w, h = img.size
    scale = 1000 / max(w, h) if max(w, h) > 1000 else 1
    if scale < 1:
        img = img.resize((int(w * scale), int(h * scale)))
    arr = np.asarray(img, dtype="float32")
    lap = arr[1:-1, 1:-1] * -4 + arr[:-2, 1:-1] + arr[2:, 1:-1] + arr[1:-1, :-2] + arr[1:-1, 2:]
    sharpness = float(lap.var())
    brightness = float(arr.mean())
    contrast = float(arr.std())
    warnings = []
    if min(w, h) < 480:
        warnings.append("Low resolution: move closer or use a higher camera setting.")
    if sharpness < 60:
        warnings.append("The image looks blurred. Hold steady and retake if text is unclear.")
    if brightness < 60:
        warnings.append("The image is dark. Add light or avoid shadows.")
    if brightness > 235:
        warnings.append("The image is over-exposed. Avoid glare on the document.")
    if contrast < 25:
        warnings.append("Low contrast: text may be hard to read.")
    return {"width": w, "height": h, "sharpness": round(sharpness, 1), "brightness": round(brightness, 1),
            "contrast": round(contrast, 1), "ok": not warnings, "warnings": warnings}


def perceptual_hash(pil_image) -> str:
    import imagehash

    return str(imagehash.phash(pil_image.convert("RGB")))


def hamming(a: str, b: str) -> int:
    return bin(int(a, 16) ^ int(b, 16)).count("1")


def preprocess(pil_image, crop=None, rotate=0):
    """Optional user-directed crop (fractions 0-1) and rotation before OCR. The original stays untouched."""
    from PIL import ImageOps

    img = ImageOps.exif_transpose(pil_image).convert("RGB")
    if rotate:
        img = img.rotate(-int(rotate), expand=True)
    if crop:
        w, h = img.size
        x0, y0, x1, y1 = (max(0.0, min(1.0, float(v))) for v in crop)
        if x1 > x0 and y1 > y0:
            img = img.crop((int(x0 * w), int(y0 * h), int(x1 * w), int(y1 * h)))
    return img


# ---------------------------------------------------------------- OCR


@dataclass
class Line:
    text: str
    score: float
    box: list = field(default_factory=list)


_engine = None
_engine_lock = threading.Lock()


def ocr_engine():
    global _engine
    with _engine_lock:
        if _engine is None:
            from rapidocr import RapidOCR

            _engine = RapidOCR()
        return _engine


def _group_rows(raw):
    """RapidOCR returns text boxes; group boxes on the same visual row so labels and values join."""
    items = []
    for text, score, box in raw:
        ys = [p[1] for p in box]
        xs = [p[0] for p in box]
        items.append({"text": text, "score": float(score), "y": sum(ys) / 4, "h": max(ys) - min(ys), "x": min(xs), "box": box})
    items.sort(key=lambda i: (i["y"], i["x"]))
    rows = []
    for item in items:
        if rows and abs(rows[-1][0]["y"] - item["y"]) < max(8, 0.5 * item["h"]):
            rows[-1].append(item)
        else:
            rows.append([item])
    lines = []
    for row in rows:
        row.sort(key=lambda i: i["x"])
        text = " ".join(i["text"] for i in row)
        score = min(i["score"] for i in row)
        xs = [p[0] for i in row for p in i["box"]]
        ys = [p[1] for i in row for p in i["box"]]
        lines.append(Line(text, score, [min(xs), min(ys), max(xs), max(ys)]))
    return lines


def ocr_image(pil_image) -> list[Line]:
    import numpy as np

    result = ocr_engine()(np.asarray(pil_image.convert("RGB")))
    if result is None or result.txts is None:
        return []
    boxes = [[[float(c) for c in p] for p in b] for b in result.boxes]
    return _group_rows(zip(result.txts, result.scores, boxes))


def ocr_pdf(fileobj) -> tuple[list[Line], str]:
    from pypdf import PdfReader

    fileobj.seek(0)
    reader = PdfReader(fileobj)
    text_lines = []
    for page in reader.pages[:10]:
        for raw in (page.extract_text() or "").splitlines():
            if raw.strip():
                text_lines.append(Line(raw.strip(), 1.0))
    if len(" ".join(line.text for line in text_lines)) > 40:
        return text_lines, "pdf-text"
    import pypdfium2 as pdfium

    fileobj.seek(0)
    pdf = pdfium.PdfDocument(fileobj.read())
    lines = []
    for i in range(min(len(pdf), 3)):
        lines += ocr_image(pdf[i].render(scale=2).to_pil())
    return lines, "pdf-render+rapidocr"


# ---------------------------------------------------------------- extraction

NUM = r"([0-9][0-9,]*(?:\.[0-9]+)?)"
DATE = r"(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}-\d{2}-\d{2})"

FIELD_SPECS = {
    "electricity_bill": [
        ("consumer_number", "Consumer number", "", [r"(?:consumer|account|service|ca)\s*(?:no|number|id)?\.?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{4,19})"]),
        ("period", "Billing period", "", [rf"(?:period|from)\D{{0,12}}{DATE}\s*(?:to|-|–|until)\s*{DATE}", rf"{DATE}\s*(?:to|–)\s*{DATE}"]),
        ("previous_reading", "Previous reading", "kWh", [rf"(?:previous|prev\.?|old)\s*(?:meter\s*)?reading\D{{0,10}}{NUM}"]),
        ("current_reading", "Current reading", "kWh", [rf"(?:current|present|new)\s*(?:meter\s*)?reading\D{{0,10}}{NUM}"]),
        ("units", "Units consumed", "kWh", [rf"(?:units?\s*(?:consumed|billed)?|consumption|energy\s*charges?\s*units)\D{{0,12}}{NUM}\s*(?:kwh|units)?", rf"{NUM}\s*kwh"]),
        ("amount", "Amount payable", "INR", [rf"(?:amount\s*(?:payable|due)|total\s*(?:amount|payable|due)|net\s*payable|bill\s*amount)\D{{0,15}}{NUM}"]),
    ],
    "water_bill": [
        ("consumer_number", "Connection number", "", [r"(?:consumer|connection|account)\s*(?:no|number|id)?\.?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{4,19})"]),
        ("period", "Billing period", "", [rf"(?:period|from)\D{{0,12}}{DATE}\s*(?:to|-|–)\s*{DATE}", rf"{DATE}\s*(?:to|–)\s*{DATE}"]),
        ("volume", "Water consumed", "kL", [rf"(?:consumption|consumed|volume|usage)\D{{0,12}}{NUM}\s*(?:kl|m3|m³|cubic|kilolit)", rf"{NUM}\s*(?:kl|m3|m³)\b"]),
        ("amount", "Amount payable", "INR", [rf"(?:amount\s*(?:payable|due)|total\s*(?:amount|payable)|net\s*payable|bill\s*amount)\D{{0,15}}{NUM}"]),
    ],
    "fuel_receipt": [
        ("date", "Date", "", [rf"(?:date|dt)\D{{0,6}}{DATE}", DATE]),
        ("fuel_type", "Fuel type", "", [r"\b(diesel|hsd|petrol|ms|cng|lpg)\b"]),
        ("volume", "Quantity", "L", [rf"(?:qty|quantity|volume|vol)\D{{0,10}}{NUM}", rf"{NUM}\s*(?:l|ltr|ltrs|litres?|liters?)\b"]),
        ("rate", "Rate per litre", "INR/L", [rf"(?:rate|price)\D{{0,12}}{NUM}"]),
        ("amount", "Amount", "INR", [rf"(?:amount|total|amt|sale)\D{{0,10}}{NUM}"]),
    ],
    "invoice": [
        ("invoice_number", "Invoice number", "", [r"(?:invoice|bill|inv)\s*(?:no|number|#)\.?\s*[:#-]?\s*([A-Z0-9][A-Z0-9/-]{2,24})"]),
        ("date", "Invoice date", "", [rf"(?:date|dated)\D{{0,6}}{DATE}", DATE]),
        ("gstin", "Supplier GSTIN", "", [r"\b(\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d])\b"]),
        ("amount", "Total amount", "INR", [rf"(?:grand\s*total|total\s*amount|invoice\s*total|net\s*amount|total)\D{{0,12}}{NUM}"]),
    ],
    "meter_photo": [
        ("reading", "Meter reading", "", [r"\b(\d{4,8}(?:\.\d{1,2})?)\b"]),
    ],
}
FIELD_SPECS["receipt"] = FIELD_SPECS["invoice"]


def parse_number(text: str) -> Decimal | None:
    try:
        return Decimal(text.replace(",", ""))
    except (InvalidOperation, AttributeError):
        return None


def parse_date(text: str) -> date | None:
    text = text.strip()
    m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", text)
    try:
        if m:
            return date(int(m[1]), int(m[2]), int(m[3]))
        d, mth, y = re.split(r"[-/.]", text)
        y = int(y) + (2000 if len(y) == 2 else 0)
        return date(y, int(mth), int(d))  # Indian bills use day-month-year
    except (ValueError, TypeError):
        return None


@dataclass
class Field:
    key: str
    label: str
    value: str = ""
    unit: str = ""
    raw_text: str = ""
    confidence: float = 0.0
    messages: list = field(default_factory=list)
    box: list = field(default_factory=list)

    @property
    def uncertain(self):
        return not self.value or self.confidence < 0.9 or bool(self.messages)


def extract_fields(kind: str, lines: list[Line]) -> list[Field]:
    specs = FIELD_SPECS.get(kind, [])
    out = []
    for key, label, unit, patterns in specs:
        f = Field(key, label, unit=unit)
        for rank, pattern in enumerate(patterns):
            hit = None
            for line in lines:
                m = re.search(pattern, line.text, re.I)
                if m:
                    hit = (line, m)
                    break
            if hit is None:
                continue
            line, m = hit
            f.raw_text = line.text[:400]
            f.box = line.box
            # Later patterns are weaker fallbacks (no label on the line), so confidence is reduced.
            f.confidence = round(line.score * (1.0 if rank == 0 else 0.75), 3)
            if key == "period":
                start, end = parse_date(m.group(1)), parse_date(m.group(2))
                f.value = f"{start.isoformat()}/{end.isoformat()}" if start and end else ""
            elif key in ("date",):
                d = parse_date(m.group(1))
                f.value = d.isoformat() if d else ""
            elif key in ("fuel_type",):
                f.value = {"hsd": "diesel", "ms": "petrol"}.get(m.group(1).lower(), m.group(1).lower())
            elif key in ("consumer_number", "invoice_number", "gstin"):
                f.value = m.group(1).upper()
            else:
                n = parse_number(m.group(1))
                f.value = str(n) if n is not None else ""
            if not f.value:
                f.messages.append("Text was found but could not be interpreted.")
            break
        if not f.value:
            f.messages.append("Not found. Enter it manually from the document.")
        out.append(f)
    return out


def validate_fields(kind: str, fields: list[Field]) -> list[Field]:
    """Unit, range and cross-field checks. Problems are flagged for the person confirming, never auto-fixed."""
    by = {f.key: f for f in fields}

    def num(k):
        return parse_number(by[k].value) if k in by and by[k].value else None

    for f in fields:
        if f.key == "period" and f.value:
            start, end = (date.fromisoformat(x) for x in f.value.split("/"))
            days = (end - start).days
            if days <= 0:
                f.messages.append("The period end is before its start.")
            elif days > 400:
                f.messages.append(f"The period covers {days} days. Check the dates.")
            if end > date.today():
                f.messages.append("The period ends in the future.")
        if f.key in ("units", "volume", "amount", "rate", "reading") and f.value:
            n = parse_number(f.value)
            if n is not None and n <= 0:
                f.messages.append("Value must be greater than zero.")
            if n is not None and f.key == "units" and n > 10_000_000:
                f.messages.append("Unusually large consumption. Check for a misread digit or decimal point.")
    if kind == "electricity_bill":
        prev, cur, units = num("previous_reading"), num("current_reading"), num("units")
        if prev is not None and cur is not None and units is not None:
            diff = cur - prev
            if diff <= 0:
                by["current_reading"].messages.append("Current reading is not above the previous reading (meter change or rollover?).")
            elif abs(diff - units) > max(Decimal(1), units * Decimal("0.02")):
                by["units"].messages.append(f"Readings differ by {diff}, but billed units are {units}. A multiplying factor may apply.")
        amount = num("amount")
        if amount and units:
            tariff = amount / units
            if not Decimal(2) <= tariff <= Decimal(30):
                by["amount"].messages.append(f"Implied rate is ₹{tariff:.2f}/kWh, outside the usual ₹2-30 range.")
    if kind == "fuel_receipt":
        vol, rate, amount = num("volume"), num("rate"), num("amount")
        if vol and rate and amount and abs(vol * rate - amount) > max(Decimal(2), amount * Decimal("0.02")):
            by["amount"].messages.append(f"Quantity × rate = ₹{vol * rate:.2f}, which does not match the amount.")
        if rate and not Decimal(40) <= rate <= Decimal(200):
            by["rate"].messages.append("Rate per litre is outside the expected range.")
    return fields


def blank_fields(kind: str) -> list[Field]:
    return [Field(key, label, unit=unit, messages=["Enter manually from the document."]) for key, label, unit, _ in FIELD_SPECS.get(kind, [])]


def run_extraction(evidence, family: str, crop=None, rotate=0) -> dict:
    """Run OCR + extraction on a stored EvidenceFile. Returns a summary dict; never raises for OCR failures."""
    from PIL import Image

    lines: list[Line] = []
    engine = ""
    error = ""
    if not settings.OCR_ENABLED:
        error = "Document reading is turned off on this server. Enter values manually."
    else:
        try:
            with evidence.file.open("rb") as fh:
                data = io.BytesIO(fh.read())
            if family == "image":
                img = preprocess(Image.open(data), crop=crop, rotate=rotate)
                lines, engine = ocr_image(img), "rapidocr-onnx"
            elif family == "pdf":
                lines, engine = ocr_pdf(data)
        except Exception as exc:  # noqa: BLE001 - surface a clear message, keep the original evidence
            log.warning("OCR failed for evidence %s: %s", evidence.pk, type(exc).__name__)
            error = "The document could not be read automatically. Enter the values manually."
    if not lines and not error and family in ("image", "pdf"):
        error = "No readable text was found. Retake the photo with better light, or enter values manually."
    fields = validate_fields(evidence.kind, extract_fields(evidence.kind, lines)) if lines else blank_fields(evidence.kind)
    conf = round(sum(line.score for line in lines) / len(lines), 3) if lines else None
    return {"lines": lines, "engine": engine, "error": error, "fields": fields, "confidence": conf}
