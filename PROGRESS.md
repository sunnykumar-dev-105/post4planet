# Progress — Post4Planet

Last updated: 28 December 2026. ✅ implemented and tested · 🟡 implemented, partly verified · ⛔ blocked on external action.

## Public access and release pass (28 December 2026)

| Area | Status | Evidence |
|---|---|---|
| Research Lab budget sweep (Django) no longer fails on an unsaved scenario | ✅ tested | 4 regression tests in `backend/tests/test_research.py`; 113 backend tests pass |
| Run failures and sync errors show plain messages, details only in the server log | ✅ tested | `test_failed_runs_show_a_plain_message_not_internals` |
| Demo opens first on `/app/`; sign-in at `/app/?signin`; email limits explained | ✅ tested | Playwright journeys |
| Website: Launch, Install (per browser), Download Android App from GitHub Releases only | ✅ tested | Playwright with mocked empty and published release lists |
| Website screenshots replaced with current, successful captures | ✅ | `cloud/app/e2e/site-shots.mjs` refuses error pages; `docs/screenshots/10-research-lab-dark.png` replaced |
| On-phone demo, camera refusal message, demo opens offline (Flutter) | ✅ tested | 40 flutter tests + emulator |
| Release APKs split per ABI, code shrinking, signing guard | ✅ built | arm64-v8a 36.3 MiB (38,105,928 B), armeabi-v7a 28.2 MiB (29,568,446 B), x86_64 38.8 MiB (40,727,363 B) |
| npm audit (web, cloud app) | ✅ 0 vulnerabilities | `glob` override for `workbox-build` |
| Signed Android release on GitHub | ⛔ owner | signing key and repository secrets (`mobile/RELEASING.md`) |
| Re-upload of `cloud/pages/out` | ⛔ owner | CLOUD.md step 4 |
| Mail service (SMTP) for self sign-up | ⛔ owner decision | CLOUD.md step 2 |
| Real-account sign-in, physical phone, real QR decode | ⏳ unverified | |

## Cloud edition (28 December 2026)

| Area | Status | Evidence |
|---|---|---|
| Supabase schema, RLS, workflows | ✅ tested | 21 DB tests on PGlite and PostgreSQL 17, 10 mutations caught: https://github.com/sunnykumar-dev-105/post4planet/actions/runs/52158588900 |
| Network-first web app at `/app/` with demo backend | ✅ tested | 33 unit tests, 33 browser journeys at 3 viewports in CI |
| Packaged for Cloudflare Pages | ✅ built | `cloud/pages/out` (not committed) |
| Uploaded to https://post4planet.pages.dev | ⛔ owner | re-upload `cloud/pages/out` (CLOUD.md step 4) |
| Database applied to Supabase project cytqdtddprnxsmxdpejw | ✅ checked | anonymous reads refused (42501), email confirmation on, probed with the publishable key on 28 December 2026 |
| Cloud sign-in against the real project | ⏳ unverified | needs steps 1–3 |
| Flutter field app, cloud edition (Phase 4) | ✅ tested | 38 flutter tests (widget journeys against a Supabase stand-in), analyze clean, debug APK builds; see CLOUD.md#field-app-flutter-cloud-edition |
| Field app on an emulator | ✅ performed | release build, Pixel 9 Pro API 35: demo, camera, offline queue and sync, permission refusal; see TEST_REPORT.md |
| Physical-device testing | ⏳ pending | needs hardware |

## Release hardening (27 December 2026)

| Area | Status | Evidence |
|---|---|---|
| CI failures from the first push | ✅ fixed | all 6 jobs green: https://github.com/sunnykumar-dev-105/post4planet/actions/runs/52073329533 |
| Research reproduction (strict, cell for cell) | ✅ | CI `research` job |
| Offline queue isolation (web + Flutter) by user, organisation, server; recovery; photo dependency | ✅ | Vitest 14, flutter test 10, emulator check |
| Mobile offline start (profile and office cache) | ✅ | emulator check (found and fixed) |
| Public sample workspace guard | ✅ | `test_demo_security.py`; off by default, read-only when enabled |
| Security and integrity regression | ✅ | `test_integrity.py`, purge files test |
| OCR robustness on synthetic documents | ✅ behaviour only | `test_ocr_robustness.py`; no accuracy claim |
| Container integration incl. backup/restore | ✅ in CI | `deploy/ci_integration.sh` |
| Flutter analyze, test, debug APK in CI | ✅ | CI `mobile` job, APK artifact |
| UI audit at 3 viewports | ✅ | inspector incl. dead-control check; `docs/screenshots/audit/` |
| Physical device, PWA install on phone | ⏳ | owner or tester with hardware |
| Public deployment | ⛔ | needs the owner's choice of host and account (DEPLOYMENT.md) |

| Milestone | Status |
|---|---|
| M0 Sources inspected; study reproduced (307/61) | ✅ |
| M1 Architecture, hierarchy, jurisdiction-scoped auth | ✅ |
| M2 Evidence capture and verification | ✅ (shared core) |
| M3 Postal workspaces (BRSR, fleet, environment, social, governance, economics, resilience) | ✅ |
| M4 Decision and research intelligence | ✅ study reproduced through the product |
| M5 Projects, tasks, impact | ✅ |
| M6 Postal Field app | 🟡 analysed, unit-tested, debug APK built; not run on a device |
| M7 Integration, UX, tests | ✅ inspection at 3 viewports × 5 roles; 10 e2e |
| M8 Deployment preparation | ✅ image verified in CI against PostgreSQL (persistence, backup/restore); not deployed |

## Capability inventory

| Capability | Status | Evidence |
|---|---|---|
| Hierarchy, roll-ups, drill-down, jurisdiction scoping | ✅ | `test_postal.py::test_tree_rolls_up…`, inspection |
| Office profiles and fair comparison (refuses small peer groups) | ✅ | `test_fair_comparison…`, UI |
| BRSR registry, computation, coverage, missing offices, qualitative review, snapshots, exports | ✅ | `test_brsr_*`, e2e |
| Fleet: vehicles, routes, fuel logs → readings, anomaly flags, offline sync | ✅ | `test_fuel_logs…`, `test_offline_fuel_log_sync…` |
| Resilience assessments and continuity scenarios | ✅ | `test_resilience_simulation…`, e2e |
| Public-service protection floors in planning | ✅ | study reproduction, optimizer tests |
| Monthly reporting checklist | ✅ | `test_monthly_checklist…` |
| Network map (MapLibre, open demo basemap) | 🟡 | renders when online; basemap needs internet (points remain in the hierarchy view) |
| Shared core (auth, isolation, evidence/OCR, readings, assets, planner, delivery, field issues, impact, reports, assistant, sync) | ✅ | 69 shared tests adapted to postal roles |
| Postal Field app | 🟡 | `flutter test` (queue/sync) passes; UI unverified on hardware |
| Live postal-system or weather integrations | ⛔ | require authorised access; not built beyond inbound device push |
| Deployment / GitHub push | ⛔/🟡 | needs owner's hosting account; see handoff for push status |

## Next steps

1. Test the Flutter app on a physical device (camera, QR, photo upload) and add widget tests for the main screens.
2. Run `docker compose up` on the chosen host (the image is verified in CI; Compose itself was not run locally because Docker is not installed here).
3. Self-host map tiles (or configure an authorised tile provider) for fully offline maps.
4. Calibrate fair-comparison thresholds and BRSR mappings with real, authorised office data and current official definitions.
5. Replace illustrative emission factors with verified current values.
