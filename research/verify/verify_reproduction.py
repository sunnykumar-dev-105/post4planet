"""Strict, cross-platform verification of the SIH1754 extension study.

Runs the original research/study.py unchanged, writing to a temporary file, and requires every row and cell of
research/results.csv to be textually identical (no numeric tolerance). Line-ending or BOM-only byte differences are
reported as formatting notes. Also runs audit_public.py and the original unit tests.

Usage: python research/verify/verify_reproduction.py     (exit code 0 = reproduced)
"""
from __future__ import annotations

import csv
import io
import subprocess
import sys
import tempfile
from pathlib import Path

RESEARCH = Path(__file__).resolve().parents[1]
REPO = RESEARCH.parent


def rows(data: bytes):
    return list(csv.reader(io.StringIO(data.decode("utf-8-sig"), newline="")))


def main() -> int:
    failures = []
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "results.csv"
        run = subprocess.run([sys.executable, str(RESEARCH / "study.py"), "--csv", str(out)], capture_output=True, text=True)
        print(run.stdout.splitlines()[0] if run.stdout else run.stderr)
        if run.returncode != 0:
            print(run.stderr)
            return 1
        committed, produced = (RESEARCH / "results.csv").read_bytes(), out.read_bytes()
        a, b = rows(committed), rows(produced)
        if len(a) != len(b):
            failures.append(f"{len(a)} committed rows vs {len(b)} reproduced rows")
        for i, (ra, rb) in enumerate(zip(a, b, strict=False), start=1):
            if ra != rb:
                failures.append(f"row {i}: committed {ra} != reproduced {rb}")
        if committed != produced and committed.replace(b"\r\n", b"\n") == produced.replace(b"\r\n", b"\n"):
            print("NOTE: identical content; only line endings differ (checkout formatting)")
    audit = subprocess.run([sys.executable, str(RESEARCH / "audit_public.py")], capture_output=True, text=True)
    print(audit.stdout.strip())
    if audit.returncode != 0:
        failures.append("audit_public.py failed: " + audit.stderr[-300:])
    tests = subprocess.run([sys.executable, "-m", "unittest", "discover", "-s", "tests"], cwd=REPO, capture_output=True, text=True)
    print(tests.stderr.strip().splitlines()[-1] if tests.stderr else "")
    if tests.returncode != 0:
        failures.append("original unit tests failed:\n" + tests.stderr[-1000:])
    if failures:
        print("FAIL:")
        for f in failures:
            print("  ", f)
        return 1
    print("PASS: results.csv reproduced cell-for-cell; public evidence audit and original tests pass")
    return 0


if __name__ == "__main__":
    sys.exit(main())
