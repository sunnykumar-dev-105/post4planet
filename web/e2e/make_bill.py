"""Renders a fictional electricity bill so end-to-end tests exercise real OCR. Usage: python make_bill.py out.png"""
import os
import sys
import uuid

from PIL import Image, ImageDraw, ImageFont

img = Image.new("RGB", (1000, 520), "white")
d = ImageDraw.Draw(img)
try:
    font = ImageFont.truetype("arial.ttf", 30)
except OSError:
    try:
        font = ImageFont.truetype("DejaVuSans.ttf", 30)
    except OSError:
        font = ImageFont.load_default(size=30)
lines = ["E2E SAMPLE BILL - FICTIONAL", "Consumer No: 9911223344", "Billing Period: 01-03-2026 to 31-03-2026", "Units Consumed: 3,333 kWh", "Amount Payable: Rs 29,997.00", f"Reference {uuid.uuid4().hex[:10]}"]
for i, text in enumerate(lines):
    d.text((40, 36 + i * 72), text, fill=(20, 20, 20), font=font)
os.makedirs(os.path.dirname(os.path.abspath(sys.argv[1])), exist_ok=True)
img.save(sys.argv[1])
