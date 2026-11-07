#!/usr/bin/env bash
set -uo pipefail
umask 077
[[ "${BUILD_ID:-}" =~ ^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$ ]] || exit 1
control="/run/veyviz-private/i5-control-${BUILD_ID}"
test -d "$control" && test ! -L "$control" && test "$(cat "$control/owner")" = "$BUILD_ID" || exit 1
test ! -e "$control/effect.stdout.private.log" && test ! -e "$control/effect.stderr.private.log" || exit 1
export PATH="/workspace/artifacts/i5-real-helm:/workspace/artifacts/i5-real-helm/u1-capture-tools/linux-amd64:$PATH"
if ! command -v python3 >/dev/null; then printf '127' > /workspace/artifacts/i5-current-effect.status; exit 0; fi
set +e
python3 /workspace/tools/deploy/i5-original17/current-prerequisite-effect.py > "$control/effect.stdout.private.log" 2> "$control/effect.stderr.private.log"
rc=$?
if [ "$rc" -eq 0 ]; then
  python3 -c 'import json,sys; p=sys.argv[1]; x=json.load(open(p)); assert x=={"status":"PRODUCER_EVIDENCE_ONLY","currentBinding":False}; print(json.dumps({"kind":"i5-current-effect-result-v1","producerEvidenceOnly":True,"runtimeAcceptance":False}))' "$control/effect.stdout.private.log" > /workspace/artifacts/i5-current-effect.result.json
  rc=$?
fi
printf '%s' "$rc" > /workspace/artifacts/i5-current-effect.status
exit 0
