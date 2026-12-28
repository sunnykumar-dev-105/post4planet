# Changelog

## 0.3.0 preview — 28 December 2026 (on `dev/0.3`; not released)

- **Fixed.** Django Research Lab budget sweep raised `ValueError` on an unsaved scenario; run and sync failures no longer show internals; website and README screenshots that showed errors were replaced; Android camera refusal is explained; the phone demo opens offline.
- **Added.** Demo-first entry on web and phone, `/app/?signin`, plain email-limit notes, install links and per-browser install help, GitHub-Releases-driven Android download, split-per-ABI release builds with a signing guard, release workflow (`android-v*` tags).
- **Security.** npm audit clean (glob override); website CSP allows only `https://api.github.com` for release lookups.

## 0.2.0 — 27 December 2026 (release hardening; not deployed)

- **Fixed.**
  - CI failures from the first push.
  - Cross-tenant plan owner.
  - Unvalidated optimizer inputs.
  - Missing jurisdiction checks on meters.
  - Server errors on malformed input.
  - Orphaned files after organisation purge.
  - Sample seeding behind production hosts.
  - Mobile offline start-up.
  - Fuel-log edits and deletes not updating readings.
- **Security.**
  - Sample workspace off by default and read-only when enabled.
  - Sandbox limits, short sessions and scheduled reset.
  - Sample and real accounts kept apart.
- **Offline.** Web and Flutter queues are isolated by user, organisation and server, with interrupted-sync recovery, session-expiry handling and photo-before-record ordering.
- **CI.**
  - Strict research verifier.
  - Container integration job, including backup/restore.
  - Flutter analyze, test and debug APK job.
  - Jobs run independently, so all of them report.
- **Tests.** Backend 109; Vitest 14; Playwright 10; Flutter 10. New suites cover the sample-workspace guard, integrity and synthetic OCR robustness.
- **Docs.** DEPLOYMENT.md rewritten (environment, sample policy, HTTPS, resources, health, backup and restore, mobile install and signing); UI audit and emulator screenshots added.

## 0.1.0 — 27 December 2026

First working release of the SIH1754 research extension (not deployed).

- Multi-tenant backend with a jurisdiction-scoped postal hierarchy and postal roles.
- Office profiles, fair peer-group comparisons, hierarchy roll-ups and an office map.
- BRSR-adapted studio: nine principles, indicator registry, coverage and missing-office reporting, qualitative review, versioned exports.
- Fleet fuel logs feeding the emissions inventory; field operations for outages, connectivity and vehicles.
- Resilience assessments and continuity scenarios; public-service protection floors in the CP-SAT planner.
- Reproduction of the synthetic study (307/61, ₹8,23,731.92, ₹1.85 lakh) and the public-evidence arithmetic.
- Web PWA and Postal Field Flutter app with offline queues.
- Tests: 77 backend, 5 original study, 6 web unit, 10 end-to-end, 4 Flutter.
