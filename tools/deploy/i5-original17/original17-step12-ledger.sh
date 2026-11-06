set -u
export PATH=/workspace/u1-capture-tools/linux-amd64:$PATH KUBECONFIG=/workspace/u1-private/kubeconfig
p=/run/veyviz-private/capture-proof-$BUILD_ID
# If the original upgrade succeeded but capture or verification failed, restore the bound baseline.
# A failed Helm upgrade already attempted its own rollback: do not issue another.
. /workspace/u1-private/recovery-decision.sh
if test "$(recovery_action "$(cat "$p/upgrade.status")" "$(cat /workspace/u1-proof-public/runtime-postcheck.status)")" = rollback; then
 # Do not start the second window unless the actual reservation still has
 # 1830 seconds for rollback, 300 for readback and 90 for closure.
 remaining=$(python3 - <<'PYBUDGET'
import datetime,json,os,pathlib
p=pathlib.Path('/run/veyviz-private/capture-proof-'+os.environ['BUILD_ID']);r=json.loads((p/'root-reservation.json').read_bytes());end=datetime.datetime.fromisoformat(r['deadlineUtc'].replace('Z','+00:00'));now=datetime.datetime.now(datetime.timezone.utc);print(int((end-now).total_seconds()))
PYBUDGET
 )
 if ! require_recovery_budget "$remaining"; then printf 'insufficient-reserve' > "$p/recovery-rollback.status"; exit 1; fi
 # The old image may be restored only after a same-job fresh owner read proves no reservation exists.
 if test "$remaining" -lt 2265; then printf 'insufficient-owner-read-reserve' > "$p/recovery-rollback.status"; exit 1; fi
 python3 - <<'PYOWNER'
import base64,hashlib,json,os,pathlib,subprocess
p=pathlib.Path('/run/veyviz-private/capture-proof-'+os.environ['BUILD_ID']);payload=base64.b64decode(os.environ['I5_OWNER_READ_B64']);assert hashlib.sha256(payload).hexdigest()==os.environ['I5_OWNER_READ_SHA256']
r=json.loads(subprocess.check_output(['kubectl','get','deployment,replicaset,pod','-n','veyviz-staging','-o','json'],timeout=12));items=r['items'];d=next(x for x in items if x['kind']=='Deployment' and x['metadata']['name']=='operations-ledger-service');rs={x['metadata']['uid'] for x in items if x['kind']=='ReplicaSet' and any(q.get('uid')==d['metadata']['uid'] for q in x['metadata'].get('ownerReferences',[]))};pods=[x for x in items if x['kind']=='Pod' and not x['metadata'].get('deletionTimestamp') and any(q.get('uid') in rs for q in x['metadata'].get('ownerReferences',[])) and any(c.get('type')=='Ready' and c.get('status')=='True' for c in x.get('status',{}).get('conditions',[]))];assert pods
scope=json.loads((p/'ledger-scope.json').read_bytes()); phase=scope.get('phase','floor'); assert phase in ('floor','drain','active')
if 'imageBinding' in scope:
 binding=scope['imageBinding']; encoded=json.dumps(binding,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode(); assert hashlib.sha256(encoded).hexdigest()==scope.get('imageBindingSha256')=='7c84ad49bb2eeb43ec37638d02699a32366eeb22a4677562d60d32a759af66eb'; assert binding.get('kind')=='i5-ledger-image-binding-v1' and binding.get('variant')=='qualified_successor'
 floor='sha256:7371fed1dc0b7954e259ab206ad044d30404cf7e45b24075dd5c154b50eded35'; active='sha256:90c28034cf81bf2d59e903be473c968c35ffaa9f4beb189d8e417303bc1fe4ee'
else:
 assert 'imageBindingSha256' not in scope; floor='sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee'; active='sha256:fb58b785f361db07d4be309119649858a79c432bc46d677dc601bb852f3b2af6'
target=active if phase=='active' else floor
pod=pods[0];cs=[x for x in pod.get('status',{}).get('containerStatuses',[]) if x.get('name')=='operations-ledger-service'];assert len(cs)==1 and cs[0].get('ready') is True and cs[0].get('imageID','').endswith('@'+target)
raw=subprocess.check_output(['kubectl','--request-timeout=30s','-n','veyviz-staging','exec',pod['metadata']['name'],'-c','operations-ledger-service','--','node','-e','require("node:vm").runInThisContext(Buffer.from(process.argv[1],"base64").toString())',os.environ['I5_OWNER_READ_B64'],'ledger'],timeout=35);r=json.loads(raw);assert r.get('owner')=='ledger' and r.get('complete') is True and r.get('passed') is True and r.get('writes')==0 and r.get('counts',{}).get('deliveryRecords')==0;(p/'recovery-owner-zero.json').write_bytes(raw)
PYOWNER
 if test "$?" != 0; then printf 'owner-zero-unproved' > "$p/recovery-rollback.status"; exit 1; fi
 remaining=$(python3 - <<'PYTIME'
import json,os,pathlib,datetime
p=pathlib.Path('/run/veyviz-private/capture-proof-'+os.environ['BUILD_ID']);r=json.loads((p/'root-reservation.json').read_bytes());print(int((datetime.datetime.fromisoformat(r['deadlineUtc'].replace('Z','+00:00'))-datetime.datetime.now(datetime.timezone.utc)).total_seconds()))
PYTIME
)
 if ! require_recovery_budget "$remaining"; then printf 'insufficient-reserve-after-owner-read' > "$p/recovery-rollback.status"; exit 1; fi
 timeout --kill-after=1s 1829 helm rollback veyviz-staging "${BASELINE_REVISION:?}" -n veyviz-staging --no-hooks --wait --wait-for-jobs --timeout 30m > "$p/recovery-rollback.stdout" 2> "$p/recovery-rollback.stderr"
 printf '%s' "$?" > "$p/recovery-rollback.status"
else printf 'helm-automatic-recovery-only' > "$p/recovery-rollback.status"; fi
fail=0
timeout --kill-after=1s 49 helm history veyviz-staging -n veyviz-staging -o json > "$p/recovery-history.json" || fail=1
timeout --kill-after=1s 49 helm get values veyviz-staging -n veyviz-staging --all -o json > "$p/recovery-values.json" || fail=1
timeout --kill-after=1s 49 helm get manifest veyviz-staging -n veyviz-staging > "$p/recovery-manifest.yaml" || fail=1
timeout --kill-after=1s 49 helm get hooks veyviz-staging -n veyviz-staging > "$p/recovery-hooks.yaml" || fail=1
timeout --kill-after=1s 49 kubectl get deployment,statefulset,daemonset,cronjob,pod,replicaset,job,networkpolicy -n veyviz-staging -o json > "$p/recovery-workloads.json" || fail=1
printf '%s' "$fail" > "$p/recovery-capture.status"
exit 0
