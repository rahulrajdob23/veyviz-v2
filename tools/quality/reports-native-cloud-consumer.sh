#!/usr/bin/env bash
# Executed by the canonical pinned Cloud Build Docker builder after strict Python admission.
set -euo pipefail
proof=/workspace/.reports-native-proof
image=asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:8021d3b1523349eddb78e1637ce5f4a7465564984a857351cc45c6b88f7d2c67
container="veyviz-reports-native-${1:?Cloud Build ID required}"
[[ "$container" =~ ^veyviz-reports-native-[a-f0-9-]{36}$ ]]
test -f "$proof/root-admission.actual.json"
admission_hash=$(cat "$proof/native-admission.sha256")
[[ "$admission_hash" =~ ^[a-f0-9]{64}$ ]]
test "$(sha256sum "$proof/admission.json" | cut -d' ' -f1)" = "$admission_hash"
docker image inspect "$image" --format '{{json .RepoDigests}}' | grep -Fq "$image"
# Resolve the current builder's workspace mount at the daemon, rather than assuming
# that a build-step container path is also a daemon-host bind path.
workspace_source=$(docker container inspect "${HOSTNAME:?Builder container identity required}" --format '{{range .Mounts}}{{if eq .Destination "/workspace"}}{{.Source}}{{end}}{{end}}')
[[ "$workspace_source" == /* ]]
daemon_proof="$workspace_source/.reports-native-proof"
launched=false
cleanup() {
  if "$launched"; then
    timeout --kill-after=2s 5s docker rm -f -- "$container" > "$proof/output/container-removal.stdout.log" 2> "$proof/output/container-removal.stderr.log" || true
    if timeout --kill-after=2s 3s docker container ls -a --filter "name=^/${container}$" --format '{{.Names}}' > "$proof/output/container-presence.actual.txt"; then
      if test ! -s "$proof/output/container-presence.actual.txt"; then printf '%s\n' '{"ownedContainerAbsent":true,"nativeFinallyCleanupQualified":false,"rootQualificationRequired":true}' > "$proof/output/remote-cleanup.actual.json"; else printf '%s\n' '{"ownedContainerAbsent":false,"nativeFinallyCleanupQualified":false,"rootQualificationRequired":true}' > "$proof/output/remote-cleanup.actual.json"; fi
    else printf '%s\n' '{"ownedContainerAbsent":null,"nativeFinallyCleanupQualified":false,"rootQualificationRequired":true}' > "$proof/output/remote-cleanup.actual.json"; fi
  fi
}
trap cleanup EXIT
launched=true
set +e
timeout --kill-after=2s 60s docker run --rm --name "$container" --pull=never --network=none --read-only --user 10001:10001 --cap-drop=ALL --security-opt no-new-privileges:true --memory 768m --cpus 0.75 --pids-limit 128 --tmpfs /tmp:rw,noexec,nosuid,size=128m --env REPORT_RENDERER=playwright \
  --mount "type=bind,src=$daemon_proof/admission.json,dst=/proof-input/admission.json,readonly" \
  --mount "type=bind,src=$daemon_proof/host-admission.actual.json,dst=/proof-input/host-admission.actual.json,readonly" \
  --mount "type=bind,src=$daemon_proof/canary-manifest.json,dst=/proof-input/canary-manifest.json,readonly" \
  --mount "type=bind,src=$daemon_proof/secrets,dst=/run/secrets/veyviz,readonly" \
  --mount "type=bind,src=$daemon_proof/pki,dst=/run/internal-http-pki,readonly" \
  --mount "type=bind,src=$workspace_source/tools/quality/reports-native-render-observer.mjs,dst=/proof-input/observer.mjs,readonly" \
  --mount "type=bind,src=$daemon_proof/output,dst=/proof-output" --entrypoint node "$image" /proof-input/observer.mjs /proof-input/admission.json "$admission_hash" \
  > "$proof/output/native.stdout.log" 2> "$proof/output/native.stderr.log"
native_exit=$?
set -e
printf '{"nativeExitCode":%s,"image":"%s","automaticRetry":false,"nativeContainmentAccepted":false,"rootQualificationRequired":true}\n' "$native_exit" "$image" > "$proof/output/remote-wrapper.actual.json"
# Cloud Build transport succeeds so receipts are uploaded; nativeExitCode/assessment are the test result.
