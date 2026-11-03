set -euo pipefail
export PATH=/workspace/u1-capture-tools/linux-amd64:$PATH KUBECONFIG=/workspace/u1-private/kubeconfig
p=/run/veyviz-private/capture-proof-$BUILD_ID
python3 -c "import os,base64;open('/workspace/u1-private/recovery-decision.sh','wb').write(base64.b64decode(os.environ['I1_RECOVERY_DECISION']))"
. /workspace/u1-private/recovery-decision.sh
test "$(recovery_action 0 1)" = rollback
test "$(recovery_action 1 0)" = auto-only
test "$(recovery_action 1 1)" = auto-only
test "$(recovery_action 0 0)" = none
require_recovery_budget 2220
if require_recovery_budget 2219; then exit 1; fi
# Automatic recovery shares the 3630-second Helm process window; a successful
# upgrade followed by failure uses one separate 1830-second rollback window.
budget() { printf '%s' "$(( $1 + $2 + 2 * (5 * $3 + $4) + $5 + 120 ))"; }
test "$(budget 3630 0 50 50 90)" = 4440
test "$(budget 1830 1830 50 50 90)" = 4470
test "$(( $(budget 1830 1830 50 50 90) + 45 ))" = 4515
test "$(budget 1830 1830 51 50 90)" -gt 4470
test "$(budget 3630 1830 50 50 90)" -gt 4470
: "${I1_RESERVATION_NONCE:?ROOT_REQUIRED nonce}" "${I1_RESERVATION_URI:?ROOT_REQUIRED object path}"
python3 -c "import os,base64;open('/workspace/u1-private/reservation-wait.py','wb').write(base64.b64decode(os.environ['I1_RESERVATION_WAIT']))"
python3 /workspace/u1-private/reservation-wait.py --selfcheck
python3 /workspace/u1-private/reservation-wait.py
helm history veyviz-staging -n veyviz-staging -o json > "$p/pre-history.json"
helm get values veyviz-staging -n veyviz-staging --revision "${BASELINE_REVISION:?}" --all -o json > "$p/pre-values.json"
helm get manifest veyviz-staging -n veyviz-staging --revision "${BASELINE_REVISION:?}" > "$p/pre-manifest.yaml"
helm get hooks veyviz-staging -n veyviz-staging --revision "${BASELINE_REVISION:?}" > "$p/pre-hooks.yaml"
kubectl get deployment,statefulset,daemonset,cronjob,pod,replicaset,job,networkpolicy -n veyviz-staging -o json > "$p/pre-workloads.json"
kubectl get secret sh.helm.release.v1.veyviz-staging.v${BASELINE_REVISION:?} -n veyviz-staging -o json > "$p/pre-secret.json"
python3 - <<'PY'
import json,base64,gzip,os,pathlib
p=pathlib.Path('/run/veyviz-private/capture-proof-'+os.environ['BUILD_ID']);x=json.loads((p/'pre-secret.json').read_bytes());raw=base64.b64decode(base64.b64decode(x['data']['release']));(p/'pre-release.json').write_bytes(gzip.decompress(raw))
PY
for region in global asia-south1; do gcloud builds list --project=veyviz-staging --region="$region" --filter='status=QUEUED OR status=WORKING OR status=PENDING' --limit=1000 --format=json > "$p/pre-jobs-$region.json"; done
gcloud builds describe "$BUILD_ID" --project=veyviz-staging --region=asia-south1 --format=json > "$p/current-job.json"
