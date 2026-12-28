# Post4Planet

**Intelligent Sustainable Postal Network Platform** — evidence-aware, service-preserving sustainability decisions for distributed postal networks.

> The original Mini Juris 2.0 team won Smart India Hackathon 2024 for **SIH1754**, the digital BRSR challenge. [Team project](https://github.com/sunnykumar-dev-105/mobile_computing). The new research uses fictional offices. It is independent of India Post and carries no regulatory certification.

[**Project website**](https://post4planet.pages.dev/) · [Interactive case study](https://sunnykumar-dev-105.github.io/#post) · [Research and results](RESEARCH.md) · [Test report](TEST_REPORT.md)

**Sunny Kumar** · Independent, AI-assisted redevelopment · 28 December 2026

[Web app](https://post4planet.pages.dev/app/) · [Mobile](https://post4planet.pages.dev/mobile/) · [GitHub](https://github.com/sunnykumar-dev-105/post4planet/tree/dev/0.3) · [Paper](https://sunnykumar-dev-105.github.io/documents/Post4Planet_Research_Working_Paper.pdf) · [Android releases](https://github.com/sunnykumar-dev-105/post4planet/releases)

### Development edition · dev/0.3

The installable React and TypeScript app uses Supabase Auth, PostgreSQL row-level security and Storage. Flutter queues field reports offline and uses stable identifiers to prevent duplicate submissions on reconnect. Staff review OCR results before accepting evidence. The web and mobile demos use fictional data and require no account.

In the Android emulator, on-device OCR extracted volume, odometer and date from a fictional fuel receipt. The total required manual entry. Branch-level access and peer comparisons keep network reporting sensitive to local operating conditions.

**225 reported local passes** (113 backend, 33 web unit, 39 browser and 40 Flutter). [All 8 CI jobs passed](https://github.com/sunnykumar-dev-105/post4planet/actions/runs/52246096610) at `16d86fe`. These results cover the development branch. The hosted version can differ. Use the mobile and release pages to check availability.

### Reference edition · main

The setup, test counts and screenshots below describe the Django and OR-Tools reference edition. The working paper reports computational findings.

**Try this question.** Which services become impossible to protect when the budget falls below ₹185,000? [Test the funding limit](https://sunnykumar-dev-105.github.io/#post) in the five-office scenario.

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

The **Postal Field** Flutter app gives field staff and office managers fuel logging, bill and meter capture, field issue reporting, repair work orders, QR asset lookup and the monthly checklist, all with an SQLite offline queue.

## Try it locally

```bash
python -m venv .venv && .venv/Scripts/pip install -r backend/requirements-dev.txt   # .venv/bin on macOS/Linux
cp .env.example .env
cd backend && python manage.py migrate && python manage.py seed_demo && python manage.py runserver
cd web && npm ci && npm run dev    # http://localhost:5173
```

Pick a role under **Explore the sample network** on the sign-in page. Every office, person and figure there is fictional and is not India Post data. The sample is available in development (`DJANGO_DEBUG=1`); in production it is off unless `DEMO_WORKSPACE_ENABLED=1`, and then read-only. `docker compose up --build` runs the app with PostgreSQL (add `DEMO_WORKSPACE_ENABLED=1 SEED_DEMO=1` for the sample); see [DEPLOYMENT.md](DEPLOYMENT.md).

## Reference edition tests (27 December 2026)

| Suite | Result |
|---|---|
| Backend pytest (`cd backend && pytest -o addopts=""`) | 109 passed |
| Original research unit tests (`python -m unittest discover -s tests`) | 5 passed |
| Web unit (Vitest) | 14 passed |
| End-to-end (Playwright, desktop + mobile) | 10 passed |
| Flutter (`flutter test`) | 10 passed; debug APK builds |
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

[Research Lab · budget sweep](docs/screenshots/10-research-lab-dark.png)

Mobile: [field home](docs/screenshots/11-mobile-field-home.png) · [field report](docs/screenshots/12-mobile-field-report.png)

## Relationship to IITF Campus

The engineering core (tenancy, evidence pipeline, optimizer, delivery, offline sync) was first written for the sibling project [IITF Campus](https://github.com/sunnykumar-dev-105/iitf-campus) and adapted here. The two products keep separate domains, datasets, hypotheses and tests; they do not claim two independent inventions of one method.

## Licence

No licence has been chosen yet; until the author adds one, all rights are reserved. Third-party public documents referenced in `docs/SOURCES.md` are not redistributed.

