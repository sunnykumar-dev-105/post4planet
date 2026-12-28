# CLAUDE.md — working notes for this repository

Post4Planet: Django REST backend (`backend/`), React + Vite PWA (`web/`), Flutter "Postal Field" app (`mobile/`), original research (`research/`, `tests/`).
Start by reading `PROGRESS.md` and `DECISIONS.md`.

## Commands

```bash
cd backend && python manage.py migrate && python manage.py seed_demo [--reset]   # fictional network
python manage.py runserver                     # :8000
pytest -o addopts=""                           # 113 tests (~7 min, real OCR + CP-SAT)
ruff check apps config tests
cd .. && python -m unittest discover -s tests  # original study tests (5)
cd web && npm run dev | npm run typecheck | npm test | npm run build | npx playwright test
node e2e/inspect.mjs <dir>                     # screenshots + problems across roles/viewports
cd mobile && flutter analyze && flutter test && flutter build apk --debug
```

CI (`.github/workflows/ci.yml`): backend (PostgreSQL), research verifier, web, e2e, container integration (`deploy/ci_integration.sh`), Flutter.

## Rules that matter

- Same core rules as IITF Campus: every query organization-filtered (`OrgScopedViewSet`, `OrgSerializer`), capabilities not role names (`apps/core/capabilities.py`), segregation of duties, missing ≠ zero, projections only in `Project.projected`, honest solver status, frozen hashed plan inputs.
- **Jurisdiction is central here.** Most roles are scoped (`Membership.scope_site`); queries filter by site path prefix. New site-linked models must set `site_field` correctly (e.g. `vehicle__office`). Users always see their own unassigned evidence.
- Office kinds are `Site.OFFICE_KINDS`; aggregation and BRSR applicability depend on them.
- Fair comparisons (`apps/network/benchmark.py`) must never rank across incompatible offices; below `MIN_PEERS` return "not available".
- BRSR text must say *BRSR-adapted*, never certified or official. Never store customer-level data.
- `research/` and `tests/` are the original study. Do not edit; CI runs `research/verify/verify_reproduction.py` (cell-for-cell comparison of a fresh `study.py` run) and fails on any difference or on changes to committed evidence.
- Sample data must stay clearly fictional and never be presented as India Post data.
- Public sample workspace rules live in `apps/core/demo.py` (read-only by default outside DEBUG). Keep new privileged endpoints in its `PRIVILEGED` list.
- Offline queues (web `src/lib/offline.ts`, Flutter `lib/queue.dart`) are scoped by user, organisation and server; never send an item outside its scope.
