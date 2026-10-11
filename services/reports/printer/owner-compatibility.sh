#!/usr/bin/env bash
set -euo pipefail
image=${1:?Reports image required}
proof=/workspace/printer-owner-proof
mkdir -p "$proof"
profile=/workspace/deploy/helm/veyviz-hub/files/reports-seccomp.json
test "$(sha256sum "$profile" | cut -d' ' -f1)" = 1ad39dde4ba70201a0db4ce36434adfc9d12ca47bb6c0c743150a62d6baf3044
test "$(awk '/MemAvailable:/ {print int($2/1024)}' /proc/meminfo)" -ge 3072
workspace_source=$(docker container inspect "${HOSTNAME:?}" --format '{{range .Mounts}}{{if eq .Destination "/workspace"}}{{.Source}}{{end}}{{end}}')
test "${workspace_source:0:1}" = /
owner="reports-printer-owner-${BUILD_ID:?}"
printer="reports-printer-${BUILD_ID}"
cleanup() {
  docker logs "$printer" > "$proof/printer.stdout.log" 2> "$proof/printer.stderr.log" || true
  docker rm -f "$printer" "$owner" > "$proof/cleanup.actual.log" 2>&1 || true
  docker container ls -a --filter "name=$BUILD_ID" --format '{{.Names}}' > "$proof/remaining-containers.actual.txt"
  test ! -s "$proof/remaining-containers.actual.txt"
}
trap cleanup EXIT
docker run -d --name "$owner" --user 10001:10001 --cap-drop=ALL --security-opt no-new-privileges:true --read-only --memory 512m --pids-limit 32 \
  --mount "type=bind,src=$workspace_source/services/reports/printer/owner-compatibility.mjs,dst=/owner-compatibility.mjs,readonly" \
  --entrypoint node "$image" -e 'setInterval(()=>{},1000)'
timeout --kill-after=2s 35s docker exec "$owner" node /owner-compatibility.mjs unavailable | tee "$proof/unavailable.actual.json"
docker run -d --name "$printer" --network "container:$owner" --read-only --user 10001:10001 --cap-drop=ALL \
  --security-opt no-new-privileges:true --security-opt "seccomp=$profile" --memory 768m --cpus 1 --pids-limit 128 \
  --tmpfs /tmp:rw,noexec,nosuid,size=128m --entrypoint /app/printer/launcher "$image"
timeout --kill-after=2s 90s docker exec "$owner" node /owner-compatibility.mjs | tee "$proof/compiled-owner-pdf.actual.json"
docker logs "$printer" > "$proof/printer.stdout.log" 2> "$proof/printer.stderr.log"
test ! -s "$proof/printer.stderr.log"
printf '{"parentProfileSHA256":"1ad39dde4ba70201a0db4ce36434adfc9d12ca47bb6c0c743150a62d6baf3044","cloudOnly":true,"stagingBoundaryQualified":false,"familyAward":false}\n' > "$proof/result.actual.json"
