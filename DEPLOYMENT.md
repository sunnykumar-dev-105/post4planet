# Deployment — Post4Planet

## Cloud edition on free hosting

Cloudflare Pages (website + `/app/`) and Supabase Free. Owner steps, free-tier limits and pausing: [CLOUD.md](CLOUD.md#owner-setup-once-per-project-nothing-here-needs-payment).

Status: **not deployed.** The image, configuration and checks below are prepared. Deploying needs a hosting account chosen and authorised by the owner; no paid service or new account has been set up.

## Public project website (Cloudflare Pages)

The static project website lives in `site/` (no build step, no external assets, security headers in `site/_headers`).

| | |
|---|---|
| Production URL | https://post4planet.pages.dev/ |
| Cloudflare Pages project | `post4planet` (Direct Upload, Free plan) |
| Routes | `/` project page · `/app/` application status (no live app yet) · `/mobile/` Android status · unknown paths return the 404 page |
| First deployed | 27 December 2026, by the owner through the dashboard, from `dev/0.3` |

Redeploy by uploading the contents of `site/` to the **existing** project. Do not create a new project; that would change the URL.

- Dashboard: Workers & Pages → `post4planet` → Create deployment → upload a zip of `site/` (for example `git archive --format=zip -o site.zip HEAD:site`).
- CLI (once a token exists): `npx wrangler pages deploy site --project-name post4planet --branch main`. Use an API token restricted to **Account → Cloudflare Pages → Edit** for this one account, kept in the `CLOUDFLARE_API_TOKEN` environment variable and never committed.

After each deployment, check `/`, `/app/`, `/mobile/`, a missing path (expect 404) and the response headers.

## What ships

One container image (`Dockerfile`). Node builds the PWA, then a Python 3.13 image runs Django under gunicorn and serves both `/api` and the PWA (static files via WhiteNoise).

- Migrations run on start (`deploy/entrypoint.sh`).
- `SEED_DEMO=1` creates the fictional sample workspace.
- The image runs as an unprivileged user and declares a `HEALTHCHECK`.

On every push, CI's `docker` job runs `deploy/ci_integration.sh` against PostgreSQL 17. It verifies:

1. the image builds;
2. migrations and seeding succeed, and `/api/health/` responds;
3. the SPA, a hashed asset and the deep-link fallback are served;
4. anonymous API access is refused;
5. registration, token sign-in and representative APIs work;
6. evidence uploads and downloads come back byte-identical;
7. the sample workspace is read-only;
8. the database and the evidence volume survive a container restart;
9. a `pg_dump` / `pg_restore` round trip keeps records and files usable;
10. the application log contains no tracebacks.

## Environment

| Variable | Required | Notes |
|---|---|---|
| `DJANGO_SECRET_KEY` | yes | Long random string. The app refuses to start without it when `DJANGO_DEBUG` is off. |
| `DATABASE_URL` | yes (prod) | `postgres://user:pass@host:5432/db`. SQLite is for development only. |
| `DJANGO_ALLOWED_HOSTS` | yes | Comma-separated hostnames. |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | yes | e.g. `https://p4p.example.org` |
| `DJANGO_SECURE_COOKIES` | default on | Secure session and CSRF cookies. Set `0` only for plain-http local testing. |
| `SECURE_SSL_REDIRECT`, `SECURE_HSTS_SECONDS` | recommended | Enable once HTTPS works end to end (start HSTS small, e.g. `3600`). |
| `EVIDENCE_ROOT` | recommended | Persistent volume path (default `/data/evidence` in the image). |
| `EVIDENCE_STORAGE_BACKEND` | optional | Django storage class; install `django-storages` for S3-compatible storage. |
| `EVIDENCE_MAX_BYTES`, `EVIDENCE_RETENTION_DAYS` | optional | Defaults: 15 MB and 30 days. |
| `OCR_ENABLED` | optional | Default on. Off means manual entry only. |
| `DEMO_WORKSPACE_ENABLED` | optional | Public sample workspace. **Default off** unless `DJANGO_DEBUG`. |
| `DEMO_READ_ONLY` | optional | **Default on** outside DEBUG. See the next section. |
| `DEMO_UPLOAD_MAX_BYTES`, `DEMO_MAX_EVIDENCE_FILES`, `DEMO_WRITES_PER_HOUR`, `DEMO_SESSION_SECONDS` | optional | Sandbox limits. Defaults: 2 MB, 400 files, 600 writes/hour, 2 h. |
| `DEMO_RESET_HOURS` | optional | `run_maintenance` rebuilds the sample once it is this old. `0` (default) disables; compose sets 24. |
| `SEED_DEMO` | optional | `1` seeds the sample on start (only if it does not exist). |
| `ASSISTANT_PROVIDER`, `ASSISTANT_API_BASE`, `ASSISTANT_API_KEY`, `ASSISTANT_MODEL` | optional | The product works fully without them. |
| `THROTTLE_AUTH`, `THROTTLE_UPLOAD`, `THROTTLE_PUBLIC` | optional | Rate limits. Defaults: 20/min, 60/min, 60/min. |

Never commit `.env`. `.env.example` lists every variable.

## Public sample workspace

Sample accounts are shared by every visitor, so they are fenced off (`backend/apps/core/demo.py`, tests in `backend/tests/test_demo_security.py`):

- **Off by default** in production settings. Enable it explicitly with `DEMO_WORKSPACE_ENABLED=1`.
- **Read-only by default.** Visitors can open every screen, but every write is refused except signing in or out.
- **Sandbox mode** (`DEMO_READ_ONLY=0`, used for local development and end-to-end tests) still refuses:
  - administration, members and invitations
  - password and account deletion
  - device keys, bulk import and research setup
  - all deletes
  - the external assistant

  It also caps upload size, stored evidence files and writes per hour. Anything a visitor adds is visible to other visitors until the next reset, and the banner says so.
- **No reach into real data.**
  - Sample sessions last 2 hours.
  - Sample login never signs in a person who also belongs to a real workspace.
  - Sample and real workspaces cannot be joined by invitation.
  - Organisation scoping prevents reading other workspaces.
- **Reset.** `python manage.py seed_demo --reset` rebuilds the sample and deletes its stored files. `DEMO_RESET_HOURS` does this automatically from the scheduler.
- **Limitation.** The hourly write counter uses the per-process local cache, so with several gunicorn workers the effective limit is workers × `DEMO_WRITES_PER_HOUR`. Use a shared cache (Redis or the database cache) if that matters.

## Local production-like run

```bash
cp .env.example .env      # set DJANGO_SECRET_KEY, DJANGO_DEBUG=0, DJANGO_SECURE_COOKIES=0 for plain http
docker compose up --build # app on http://localhost:8000, PostgreSQL, hourly scheduler
# optional sample: DEMO_WORKSPACE_ENABLED=1 SEED_DEMO=1 docker compose up
```

## HTTPS

Terminate TLS in front of the container, for example:

- Caddy on a VM, which obtains certificates automatically;
- Nginx with certbot;
- the hosting platform's own TLS.

Then:

1. Forward `X-Forwarded-Proto`. The app trusts it when secure cookies are on.
2. Set `DJANGO_ALLOWED_HOSTS` and `DJANGO_CSRF_TRUSTED_ORIGINS` to the public `https://` origin.
3. Turn on `SECURE_SSL_REDIRECT=1`, then raise `SECURE_HSTS_SECONDS` gradually.

Example `Caddyfile`:

```
p4p.example.org {
    reverse_proxy app:8000
}
```

The service worker and camera capture need HTTPS outside `localhost`.

## Resources and hosting

Any host that runs a Docker image with a persistent disk and PostgreSQL works. Examples:

- a small VM running the compose file above, with a TLS proxy;
- a container platform with managed PostgreSQL and a mounted volume.

| Resource | Minimum | Why |
|---|---|---|
| Memory | ~1 GB for the app container (2 workers) | OCR (ONNX) models load into memory on first use; CP-SAT runs in-process |
| CPU | 1 vCPU | OCR and plan runs are CPU-bound for a few seconds each |
| Database | PostgreSQL 15+ (tested on 17), ~1 GB to start | |
| Disk | Persistent volume for `/data/evidence`, sized for evidence (≤15 MB per file) | Must survive redeploys |
| Scheduler | `python manage.py run_maintenance` hourly | Escalations, retention purge, sample reset |

Health check: `GET /api/health/` returns `200 {"status":"ok","database":"ok"}`, or `503` when the database is unreachable. Point the platform's liveness and readiness probes at it. Logs go to stdout; secrets and tokens are redacted by `apps.core.logging.RedactFilter`.

Deploy steps:

1. Build and push the image.
2. Set the variables above.
3. Attach the volume at `/data/evidence`.
4. Point the health check at `/api/health/`.
5. Schedule `run_maintenance`.
6. Create the first administrator by registering through the web app.

## Backup and restore

- **Database.** Back up with `pg_dump -Fc "$DATABASE_URL" > p4p-$(date +%F).dump`. Restore into an empty database with `pg_restore --no-owner -d "$DATABASE_URL" p4p-YYYY-MM-DD.dump`, or use `--clean` over an existing one.
- **Evidence.** Copy the `/data/evidence` volume, or enable versioning on the object store. Back up the database and the files at the same time, because evidence rows reference file paths.
- **What has been tested.** CI's container job dumps the database, drops it, restores it and checks that a previously uploaded evidence file is still listed and downloadable. That is the only restore exercise so far. Test a restore on your own host before relying on it.
- **Suggested schedule.** Nightly database dump and evidence sync to separate storage, 14 daily plus 8 weekly copies, and a quarterly restore drill.

## Mobile app

```bash
cd mobile
flutter pub get
flutter analyze && flutter test
flutter build apk --debug       # output: mobile/build/app/outputs/flutter-apk/app-debug.apk
```

- **CI builds.** CI builds the debug APK on every push and attaches it to the run as an artifact (`p4p-debug-apk`, kept 14 days).
- **Installing.** Enable installation from unknown sources on the device, then either run `adb install -r app-debug.apk` or open the file on the phone.
- **Debug builds** use the Android debug key and allow cleartext HTTP, for emulator use (`http://10.0.2.2:8000`).
- **Release builds** (`flutter build apk --release` / `appbundle`) need a signing key referenced from `android/key.properties`. That file and the keystore must stay outside Git; both are in `.gitignore`. Release builds must point at an HTTPS server.
- **Device testing.** Not performed; see TEST_REPORT.md.


Android releases (cloud edition): `node mobile/tool/build_apks.mjs` builds signed, split-per-ABI release APKs once the owner's signing key is configured outside Git; publishing goes through a GitHub Release from an `android-v*` tag. See [mobile/RELEASING.md](mobile/RELEASING.md). The project website's download button links only to APKs in a published release.

## PWA

Open the deployed site in Chrome or Edge on Android and choose *Install app*.

- The service worker precaches the app shell; data requests always go to the server.
- Offline submissions wait in IndexedDB, bound to the signed-in user, organisation and server.
- Photo-dependent records are sent only after the server acknowledges the photo.

## Map tiles

The Network Explorer map uses the open MapLibre demo basemap, which needs internet access. For offline or production use, self-host vector tiles (for example from OpenStreetMap extracts) or configure an authorised tile provider, and change the style URL in `web/src/pages/Network.tsx`.
