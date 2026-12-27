# Cloud edition (v0.3 preview)

Post4Planet at **https://post4planet.pages.dev/app/** — a network-first web app on free hosting. The research website stays at https://post4planet.pages.dev/.

Status on 28 December 2026: implemented and tested in CI (https://github.com/sunnykumar-dev-105/post4planet/actions/runs/52158588900). **Not yet deployed**: the live site serves the earlier package until the owner re-uploads `cloud/pages/out`. No cloud workspace is connected yet; the public app is a fictional demo that runs in the visitor's browser.

## How it works

| Part | What it is |
|---|---|
| `cloud/app` | Vite + React 19 + TypeScript PWA, base `/app/`. Installable, offline-capable (service worker; precache excludes the OCR engine). |
| Demo backend | `src/data/local`: IndexedDB in the visitor's browser. Northfield Circle (fictional): 2 regions, 4 divisions, 29 offices; Riverside Division holds the five study facilities; nine personas with different jurisdictions. Applies the same rules as the database (guards, capabilities, segregation of duties, plan re-check). Nothing is sent anywhere. |
| Cloud backend | `src/data/cloud/supabaseBackend.ts`: Supabase with the **publishable key only**. Authorisation is decided by Row Level Security and SECURITY DEFINER functions, never by the browser. |
| Database | `cloud/supabase/migrations` (Postgres). `npm run bundle` writes one file, `supabase/.out/apply-all.sql`, for the SQL Editor. |
| OCR | tesseract.js, engine and English model served from `/app/ocr/` (same origin). Images never leave the device for recognition. Every figure is confirmed by a person, then verified by someone else. |
| Planning | Exact branch-and-bound in the browser; the database re-evaluates the selection on the frozen, hashed input snapshot (`app.evaluate`) before a plan can be submitted, and again checks staleness at approval. "Optimal" is recorded as the solver's claim, not re-proved by the server. |
| Offline | Field writes carry client UUIDs and go through a queue bound to (server, user, organisation); retries are idempotent (`on conflict do nothing`); an item waiting for a photo is sent after the photo; rejections are kept and shown, never dropped. Queued here: weekly service reports, disruptions, evidence, indicator values, fuel logs. |
| Hosting | `cloud/pages/build.mjs` composes website + app into `cloud/pages/out` with `_headers` (the website keeps `default-src 'none'`; `/app/*` detaches it and gets its own CSP) and explicit `_redirects` for client routes (a `/app/*` splat would capture assets on Pages). |

Access model: every membership has a jurisdiction (whole network, circle, region, division or office); rows are visible and writable only inside it (app.in_scope), with units above shown by name only (app.is_ancestor); budgets must cover the plan's jurisdiction. Tables are `revoke all` then narrow grants; insert guards overwrite server-controlled fields (author, status, timestamps); evidence lives in a private bucket at `<org>/<evidence id>/<file>`; anonymous sign-ins are refused everywhere.

## Owner setup (once per project; nothing here needs payment)

1. **Database.** In `cloud`: `npm ci && npm run bundle`. Open the Supabase dashboard for project `cytqdtddprnxsmxdpejw` → SQL Editor, paste `cloud/supabase/.out/apply-all.sql`, run it once on the empty project. (It creates tables, policies, functions and the private `evidence` bucket.)
2. **Auth.** Authentication → Providers: keep Email enabled. Decide on "Confirm email" (on is safer). The built-in mailer sends about 2 emails per hour; for real invitations configure your own SMTP under Authentication → SMTP. Add `https://post4planet.pages.dev/app/` to Authentication → URL Configuration → Redirect URLs.
3. **App keys (local only).** Copy `cloud/app/.env.example` to `cloud/app/.env.local` (ignored by Git) and fill `VITE_SUPABASE_PUBLISHABLE_KEY`. Never put a service-role/secret key or database password there or in chat.
4. **Build and upload.** In `cloud/app`: `npm ci && npm run build && node ../pages/build.mjs`. In Cloudflare → Workers & Pages → `post4planet` → Create deployment → upload the folder `cloud/pages/out`. The build adds your Supabase URL to the app's CSP automatically.
5. **First administrator.** Open `https://post4planet.pages.dev/app/?start`, create an account, then "Start a new organisation". Invite others from Workspace; the invitation link is shown once.

Without step 3 the uploaded app is demo-only and says so on its start screen.

## Field app (Flutter, cloud edition)

`mobile/` now opens in the cloud edition by default; the self-hosted server edition is still available from the sign-in screen ("Use a self-hosted server instead") and is unchanged.

- **Flow** — office-first inside a jurisdiction: **Offices** lists the offices in your scope for last week, disrupted first, then report due, then reported; an office leads to the weekly service report (empty = missing, never zero) and disruption reports with a photo. **Fleet** (roles with `fuel.log`) lists vehicles in scope, scans vehicle or office tags (plain label/code, optionally `P4P:` prefixed) and records fuel fills with on-device receipt reading; **Capture** uploads bills and meter photos with unconfirmed suggestions; **Sync** shows the outbox.
- **Look** — navy and copper console, status bar on each office card, jurisdiction shown under every title.
- **Cloud client** — plain HTTPS to Supabase Auth, PostgREST and Storage (`lib/cloud/cloud_api.dart`); no SDK. Only a publishable key is accepted: the sign-in screen refuses `sb_secret_…` keys and JWTs whose role is not `anon`, and only `https://<ref>.supabase.co` addresses. The session lives in the platform keystore and is discarded if it belongs to another project. Tokens refresh before expiry and once on a 401.
- **Offline** — the existing scoped SQLite queue (user, workspace, project) holds service_reports, disruptions, fuel_logs, evidence. Photos are copied into the app's folder, checked (JPEG/PNG/WebP/PDF, 5 MB) and hashed; they are uploaded first, then their evidence row, then the record that points to them. Every insert carries its client id with `on_conflict=id` + `resolution=ignore-duplicates`, so a retry after a lost reply is a no-op. Refusals are kept with the server's reason; unique-constraint conflicts are shown as "already recorded" and not retried.
- **OCR** — Google ML Kit text recognition (Latin model, on the phone; free, no network call for recognition). Suggestions use the same patterns as the web app, are copied into the form only when the person taps "Copy into the form", require a "I checked…" tick, and are stored in `evidence.ocr` as unconfirmed. Confirmation and independent verification stay in the web app.
- **Roles** — tabs follow a mirror of `app.role_capabilities` for convenience only; the database decides every write.
- **Build with a workspace preset** (both values are public): `flutter build apk --dart-define=SUPABASE_URL=https://<ref>.supabase.co --dart-define=SUPABASE_PUBLISHABLE_KEY=sb_publishable_…`. Without them the person types both on the sign-in screen.
- **Not verified**: no physical phone and no emulator run of the cloud edition yet (camera, QR scanning, ML Kit and real Supabase sign-in are untested on a device). The debug APK builds; no signed release exists. There is no on-phone demo workspace; the fictional demo is the web app.

## How this differs from the sister product

The two products share infrastructure (Supabase client pattern, scoped offline queue, OCR confirmation rule, Pages build) but not product experience.

| | IITF Campus (campus-first) | Post4Planet (network-first) |
|---|---|---|
| Unit of work | A place: campus › building › room | An office inside a jurisdiction: circle › region › division › office |
| Access model | Organisation-wide roles; confidential reporters hidden | Every membership has a jurisdiction; rows visible and writable only inside it |
| Web home | Today: role worklists for one campus | Network: hierarchy drill-down, schematic map, service KPIs |
| Main field record | Problem report with photo, meter reading | Weekly service report (missing ≠ zero), disruption, fuel fill |
| Distinct modules | Spaces (bookings), Campus Care, Missions for student teams, Roadmap | Continuity, BRSR-adapted reporting completeness, fleet and fuel, peer benchmarking |
| Planning | Campus decision studio with protected service requirements (for example step-free routes) | Service-constrained investment round per division, covering budgets |
| Phone navigation | Campus · Report · Repairs/Missions · Mine; outbox in the app bar | Offices · Fleet · Capture · Sync; jurisdiction under every title |
| Look | Light paper and forest green, rounded cards | Navy and copper console, status bars on office cards |
| QR tags | Room codes (`IITF:SCI-L2`) | Vehicle labels and office codes (`P4P:RV-02`) |

## Free-tier limits (checked 27 December 2026 on the providers' pricing pages)

| Service | Limit that matters | What happens |
|---|---|---|
| Supabase Free | 2 active projects; 500 MB database; 1 GB file storage; 50 MB per upload (app limit 5 MB); 5 GB egress; 50,000 monthly active users | Over quota: requests are restricted; nothing is billed without upgrading |
| Supabase Free | **Paused after 1 week without activity** | The demo is unaffected (browser only). A paused cloud workspace is restored from the dashboard; data is kept |
| Supabase Auth | Built-in email about 2 per hour | Use your own SMTP for more |
| Cloudflare Pages Free | 500 deployments/month; 20,000 files; 25 MiB per file; `_headers` 100 rules; `_redirects` 2,000 static + 100 dynamic | The package is about 50 files, 16 MiB, largest file 3.7 MiB |

The app also limits itself: per-workspace evidence quota, 5 MB files (photos are reduced in the browser), and hourly rate limits on reports and uploads in the database.

## Not supported (honestly)

- No server-side OCR, no AI services, no email sending other than Supabase Auth's own messages.
- No background jobs: overdue escalation and retention purges from the Django edition are not in the cloud edition.
- Optimality is not re-proved by the server; the Django/OR-Tools edition remains the reference solver.
- Seeded demo evidence records have no files; the demo cannot share data between browsers (export/import a JSON file instead).
- Not tested on a physical phone or camera; browser journeys run in Chromium emulation only; Flutter journeys run as widget tests against a stand-in server.
- The BRSR-adapted indicators (Post4Planet) are not the official BRSR format and are not assured.

## Tests

| Suite | Count | Where |
|---|---|---|
| Database: RLS, cross-organisation and cross-jurisdiction negatives, workflows | 21 | `cloud/supabase/tests` — PGlite locally; PGlite **and PostgreSQL 17** in CI |
| Mutation checks (weakened policies/guards must fail the suite) | 10 | `npm run test:mutations` |
| App unit tests | 33 | `cloud/app` vitest |
| Flutter field app (unit, sync against an in-memory Supabase stand-in, widget journeys) | 38 | `mobile/test` (includes the 10 existing queue tests) |
| Browser journeys (axe, overflow, real in-browser OCR, offline, deep links) at phone, tablet, desktop | 33 | `cloud/app/e2e`, against the packaged folder via `cloud/pages/serve.mjs` |
