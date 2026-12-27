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

## Release hardening (27 December 2026)

14. **Strict research verification instead of `git diff`.** The original scripts run unchanged in a temporary copy. Every output cell must match the committed CSV exactly, with no numeric tolerance. CRLF and BOM differences are reported but do not fail, because they depend on checkout settings, not on the research. Committed evidence is restored to its original bytes.
15. **Offline items belong to a user, an organisation and a server.**
   - Items are never sent under another identity.
   - Items without an owner (from before this change) are kept and must be claimed explicitly.
   - A 401 stops syncing without deleting anything.
   - Records that depend on a photo wait for the server to acknowledge it, and are blocked if the photo is refused.
16. **Sample workspace: read-only by default, not disposable per visitor.**
   - Per-visitor workspaces would mean seeding (with OCR) on every visit.
   - A read-only shared sample plus a sandbox mode with limits and scheduled resets gives the same protection at a fraction of the cost.
   - The guard is middleware, so it covers every endpoint, including function views and bearer tokens.
17. **Organisation purge deletes files after commit.** Resets and deletions must not leave documents on disk. Deleting after commit means a rolled-back purge never loses files.
18. **Cache only what the field form needs.** The mobile app caches the signed-in profile and the office list, per server, organisation and user, so reporting works after an offline start. Nothing else is cached, and the cache is cleared on sign-out or session expiry.
19. **Container checks report through annotations.** GitHub job logs need sign-in to read, so `ci_integration.sh` reports failures and the application log tail as workflow annotations.

