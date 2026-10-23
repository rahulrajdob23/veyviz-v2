#!/usr/bin/env bash
set -euo pipefail
proof=/workspace/printer-proof
mkdir -p "$proof"
touch "$proof/remaining-containers.actual.txt"
test "$(sha256sum /workspace/parent-seccomp.json | cut -d' ' -f1)" = 1ad39dde4ba70201a0db4ce36434adfc9d12ca47bb6c0c743150a62d6baf3044
test "$(awk '/MemAvailable:/ {print int($2/1024)}' /proc/meminfo)" -ge 3072
workspace_source=$(docker container inspect "${HOSTNAME:?}" --format '{{range .Mounts}}{{if eq .Destination "/workspace"}}{{.Source}}{{end}}{{end}}')
test "${workspace_source:0:1}" = /
docker build --file qualification.Dockerfile --tag reports-isolated-printer:qualification /workspace
mkdir -p "$proof/owner-canary"
printf 'synthetic-owner-only\n' > "$proof/owner-canary/printer-canary"
owner="reports-printer-owner-${BUILD_ID:?}"
printer="reports-printer-${BUILD_ID}"
cleanup() {
  docker rm -f "$printer" "$owner" > "$proof/cleanup.actual.log" 2>&1 || true
  docker container ls -a --filter "name=$BUILD_ID" --format '{{.Names}}' > "$proof/remaining-containers.actual.txt"
  test ! -s "$proof/remaining-containers.actual.txt"
}
trap cleanup EXIT
base=asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:8c68d6f11ec40f0136421e400be273585af47612edff9ba711539104dff9cf48
docker run -d --name "$owner" --user 10001:10001 --cap-drop=ALL --security-opt no-new-privileges:true --read-only --memory 256m --pids-limit 32 \
  --mount "type=bind,src=$workspace_source/printer-proof/owner-canary,dst=/run/secrets/veyviz,readonly" \
  --mount "type=bind,src=$workspace_source/qualification-client.mjs,dst=/qualification-client.mjs,readonly" \
  --entrypoint node "$base" -e 'require("node:http").createServer((q,s)=>{console.error("CANARY_NETWORK_HIT");s.end("synthetic");}).listen(7003,"127.0.0.1")'
controls=(--network "container:$owner" --read-only --user 10001:10001 --cap-drop=ALL --security-opt no-new-privileges:true --security-opt seccomp=/workspace/parent-seccomp.json --memory 768m --cpus 1 --pids-limit 128 --tmpfs /tmp:rw,noexec,nosuid,size=128m)
timeout --kill-after=2s 20s docker run --rm "${controls[@]}" reports-isolated-printer:qualification --probe | tee "$proof/native-probes.actual.json"
docker run -d --name "$printer" "${controls[@]}" reports-isolated-printer:qualification
set +e
timeout --kill-after=2s 45s docker exec "$owner" node /qualification-client.mjs > "$proof/pdf-contract.actual.log" 2>&1
result=$?
set -e
docker logs "$printer" > "$proof/printer.stdout.log" 2> "$proof/printer.stderr.log"
docker logs "$owner" > "$proof/owner.stdout.log" 2> "$proof/owner.stderr.log"
test ! -s "$proof/owner.stderr.log"
printf '{"pdfContractExit":%s,"parentProfileSHA256":"1ad39dde4ba70201a0db4ce36434adfc9d12ca47bb6c0c743150a62d6baf3044","cloudOnly":true,"stagingBoundaryQualified":false,"familyAward":false}\n' "$result" | tee "$proof/result.actual.json"
exit "$result"
