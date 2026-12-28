# Test report — Post4Planet

## Public access and release pass (28 December 2026)

All numbers from actual local runs on Windows 11 (Python 3.14, Node 24, Flutter 3.24.5).

| Suite | Result |
|---|---|
| Backend (pytest, SQLite) | **113 passed**, including 4 new budget-sweep and error-message regression tests |
| Cloud app Vitest | **33 passed** |
| Cloud app Playwright (phone, tablet, desktop; axe) | **39 passed**, including demo-first entry, sign-in email-limit text, and the website's download states (no release / published release) |
| Flutter (`flutter analyze`, `flutter test`) | clean, **40 passed**, including the on-phone demo and the camera-refusal message |
| npm audit (`web`, `cloud/app`) | 0 vulnerabilities (previously 4 moderate via `workbox-build` → `glob`) |
| Release APKs (`node tool/build_apks.mjs`) | arm64-v8a 36.3 MiB (38,105,928 B), armeabi-v7a 28.2 MiB (29,568,446 B), x86_64 38.8 MiB (40,727,363 B) |

**Emulator (performed):** Pixel 9 Pro image, API 35, x86_64 release APK with the live Supabase preset, debug-signed locally with `ALLOW_DEBUG_SIGNING=1` (not a release). Live sign-in with an unknown address was refused with a plain message. In the on-phone demo as Ramesh: camera photo, offline capture, queue kept across restart, automatic sync on reconnect. Two defects found and fixed there: silent camera refusal; demo would not open offline. See CLOUD.md for details.

**Not verified:** physical phone, a real account signing in to the live project, real QR decoding, a signed release, and the live website (it serves the earlier package until re-upload). CI for this commit: see the Actions page for `dev/0.3`.

## Cloud edition (28 December 2026, commit 15cebde)

CI run: https://github.com/sunnykumar-dev-105/post4planet/actions/runs/52158588900 — all jobs green, including `cloud-db` (PGlite and PostgreSQL 17, 21 tests; 10 mutations caught) and `cloud-app` (typecheck, 33 unit tests, build, Pages package, 33 Playwright journeys at phone, tablet and desktop widths with axe and real in-browser OCR). Flutter field app (local, Flutter 3.24.5): `flutter analyze` clean, **38 passed** (10 existing queue tests plus 28 new: jurisdiction paths, ISO weeks, office status ordering, receipt and bill OCR parity, key and tag checks, session bound to its project, token refresh and offline handling, photo-before-record ordering and idempotent retry, duplicate weekly report → "already recorded", out-of-jurisdiction write refused, refused photo holds its record, other accounts' items never sent, session expiry keeps items, file limits; and five widget journeys (postmaster report, offline disruption with photo, verifier navigation, secret key refused, fuel fill with OCR confirmation)), `flutter build apk --debug` succeeds. Not covered: the real Supabase project (not yet configured), physical devices, and an emulator run of the cloud edition.

Environment: Windows 11, Python 3.14.7, Node 24.15, Flutter 3.24.5, Chromium (Playwright). Runs on 27 December 2026; all numbers are from actual runs.

## Release hardening run (27 December 2026) — current

All numbers below come from actual runs. The tables further down record the earlier initial build and are kept for history.

| Suite | Where | Result |
|---|---|---|
| Backend unit + integration | local SQLite and GitHub Actions on PostgreSQL 17 | **109 passed**, 0 skipped (previously 77) |
| Lint, migrations | local and CI (`ruff check apps config tests`, `makemigrations --check`) | clean, no changes |
| Original research | CI `research` job | `python research/verify/verify_reproduction.py`: results.csv identical cell for cell; public-evidence audit and 5 original tests pass; committed evidence unchanged |
| Web typecheck, Vitest, build | local and CI | clean, **14 passed**, built |
| End-to-end (Playwright, Chromium) | local and CI | **10 passed (9 desktop, 1 mobile)** |
| Container integration | CI `docker` job (`deploy/ci_integration.sh`) | image build, Postgres, migrate, seed, health, SPA and assets, anonymous refusal, registration, token auth, APIs, evidence upload/download, read-only sample, restart persistence, `pg_dump`/`pg_restore` round trip, no tracebacks: **pass** |
| Flutter | local and CI `mobile` job | `flutter analyze` clean, **10 passed**, debug APK built (CI artifact) |
| UI inspection | local, `node web/e2e/inspect.mjs` | 25 page visits × 3 viewports × 5 roles: no console errors, failed API calls, overflow, unnamed controls or buttons without handlers |
| Android emulator | local, Pixel 9 Pro API 35 | see below |

CI run with every job green: https://github.com/sunnykumar-dev-105/post4planet/actions/runs/52073329533 (commit before the documentation update).

### Emulator check (performed)

On a local Android emulator (Pixel 9 Pro image, API 35, `org.post4planet.field` debug build) against the local backend at `10.0.2.2:8000`:

1. Signed into the sample workspace from the app.
2. Force-stopped the app and turned off Wi-Fi and mobile data.
3. Relaunched the app.
4. Filed a report offline and saw "Saved on this phone".
5. Reconnected.

The item synced once, and the server record has the expected reporter and office. Screenshots are in `docs/screenshots/emulator/`.

This run found two defects, both now fixed:

- Starting offline sent the user back to sign-in.
- The office list was empty unless it had been loaded online.

Not exercised on the emulator: camera capture, QR scanning and photo upload. Nothing was tested on a physical device.

### Defects found and fixed in this round

- CI: `test_fuel_logs_create_readings_and_flag_problems` depended on unordered vehicle query results.
- Offline queues (web and Flutter) were not bound to user, organisation or server. A queued item could be sent under a different account after an account switch. Items stuck in "syncing" never recovered. Records that depend on a photo could be sent before the photo was accepted.
- Public sample sessions could change administration settings, invite people, upload without limits and use the demo login for a real member.
- Plan conversion accepted an `owner` user id from another organisation (cross-tenant reference).
- Malformed optimizer inputs were accepted. Non-numeric weights caused server errors, and negative capital, zero lifetime and dependency cycles were allowed.
- Device keys and evidence confirmation did not check the meter's jurisdiction. Plan rejection and budget edits did not lock rows.
- Re-reading evidence with a non-numeric rotation caused a server error.
- Organisation purge (sample reset) left stored files on disk.
- `seed_demo` produced a sample with no evidence behind production `ALLOWED_HOSTS` (found by the container job).
- Mobile app: the two offline start-up defects above.
- Editing or deleting a fuel log left its reading unchanged, so fuel was double-counted. Anyone could delete another person's log.

### New tests in this round

- `test_demo_security.py`: 12 tests covering production defaults, read-only mode, tokens, session expiry, sandbox limits, cross-workspace access, invitations and scheduled reset.
- `test_integrity.py`: 9 tests covering cross-tenant owner, double conversion, candidate and scenario validation, dependency cycles, meter jurisdiction, token expiry, audit immutability and secret exposure.
- `test_ocr_robustness.py`: 9 tests on synthetic documents: low contrast, blur, rotation, speckle, inconsistent values, reversed periods, missing fields, receipt arithmetic, and no reading created before confirmation.
  - These measure behaviour, not accuracy. **No OCR accuracy figure is claimed**; all documents are generated and fictional.
- Organisation purge deletes stored files.
- Web offline: 13 queue tests. Flutter: 10 queue tests (isolation, migration, dependency on photos, recovery, session expiry).
- `test_fuel_log_edit_move_delete_keep_readings_consistent`.

### Still not verified

- Physical Android device; camera, QR and photo upload on the emulator; PWA installation on a phone.
- OCR accuracy on real bills (not measured; synthetic documents only).
- Optional LLM assistant provider.
- Screen-reader testing.
- Load testing; long-running retention and reset behaviour on a real host.
- Restore on the owner's hosting platform (only exercised inside CI).
- Any public deployment (none made).

## Initial build run (history)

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

## Not verified (initial build; see the current section above)

Physical device runs of the Postal Field app; PWA installation; Docker Compose and GitHub Actions execution; the map basemap offline; OCR on real postal bills; any real postal data; screen-reader testing; production load and backup restore.
