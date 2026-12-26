# Research — Post4Planet

## Background

SIH1754 (Smart India Hackathon 2024, Ministry of Communications / Department of Posts) asked for a digital BRSR platform for the India Post network. The 2024 team project (Mini Juris 2.0, RGIPT) is described in [docs/SOURCES.md](docs/SOURCES.md). This repository is an independent research extension:

> How can a geographically distributed public-service network select, deliver and verify environmental, social, governance and economic improvements with limited evidence, staff and funds, while protecting essential services and rural access?

## Preserved material

`research/` (study.py, scenario.json, results.csv, public_evidence.csv, audit_public.py) and `tests/test_study.py` are kept unchanged; `python -m unittest discover -s tests` passes (5 tests) and CI regenerates `results.csv` and fails on any difference.

## Experiments in the Research Lab

| Experiment | Reference checks | Result (27 Dec 2026) |
|---|---|---|
| Scenario study through the product planner | 17 | 17/17. 307 portfolios fit cost and staff limits; 61 meet all service floors. Payback-only (₹3.05 lakh) and NPV-only (₹3.85 lakh) leave three service gaps; service-constrained best NPV ₹8,23,731.92 (H1A R1A R2A U1A U2A); downside-aware ₹5,33,992.32 (H1C R1B R2A U1B U2A) |
| Minimum protecting budget | 4 | 4/4. ₹1,85,000 and 44 staff hours (R1A + R2A); one rupee less is infeasible with a ₹1 shortfall and a minimal conflict set |
| Public evidence arithmetic | 4 | 4/4. Rural share 90.41% (2025), rented share of departmental offices 77.78% (FY2021–22), ₹10 crore unreconciled in the estates summary (needs the detailed sanction; not an allegation) |
| Fair vs naive comparison (sample workspace) | — | Of 6 offices a naive per-transaction ranking puts in the worst quartile, none is flagged by the peer-group comparison. Fictional data; demonstrates the method only |
| OCR field accuracy (synthetic bills) | — | Shared with IITF Campus: 97–100% field accuracy on generated fictional bills; errors flagged uncertain. Not representative of real bills |
| Offline sync reliability (simulation) | — | Idempotent: 0 duplicates; naive retry: 81 duplicates of 500 at 30% failure |

The sample workspace maps the five fictional scenario facilities onto five sample offices, so the Network Decision Studio shows the same plan as the study. That mapping is for demonstration only.

## Hypotheses

| Hypothesis | Status |
|---|---|
| Financial-only selection breaches service floors that a service-constrained planner protects, at a visible NPV cost | Supported in the synthetic scenario (computational) |
| Peer-group comparison flags fewer low-demand rural offices than naive ranking | Implemented; untested on real data |
| Evidence-linked, context-sensitive recommendations improve appropriate decisions versus a strong service-aware checklist | Untested — requires the matched-reviewer study |

## Planned evaluation (not conducted)

Retrospective decision study with matched reviewers, common cases and time limits; computational comparisons on additional cases with equivalent-spend baselines; a permissioned field implementation study with pre-registered service requirements (see docs/PRODUCT_AND_RESEARCH.md §10). No participant or real postal data exists in this repository.

## Limitations

The scenario's prices, floors and effects are invented. Constant benefits, 8-year horizon, 8% discounting and additive service effects are simplifications. The public records were transcribed manually and need second-reader verification. The fair-comparison thresholds are heuristic. Emission factors are illustrative until verified. Nothing here is India Post performance.
