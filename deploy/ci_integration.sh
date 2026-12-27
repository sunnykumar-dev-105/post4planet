#!/usr/bin/env bash
# Container integration check, run by CI (and runnable locally with Docker):
# build the production image, start it against PostgreSQL, then verify migrations, seeding, health, static assets,
# authentication, representative APIs, the sample-workspace guard, evidence upload, and that the database and
# evidence volume survive a container restart. Any failed check or server traceback fails the job.
set -euo pipefail

NAME=${NAME:?set NAME (image and database name)}
DEMO_ROLE=${DEMO_ROLE:?set DEMO_ROLE (a role present in the sample workspace)}
PORT=${PORT:-8000}
BASE="http://localhost:${PORT}"
NET="${NAME}-ci-net"
WORK=$(mktemp -d)
JAR="$WORK/cookies"
SECRET=$(python3 -c "import secrets; print(secrets.token_urlsafe(50))")

cleanup() {
  docker logs "${NAME}-app" >"$WORK/app.log" 2>&1 || true
  echo "----- application log (last 80 lines) -----"; tail -n 80 "$WORK/app.log" || true
  docker rm -f "${NAME}-app" "${NAME}-db" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  docker volume rm "${NAME}-evidence" "${NAME}-pgdata" >/dev/null 2>&1 || true
}
trap cleanup EXIT

annotate_log() {
  # Surface the end of the application log as a CI annotation (job logs need sign-in to read; annotations do not).
  [ -n "${GITHUB_ACTIONS:-}" ] || return 0
  docker logs "${NAME}-app" 2>&1 | grep -v '^\s*$' | tail -n 25 | sed 's/%/%25/g' | awk 'BEGIN{ORS="%0A"} {print}' >"$WORK/annot" || true
  echo "::error title=application log tail::$(cat "$WORK/annot")"
}
fail() {
  echo "FAIL: $*" >&2
  [ -n "${GITHUB_ACTIONS:-}" ] && echo "::error title=container integration::$*"
  annotate_log
  exit 1
}
trap 'fail "command failed (line $LINENO): $BASH_COMMAND"' ERR
ok() { echo "ok - $*"; }
json() { python3 -c "import json,sys; d=json.load(sys.stdin); print(eval(sys.argv[1], {}, {'d': d}))" "$1"; }

docker build -t "${NAME}:ci" . || fail "docker build failed"
docker network create "$NET" >/dev/null
docker run -d --name "${NAME}-db" --network "$NET" -e POSTGRES_DB="$NAME" -e POSTGRES_USER="$NAME" -e POSTGRES_PASSWORD=ci \
  -v "${NAME}-pgdata:/var/lib/postgresql/data" postgres:17-alpine >/dev/null
for _ in $(seq 1 30); do docker exec "${NAME}-db" pg_isready -U "$NAME" >/dev/null 2>&1 && break; sleep 2; done
docker exec "${NAME}-db" pg_isready -U "$NAME" >/dev/null || fail "PostgreSQL did not start"

start_app() {
  docker run -d --name "${NAME}-app" --network "$NET" -p "${PORT}:8000" \
    -e DATABASE_URL="postgres://${NAME}:ci@${NAME}-db:5432/${NAME}" -e DJANGO_SECRET_KEY="$SECRET" \
    -e DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1 -e DJANGO_CSRF_TRUSTED_ORIGINS="$BASE" \
    -e DJANGO_SECURE_COOKIES=0 -e DEMO_WORKSPACE_ENABLED=1 -e SEED_DEMO="$1" \
    -v "${NAME}-evidence:/data/evidence" "${NAME}:ci" >/dev/null
  for _ in $(seq 1 90); do
    curl -fsS "$BASE/api/health/" >"$WORK/health.json" 2>/dev/null && return 0
    [ "$(docker inspect -f '{{.State.Running}}' "${NAME}-app")" = "true" ] || fail "container exited during startup"
    sleep 3
  done
  fail "health endpoint did not respond"
}

start_app 1
ok "migrated, seeded and healthy: $(cat "$WORK/health.json")"
python3 -c "import json,sys; d=json.load(open(sys.argv[1])); assert d.get('status') in ('ok','healthy') or d.get('ok') is True, d" "$WORK/health.json" \
  || fail "health payload is not ok"

# Single-page app and its hashed static assets are served by the image itself.
curl -fsS "$BASE/" -o "$WORK/index.html" || fail "index page"
grep -q '<div id="root">' "$WORK/index.html" || fail "index page is not the SPA"
ASSET=$(grep -oE '(src|href)="/[^"]+\.(js|css)"' "$WORK/index.html" | head -n1 | sed -E 's/^(src|href)="//; s/"$//')
[ -n "$ASSET" ] || fail "no asset referenced from index.html"
curl -fsS -o /dev/null "$BASE$ASSET" || fail "asset $ASSET not served"
curl -fsS -o /dev/null "$BASE/some/deep/link" || fail "SPA fallback for deep links"
ok "SPA, asset $ASSET and deep-link fallback served"

# Anonymous access is refused.
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/sites/")
[ "$code" = "401" ] || [ "$code" = "403" ] || fail "anonymous /api/sites/ returned $code"

# Register a real institution (session + CSRF), then sign in with a bearer token.
curl -fsS -c "$JAR" -b "$JAR" "$BASE/api/auth/csrf/" -o "$WORK/csrf.json"
CSRF=$(json "d['csrfToken']" <"$WORK/csrf.json")
EMAIL="ci-admin@example.com"; PASS="Ci-integration-$(date +%s)-Pw"
curl -fsS -c "$JAR" -b "$JAR" -H "X-CSRFToken: $CSRF" -H "Origin: $BASE" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\",\"display_name\":\"CI admin\",\"organization\":{\"name\":\"CI Integration Org\"}}" \
  "$BASE/api/auth/register/" -o "$WORK/register.json" || fail "registration"
ORG=$(json "d['memberships'][0]['organization']['slug']" <"$WORK/register.json")
TOKEN=$(curl -fsS -H 'Content-Type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\",\"mode\":\"token\"}" \
  "$BASE/api/auth/login/" | json "d['token']") || fail "token login"
AUTH=(-H "Authorization: Bearer $TOKEN" -H "X-Organization: $ORG")
ok "registered organisation $ORG and obtained a token"

for path in auth/me/ sites/ command-centre/ evidence/ notifications/; do
  curl -fsS "${AUTH[@]}" -o /dev/null "$BASE/api/$path" || fail "GET /api/$path"
done
ok "representative APIs respond"

# Evidence upload and download (stored on the evidence volume).
python3 - "$WORK/sample.png" <<'PY'
import struct, sys, zlib
w, h = 320, 160
rows = b"".join(b"\x00" + bytes([255, 255, 255]) * w for _ in range(h))
def chunk(t, data): return struct.pack(">I", len(data)) + t + data + struct.pack(">I", zlib.crc32(t + data) & 0xFFFFFFFF)
open(sys.argv[1], "wb").write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))
PY
curl -fsS "${AUTH[@]}" -F "file=@$WORK/sample.png;type=image/png" -F kind=other "$BASE/api/evidence/" -o "$WORK/ev.json" || fail "evidence upload"
EV=$(json "d['id']" <"$WORK/ev.json")
curl -fsS "${AUTH[@]}" -o "$WORK/down1" "$BASE/api/evidence/$EV/download/" || fail "evidence download"
cmp -s "$WORK/sample.png" "$WORK/down1" || fail "downloaded evidence differs from upload"
ok "evidence $EV uploaded and downloaded byte-identical"

# Public sample workspace: can be entered, but is read-only by default in production settings.
rm -f "$JAR"
curl -fsS -c "$JAR" -b "$JAR" "$BASE/api/auth/csrf/" -o "$WORK/csrf.json"
CSRF=$(json "d['csrfToken']" <"$WORK/csrf.json")
curl -fsS -c "$JAR" -b "$JAR" -H "X-CSRFToken: $CSRF" -H "Origin: $BASE" -H 'Content-Type: application/json' \
  -d "{\"role\":\"$DEMO_ROLE\"}" "$BASE/api/auth/demo/" -o "$WORK/demo.json" || fail "sample login"
CSRF=$(grep csrftoken "$JAR" | awk '{print $7}')
code=$(curl -s -o "$WORK/demo_write.json" -w '%{http_code}' -c "$JAR" -b "$JAR" -H "X-CSRFToken: $CSRF" -H "Origin: $BASE" \
  -H 'Content-Type: application/json' -d '{}' "$BASE/api/notifications/read/")
[ "$code" = "403" ] && grep -q demo_read_only "$WORK/demo_write.json" || fail "sample write was not refused ($code)"
ok "sample workspace is read-only"

check_log() {
  docker logs "${NAME}-app" >"$WORK/$1" 2>&1
  if grep -E "Traceback|CRITICAL| ERROR " "$WORK/$1"; then fail "errors in application log ($1)"; fi
}
check_log first-run.log

# Restart: database rows and evidence files persist.
docker rm -f "${NAME}-app" >/dev/null
start_app 0
curl -fsS "${AUTH[@]}" "$BASE/api/evidence/$EV/" >/dev/null || fail "evidence record lost after restart"
curl -fsS "${AUTH[@]}" -o "$WORK/down2" "$BASE/api/evidence/$EV/download/" || fail "evidence file lost after restart"
cmp -s "$WORK/sample.png" "$WORK/down2" || fail "evidence changed after restart"
ok "database and evidence volume persisted across restart"

check_log second-run.log

# Backup and restore: dump the database, drop it, restore into a fresh database, and use the same records again.
docker exec "${NAME}-db" pg_dump -U "$NAME" -Fc "$NAME" >"$WORK/backup.dump" || fail "pg_dump"
[ -s "$WORK/backup.dump" ] || fail "empty database dump"
docker rm -f "${NAME}-app" >/dev/null
docker exec "${NAME}-db" psql -q -U "$NAME" -d postgres -c "DROP DATABASE \"$NAME\"" -c "CREATE DATABASE \"$NAME\" OWNER \"$NAME\"" \
  || fail "drop and recreate database"
docker exec -i "${NAME}-db" pg_restore -U "$NAME" --no-owner -d "$NAME" <"$WORK/backup.dump" || fail "pg_restore"
start_app 0
curl -fsS "${AUTH[@]}" -o "$WORK/down3" "$BASE/api/evidence/$EV/download/" || fail "evidence not available after restore"
cmp -s "$WORK/sample.png" "$WORK/down3" || fail "evidence changed after restore"
check_log after-restore.log
ok "pg_dump / pg_restore round trip keeps records, tokens and files usable"
ok "no tracebacks in application log"
echo "PASS: container integration"
