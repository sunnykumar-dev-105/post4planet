# Decisions — Post4Planet

## Public access and release (28 December 2026)

- **Demo is the front door.** `/app/` and the phone app open or offer the fictional demo without an account. It never touches a real workspace (browser IndexedDB on the web, an in-memory workspace on the phone). Real workspaces keep authentication, RLS and roles unchanged.
- **Email verification stays on.** The built-in Supabase mailer cannot reach outside addresses, so the product says so and offers administrator-created accounts instead of weakening sign-up.
- **No advertised artifact that does not exist.** The website's Android button is driven by GitHub Releases at view time and only links a published, non-draft, non-prerelease APK; CI artifacts are never used as download links.
- **Release builds need the owner's key.** Gradle refuses a release build without one; debug signing for releases requires an explicit local opt-in, and the release workflow rejects debug-signed APKs. Keys stay outside Git.
- **One APK per ABI.** Split builds with code shrinking keep downloads near 28–39 MiB instead of one large universal APK.
- **Errors are for people, details for logs.** Research runs and sync return plain messages; stack traces go to the server log only.
- **`glob` override for `workbox-build`.** Fixes the npm audit findings without changing the PWA plugin or its precache output (file lists compared before and after).

## Cloud edition (v0.3)

- **Publishable key only; the database decides.** The browser never holds a privileged key. Every rule (scope, capability, segregation of duties) is enforced in RLS and SECURITY DEFINER functions with `search_path = ''`; the UI hides actions only for convenience.
- **Demo in the browser, not a public shared workspace.** A shared public database would invite abuse and anonymous admin actions. The demo mirrors the SQL rules in IndexedDB and is tested against the same scenarios.
- **Exact solver in the browser, exact check on the server.** Postgres cannot run CP-SAT on the free tier; the server re-evaluates the submitted selection on a hashed snapshot and records optimality only as the solver's claim.
- **Explicit Pages rewrites.** Pages applies `_redirects` even when a file exists, so client routes are listed one by one (parametric routes become a splat under their own prefix).
- **Field app talks to Supabase over plain HTTPS.** A small client (Auth, PostgREST, Storage) keeps the dependency list short, makes every request testable with a mock client and makes it obvious that only the publishable key is involved. The phone refuses secret and service-role keys outright.
- **On-device OCR on the phone.** ML Kit's Latin model runs on the device at no cost; like the web, its output is a suggestion copied only on request and confirmed by a person, then verified by someone else on the web.
- **Self-hosted OCR.** tesseract.js and its model are served from the same origin so no image goes to a third party; results are suggestions a person must confirm.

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

