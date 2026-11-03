#!/usr/bin/env bash
# Execute only in the job-owned disposable Mongo fixture, in parallel with the Jest race suite.
set -euo pipefail
: "${BUILD_ID:?}"; test "${MONGO_FIXTURE_NAME:-}" = 'ledger-floor-owned-mongo'
test "$(docker inspect -f '{{ index .Config.Labels "ledger.qualification.build" }}' "$MONGO_FIXTURE_NAME")" = "$BUILD_ID"
docker cp /workspace/results/fixture-race-runner.js "$MONGO_FIXTURE_NAME:/tmp/fixture-race-runner.js"
docker cp /workspace/results/fixture-authority.json "$MONGO_FIXTURE_NAME:/tmp/fixture-authority.json"
build=${BUILD_ID//-/}; [[ "$build" =~ ^[a-f0-9]{32}$ ]]
for mode in auto runner overlap; do
 db="veyviz_floor_race_${build}_${mode}"; ready=0
 for ((i=0;i<600;i++)); do
  if docker exec "$MONGO_FIXTURE_NAME" mongosh "mongodb://localhost:27017/$db" --quiet --eval "quit(db.getCollection('_fixture_barrier').findOne({_id:'ready'})?.ready===true?0:1)" >/dev/null 2>&1; then ready=1; break; fi
  sleep 0.1
 done
 test "$ready" = 1
 docker exec -e MIGRATIONS_FILE=/tmp/fixture-authority.json -e FIXTURE_MODE="$mode" -e LOCK_TIMEOUT_MINUTES=30 "$MONGO_FIXTURE_NAME" mongosh "mongodb://localhost:27017/$db" --quiet /tmp/fixture-race-runner.js > "/workspace/results/race-$mode.native.log" 2>&1
 test "$(grep -c '^workspace-index-readback ' "/workspace/results/race-$mode.native.log")" = 2
done
