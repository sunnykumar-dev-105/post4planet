"""Arithmetic checks of transcribed public-source records. No web access required."""
from csv import DictReader
from pathlib import Path
from decimal import Decimal as D
with (Path(__file__).resolve().parent / "public_evidence.csv").open() as f:
    data=list(DictReader(f))
v={r["metric"]:D(r["value"]) for r in data}
assert v["Rural offices"]+v["Urban offices"]==D(164987)
# Same metric label occurs in different scope/year; filter explicitly.
denom=next(D(r["value"]) for r in data if r["source_id"]=="S3" and r["metric"]=="Total offices")
rented_denom=next(D(r["value"]) for r in data if r["source_id"]=="S5" and r["metric"]=="Total offices")
total=sum(D(r["value"]) for r in data if r["source_id"]=="S4" and r["metric"]!="Approved headline outlay")
print("2025 rural share (%):",round(100*v["Rural offices"]/denom,2))
print("FY2021-22 rented share of departmental offices only (%):",round(100*v["Rented buildings"]/rented_denom,2))
print("Estates scheme eight listed components (INR crore):",total)
print("Headline less listed components (INR crore):",v["Approved headline outlay"]-total)
print("The last difference needs reconciliation; it is not a loss or an allegation.")
