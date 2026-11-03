set -euo pipefail
export PATH=/workspace/u1-capture-tools/linux-amd64:$PATH
export KUBECONFIG=/workspace/u1-private/kubeconfig
helm upgrade veyviz-staging /run/veyviz-private/nativechart-$BUILD_ID/veyviz-hub --namespace veyviz-staging --values /run/veyviz-private/capture-$BUILD_ID/live.values.json --values /run/veyviz-private/capture-proof-$BUILD_ID/image-digests.values.json --values /run/veyviz-private/capture-proof-$BUILD_ID/disable-proof-job.overlay.json --no-hooks --dry-run=server --output json > /run/veyviz-private/capture-proof-$BUILD_ID/dry-run.json 2> /run/veyviz-private/capture-proof-$BUILD_ID/dry-run.stderr
helm history veyviz-staging --namespace veyviz-staging --output json > /run/veyviz-private/capture-proof-$BUILD_ID/history.after-dry-run.json
job=$(node -e 'const fs=require("fs"),p="/run/veyviz-private/capture-proof-"+process.env.BUILD_ID;process.stdout.write(JSON.parse(fs.readFileSync(p+"/ledger-index-plan.json")).name)')
[[ "$job" =~ ^ledger-reservation-indexes-[a-f0-9]{16}$ ]]
existing=$(kubectl --request-timeout=10s -n veyviz-staging get job "$job" --ignore-not-found -o name)
test -z "$existing"
python3 - <<'PY'
import json,os,pathlib
p=pathlib.Path('/run/veyviz-private/capture-proof-'+os.environ['BUILD_ID']);h=json.loads((p/'history.after-dry-run.json').read_bytes());assert h[-1]['revision']==int(os.environ['BASELINE_REVISION']) and h[-1]['status']=='deployed'
PY
