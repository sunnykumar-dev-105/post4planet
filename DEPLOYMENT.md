# Deployment — Post4Planet

Status: **not deployed.** Everything below is prepared; deploying needs the owner's hosting account.

## What ships

One container image (`Dockerfile`): the PWA is built with Node, then a Python 3.13 image runs Django with gunicorn and serves both `/api` and the PWA. Health check: `GET /api/health/` (200 when the database answers). Migrations run on start (`deploy/entrypoint.sh`); `SEED_DEMO=1` creates the fictional sample workspace.

## Environment

| Variable | Required | Notes |
|---|---|---|
| `DJANGO_SECRET_KEY` | yes | long random string; the app refuses to start without it when `DJANGO_DEBUG` is off |
| `DATABASE_URL` | yes (prod) | `postgres://user:pass@host:5432/db` |
| `DJANGO_ALLOWED_HOSTS` | yes | comma-separated hostnames |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | yes | e.g. `https://p4p.example.org` |
| `EVIDENCE_ROOT` | recommended | persistent volume path (default `/data/evidence` in the image) |
| `EVIDENCE_STORAGE_BACKEND` | optional | Django storage class; install `django-storages` for S3-compatible storage |
| `EVIDENCE_MAX_BYTES`, `EVIDENCE_RETENTION_DAYS` | optional | 15 MB, 30 days |
| `DEMO_WORKSPACE_ENABLED`, `SEED_DEMO` | optional | public sample workspace |
| `SECURE_HSTS_SECONDS`, `SECURE_SSL_REDIRECT` | optional | enable behind HTTPS |
| `ASSISTANT_PROVIDER`, `ASSISTANT_API_BASE`, `ASSISTANT_API_KEY`, `ASSISTANT_MODEL` | optional | the product works fully without them |

Never commit `.env`. `.env.example` lists every variable.

## Local production-like run

```bash
cp .env.example .env      # set DJANGO_SECRET_KEY, DJANGO_DEBUG=0, DJANGO_SECURE_COOKIES=0 for plain http
docker compose up --build # app on http://localhost:8000, PostgreSQL, hourly scheduler
```

## Low-cost hosting options

Any host that runs a Docker image with a persistent disk and a PostgreSQL database works, for example a small VM (Docker Compose as above, Caddy/Nginx for TLS), or a container platform with a managed PostgreSQL add-on and a mounted volume for evidence. Requirements: ~1 GB RAM (OCR models load into memory), 1 vCPU, persistent storage for evidence, a scheduled job running `python manage.py run_maintenance` hourly.

Steps: build and push the image (CI builds it on every push), set the variables above, attach the volume to `/data/evidence`, point the health check at `/api/health/`, run once with `SEED_DEMO=1` if a public sample workspace is wanted.

## Backup and restore

- Database: `pg_dump -Fc "$DATABASE_URL" > p4p-$(date +%F).dump`; restore with `pg_restore --clean --no-owner -d "$DATABASE_URL" p4p-YYYY-MM-DD.dump`.
- Evidence: copy the `/data/evidence` volume (or enable versioning on the object store). Back up database and files together; evidence rows reference file paths.
- Test a restore into a clean environment before relying on backups (not yet exercised).

## Mobile app

```bash
cd mobile
flutter pub get
flutter build apk --debug                 # verified in the build environment
flutter build apk --release               # requires a signing key (android/key.properties) — not configured
```

The Postal Field app (`org.post4planet.field`) takes its server address on the sign-in screen (default `http://10.0.2.2:8000` for the Android emulator). Release builds must use HTTPS; cleartext HTTP is enabled only in the debug manifest.

## PWA

Open the deployed site in Chrome/Edge on Android and choose *Install app*. The service worker precaches the app shell; data requests always go to the server, and offline submissions wait in IndexedDB.

## Map tiles

The Network Explorer map uses the open MapLibre demo basemap, which needs internet access. For offline or production use, self-host vector tiles (for example from OpenStreetMap extracts) or configure an authorised tile provider, and change the style URL in `web/src/pages/Network.tsx`.
