#!/usr/bin/env bash
# Cloud Build-only ephemeral replica set; never a staging database or laptop harness.
set -Eeuo pipefail
umask 077
[[ "${RECORDINGS_CLOUD_FIXTURE:-}" == 1 && "$(uname -s)" == Linux && "${BUILD_ID:-}" =~ ^[a-f0-9-]{36}$ ]] || exit 64
mode="${1:-}"
[[ "$mode" == start || "$mode" == stop ]] || exit 64
private=/run/veyviz-private/capture-predicate-owner
public=/workspace/artifacts/j4-focused-results
[[ ! -L "$private" && "$(realpath "$private")" == "$private" && ! -L "$private/owner" && "$(cat "$private/owner")" == "$BUILD_ID" ]] || exit 65
[[ ! -L "$public" && "$(realpath "$public")" == "$public" ]] || exit 65
fixture="recordings-mongo-$BUILD_ID"
image=docker.io/library/mongo@sha256:62a4bb399b36c7eb8477d855ca59d0424957dbffb446644fbec16862fce04243
status() {
  [[ ! -L "$public/$1.status" ]] || return 65
  printf '%s' "$2" > "$public/$1.status"
}
[[ ! -e "$private/mongo-fixture-$mode.log" && ! -L "$private/mongo-fixture-$mode.log" ]] || exit 66
exec > "$private/mongo-fixture-$mode.log" 2>&1
trap 'rc=$?; set +e; status "mongo-fixture-$mode" "$rc"; exit "$rc"' EXIT
trap 'exit 124' TERM
trap 'exit 130' INT
if [[ "$mode" == start ]]; then
  status mongo-fixture-ready 125
  timeout 120s docker run -d --name "$fixture" --network cloudbuild --network-alias recordings-test-mongo \
    --label "veyviz.fixture.build=$BUILD_ID" --label veyviz.fixture.kind=recordings-r3 \
    --ulimit nofile=64000:64000 \
    --tmpfs /data/db:rw,nosuid,size=768m --tmpfs /data/configdb:rw,nosuid,size=32m \
    --memory=1200m --cpus=1 "$image" mongod --bind_ip_all --replSet recordings_test_rs \
    --wiredTigerCacheSizeGB 0.25 --oplogSize 32
  connected=0
  for attempt in $(seq 1 30); do
    if timeout 5s docker exec "$fixture" mongosh --quiet --host 127.0.0.1 --eval 'if(db.adminCommand({ping:1}).ok!==1)quit(21)' ; then connected=1; break; fi
    sleep 1
  done
  [[ "$connected" == 1 ]]
  timeout 5s docker exec "$fixture" sh -c 'printf "nofile.soft=%s nofile.hard=%s\n" "$(ulimit -Sn)" "$(ulimit -Hn)"; test "$(ulimit -Sn)" = 64000 && test "$(ulimit -Hn)" = 64000'
  timeout 10s docker exec "$fixture" mongosh --quiet --host 127.0.0.1 --eval 'const r=rs.initiate({_id:"recordings_test_rs",members:[{_id:0,host:"recordings-test-mongo:27017"}]});if(r.ok!==1)quit(22)'
  for attempt in $(seq 1 45); do
    [[ ! -L "$private/mongo-fixture-ready.json" ]] || exit 65
    if timeout 5s docker exec "$fixture" mongosh --quiet --host 127.0.0.1 --eval 'const h=db.hello();if(h.setName!=="recordings_test_rs"||h.isWritablePrimary!==true)quit(23);print(JSON.stringify({setName:h.setName,isWritablePrimary:h.isWritablePrimary,maxWireVersion:h.maxWireVersion}))' > "$private/mongo-fixture-ready.json"; then
      status mongo-fixture-ready 0
      exit 0
    fi
    sleep 1
  done
  exit 24
fi
# Never remove another step's container, and preserve raw logs before fixture teardown.
ids=$(docker ps -aq --filter "name=^/$fixture$")
if [[ -z "$ids" ]]; then
  if [[ -f "$public/mongo-fixture-start.status" && "$(cat "$public/mongo-fixture-start.status")" == 0 ]]; then
    status mongo-fixture-logs 1
    exit 25
  fi
  status mongo-fixture-logs 0
  exit 0
fi
[[ "$(docker inspect --format '{{ index .Config.Labels "veyviz.fixture.build" }}' "$fixture")" == "$BUILD_ID" ]]
[[ "$(docker inspect --format '{{ index .Config.Labels "veyviz.fixture.kind" }}' "$fixture")" == recordings-r3 ]]
[[ ! -e "$private/mongo-fixture-container.log" && ! -L "$private/mongo-fixture-container.log" ]] || exit 66
set +e
# Capture state before removal: successful log collection/removal must not hide
# a server which aborted earlier in the campaign. These facts stay private.
timeout 5s docker inspect --format '{"state":{{json .State}},"ulimits":{{json .HostConfig.Ulimits}}}' "$fixture"
state_rc=$?
timeout 5s docker exec "$fixture" mongosh --quiet --host 127.0.0.1 --eval 'const h=db.hello();if(h.setName!=="recordings_test_rs"||h.isWritablePrimary!==true)quit(26);print(JSON.stringify({setName:h.setName,isWritablePrimary:h.isWritablePrimary}))'
health_rc=$?
timeout 20s docker logs --timestamps "$fixture" > "$private/mongo-fixture-container.log" 2>&1
logs_rc=$?
timeout 25s docker rm --force --volumes "$fixture"
remove_rc=$?
set -e
status mongo-fixture-logs "$logs_rc"
[[ "$remove_rc" == 0 ]]
[[ -z "$(docker ps -aq --filter "name=^/$fixture$")" ]]
[[ "$logs_rc" == 0 ]]
[[ "$state_rc" == 0 && "$health_rc" == 0 ]]
