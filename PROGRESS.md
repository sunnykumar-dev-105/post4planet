# Progress — Post4Planet

Last updated: 27 December 2026. ✅ implemented and tested · 🟡 implemented, partly verified · ⛔ blocked on external action.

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
| M8 Deployment preparation | 🟡 Docker/Compose/CI written, not executed locally; not deployed |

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

1. Run the Postal Field app on a device; add widget tests.
2. Execute Docker Compose and CI on GitHub.
3. Self-host map tiles (or configure an authorised tile provider) for fully offline maps.
4. Calibrate fair-comparison thresholds and BRSR mappings with real, authorised office data and current official definitions.
5. Replace illustrative emission factors with verified current values.
