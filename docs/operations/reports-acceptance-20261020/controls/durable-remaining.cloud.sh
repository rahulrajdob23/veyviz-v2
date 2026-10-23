#!/usr/bin/env bash
# Root's existing native-container bootstrap owns the isolated temporary resources.
set -uo pipefail
out=/workspace/results
mkdir -p "$out/durable-remaining"
printf 1 > "$out/durable-remaining.status"
printf 1 > "$out/durable-cleanup.status"
owner="reports-durable-owner-${BUILD_ID:?}"
cleanup() {
  timeout --kill-after=5s 45s bash /workspace/durable-inputs/cleanup-native.sh > "$out/durable-cleanup.log" 2>&1
  printf '%s' "$?" > "$out/durable-cleanup.status"
}
trap cleanup EXIT
(
  set -e
  test "$(cat "$out/shared-libraries.status")" = 0
  test "$(cat "$out/durable-bootstrap.status")" = 0
  for file in runtime.json mongo-proof.json mongo-uri manifest.json en.row.json ar.row.json; do test -f "/workspace/durable-inputs/$file"; done
  entry=$(tail -n 1 "$out/durable-jest-entry.txt")
  test "${entry:0:11}" = /workspace/
  test "$(docker inspect "$owner" --format '{{.Config.Image}}')" = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:e0b98e28d091f9cf2a96ea7b8b2010a9e4702bc83fcf73be6fcec91d3014e17a'
  timeout --kill-after=5s 900s docker exec --workdir /workspace/services/reports \
    -e BUILD_ID="$BUILD_ID" -e REPORTS_DURABLE_ACCEPTANCE=1 -e DURABLE_SOURCE_REVISION="$DURABLE_SOURCE_REVISION" \
    "$owner" node "$entry" --runInBand --runTestsByPath src/services/report-durable-acceptance.mongo.spec.ts \
    --json --outputFile=/workspace/results/durable-remaining.jest.json
) > "$out/durable-remaining.log" 2>&1
printf '%s' "$?" > "$out/durable-remaining.status"
exit 0
