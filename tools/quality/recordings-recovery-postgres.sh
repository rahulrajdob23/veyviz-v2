#!/usr/bin/env bash
# Dedicated Cloud-only complete PostgreSQL restart and abrupt container-loss proof.
set +x
set -Eeuo pipefail
umask 077
[[ "${RECORDINGS_CLOUD_FIXTURE:-}" == 1 && "${RECORDINGS_RECOVERY_FIXTURE:-}" == 1 && "$(uname -s)" == Linux && "${BUILD_ID:-}" =~ ^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$ ]] || exit 64
mode="${1:-}"
[[ "$mode" =~ ^(start|graceful|crash|recreate|capture|cleanup)$ ]] || exit 64
private=/run/veyviz-private/capture-predicate-owner
public=/workspace/artifacts/j4-focused-results
[[ -d "$private" && ! -L "$private" && "$(realpath "$private")" == "$private" && -f "$private/owner" && ! -L "$private/owner" && "$(cat "$private/owner")" == "$BUILD_ID" ]] || exit 65
[[ -d "$public" && ! -L "$public" && "$(realpath "$public")" == "$public" ]] || exit 65
kind=recordings-recovery-postgres
fixture="$kind-$BUILD_ID"; volume="$fixture-data"; probe="$fixture-probe"
database="veyviz_recovery_${BUILD_ID//-/}"
image=docker.io/library/postgres@sha256:5983db9a9c6ad225a48a46cfe2e03e6680b1826662befd0465eb05b34cb1c64e
expected="$BUILD_ID|$kind|$volume"
new_output() { [[ ! -e "$private/$1" && ! -L "$private/$1" ]] || exit 66; }
status() { [[ ! -L "$public/$kind-$mode.status" && ( ! -e "$public/$kind-$mode.status" || -f "$public/$kind-$mode.status" ) ]] || return 65; printf '%s' "$1" > "$public/$kind-$mode.status"; }
if [[ "$mode" != cleanup ]]; then
  [[ ! -e "$private/$kind-$mode.log" && ! -L "$private/$kind-$mode.log" ]] || exit 66
  (set -o noclobber; : > "$private/$kind-$mode.log")
  exec >> "$private/$kind-$mode.log" 2>&1
fi
trap 'rc=$?; set +e; status "$rc"; status_rc=$?; if [[ "$status_rc" != 0 ]]; then printf "STATUS_WRITE_REFUSED\n" >&2; exit "$status_rc"; fi; exit "$rc"' EXIT
trap 'exit 124' TERM
trap 'exit 130' INT
read_status() {
  local value
  [[ -f "$public/$1.status" && ! -L "$public/$1.status" ]] || return 65
  value="$(cat "$public/$1.status")" || return 65
  [[ "$value" =~ ^(0|[1-9][0-9]{0,2})$ && "$value" -le 255 ]] || return 65
  printf '%s' "$value"
}
retention_guard() {
  local sealed retained
  sealed="$(read_status private-seal)" || return 65
  retained="$(read_status pre-retention)" || return 65
  [[ "$sealed" == 0 && "$retained" == 0 ]] || return 65
}
# Absence is proven by successful bounded inventories, never by an inspect error.
# Return 1 means some expected resource exists; return 68 means inventory is ambiguous.
expected_resources_absent() {
  local containers volumes name
  if containers="$(timeout 10s docker ps -a --format '{{.Names}}')"; then :; else return 68; fi
  if volumes="$(timeout 10s docker volume ls --format '{{.Name}}')"; then :; else return 68; fi
  [[ "${#containers}" -le 1048576 && "${#volumes}" -le 1048576 ]] || return 68
  while IFS= read -r name; do
    if [[ "$name" == "$fixture" || "$name" == "$probe" ]]; then return 1; fi
  done <<< "$containers"
  while IFS= read -r name; do
    if [[ "$name" == "$volume" ]]; then return 1; fi
  done <<< "$volumes"
  return 0
}
volume_guard() {
  [[ "$(timeout 10s docker volume inspect --format '{{ index .Labels "veyviz.fixture.build" }}|{{ index .Labels "veyviz.fixture.kind" }}' "$volume")" == "$BUILD_ID|$kind" ]]
  [[ -z "$(timeout 10s docker ps -aq --filter "name=^/$probe$")" ]]
  [[ "$(timeout 20s docker run --rm --name "$probe" --label "veyviz.fixture.build=$BUILD_ID" --label "veyviz.fixture.kind=$kind-probe" --mount "type=volume,src=$volume,dst=/probe,readonly" --entrypoint sh "$image" -ceu 'test ! -L /probe/.recordings-recovery-owner; cat /probe/.recordings-recovery-owner')" == "$expected" ]]
}
container_guard() {
  volume_guard
  [[ "$(timeout 10s docker inspect --format '{{ index .Config.Labels "veyviz.fixture.build" }}|{{ index .Config.Labels "veyviz.fixture.kind" }}|{{ .Config.Image }}' "$fixture")" == "$BUILD_ID|$kind|$image" ]]
  [[ "$(timeout 10s docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Type}}|{{.Name}}|{{.RW}}{{end}}{{end}}' "$fixture")" == "volume|$volume|true" ]]
}
psql() { timeout 10s docker exec --user postgres "$fixture" psql -X -qAt -v ON_ERROR_STOP=1 --dbname "$database" -c "$1"; }
marker_guard() {
  [[ "$(psql "SELECT build_id||'|'||kind||'|'||volume_name||'|'||sentinel FROM public.veyviz_recovery_fixture")" == "$expected|committed-$BUILD_ID" ]]
}
identity() { psql "SELECT pg_postmaster_start_time()::text||'|'||system_identifier::text FROM pg_control_system()"; }
ready() {
  for _ in $(seq 1 45); do if psql 'SELECT 1' >/dev/null; then marker_guard; identity; return; fi; sleep 1; done
  return 43
}
run_container() {
  [[ -f "$private/recordings-recovery-postgres-container.env" && ! -L "$private/recordings-recovery-postgres-container.env" ]]
  timeout 120s docker run -d --name "$fixture" --network cloudbuild --network-alias recordings-recovery-postgres --label "veyviz.fixture.build=$BUILD_ID" --label "veyviz.fixture.kind=$kind" \
    --env-file "$private/recordings-recovery-postgres-container.env" --mount "type=volume,src=$volume,dst=/var/lib/postgresql/data" \
    --tmpfs /var/run/postgresql:rw,nosuid,noexec,size=16m --tmpfs /tmp:rw,nosuid,noexec,size=32m --memory=768m --memory-swap=768m --cpus=1 --pids-limit=128 --shm-size=64m \
    "$image" postgres -c shared_buffers=32MB -c max_connections=24 -c work_mem=2MB -c maintenance_work_mem=16MB -c max_wal_size=64MB -c min_wal_size=32MB -c wal_buffers=4MB \
    -c log_statement=none -c log_min_error_statement=panic -c log_error_verbosity=terse
}
# A stopped engine cannot answer SQL/hello; only an authenticated completed crash admits stopped cleanup.
stopped_crash_guard() {
  local id admission crash_status
  container_guard
  crash_status="$(read_status "$kind-crash")" || return 65
  [[ "$crash_status" == 0 && -f "$private/$kind-crash.admission" && ! -L "$private/$kind-crash.admission" ]] || return 65
  id="$(timeout 10s docker inspect --format '{{.Id}}' "$fixture")" || return 65
  admission="$(cat "$private/$kind-crash.admission")" || return 65
  [[ "$admission" == "$id|"*"|$expected" && "$(timeout 10s docker inspect --format '{{.State.Running}}|{{.State.ExitCode}}|{{.State.OOMKilled}}' "$fixture")" == 'false|137|false' ]] || return 65
}
if [[ "$mode" == start ]]; then
  [[ -z "$(timeout 10s docker ps -aq --filter "name=^/$fixture$")" ]]
  if timeout 10s docker volume inspect "$volume" >/dev/null 2>&1; then exit 67; fi
  [[ ! -e "$private/recordings-recovery-postgres-container.env" && ! -e "$private/recordings-recovery-postgres.env" ]]
  password="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"; [[ "$password" =~ ^[a-f0-9]{64}$ ]]
  (set -o noclobber; printf 'POSTGRES_USER=postgres\nPOSTGRES_DB=%s\nPOSTGRES_PASSWORD=%s\nPGDATA=/var/lib/postgresql/data/pgdata\nPOSTGRES_INITDB_ARGS=--auth-host=scram-sha-256 --auth-local=trust\n' "$database" "$password" > "$private/recordings-recovery-postgres-container.env")
  (set -o noclobber; printf "export FORENSICS_RECOVERY_POSTGRES_URL='postgresql://postgres:%s@recordings-recovery-postgres:5432/%s'\n" "$password" "$database" > "$private/recordings-recovery-postgres.env")
  unset password
  timeout 10s docker volume create --label "veyviz.fixture.build=$BUILD_ID" --label "veyviz.fixture.kind=$kind" "$volume"
  [[ "$(timeout 10s docker volume inspect --format '{{ index .Labels "veyviz.fixture.build" }}|{{ index .Labels "veyviz.fixture.kind" }}' "$volume")" == "$BUILD_ID|$kind" ]]
  timeout 20s docker run --rm --name "$probe" --label "veyviz.fixture.build=$BUILD_ID" --label "veyviz.fixture.kind=$kind-probe" --mount "type=volume,src=$volume,dst=/probe" --entrypoint sh "$image" -ceu 'test -z "$(ls -A /probe)"; test ! -e /probe/.recordings-recovery-owner; printf %s "$1" > /probe/.recordings-recovery-owner' sh "$expected"
  volume_guard; run_container; container_guard
  for _ in $(seq 1 45); do if psql 'SELECT 1'; then break; fi; sleep 1; done
  psql "CREATE TABLE public.veyviz_recovery_fixture(build_id text PRIMARY KEY,kind text NOT NULL,volume_name text NOT NULL,sentinel text NOT NULL);INSERT INTO public.veyviz_recovery_fixture VALUES ('$BUILD_ID','$kind','$volume','committed-$BUILD_ID');CREATE TABLE public.recordings_recovery_transaction(id text PRIMARY KEY,value text NOT NULL);INSERT INTO public.recordings_recovery_transaction VALUES ('transaction','committed');"
  ready; exit 0
fi
# A failed/unstarted start is not proof of absence. Do not mutate partial or foreign resources.
if [[ "$mode" == capture || "$mode" == cleanup ]]; then
  start_status="$(read_status "$kind-start")" || exit 65
  if [[ "$start_status" != 0 ]]; then
    if [[ "$mode" == cleanup ]]; then retention_guard || exit 65; fi
    if expected_resources_absent; then
      if [[ "$mode" == capture ]]; then
        printf 'RECOVERY_NOT_CREATED: successful Docker inventories prove exact expected container, probe and volume absent; start status remains %s.\n' "$start_status"
      else
        [[ ! -e "$public/$kind-cleanup.json" && ! -L "$public/$kind-cleanup.json" ]] || exit 66
        (set -o noclobber; printf '{"buildId":"%s","kind":"%s","outcome":"NOT_CREATED","verifiedAbsent":true,"noop":true,"containerRemoved":false,"volumeRemoved":false,"probeAbsent":true}\n' "$BUILD_ID" "$kind" > "$public/$kind-cleanup.json")
      fi
      exit 0
    else
      absent_rc=$?
      if [[ "$absent_rc" != 1 ]]; then exit "$absent_rc"; fi
      # An existing expected resource still requires the original exact ownership guards.
    fi
  fi
fi
container_guard
if [[ "$mode" == graceful ]]; then
  new_output "$kind-graceful.before"
  marker_guard; before="$(identity)"; id="$(timeout 10s docker inspect --format '{{.Id}}' "$fixture")"; printf '%s\n' "$id|$before" > "$private/$kind-graceful.before"
  container_guard; marker_guard; timeout 45s docker stop --time 30 "$fixture"
  [[ "$(timeout 10s docker inspect --format '{{.State.ExitCode}}|{{.State.OOMKilled}}' "$fixture")" == '0|false' ]]
  container_guard; timeout 20s docker start "$fixture"; ready; after="$(identity)"
  [[ "${before##*|}" == "${after##*|}" && "$before" != "$after" && "$(timeout 10s docker inspect --format '{{.Id}}' "$fixture")" == "$id" ]]
  new_output "$kind-graceful.after"
  printf '%s\n' "$id|$after" > "$private/$kind-graceful.after"; exit 0
fi
if [[ "$mode" == crash ]]; then
  marker_guard; identity; [[ ! -e "$private/$kind-crash.admission" ]]
  new_output "$kind-crash.admission"
  id="$(timeout 10s docker inspect --format '{{.Id}}' "$fixture")"; printf '%s\n' "$id|$(identity)|$expected" > "$private/$kind-crash.admission"
  # pg_sleep is reached only after this transaction's UPDATE actually succeeded.
  timeout 10s docker exec -d --user postgres --env "PGAPPNAME=recordings-recovery-$BUILD_ID" "$fixture" psql -X -qAt -v ON_ERROR_STOP=1 --dbname "$database" -c "BEGIN;UPDATE recordings_recovery_owner.forensics_search_tasks SET task_json=jsonb_set(task_json,'{evidenceUploads,0,objectKey}','\"uncommitted\"'::jsonb) WHERE tenant_id='unknown-crash';SELECT 1/(((SELECT count(*) FROM recordings_recovery_owner.forensics_search_tasks WHERE tenant_id='unknown-crash' AND task_json#>>'{evidenceUploads,0,objectKey}'='uncommitted')=1)::int);UPDATE public.recordings_recovery_transaction SET value='uncommitted' WHERE id='transaction';SELECT pg_sleep(600);COMMIT;"
  ready_tx=0
  for _ in $(seq 1 30); do
    if [[ "$(psql "SELECT count(*) FROM pg_stat_activity WHERE datname='$database' AND application_name='recordings-recovery-$BUILD_ID' AND xact_start IS NOT NULL AND state='active' AND wait_event='PgSleep'")" == 1 ]]; then ready_tx=1; break; fi
    sleep 1
  done
  [[ "$ready_tx" == 1 ]]
  new_output "$kind-crash-transaction.txt"
  psql "SELECT pid,xact_start,state,wait_event FROM pg_stat_activity WHERE application_name='recordings-recovery-$BUILD_ID'" > "$private/$kind-crash-transaction.txt"
  container_guard; marker_guard
  [[ "$(psql "SELECT count(*) FROM pg_stat_activity WHERE datname='$database' AND application_name='recordings-recovery-$BUILD_ID' AND xact_start IS NOT NULL AND state='active' AND wait_event='PgSleep'")" == 1 ]]
  timeout 10s docker kill --signal KILL "$fixture"
  [[ "$(timeout 10s docker inspect --format '{{.State.ExitCode}}|{{.State.OOMKilled}}' "$fixture")" == '137|false' ]]; exit 0
fi
if [[ "$mode" == recreate ]]; then
  [[ -f "$private/$kind-crash.admission" && ! -L "$private/$kind-crash.admission" ]]
  id="$(timeout 10s docker inspect --format '{{.Id}}' "$fixture")"; admission="$(cat "$private/$kind-crash.admission")"
  [[ "$admission" == "$id|"*"|$expected" && "$(timeout 10s docker inspect --format '{{.State.Running}}|{{.State.ExitCode}}' "$fixture")" == 'false|137' ]]
  new_output "$kind-crashed-container.log"
  timeout 20s docker logs --timestamps "$fixture" > "$private/$kind-crashed-container.log" 2>&1
  container_guard; timeout 20s docker rm "$fixture"; volume_guard; run_container; container_guard; ready
  after="$(identity)"; new_id="$(timeout 10s docker inspect --format '{{.Id}}' "$fixture")"
  old_engine="${admission#*|}"; old_engine="${old_engine%|$expected}"
  [[ "$id" != "$new_id" && "$old_engine" != "$after" && "${old_engine##*|}" == "${after##*|}" ]]
  new_output "$kind-crash.after"
  printf '%s\n' "$new_id|$after|$expected" > "$private/$kind-crash.after"
  [[ "$(psql "SELECT value FROM public.recordings_recovery_transaction WHERE id='transaction'")" == committed ]]; exit 0
fi
if [[ "$mode" == capture ]]; then
  new_output "$kind-recovered-container.log"
  timeout 20s docker logs --timestamps "$fixture" > "$private/$kind-recovered-container.log" 2>&1
  new_output "$kind-container.json"
  timeout 10s docker inspect "$fixture" > "$private/$kind-container.json"
  new_output "$kind-volume.json"
  timeout 10s docker volume inspect "$volume" > "$private/$kind-volume.json"
  running="$(timeout 10s docker inspect --format '{{.State.Running}}' "$fixture")"
  if [[ "$running" == false ]]; then
    stopped_crash_guard
    printf 'CAPTURE_OWNED_STOPPED_CRASH: recovery and rollback remain unproved until recreation and verification.\n'
    exit 0
  fi
  [[ "$running" == true ]]; marker_guard; identity
  recreate_status="$(read_status "$kind-recreate")" || exit 65
  if [[ "$recreate_status" == 0 ]]; then
    grep -Eiq 'database system was interrupted|redo starts at|automatic recovery in progress' "$private/$kind-recovered-container.log"
  else
    printf 'CAPTURE_OWNED_NOT_RECREATED: recreation status remains %s; no crash-recovery claim.\n' "$recreate_status"
  fi
  exit 0
fi
retention_guard || exit 65
container_guard
running="$(timeout 10s docker inspect --format '{{.State.Running}}' "$fixture")"
if [[ "$running" == false ]]; then
  stopped_crash_guard
else
  [[ "$running" == true ]]; marker_guard
  container_guard; timeout 45s docker stop --time 30 "$fixture"
fi
container_guard; timeout 20s docker rm "$fixture"
volume_guard; timeout 20s docker volume rm "$volume"
expected_resources_absent || exit 47

[[ ! -e "$public/$kind-cleanup.json" && ! -L "$public/$kind-cleanup.json" ]]
(set -o noclobber; printf '{"buildId":"%s","kind":"%s","containerRemoved":true,"volumeRemoved":true}\n' "$BUILD_ID" "$kind" > "$public/$kind-cleanup.json")
