#!/usr/bin/env bash
# Dedicated Cloud-only full mongod restart/loss proof. Never invokes application/provider code.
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
kind=recordings-recovery-mongo
fixture="$kind-$BUILD_ID"
volume="$fixture-data"
probe="$fixture-probe"
database="recordings_recovery_${BUILD_ID//-/}"
image=docker.io/library/mongo@sha256:62a4bb399b36c7eb8477d855ca59d0424957dbffb446644fbec16862fce04243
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
  [[ "$(timeout 10s docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data/db"}}{{.Type}}|{{.Name}}|{{.RW}}{{end}}{{end}}' "$fixture")" == "volume|$volume|true" ]]
}
mongo() { timeout 10s docker exec "$fixture" mongosh --quiet --host 127.0.0.1 --eval "$1"; }
marker_guard() {
  mongo "const d=db.getSiblingDB('$database');const r=d.recovery_control.findOne({_id:'owner'});if(!r||r.buildId!=='$BUILD_ID'||r.kind!=='$kind'||r.volume!=='$volume'||r.sentinel!=='committed-$BUILD_ID'||d.recovery_control.countDocuments({_id:'owner'})!==1)quit(41);"
}
identity() { mongo 'const h=db.hello();if(h.setName!=="recordings_recovery_rs"||h.isWritablePrimary!==true)quit(42);print(h.topologyVersion.processId.toHexString())'; }
ready() {
  for _ in $(seq 1 45); do if identity; then marker_guard; return; fi; sleep 1; done
  return 43
}
run_container() {
  timeout 120s docker run -d --name "$fixture" --network cloudbuild --network-alias recordings-recovery-mongo --label "veyviz.fixture.build=$BUILD_ID" --label "veyviz.fixture.kind=$kind" \
    --mount "type=volume,src=$volume,dst=/data/db" --tmpfs /data/configdb:rw,nosuid,size=32m --ulimit nofile=64000:64000 --memory=1200m --memory-swap=1200m --cpus=1 \
    "$image" mongod --bind_ip_all --replSet recordings_recovery_rs --wiredTigerCacheSizeGB 0.25 --oplogSize 32 --setParameter transactionLifetimeLimitSeconds=600
}
if [[ "$mode" == start ]]; then
  [[ -z "$(timeout 10s docker ps -aq --filter "name=^/$fixture$")" ]]
  if timeout 10s docker volume inspect "$volume" >/dev/null 2>&1; then exit 67; fi
  timeout 10s docker volume create --label "veyviz.fixture.build=$BUILD_ID" --label "veyviz.fixture.kind=$kind" "$volume"
  [[ "$(timeout 10s docker volume inspect --format '{{ index .Labels "veyviz.fixture.build" }}|{{ index .Labels "veyviz.fixture.kind" }}' "$volume")" == "$BUILD_ID|$kind" ]]
  timeout 20s docker run --rm --name "$probe" --label "veyviz.fixture.build=$BUILD_ID" --label "veyviz.fixture.kind=$kind-probe" --mount "type=volume,src=$volume,dst=/probe" --entrypoint sh "$image" -ceu 'test -z "$(ls -A /probe)"; test ! -e /probe/.recordings-recovery-owner; printf %s "$1" > /probe/.recordings-recovery-owner' sh "$expected"
  volume_guard; run_container; container_guard
  for _ in $(seq 1 30); do if mongo 'if(db.adminCommand({ping:1}).ok!==1)quit(40)'; then break; fi; sleep 1; done
  mongo 'if(rs.initiate({_id:"recordings_recovery_rs",members:[{_id:0,host:"recordings-recovery-mongo:27017"}]}).ok!==1)quit(44)'
  for _ in $(seq 1 45); do if identity; then break; fi; sleep 1; done
  mongo "const d=db.getSiblingDB('$database');if(d.recovery_control.countDocuments({})!==0)quit(45);d.recovery_control.insertMany([{_id:'owner',buildId:'$BUILD_ID',kind:'$kind',volume:'$volume',sentinel:'committed-$BUILD_ID'},{_id:'transaction',value:'committed'}],{writeConcern:{w:'majority',j:true}});"
  ready
  new_output "recordings-recovery-mongo.env"
  printf "export RECORDINGS_RECOVERY_MONGO_URI='mongodb://recordings-recovery-mongo:27017/$database?replicaSet=recordings_recovery_rs&directConnection=true'\n" > "$private/recordings-recovery-mongo.env"
  exit 0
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
  marker_guard; before="$(identity)"; id="$(timeout 10s docker inspect --format '{{.Id}}' "$fixture")"
  new_output "$kind-graceful.before"
  printf '%s\n' "$id|$before" > "$private/$kind-graceful.before"
  container_guard; marker_guard; timeout 45s docker stop --time 30 "$fixture"
  [[ "$(timeout 10s docker inspect --format '{{.State.ExitCode}}|{{.State.OOMKilled}}' "$fixture")" == '0|false' ]]
  container_guard; timeout 20s docker start "$fixture"; ready
  after="$(identity)"; [[ "$after" != "$before" && "$(timeout 10s docker inspect --format '{{.Id}}' "$fixture")" == "$id" ]]
  new_output "$kind-graceful.after"
  printf '%s\n' "$id|$after" > "$private/$kind-graceful.after"
  exit 0
fi
if [[ "$mode" == crash ]]; then
  marker_guard; identity
  [[ ! -e "$private/$kind-crash.admission" ]]
  new_output "$kind-crash.admission"
  id="$(timeout 10s docker inspect --format '{{.Id}}' "$fixture")"; printf '%s\n' "$id|$(identity)|$expected" > "$private/$kind-crash.admission"
  # Hold a genuine successful transactional update open inside the DB container.
  timeout 10s docker exec -d "$fixture" mongosh --quiet --host 127.0.0.1 --eval "const s=db.getMongo().startSession();const d=db.getSiblingDB('$database');const prepared=await d.recovery_control.findOne({_id:'proof-crash'});if(!prepared||prepared.preparedBuildId!=='$BUILD_ID')quit(49);await s.startTransaction();const sd=s.getDatabase('$database');if((await sd.recording_upload_grants.updateOne({tenantId:'recovery-crash',id:prepared.uploadGrantId},{\$set:{status:'consumed','object.objectKey':'uncommitted'}})).modifiedCount!==1)quit(50);await sd.recovery_control.updateOne({_id:'transaction'},{\$set:{value:'uncommitted'}});require('fs').writeFileSync('/data/db/.recordings-recovery-session.json',EJSON.stringify(s.getSessionId()));require('fs').writeFileSync('/data/db/.recordings-recovery-transaction-ready','$expected');await sleep(600000);await s.commitTransaction();"
  ready_tx=0
  for _ in $(seq 1 30); do if [[ "$(timeout 5s docker exec "$fixture" sh -c 'cat /data/db/.recordings-recovery-transaction-ready' 2>/dev/null)" == "$expected" ]]; then ready_tx=1; break; fi; sleep 1; done
  [[ "$ready_tx" == 1 ]]
  container_guard; marker_guard
  new_output "$kind-crash-transaction.json"
  mongo "const target=EJSON.parse(require('fs').readFileSync('/data/db/.recordings-recovery-session.json','utf8'));const active=db.adminCommand({currentOp:1,\$all:true,idleSessions:true}).inprog.some(x=>x.transaction&&x.lsid&&EJSON.stringify(x.lsid.id)===EJSON.stringify(target.id));if(!active)quit(48);print(JSON.stringify({uncommittedOwnerTransactionObserved:true}));" > "$private/$kind-crash-transaction.json"
  timeout 10s docker kill --signal KILL "$fixture"
  [[ "$(timeout 10s docker inspect --format '{{.State.ExitCode}}|{{.State.OOMKilled}}' "$fixture")" == '137|false' ]]
  exit 0
fi
if [[ "$mode" == recreate ]]; then
  [[ -f "$private/$kind-crash.admission" && ! -L "$private/$kind-crash.admission" ]]
  id="$(timeout 10s docker inspect --format '{{.Id}}' "$fixture")"; admission="$(cat "$private/$kind-crash.admission")"
  [[ "$admission" == "$id|"*"|$expected" && "$(timeout 10s docker inspect --format '{{.State.Running}}|{{.State.ExitCode}}' "$fixture")" == 'false|137' ]]
  new_output "$kind-crashed-container.log"
  timeout 20s docker logs --timestamps "$fixture" > "$private/$kind-crashed-container.log" 2>&1
  container_guard; timeout 20s docker rm "$fixture"; volume_guard; run_container; container_guard; ready
  new_id="$(timeout 10s docker inspect --format '{{.Id}}' "$fixture")"; new_engine="$(identity)"
  [[ "$new_id" != "$id" && "$admission" != "$id|$new_engine|$expected" ]]
  new_output "$kind-crash.after"
  printf '%s\n' "$new_id|$new_engine|$expected" > "$private/$kind-crash.after"
  mongo "if(db.getSiblingDB('$database').recovery_control.findOne({_id:'transaction'}).value!=='committed')quit(46)"
  exit 0
fi
if [[ "$mode" == capture ]]; then
  marker_guard; identity
  new_output "$kind-recovered-container.log"
  timeout 20s docker logs --timestamps "$fixture" > "$private/$kind-recovered-container.log" 2>&1
  grep -Eiq 'unclean shutdown|Recovering log|recovery.*(complete|finish)' "$private/$kind-recovered-container.log"
  new_output "$kind-container.json"
  timeout 10s docker inspect "$fixture" > "$private/$kind-container.json"
  new_output "$kind-volume.json"
  timeout 10s docker volume inspect "$volume" > "$private/$kind-volume.json"
  exit 0
fi
# Destruction is eligible only after the root has sealed and generation-verified retained originals.
retention_guard || exit 65
marker_guard; container_guard; timeout 45s docker stop --time 30 "$fixture"; container_guard; timeout 20s docker rm "$fixture"
volume_guard; timeout 20s docker volume rm "$volume"
[[ -z "$(timeout 10s docker ps -aq --filter "name=^/$fixture$")" ]]
if timeout 10s docker volume inspect "$volume" >/dev/null 2>&1; then exit 47; fi

[[ ! -e "$public/$kind-cleanup.json" && ! -L "$public/$kind-cleanup.json" ]]
(set -o noclobber; printf '{"buildId":"%s","kind":"%s","containerRemoved":true,"volumeRemoved":true}\n' "$BUILD_ID" "$kind" > "$public/$kind-cleanup.json")
