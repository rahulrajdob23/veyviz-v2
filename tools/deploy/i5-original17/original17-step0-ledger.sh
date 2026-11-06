set -euo pipefail
test "$(git rev-parse HEAD)" = "$SOURCE_REVISION"
test "$(git rev-parse 'HEAD^{tree}')" = "$SOURCE_TREE"
set -euo pipefail
umask 077
mkdir -p /run/veyviz-private/capture-$BUILD_ID /workspace/u1-capture-public
mkdir -p /workspace/u1-capture-tools
python3 -c "import urllib.request; urllib.request.urlretrieve('https://get.helm.sh/helm-v4.1.4-linux-amd64.tar.gz','/workspace/u1-capture-tools/helm.tar.gz')"
printf '%s  %s\n' 70b2c30a19da4db264dfd68c8a3664e05093a361cefd89572ffb36f8abfa3d09 /workspace/u1-capture-tools/helm.tar.gz | sha256sum --check --strict >/dev/null
tar -xzf /workspace/u1-capture-tools/helm.tar.gz -C /workspace/u1-capture-tools linux-amd64/helm
export PATH=/workspace/u1-capture-tools/linux-amd64:$PATH
export KUBECONFIG=/tmp/u1-capture-kubeconfig
gcloud container clusters get-credentials veyviz-staging-gke-asia-south1 --location=asia-south1-b --project=veyviz-staging --quiet >/dev/null 2>&1
test "$(kubectl config current-context)" = gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1
python3 - <<'PY'
import os,pathlib,subprocess,json,hashlib,datetime,base64,gzip
root=pathlib.Path('/run/veyviz-private/capture-'+os.environ['BUILD_ID']); public=pathlib.Path('/workspace/u1-capture-public')
def cmd(args,file):
 data=subprocess.check_output(args,timeout=90);(root/file).write_bytes(data);return data
helm=lambda *args:['helm',*args,'--namespace','veyviz-staging']
revision=int(os.environ['BASELINE_REVISION']);assert revision>257
h=json.loads(cmd(helm('history','veyviz-staging','--output','json'),'history.before.json'));assert h[-1]['revision']==revision and h[-1]['status']=='deployed'
for action,file,args in [('values','live.values.json',['--all','--output','json']),('manifest','live.manifest.yaml',[]),('hooks','live.hooks.yaml',[])]:cmd(helm('get',action,'veyviz-staging','--revision',str(revision),*args),file)
cmd(['kubectl','get','deployment,statefulset,daemonset,cronjob,pod,replicaset,job,networkpolicy','--namespace','veyviz-staging','--output','json'],'workloads.before.json')
s=json.loads(cmd(['kubectl','get','secret','sh.helm.release.v1.veyviz-staging.v'+str(revision),'--namespace','veyviz-staging','--output','json'],'helm-release.secret.json'))
r=json.loads(gzip.decompress(base64.b64decode(base64.b64decode(s['data']['release']))));assert r['name']=='veyviz-staging' and r['version']==revision and r['info']['status']=='deployed'
(root/'helm-release.decoded.json').write_text(json.dumps(r,separators=(',',':'))+'\n')
v=json.loads((root/'live.values.json').read_bytes());assert len(v['images'])==38
assert v['images']['analytics-service']['digest']==os.environ['BASELINE_ANALYTICS_DIGEST']
assert v['images']['alerts-service']['digest']==os.environ['BASELINE_ALERTS_DIGEST']
assert v['images']['web']['digest']==os.environ['BASELINE_WEB_DIGEST']
h2=json.loads(cmd(helm('history','veyviz-staging','--output','json'),'history.after.json'));assert h==h2
sha=lambda b:hashlib.sha256(b).hexdigest()
assert sha(json.dumps(r['chart'],sort_keys=True).encode())==os.environ['BASELINE_CHART_SHA256']
summary=dict(kind='u1-original-flow-readonly-current-capture-v1',project='veyviz-staging',cluster='veyviz-staging-gke-asia-south1',namespace='veyviz-staging',buildId=os.environ['BUILD_ID'],atUtc=datetime.datetime.now(datetime.timezone.utc).isoformat(),revision=revision,status='deployed',mutations=0,fullOriginsQualified=False,accepted=False,images=v['images'],chartSHA256=sha(json.dumps(r['chart'],sort_keys=True,separators=(',',':')).encode()),files=[dict(name=p.name,sha256=sha(p.read_bytes()),bytes=p.stat().st_size) for p in sorted(root.iterdir())])
(public/'capture-summary.json').write_text(json.dumps(summary,indent=2)+'\n')
PY
gcloud storage cp gs://veyviz-staging-release-evidence/release-evidence/stg133-20261010-r01/cloud-inputs/b4c1bc8a-b065-4d10-9a69-59683d59777f/assets/160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c.bin /workspace/retention-public.pem --project=veyviz-staging --quiet
printf '%s  %s\n' 160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c /workspace/retention-public.pem | sha256sum --check --strict >/dev/null

mkdir -p /workspace/u1-private /run/veyviz-private/capture-proof-$BUILD_ID
cp /tmp/u1-capture-kubeconfig /workspace/u1-private/kubeconfig
printf '%s  %s\n' "$BASELINE_VALUES_SHA256" "/run/veyviz-private/capture-$BUILD_ID/live.values.json" | sha256sum --check --strict
printf '%s  %s\n' "$BASELINE_MANIFEST_SHA256" "/run/veyviz-private/capture-$BUILD_ID/live.manifest.yaml" | sha256sum --check --strict
printf '%s  %s\n' "$BASELINE_HOOKS_SHA256" "/run/veyviz-private/capture-$BUILD_ID/live.hooks.yaml" | sha256sum --check --strict

# Generation-pinned original e176 qualification records; no image build or mutation.
proof="/run/veyviz-private/capture-proof-$BUILD_ID"
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/ledger-fact-reservations-20261103/inputs/5dbee77f8a3c9dffa65ac61706ef6a3c7d229477635a8c20d0683ad4d427795e.provider.original.json#1793703848258305' "$proof/ledger-provider.original.json" --project=veyviz-staging --quiet
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/ledger-fact-reservations-20261103/inputs/d0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5.cloudbuild.original.json#1793703648646085' "$proof/ledger-build-config.json" --project=veyviz-staging --quiet
gcloud storage cp 'gs://veyviz-staging_cloudbuild/source/1793690800.434464-e2a6cac564704e56b19fe37c8a706f63.gz#1793690807760378' "$proof/ledger-source.tar.gz" --project=veyviz-staging --quiet
printf '%s' "$LEDGER_NATIVE_VERIFY_B64" | base64 -d > "$proof/ledger-native-verify.py"
printf '%s  %s\n' "$LEDGER_NATIVE_VERIFY_SHA256" "$proof/ledger-native-verify.py" | sha256sum --check --strict
python3 "$proof/ledger-native-verify.py"

# Successor image provenance is separate from the archived migration evidence above.
if test "${I5_SUCCESSOR_MODE:-}" = qualified_successor; then
 test "$I5_SUCCESSOR_REQUEST_URI" = 'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/81b98614-aaf1-4731-9bed-0a7258509404/image-build-request.original.json'
 test "$I5_SUCCESSOR_REQUEST_GENERATION" = 1793943678780244
 test "$I5_SUCCESSOR_REQUEST_SHA256" = e535bb01c511094a17b97d6f250f3d133d44bf1c7d22954aed03120bdff86328
 gcloud storage cp "$I5_SUCCESSOR_REQUEST_URI#$I5_SUCCESSOR_REQUEST_GENERATION" "$proof/i5-successor-request.json" --project=veyviz-staging --quiet
 printf '%s  %s\n' "$I5_SUCCESSOR_REQUEST_SHA256" "$proof/i5-successor-request.json" | sha256sum --check --strict >/dev/null
 gcloud builds describe 81b98614-aaf1-4731-9bed-0a7258509404 --project=veyviz-staging --region=asia-south1 --format=json > "$proof/i5-successor-provider.json"
 gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/81b98614-aaf1-4731-9bed-0a7258509404/image-defaults.safe.json#1793941824268062' "$proof/i5-successor-defaults.json" --project=veyviz-staging --quiet
 printf '%s  %s\n' ad0f7b93a9d502efff1e3375885d58084b97fa74527f3fd44c0b01f4f3bdf20b "$proof/i5-successor-defaults.json" | sha256sum --check --strict >/dev/null
elif test -n "${I5_SUCCESSOR_MODE:-}"; then
 echo I5_SUCCESSOR_MODE_REFUSED >&2; exit 1
fi
