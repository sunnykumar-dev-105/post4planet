# Decisions — Post4Planet

1. **Reuse the IITF Campus core with attribution.** Tenancy, evidence, optimizer, delivery and sync were written once and adapted here, with a clear statement in the README. Each product has its own domain modules, datasets, hypotheses and tests.
2. **Hierarchy as a site tree with path-prefix jurisdiction.** One mechanism covers central, circle, region and division scoping and makes roll-ups a single pass. No PostGIS: offices need coordinates for display, not spatial queries.
3. **Fresh migrations.** The repository had no deployed database, so migrations were regenerated rather than carrying IITF history.
4. **Fair comparison relaxes ownership, then climate — never type or setting** — and returns "not available" below four peers. A misleading rank is worse than none, especially for low-demand rural offices that must stay open.
5. **BRSR as configurable registry plus derived measures.** Mappings, applicability and evidence requirements are data, so they can be reviewed against the current official framework. The product says *BRSR-adapted*, never certified, and does not assume SEBI applicability to India Post.
6. **Fuel logs create readings.** One source of truth for emissions and BRSR P6-E3; logs keep their own anomaly flags.
7. **Deterministic resilience scenarios** from recorded backup hours and assessments. No external hazard feeds without an authorised integration.
8. **Service floors from the research scenario mapped onto five sample offices** so the sample Decision Studio reproduces the published study through the product. The mapping is labelled fictional.
9. **MapLibre with the open demo basemap** (no key, no account). It needs internet; the hierarchy view is the accessible, offline-friendly alternative. MapLibre is excluded from Vite pre-bundling because pre-bundling breaks its worker in development.
10. **Navy/copper design system with Manrope**, distinct from IITF's green/serif identity; the categorical chart palette was validated for light and dark (lightness, chroma, CVD and normal-vision separation, contrast).
11. **Postal Field app ID `org.post4planet.field`**; same Flutter pins as IITF (connectivity_plus 6, AGP 8.7.3, Gradle 8.10.2, compileSdk 36).
12. **Original study files stay untouched** at `research/` and `tests/` in their original layout; CI regenerates `results.csv` and fails on any diff.
13. **No licence chosen** — the author's decision.
