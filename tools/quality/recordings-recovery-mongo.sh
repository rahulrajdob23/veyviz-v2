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
observer_scratch_owned=0
cleanup_observer_scratch() {
  if [[ "$observer_scratch_owned" == 1 && ( -e "$observer_scratch" || -L "$observer_scratch" ) ]]; then
    [[ -f "$observer_scratch" && ! -L "$observer_scratch" ]] || return 65
    rm -- "$observer_scratch" || return 65
  fi
}
trap 'rc=$?; set +e; cleanup_observer_scratch; cleanup_rc=$?; if [[ "$cleanup_rc" != 0 ]]; then rc="$cleanup_rc"; fi; status "$rc"; status_rc=$?; if [[ "$status_rc" != 0 ]]; then printf "STATUS_WRITE_REFUSED\n" >&2; exit "$status_rc"; fi; exit "$rc"' EXIT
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
  # The fixed files stay on the already-owned data volume, then join the existing private crash log.
  timeout 10s docker exec -d "$fixture" sh -c '
    set +e
    log=/data/db/.recordings-recovery-transaction-probe.log
    result=/data/db/.recordings-recovery-transaction-probe.exit
    for path in "$log" "$result" /data/db/.recordings-recovery-transaction-ready /data/db/.recordings-recovery-session.json; do
      if [ -e "$path" ] || [ -L "$path" ]; then exit 66; fi
    done
    (set -C; : > "$log") || exit 66
    mongosh --quiet --host 127.0.0.1 --eval "$1" >> "$log" 2>&1
    rc=$?
    (set -C; printf "%s" "$rc" > "$result") || exit 66
    exit "$rc"
  ' sh "(async()=>{let phase='startup';try{print('PROBE_PHASE:'+phase);const s=db.getMongo().startSession();const d=db.getSiblingDB('$database');const prepared=await d.recovery_control.findOne({_id:'proof-crash'});if(!prepared||prepared.preparedBuildId!=='$BUILD_ID')quit(49);phase='prepared-proof-read';print('PROBE_PHASE:'+phase);await s.startTransaction();phase='transaction-started';print('PROBE_PHASE:'+phase);const sd=s.getDatabase('$database');if((await sd.recording_upload_grants.updateOne({tenantId:'recovery-crash',id:prepared.uploadGrantId},{\$set:{status:'consumed','object.objectKey':'uncommitted'}})).modifiedCount!==1)quit(50);phase='owner-row-updated';print('PROBE_PHASE:'+phase);await sd.recovery_control.updateOne({_id:'transaction'},{\$set:{value:'uncommitted'}});phase='sentinel-updated';print('PROBE_PHASE:'+phase);const sessionId=s.id;if(!sessionId||typeof sessionId!=='object'||!sessionId.id||s.id!==sessionId)throw new Error('MISSING_STABLE_PUBLIC_SESSION_ID');require('fs').writeFileSync('/data/db/.recordings-recovery-session.json',EJSON.stringify(sessionId));require('fs').writeFileSync('/data/db/.recordings-recovery-transaction-ready','$expected');phase='ready-marker-written';print('PROBE_PHASE:'+phase);await sleep(600000);await s.commitTransaction();}catch(error){console.error('PROBE_FAILED_AFTER:'+phase);console.error(error&&error.stack?error.stack:String(error));quit(51);}})()"
  probe_diagnostics() {
    timeout 5s docker exec "$fixture" sh -ceu '
      log=/data/db/.recordings-recovery-transaction-probe.log
      test -f "$log" && test ! -L "$log"
      printf "DETACHED_PROBE_OUTPUT_BEGIN\n"
      head -c 65536 "$log"
      printf "\nDETACHED_PROBE_OUTPUT_END\n"
    '
  }
  ready_tx=0
  for _ in $(seq 1 30); do
    if [[ "$(timeout 5s docker exec "$fixture" sh -c 'test ! -L /data/db/.recordings-recovery-transaction-ready && cat /data/db/.recordings-recovery-transaction-ready' 2>/dev/null)" == "$expected" ]]; then ready_tx=1; break; fi
    child_exit="$(timeout 5s docker exec "$fixture" sh -c 'test -f /data/db/.recordings-recovery-transaction-probe.exit && test ! -L /data/db/.recordings-recovery-transaction-probe.exit && cat /data/db/.recordings-recovery-transaction-probe.exit' 2>/dev/null)" || child_exit=''
    if [[ "$child_exit" =~ ^(0|[1-9][0-9]{0,2})$ && "$child_exit" -le 255 ]]; then
      probe_diagnostics
      printf 'DETACHED_PROBE_EXIT_BEFORE_READY:%s\n' "$child_exit"
      exit 69
    fi
    sleep 1
  done
  probe_diagnostics
  [[ "$ready_tx" == 1 ]] || { printf 'DETACHED_PROBE_READY_TIMEOUT\n'; exit 69; }
  container_guard; marker_guard
  new_output "$kind-crash-transaction.json"
  # Keep a valid fail-closed receipt even if mongosh cannot parse, times out, or exits early.
  (set -o noclobber; printf '%s\n' '{"observer":"admin.$currentOp","idleSessions":true,"exactSessionCount":0,"uncommittedOwnerTransactionObserved":false,"reasonCode":"NOT_PROVEN"}' > "$private/$kind-crash-transaction.json")
  observer_success='{"observer":"admin.$currentOp","idleSessions":true,"exactSessionCount":1,"uncommittedOwnerTransactionObserved":true,"reasonCode":"EXACT_TRANSACTION"}'
  observer_error_pattern='^\{"observer":"admin\.\$currentOp","idleSessions":true,"exactSessionCount":0,"uncommittedOwnerTransactionObserved":false,"reasonCode":"OBSERVER_ERROR","errorCode":(null|0|-?[1-9][0-9]{0,8}),"errorName":"(Error|TypeError|MongoServerError|other)"\}$'
  observer_rc=0
  if observer_output="$(mongo "(async()=>{let receipt={observer:'admin.\$currentOp',idleSessions:true,exactSessionCount:0,uncommittedOwnerTransactionObserved:false,reasonCode:'OBSERVER_ERROR'};let result=47;try{const target=EJSON.parse(require('fs').readFileSync('/data/db/.recordings-recovery-session.json','utf8'));if(!target||!target.id)throw new Error('INVALID_SESSION_ID');const rows=await db.getSiblingDB('admin').aggregate([{\$currentOp:{allUsers:true,idleConnections:true,idleSessions:true}},{\$match:{'lsid.id':target.id,'transaction.parameters.autocommit':false}},{\$project:{_id:0,'lsid.id':1,'transaction.parameters.autocommit':1}},{\$limit:2}],{maxTimeMS:5000}).toArray();const observed=rows.length===1&&rows[0].lsid&&EJSON.stringify(rows[0].lsid.id)===EJSON.stringify(target.id)&&rows[0].transaction&&rows[0].transaction.parameters&&rows[0].transaction.parameters.autocommit===false;receipt={observer:'admin.\$currentOp',idleSessions:true,exactSessionCount:rows.length,uncommittedOwnerTransactionObserved:!!observed,reasonCode:observed?'EXACT_TRANSACTION':'NO_EXACT_TRANSACTION'};result=observed?0:48;}catch(error){receipt.errorCode=Number.isInteger(error&&error.code)&&Math.abs(error.code)<=999999999?error.code:null;receipt.errorName=['Error','TypeError','MongoServerError'].includes(error&&error.name)?error.name:'other';}print(JSON.stringify(receipt));if(result!==0)quit(result);})()" 2>/dev/null | head -c 4097)"; then :; else observer_rc=$?; fi
  printf 'TRANSACTION_OBSERVER_EXIT:%s; OUTPUT_BYTES:%s\n' "$observer_rc" "${#observer_output}"
  # Only fixed producer receipts enter the private log; never arbitrary operation/command/error text.
  observer_known=0
  if [[ "$observer_output" == "$observer_success" || "$observer_output" =~ $observer_error_pattern ]]; then observer_known=1; fi
  for count in 0 1 2; do
    observer_failure='{"observer":"admin.$currentOp","idleSessions":true,"exactSessionCount":'"$count"',"uncommittedOwnerTransactionObserved":false,"reasonCode":"NO_EXACT_TRANSACTION"}'
    if [[ "$observer_output" == "$observer_failure" ]]; then observer_known=1; fi
  done
  if [[ "$observer_known" == 1 ]]; then printf '%s\n' "$observer_output"; else printf 'TRANSACTION_OBSERVER_OUTPUT_REJECTED\n'; fi
  [[ "$observer_rc" == 0 ]] || exit "$observer_rc"
  [[ "$observer_output" == "$observer_success" ]] || exit 48
  # One approved raw scratch permits atomic receipt replacement; an abrupt loss leaves it in custody.
  observer_scratch="$private/recordings-recovery-mongo-crash-transaction-staging.txt"
  [[ ! -e "$observer_scratch" && ! -L "$observer_scratch" ]] || exit 66
  (set -o noclobber; printf '%s\n' "$observer_success" > "$observer_scratch")
  observer_scratch_owned=1
  [[ -f "$private/$kind-crash-transaction.json" && ! -L "$private/$kind-crash-transaction.json" ]] || exit 65
  mv -f -- "$observer_scratch" "$private/$kind-crash-transaction.json"
  observer_scratch_owned=0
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
    grep -Eiq 'unclean shutdown|Recovering log|recovery.*(complete|finish)' "$private/$kind-recovered-container.log"
  else
    printf 'CAPTURE_OWNED_NOT_RECREATED: recreation status remains %s; no crash-recovery claim.\n' "$recreate_status"
  fi
  exit 0
fi
# Destruction is eligible only after the root has sealed and generation-verified retained originals.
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
