#!/usr/bin/env bash
# Read-only Cloud capture. Raw values never leave /run/veyviz-private.
set -Eeuo pipefail
umask 077
trap 'printf "%s\n" "PROTECTED_259_CAPTURE_FAILED" >&2' ERR
: "${BUILD_ID:?}"
[[ "$BUILD_ID" =~ ^[a-f0-9-]{36}$ ]]
root="/run/veyviz-private/protected259-$BUILD_ID"
test ! -e "$root"
mkdir -p "$root"
export KUBECONFIG="$root/kubeconfig"
ctx='gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1'
ns='veyviz-staging'
gcloud container clusters get-credentials veyviz-staging-gke-asia-south1 --location=asia-south1-b --project=veyviz-staging --quiet >/dev/null 2>&1
test "$(kubectl config current-context 2>/dev/null)" = "$ctx"
helm --kube-context "$ctx" --namespace "$ns" history veyviz-staging --output=json > "$root/history.before.json" 2>/dev/null
helm --kube-context "$ctx" --namespace "$ns" get values veyviz-staging --revision 259 --all --output=json > "$root/values.before.json" 2>/dev/null
helm --kube-context "$ctx" --namespace "$ns" get manifest veyviz-staging --revision 259 > "$root/manifest.before.yaml" 2>/dev/null
helm --kube-context "$ctx" --namespace "$ns" get hooks veyviz-staging --revision 259 > "$root/hooks.before.yaml" 2>/dev/null
kubectl --context "$ctx" --namespace "$ns" --request-timeout=45s get secret sh.helm.release.v1.veyviz-staging.v259 --output=json > "$root/helm-secret.before.private.json" 2>/dev/null
kubectl --context "$ctx" --namespace "$ns" --request-timeout=45s get deployment,statefulset,daemonset,cronjob,replicaset,pod,job,hpa,configmap,serviceaccount,secretproviderclasses.secrets-store.csi.x-k8s.io,networkpolicy --output=json > "$root/runtime.before.private.json" 2>/dev/null
helm --kube-context "$ctx" --namespace "$ns" history veyviz-staging --output=json > "$root/history.after.json" 2>/dev/null
python3 - "$root" >/dev/null 2>&1 <<'PY'
import base64,gzip,hashlib,json,pathlib,sys
p=pathlib.Path(sys.argv[1]); before=json.loads((p/'history.before.json').read_bytes());after=json.loads((p/'history.after.json').read_bytes())
assert before==after and before[-1]['revision']==259 and before[-1]['status']=='deployed'
expected={'values.before.json':'6a9d42b1f9f633586846f34fec458eb9427b89bff306019c46f5fe69916fa72b','manifest.before.yaml':'82c30554d8a4961cddee5e5d58b9ec15d5210c0f76f334b1d65779b4a8b7b172','hooks.before.yaml':'bbf173284d12463d64248852d2e663a637509c060e93a2127e69d988259fb423'}
for name,want in expected.items(): assert hashlib.sha256((p/name).read_bytes()).hexdigest()==want
s=json.loads((p/'helm-secret.before.private.json').read_bytes());assert s['metadata']['name']=='sh.helm.release.v1.veyviz-staging.v259' and s['metadata']['namespace']=='veyviz-staging'
raw=gzip.decompress(base64.b64decode(base64.b64decode(s['data']['release'],validate=True),validate=True));r=json.loads(raw);assert r['name']=='veyviz-staging' and r['namespace']=='veyviz-staging' and r['version']==259 and r['info']['status']=='deployed'
assert hashlib.sha256(json.dumps(r['chart'],sort_keys=True).encode()).hexdigest()=='e9874d8d4841b1e603378ca2df8b244f725ef14f442b4edfb3716a216e634c23'
(p/'stored-release.before.private.json').write_bytes(raw)
runtime=json.loads((p/'runtime.before.private.json').read_bytes());assert isinstance(runtime.get('items'),list) and runtime['items']
PY
printf '%s\n' 'PROTECTED_259_CAPTURE_OK'
