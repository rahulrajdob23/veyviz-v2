#!/usr/bin/env bash
# Cloud Build-only disposable SQL fixture. Never invoke on the controller.
set +x
set -Eeuo pipefail
umask 077
[[ "${RECORDINGS_CLOUD_FIXTURE:-}" == 1 && "$(uname -s)" == Linux && "${BUILD_ID:-}" =~ ^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$ ]] || exit 64
mode="${1:-}"
[[ "$mode" == start || "$mode" == stop ]] || exit 64
private=/run/veyviz-private/capture-predicate-owner
public=/workspace/artifacts/j4-focused-results
[[ -d "$private" && ! -L "$private" && "$(realpath "$private")" == "$private" && -f "$private/owner" && ! -L "$private/owner" && "$(cat "$private/owner")" == "$BUILD_ID" ]] || exit 65
[[ -d "$public" && ! -L "$public" && "$(realpath "$public")" == "$public" ]] || exit 65
fixture="recordings-postgres-$BUILD_ID"
database="veyviz_e1_test_${BUILD_ID//-/}"
image=docker.io/library/postgres@sha256:5983db9a9c6ad225a48a46cfe2e03e6680b1826662befd0465eb05b34cb1c64e
status() {
  [[ ! -L "$public/$1.status" ]] || return 65
  printf '%s' "$2" > "$public/$1.status"
}
create_private() {
  [[ ! -e "$private/$1" && ! -L "$private/$1" ]] || return 66
  (set -o noclobber; cat > "$private/$1")
}
[[ ! -e "$private/postgres-fixture-$mode.log" && ! -L "$private/postgres-fixture-$mode.log" ]] || exit 66
set -o noclobber
exec > "$private/postgres-fixture-$mode.log" 2>&1
set +o noclobber
trap 'rc=$?; set +e; status "postgres-fixture-$mode" "$rc"; exit "$rc"' EXIT
trap 'exit 124' TERM
trap 'exit 130' INT
if [[ "$mode" == start ]]; then
  status postgres-fixture-ready 125
  existing="$(timeout 10s docker ps -aq --filter "name=^/$fixture$")"
  [[ -z "$existing" ]] || exit 67
  password="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
  [[ "$password" =~ ^[a-f0-9]{64}$ ]] || exit 68
  create_private postgres-fixture-container.env <<EOF
POSTGRES_USER=postgres
POSTGRES_DB=$database
POSTGRES_PASSWORD=$password
PGDATA=/var/lib/postgresql/data/pgdata
POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256 --auth-local=trust
EOF
  create_private postgres-fixture.env <<EOF
export FORENSICS_TEST_POSTGRES_URL='postgresql://postgres:$password@recording-test-postgres:5432/$database'
export RECORDINGS_CLOUD_FIXTURE=1
EOF
  unset password
  timeout 120s docker run -d --name "$fixture" --network cloudbuild --network-alias recording-test-postgres \
    --label "veyviz.fixture.build=$BUILD_ID" --label veyviz.fixture.kind=recordings-r3-forensics \
    --env-file "$private/postgres-fixture-container.env" \
    --tmpfs /var/lib/postgresql/data:rw,nosuid,noexec,size=256m \
    --tmpfs /var/run/postgresql:rw,nosuid,noexec,size=16m --tmpfs /tmp:rw,nosuid,noexec,size=32m \
    --memory=768m --memory-swap=768m --cpus=1 --pids-limit=128 --shm-size=64m \
    "$image" postgres -c shared_buffers=32MB -c max_connections=24 -c work_mem=2MB \
    -c maintenance_work_mem=16MB -c max_wal_size=64MB -c min_wal_size=32MB -c wal_buffers=4MB \
    -c log_statement=none -c log_min_error_statement=panic -c log_error_verbosity=terse
  connected=0
  for attempt in $(seq 1 25); do
    if timeout 3s docker exec --user postgres "$fixture" pg_isready -q --dbname "$database"; then connected=1; break; fi
    sleep 1
  done
  [[ "$connected" == 1 ]] || exit 69
  # Unix socket admin is confined to this container. App preflight authenticates
  # over the Cloud network with the private random password separately.
  timeout 10s docker exec -i --user postgres "$fixture" psql -X -v ON_ERROR_STOP=1 --dbname "$database" --set=build_id="$BUILD_ID" <<'SQL'
CREATE TABLE public.veyviz_cloud_fixture(build_id text PRIMARY KEY, kind text NOT NULL);
INSERT INTO public.veyviz_cloud_fixture(build_id,kind) VALUES (:'build_id','recordings-r3-forensics');
SQL
  [[ ! -e "$private/postgres-fixture-ready.json" && ! -L "$private/postgres-fixture-ready.json" ]] || exit 66
  # Exactly one JSON row; the runtime denominator makes a mismatched database,
  # missing marker or extra row a SQL error rather than an empty successful read.
  set -o noclobber
  timeout 10s docker exec -i --user postgres "$fixture" psql -X -qAt -v ON_ERROR_STOP=1 --dbname "$database" --set=build_id="$BUILD_ID" --set=expected_db="$database" > "$private/postgres-fixture-ready.json" <<'SQL'
SELECT json_build_object(
  'ready', (1 / ((current_database() = :'expected_db'
    AND (SELECT count(*) FROM public.veyviz_cloud_fixture) = 1
    AND EXISTS (SELECT 1 FROM public.veyviz_cloud_fixture WHERE build_id = :'build_id' AND kind = 'recordings-r3-forensics'))::int)) = 1,
  'currentDatabase', current_database(),
  'buildId', (SELECT build_id FROM public.veyviz_cloud_fixture),
  'kind', (SELECT kind FROM public.veyviz_cloud_fixture),
  'serverVersion', current_setting('server_version'),
  'serverVersionNum', current_setting('server_version_num'))::text;
SQL
  set +o noclobber
  [[ -s "$private/postgres-fixture-ready.json" ]] || exit 70
  status postgres-fixture-ready 0
  exit 0
fi
# Do not claim teardown/log success for an absent, foreign or uninspected fixture.
status postgres-fixture-logs 125
ids="$(timeout 10s docker ps -aq --filter "name=^/$fixture$")"
[[ -n "$ids" ]] || { status postgres-fixture-logs 1; exit 71; }
[[ "$(timeout 10s docker inspect --format '{{ index .Config.Labels "veyviz.fixture.build" }}' "$fixture")" == "$BUILD_ID" ]] || exit 72
[[ "$(timeout 10s docker inspect --format '{{ index .Config.Labels "veyviz.fixture.kind" }}' "$fixture")" == recordings-r3-forensics ]] || exit 72
[[ "$(timeout 10s docker inspect --format '{{ .Config.Image }}' "$fixture")" == "$image" ]] || exit 72
[[ ! -e "$private/postgres-fixture-container.log" && ! -L "$private/postgres-fixture-container.log" ]] || exit 66
set +e
set -o noclobber
timeout 20s docker logs --timestamps "$fixture" > "$private/postgres-fixture-container.log" 2>&1
logs_rc=$?
set +o noclobber
timeout 25s docker rm --force --volumes "$fixture"
remove_rc=$?
set -e
status postgres-fixture-logs "$logs_rc"
[[ "$remove_rc" == 0 ]] || exit "$remove_rc"
remaining="$(timeout 10s docker ps -aq --filter "name=^/$fixture$")"
[[ -z "$remaining" ]] || exit 73
[[ "$logs_rc" == 0 ]] || exit "$logs_rc"
