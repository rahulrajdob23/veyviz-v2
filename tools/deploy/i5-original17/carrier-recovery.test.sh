#!/usr/bin/env bash
# Cloud-only isolated command fixtures; never contacts Helm, Kubernetes, or staging.
set -euo pipefail
: "${I5_ORIGINAL17_REQUEST:?}" "${BUILD_ID:?}"
[[ "$BUILD_ID" =~ ^[a-f0-9-]{36}$ ]]
mkdir -p /workspace/u1-capture-tools/linux-amd64 /workspace/u1-private /workspace/u1-proof-public
p="/run/veyviz-private/capture-proof-$BUILD_ID"; mkdir -p "$p"
python3 - "$I5_ORIGINAL17_REQUEST" <<'PY'
import base64,json,pathlib,sys
request=json.loads(pathlib.Path(sys.argv[1]).read_bytes())
e=dict(x.split('=',1) for x in request['steps'][6]['env'])
pathlib.Path('/workspace/u1-private/recovery-decision.sh').write_bytes(base64.b64decode(e['I1_RECOVERY_DECISION'],validate=True))
pathlib.Path('/workspace/u1-private/reservation-wait.py').write_bytes(base64.b64decode(e['I1_RESERVATION_WAIT'],validate=True))
PY
python3 /workspace/u1-private/reservation-wait.py --selfcheck
export BASELINE_REVISION=259
export I5_OWNER_READ_B64="$(base64 -w0 tools/deploy/i5-original17/i5-owner-read-floor.cjs)"
export I5_OWNER_READ_SHA256="$(sha256sum tools/deploy/i5-original17/i5-owner-read-floor.cjs | cut -d' ' -f1)"
cat > /workspace/u1-capture-tools/linux-amd64/helm <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> /workspace/u1-proof-public/recovery-fixture-helm.calls
case "$1" in history) echo '[{"revision":259,"status":"deployed"}]';; get) echo '{}';; rollback) :;; *) exit 88;; esac
SH
cat > /workspace/u1-capture-tools/linux-amd64/kubectl <<'SH'
#!/usr/bin/env bash
if [[ " $* " == *' exec '* ]]; then
 printf '{"owner":"ledger","complete":true,"passed":true,"writes":0,"counts":{"deliveryRecords":%s}}\n' "${FIXTURE_DELIVERY_RECORDS:-0}"
else
 cat <<'JSON'
{"items":[{"kind":"Deployment","metadata":{"name":"operations-ledger-service","uid":"d"}},{"kind":"ReplicaSet","metadata":{"uid":"r","ownerReferences":[{"uid":"d"}]}},{"kind":"Pod","metadata":{"name":"ledger-fixture","ownerReferences":[{"uid":"r"}]},"status":{"conditions":[{"type":"Ready","status":"True"}],"containerStatuses":[{"name":"operations-ledger-service","ready":true,"imageID":"repo@sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee"}]}}]}
JSON
fi
SH
chmod +x /workspace/u1-capture-tools/linux-amd64/{helm,kubectl}
deadline() { python3 - "$1" "$p/root-reservation.json" <<'PY'
import datetime,json,pathlib,sys
end=datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(seconds=int(sys.argv[1]));pathlib.Path(sys.argv[2]).write_text(json.dumps({'deadlineUtc':end.isoformat()}))
PY
}
run_case() { bash tools/deploy/i5-original17/original17-step12-ledger.sh; }
: > /workspace/u1-proof-public/recovery-fixture-helm.calls
printf 0 > "$p/upgrade.status"; printf 1 > /workspace/u1-proof-public/runtime-postcheck.status; deadline 2700; FIXTURE_DELIVERY_RECORDS=0 run_case
test "$(cat "$p/recovery-rollback.status")" = 0
test "$(grep -c '^rollback veyviz-staging 259 .*--no-hooks .*--timeout 30m' /workspace/u1-proof-public/recovery-fixture-helm.calls)" = 1
: > /workspace/u1-proof-public/recovery-fixture-helm.calls
printf 1 > "$p/upgrade.status"; deadline 2700; run_case
test "$(cat "$p/recovery-rollback.status")" = helm-automatic-recovery-only
! grep -q '^rollback ' /workspace/u1-proof-public/recovery-fixture-helm.calls
: > /workspace/u1-proof-public/recovery-fixture-helm.calls
printf 0 > "$p/upgrade.status"; deadline 2700
if FIXTURE_DELIVERY_RECORDS=1 run_case; then echo 'nonzero reservations incorrectly accepted' >&2; exit 1; fi
test "$(cat "$p/recovery-rollback.status")" = owner-zero-unproved
! grep -q '^rollback ' /workspace/u1-proof-public/recovery-fixture-helm.calls
: > /workspace/u1-proof-public/recovery-fixture-helm.calls
deadline 2200
if run_case; then echo 'insufficient reserve incorrectly accepted' >&2; exit 1; fi
! grep -q '^rollback ' /workspace/u1-proof-public/recovery-fixture-helm.calls
printf 'carrier-recovery-fixture: PASS\n'
