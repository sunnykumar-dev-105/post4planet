# Product specification — Post4Planet

Derived from [docs/PRODUCT_AND_RESEARCH.md](docs/PRODUCT_AND_RESEARCH.md), [docs/VERSION_01.md](docs/VERSION_01.md) and the master engineering brief. Status per capability: [PROGRESS.md](PROGRESS.md).

## Problem

How can a large, geographically diverse public-service network collect reliable sustainability and service evidence at low cost, distinguish avoidable resource use from justified service needs, choose context-appropriate interventions under limited budgets and staff, and verify the benefits **without degrading affordability, accessibility, coverage, reliability or timeliness**?

## Users and jurisdictions

| Role | Typical scope | Main work |
|---|---|---|
| Central administration | whole network | rules, approvals, BRSR approval, members |
| Circle / regional administrator | circle or region | approvals, oversight, BRSR review |
| Divisional officer | division | triage, planning, assessments, service floors |
| Office manager | one office | monthly reporting, BRSR responses, issues, assets |
| Field staff | one office | fuel logs, bills, meter readings, issues, tasks |
| Finance | network | budgets, expenses, appraisal |
| Sustainability officer | network | evidence verification, indicators, research |
| Auditor | network | verification, audit log, reports |
| Maintenance | division | work orders, asset maintenance |

## Capabilities

1. **Hierarchy and jurisdiction** — configurable central/circle/region/division/office tree; head, sub and branch offices and hubs; jurisdiction-scoped permissions; roll-ups with drill-down to offices, periods and evidence.
2. **Office profiles and fair comparisons** — type, rural/semi-urban/urban setting, climate, ownership and lease end, demand, operating hours, staff, area, backup hours, connectivity, essential services; peer groups that relax ownership then climate, never type or setting; intensities per m², per operating hour and per 1,000 transactions; no ranking when peers < 4; rural low-demand caveat.
3. **BRSR Studio** — nine principles with postal mappings; indicator registry (code, kind, level, unit, definition, method, source indicators or derived measures, applicability, evidence requirement); computed values, verified share, coverage and missing offices; qualitative responses with submit/review by another person; versioned report snapshots with approval and CSV/JSON export; explicit "not official" framing.
4. **Evidence and field capture** — as IITF Campus (validation, fingerprints, duplicates, quality, OCR, confirmation, verification, retention), plus fuel receipts and meter readings for offices.
5. **Environmental operations and fleet** — electricity, solar, generator diesel, water, waste, emissions with factor provenance; vehicles, routes (rural/essential), fuel logs that create fuel readings and flag odometer and efficiency anomalies.
6. **Field operations** — power outage, connectivity, vehicle, counter-service, building and access issues; routing, SLAs, repair evidence, verification, reopen.
7. **Public-service protection** — floors for operating hours, rural access, essential services, coverage, delivery reliability, staff workload, accessibility and continuity, used as hard constraints by the planner.
8. **Network Decision Studio** — CP-SAT planning (budgets, staff, groups, dependencies, mandatory, service floors, robust and multi-objective), explanations, cost of protection versus financial-only, sensitivity, infeasibility diagnosis, approval of frozen inputs, conversion into funded projects.
9. **Resilience Centre** — recorded hazard assessments (exposure × vulnerability) for flood, heat, outage, connectivity, transport and building risk; continuity scenarios computed from backup hours and assessments; no external feeds unless an authorised integration is configured.
10. **Delivery, impact, social, governance, economics, reports, research, assistant, offline** — as in IITF Campus, adapted to postal roles.
11. **Postal Field app** — fuel log, bill/meter capture, field issue with photo, work orders, QR asset lookup and maintenance, monthly checklist, offline queue.

## Constraints

No customer financial details, Aadhaar numbers, addresses or tracking histories. No live postal-system integration without authorisation. No government branding or implied affiliation. Works without paid AI services.
