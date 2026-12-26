# Test report — Post4Planet

Environment: Windows 11, Python 3.14.7, Node 24.15, Flutter 3.24.5, Chromium (Playwright). Runs on 27 December 2026; all numbers are from actual runs.

| Suite | Command | Result |
|---|---|---|
| Backend (SQLite) | `cd backend && pytest -o addopts=""` | **77 passed** (≈4 min) |
| Lint / migrations | `ruff check apps config tests` · `makemigrations --check` | clean · no changes |
| Original study tests | `python -m unittest discover -s tests` | **5 passed**; `study.py` output identical |
| Web typecheck / unit / build | `npm run typecheck && npm test && npm run build` | clean · **6 passed** · built |
| End-to-end (Playwright) | `npx playwright test` | **10 passed** (9 desktop, 1 mobile) |
| Inspection | `node e2e/inspect.mjs` | 25 page visits × 3 viewports × 5 roles: no console errors, failed API calls or horizontal overflow |
| Flutter | `flutter analyze && flutter test` | clean · **4 passed** |
| Android | `flutter build apk --debug` | built (`org.post4planet.field`) |
| Research | Research Lab / `tests/test_research.py` | **25/25** reference checks |

## Coverage of the acceptance list

Items 1–24 of the brief are covered as in IITF Campus by the shared tests adapted to postal roles (registration, onboarding, roles, isolation, persistence and version conflicts, real OCR, OCR failure, duplicates, review segregation, calculations, assets/QR, optimizer correctness and infeasibility, service protection, plan approval and conversion, projects/tasks, outcomes, report export, offline sync and recovery, error states, API authorization, research). Postal-specific tests: hierarchy roll-up and jurisdiction, fair comparison and refusal, BRSR quantitative coverage and qualitative review, fleet logs and anomaly flags, offline fuel-log sync idempotency, resilience simulation and validation, monthly checklist. Item 25 (deployment) is configuration only.

## Defects found and fixed during this build

- Registration still assigned the IITF `admin` role; now `central_admin` via a single `ADMIN_ROLE` constant.
- Environment summary filtered IITF building kinds; now office kinds.
- Scoped users could not open their own evidence before choosing a site (fixed in both products, with a regression test).
- MapLibre worker failed under Vite pre-bundling.
- Raw decimal values (e.g. `6.000`) shown for service levels (fixed in both products).

## Not verified

Physical device runs of the Postal Field app; PWA installation; Docker Compose and GitHub Actions execution; the map basemap offline; OCR on real postal bills; any real postal data; screen-reader testing; production load and backup restore.
