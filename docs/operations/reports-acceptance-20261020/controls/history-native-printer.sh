#!/usr/bin/env bash
# Bounded adaptation of services/reports/printer/owner-compatibility.sh, existing image only, Cloud only.
set -euo pipefail
image=asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:e0b98e28d091f9cf2a96ea7b8b2010a9e4702bc83fcf73be6fcec91d3014e17a
proof=/workspace/results/history
profile=/workspace/deploy/helm/veyviz-hub/files/reports-seccomp.json
test "$(sha256sum "$profile" | cut -d' ' -f1)" = 1ad39dde4ba70201a0db4ce36434adfc9d12ca47bb6c0c743150a62d6baf3044
test "$(awk '/MemAvailable:/ {print int($2/1024)}' /proc/meminfo)" -ge 3072
workspace_source=$(docker container inspect "${HOSTNAME:?}" --format '{{range .Mounts}}{{if eq .Destination "/workspace"}}{{.Source}}{{end}}{{end}}')
test "${workspace_source:0:1}" = /
for locale in en ar; do for suffix in data.json html actual.json; do test -f "$proof/r17-$locale.$suffix"; done; done
chmod 0777 "$proof"
owner="reports-history-owner-${BUILD_ID:?}"
printer="reports-history-printer-${BUILD_ID}"
cleanup() {
  docker logs "$printer" > "$proof/printer.stdout.log" 2> "$proof/printer.stderr.log" || true
  docker rm -f "$printer" "$owner" > "$proof/cleanup.actual.log" 2>&1 || true
  docker container ls -a --filter "name=^/${owner}$" --filter "name=^/${printer}$" --format '{{.Names}}' > "$proof/remaining-containers.actual.txt"
}
trap cleanup EXIT
docker pull "$image"
docker run -d --name "$owner" --user 10001:10001 --cap-drop=ALL --security-opt no-new-privileges:true --read-only --memory 512m --pids-limit 32 \
  --mount "type=bind,src=$workspace_source/docs/operations/reports-acceptance-20261020/controls/history-native-printer.mjs,dst=/history-printer.mjs,readonly" \
  --mount "type=bind,src=$workspace_source/results/history,dst=/proof" --entrypoint node "$image" -e 'setInterval(()=>{},1000)'
docker run -d --name "$printer" --network "container:$owner" --read-only --user 10001:10001 --cap-drop=ALL \
  --security-opt no-new-privileges:true --security-opt "seccomp=$profile" --memory 768m --cpus 1 --pids-limit 128 \
  --tmpfs /tmp:rw,noexec,nosuid,size=128m --entrypoint /app/printer/launcher "$image"
timeout --kill-after=2s 180s docker exec "$owner" node /history-printer.mjs > "$proof/current-image-printer.log" 2>&1
