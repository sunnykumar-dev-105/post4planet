# First application release — proposed

Version 0.1 should enable one complete divisional workflow in a clean installation. It is a small operational release, with clearly stated coverage. It is planned; the research scripts in this repository already run.

## User-visible workflow

1. Administrator creates an organisation, one division and office accounts. Define service floors, source and reporting period.
2. Office worker adds monthly electricity/fuel, service availability, access, a quote and evidence. Save permitted drafts offline and sync. Resolve duplicate IDs and conflicting edits; prevent silent overwrites.
3. Division reviewer sees an evidence inbox, validates readings, opens a case and proposes alternatives with costs, effects and evidence status.
4. Finance sets a capital/staff constraint. Plan solver shows a valid or infeasible plan, the base/downside outcomes, service gaps and affected offices. Recreate the published synthetic example exactly.
5. Manager approves one frozen version. Staff record delivery, cost and actual measurements. Reopen failed or uncertain cases.
6. Export a source-linked division sustainability + service report (CSV and PDF or a printable page). Clearly label measured, estimated and missing fields.

## Acceptance

- Empty database onboarding and real sign-in; separate organisations cannot access each other's files, cases or exports.
- Repeat the same offline record across sync retries without double counting. Explicitly resolve a conflicting edit. Test validation and missing data.
- Verify ₹1.85 lakh minimum for the supplied case and the 307/61 counts. Test tighter budgets and staff limits, revised assumptions and unsafe actions. Do not mark unsafe/infeasible choices approved.
- Record amount from quote through approved plan, commitments and actual cost. Re-check remaining funding at approval.
- Save state through refresh, logout and restart. Maintain evidence provenance and revision history.
- Show actual and predicted results in separate fields. Enforce closure evidence; allow negative or inconclusive results.
- Responsive keyboard-accessible UI. Cover error, empty, loading and offline states. Test on a phone and desktop.
- Provide repeatable local startup, migrations, test suite, seeded fictional example, backup/restore and hosting configuration. No paid AI dependency.
- No live postal connection or customer data needed for acceptance. Production pilot requires authorisation and a verified security/operations review.

## Incremental implementation after 0.1

Implement complete environmental, social and governance ledgers, BRSR mappings, cross-office reporting, regional plans, capital lease and procurement conditions, water/waste/community workflows, robust service scenarios, emissions factors and independent verification. Each module must support input → validation → action → results, including failed or missing evidence. Research comparisons run on frozen datasets separate from operations.

## Interface

Mobile: capture evidence, sync queue, my cases, photos of permitted equipment and service observations.
Desktop: division overview, evidence inbox, office registry, case review, scenarios and budgets, delivery, impact, reports, settings.
Use original branding; avoid official government marks and any implication of affiliation. Use readable, high-contrast controls, location context and clear units. Provide Hindi field labels where useful.
