# Post4Planet — Postal Network Sustainability and Service Intelligence

Independent research and engineering continuation of the team's 2024 Smart India Hackathon project for **SIH1754**, A Digital BRSR Platform for India Post Network.

**Status (26 December 2026):** research foundation, checked public-source data and an executable constrained-planning experiment. The new operational web application and field validation are planned. No official deployment or field savings are claimed.

## Research question

How can a geographically distributed public-service network select, deliver and verify environmental, social, governance and economic improvements with limited evidence, staff and funds, while protecting essential services and rural access?

The intended platform connects offline reporting, validated BRSR indicators, contextual assessment, alternative interventions, budget decisions, implementation and measured outcomes. Postal operations are its focus. Financial and service records remain separate from customer identities.

## Read and reproduce

- [Optimised problem statement and full product specification](docs/PRODUCT_AND_RESEARCH.md)
- [Source register and research boundaries](docs/SOURCES.md)
- [Version 0.1 implementation checklist](docs/VERSION_01.md)
- [Synthetic scenario inputs](research/scenario.json)
- [Computed results](research/results.csv)
- [Dated public evidence](research/public_evidence.csv)

Python 3.10+; standard library only for the research experiment.

```bash
python research/audit_public.py
python research/study.py --csv research/results.csv
python research/study.py --budget 180000
python -m unittest discover -s tests -v
```

The scenario models five fictional postal facilities and eleven candidate actions. It compares payback-based and NPV-based plans with service-constrained and downside-aware choices. Among 307 combinations fitting the illustrative cost and staff limits, 61 also satisfy every stated service constraint. These are computational results on synthetic inputs, not measured performance at India Post.

## Provenance

The 2024 winning entry was a team project, Mini Juris 2.0 (RGIPT). RGIPT's annual report and announcement confirm the result and the team members, including Sunny Kumar. This repository records the subsequent independent research extension. It does not distribute original shared hackathon source code or confidential records. The original team's contributions and licence rights remain separate.

See the [RGIPT annual report, FY 2024–25, p.147](https://www.rgipt.ac.in/pdf/Annual-Reports/2024-25.pdf#page=151).

## Development

The planned application is described in the specification. The first release will be a working, persistent implementation of the intake → validation → decision → implementation → verification cycle for a postal division. It will grow into a network-wide BRSR and sustainability platform. Independent pilot data and local service rules are required for operational recommendations.
