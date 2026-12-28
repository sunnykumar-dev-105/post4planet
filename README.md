# Post4Planet

**Intelligent Sustainable Postal Network Platform** — evidence-aware, service-preserving sustainability decisions for distributed postal networks.

> Independent research and engineering extension of the team project for **SIH1754**, *A Digital BRSR Platform for India Post Network* (Smart India Hackathon 2024; winning team Mini Juris 2.0, RGIPT — see [docs/SOURCES.md](docs/SOURCES.md)). This repository is a new implementation. It is **not** an India Post product, is not endorsed by any government body, and has **not** been validated in a real postal network. BRSR features are *BRSR-adapted research software*, not an official filing or certified compliance system.

**Project website:** https://post4planet.pages.dev/ — research summary, findings, screenshots and status. `https://post4planet.pages.dev/app/` is reserved for the working application and currently explains its status; it is not yet a live application. Sister project: [IITF Campus](https://iitf-campus.pages.dev/).

## Cloud edition (v0.3 preview)

A network-first web app for free hosting lives in `cloud/` and is served at https://post4planet.pages.dev/app/ once uploaded. Its public form is a fictional demo that runs in your browser; a Supabase workspace appears only after an administrator connects one. See [CLOUD.md](CLOUD.md).

![Network Command Centre](docs/screenshots/01-network-command-centre.png)

## What it does

Collect office evidence → check it → compare offices fairly → plan within real budgets and staff time → protect public service → approve → deliver → measure → report.

| Workspace | Purpose |
|---|---|
| Network Command Centre | Role- and jurisdiction-aware priorities; monthly reporting checklist for office staff |
| Network Explorer | Central → circle → region → division → office hierarchy with roll-ups and drill-down; MapLibre office map |
| Branch Intelligence | Office profiles (type, setting, climate, premises, demand, hours, backup, connectivity) and peer-group comparisons that refuse misleading rankings |
| Evidence Hub · Asset Registry | Bills, meter photos, fuel receipts and inspections read with open-source OCR, confirmed by a person, verified by another; QR-tagged assets |
| BRSR Studio | Nine principles, indicator registry mapped to operational data, applicability rules, coverage and missing-office lists, qualitative response review, versioned exports |
| Environmental Operations · Fleet & Logistics | Electricity, fuel, water, waste, Scope 1–2 emissions; vehicle fuel logs with efficiency checks; essential rural routes |
| Field Operations | Power, connectivity, vehicle and building issues routed to responsible staff with SLAs and verification |
| Social Inclusion · Governance · Economics | Rural reach, accessibility, feedback, policies, risks, inspections, grievances; budgets, NPV and life-cycle tools |
| Resilience Centre | Recorded flood, heat, outage, connectivity and transport assessments; deterministic continuity scenarios |
| Service Protection · Network Decision Studio | Public-service floors (hours, rural access, essential services, reliability, accessibility) enforced by a CP-SAT planner with explanations, sensitivity and infeasibility diagnosis |
| Projects & Tasks · Impact Centre · Research Lab · Reporting · Administration | Delivery, observed outcomes kept separate from projections, reproducible experiments, reports, roles and jurisdictions |

The **Postal Field** Flutter app gives field staff and office managers fuel logging, bill and meter capture, field issue reporting, repair work orders, QR asset lookup and the monthly checklist, all with an SQLite offline queue. It now opens in the cloud edition (office-first inside your jurisdiction: weekly service reports, disruptions, fuel fills with receipt reading; see [CLOUD.md](CLOUD.md#field-app-flutter-cloud-edition)).

## Try it locally

```bash
python -m venv .venv && .venv/Scripts/pip install -r backend/requirements-dev.txt   # .venv/bin on macOS/Linux
cp .env.example .env
cd backend && python manage.py migrate && python manage.py seed_demo && python manage.py runserver
cd web && npm ci && npm run dev    # http://localhost:5173
```

Pick a role under **Explore the sample network** on the sign-in page. Every office, person and figure there is fictional and is not India Post data. The sample is available in development (`DJANGO_DEBUG=1`); in production it is off unless `DEMO_WORKSPACE_ENABLED=1`, and then read-only. `docker compose up --build` runs the app with PostgreSQL (add `DEMO_WORKSPACE_ENABLED=1 SEED_DEMO=1` for the sample); see [DEPLOYMENT.md](DEPLOYMENT.md).

## Tests (28 December 2026)

| Suite | Result |
|---|---|
| Backend pytest (`cd backend && pytest -o addopts=""`) | 113 passed |
| Original research unit tests (`python -m unittest discover -s tests`) | 5 passed |
| Web unit (Vitest) | 14 passed |
| End-to-end (Playwright, desktop + mobile) | 10 passed |
| Flutter (`flutter test`) | 40 passed; release APKs build (split per ABI) |
| GitHub Actions (PostgreSQL, research verifier, e2e, container integration, Flutter) | all jobs green |
| Research reproduction | 25/25 reference checks match |

See [TEST_REPORT.md](TEST_REPORT.md) for scope and what was not verified.

## Research

The synthetic study in [`research/`](research) (five fictional facilities, eleven actions) is reproduced by the product's own planner: 307 portfolios fit the cost and staff limits, 61 also meet every service floor; financial-only plans leave three service gaps; the best service-constrained plan has a modelled 8-year NPV of ₹8,23,731.92; ₹1.85 lakh is the minimum budget that protects every service. The public-evidence arithmetic (`research/audit_public.py`) is reproduced as well. These are computational results on fictional inputs, **not measured India Post performance**. See [RESEARCH.md](RESEARCH.md).

## Documentation

[PRODUCT_SPEC](PRODUCT_SPEC.md) · [ARCHITECTURE](ARCHITECTURE.md) · [DEVELOPMENT_PLAN](DEVELOPMENT_PLAN.md) · [PROGRESS](PROGRESS.md) · [DECISIONS](DECISIONS.md) · [TEST_REPORT](TEST_REPORT.md) · [DEPLOYMENT](DEPLOYMENT.md) · [RESEARCH](RESEARCH.md) · [CHANGELOG](CHANGELOG.md) · [original specification](docs/PRODUCT_AND_RESEARCH.md)

## Screenshots

| | |
|---|---|
| ![Network Explorer](docs/screenshots/02-network-explorer.png) | ![Map](docs/screenshots/03-network-map.png) |
| ![Fair comparison (dark)](docs/screenshots/04-branch-fair-comparison-dark.png) | ![BRSR Studio](docs/screenshots/05-brsr-studio.png) |
| ![Decision Studio](docs/screenshots/06-decision-studio-research-plan.png) | ![Resilience](docs/screenshots/08-resilience-centre.png) |

Mobile: [field home](docs/screenshots/11-mobile-field-home.png) · [field report](docs/screenshots/12-mobile-field-report.png)

## Relationship to IITF Campus

The engineering core (tenancy, evidence pipeline, optimizer, delivery, offline sync) was first written for the sibling project [IITF Campus](https://github.com/sunnykumar-dev-105/iitf-campus) and adapted here. The two products keep separate domains, datasets, hypotheses and tests; they do not claim two independent inventions of one method.

## Licence

No licence has been chosen yet; until the author adds one, all rights are reserved. Third-party public documents referenced in `docs/SOURCES.md` are not redistributed.
