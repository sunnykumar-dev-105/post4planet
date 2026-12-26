# Architecture — Post4Planet

Same deployment shape as IITF Campus: one Django application serving the API and the built PWA, PostgreSQL in production, private file storage, and a Flutter client. The shared core is documented in the IITF Campus ARCHITECTURE.md; this file covers what differs.

```
Browser PWA (React, Tailwind, ECharts, MapLibre)      Postal Field (Flutter, sqflite)
            │ session + CSRF                                  │ bearer token
            ▼                                                 ▼
Django 6 + DRF ── core · accounts · evidence · operations · esg · finance · decisions · delivery
                  impact · care · research · assistant · reports
                  network (OfficeProfile, benchmark, tree, map)
                  brsr (Principle, Indicator, Response, BrsrReport, compute, checklist)
                  fleet (Vehicle, Route, FuelLog → Reading)
                  resilience (HazardAssessment, summary, simulate)
            │
PostgreSQL / SQLite · private evidence storage
```

## Hierarchy and jurisdiction

`Site` rows form the tree (`central → circle → region → division → head_office | sub_office | branch_office | sorting_hub`) with a materialised `path`. `Membership.scope_site` limits every site-linked query to `path__startswith=scope.path`; models linked indirectly declare `site_field` (`vehicle__office`, `project__site`). The tree endpoint aggregates readings, offices, rural offices, reporting coverage, open issues and failing service floors to every ancestor in one pass.

## Fair comparison

`apps/network/benchmark.py` computes 12-month kWh per m², per operating hour and per 1,000 transactions. The peer group uses kind + setting + climate + ownership, then drops ownership, then climate; kind and setting are never relaxed. With fewer than four peers it returns a reason instead of a ranking. Verdicts use the peer interquartile range (outside Q1/Q3 ± 1.5 IQR).

## BRSR computation

`compute_indicators(org, scope, start, end)` evaluates every active indicator for the scope's offices. It applies the applicability rules, then computes the value either from operational indicator codes or from a derived measure: `CALC.GHG`, renewable share, rural share, accessible offices or resilience coverage. It returns the verified share, coverage, up to ten missing offices and a status (complete ≥ 95% coverage, partial, missing, not applicable). Qualitative items take their status from the latest response. Snapshots freeze the computed data; approval requires a different person.

## Fleet

Saving a `FuelLog` (API, sync or seed) computes the distance since the previous odometer reading. It flags a decreasing odometer, and km/L outside 0.5–2× the vehicle's median. It also creates a `Reading` for diesel or petrol at the vehicle's office, so the emissions inventory and BRSR P6-E3 include fleet fuel. Offline field logs use the `fuel_log` sync kind.

## Resilience scenarios

`simulate` is deterministic. Outage hours lost = max(0, duration − backup hours); connectivity failures stop digital services for the duration; flood, transport and building scenarios affect only offices recorded with exposure ≥ 3; heat reduces hours where vulnerability ≥ 4. Results include rural offices disrupted and suggested candidate actions.

## Research engine

`apps/research/algorithms.py` maps `research/scenario.json` onto the product's optimizer and ports the study's two greedy heuristics. Results are checked against `research/results.csv` (17 checks), the ₹1.85 lakh boundary (4) and the public-evidence arithmetic (4).
