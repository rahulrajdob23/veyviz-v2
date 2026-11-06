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
# Retain every old-image Ledger Pod, including terminating and unowned Pods.
# This inventory is not termination proof; the later continuous watch remains required.
rolloutPhase=os.environ.get('I5_ROLLOUT_PHASE','floor');assert rolloutPhase in ('floor','drain','active'), 'I5_WATCH_PHASE_UNAVAILABLE'
if rolloutPhase in ('floor','drain'):
 owner='ledger' if rolloutPhase=='floor' else 'alerts'
 containerName='operations-ledger-service' if owner=='ledger' else 'alerts-service'
 podsRaw=cmd(['kubectl','get','pods','--namespace','veyviz-staging','--output','json'],'i5-predecessor-pods.json')
 pods=json.loads(podsRaw);items=pods.get('items');rv=pods.get('metadata',{}).get('resourceVersion')
 assert isinstance(items,list) and isinstance(rv,str) and rv, 'I5_PREDECESSOR_LIST_UNAVAILABLE'
 oldDigest='sha256:36c2abb483b283d5c0cf82d2c50139572ec48ba0eca76878229242ac2bee8794' if owner=='ledger' else os.environ['BASELINE_ALERTS_DIGEST']
 predecessors=[];ambiguous=[]
 for pod in items:
  meta=pod.get('metadata') or {};status=pod.get('status') or {};spec=pod.get('spec') or {}
  for container in spec.get('containers',[]):
   if container.get('name')!=containerName:continue
   states=[x for x in status.get('containerStatuses',[]) if x.get('name')==containerName]
   image=str(container.get('image') or '');imageIds=[str(x.get('imageID') or '') for x in states]
   known=('sha256:' in image) or any('sha256:' in x for x in imageIds)
   isOld=image.endswith(oldDigest) or any(x.endswith(oldDigest) for x in imageIds)
   if not states or not known:
    ambiguous.append(meta.get('uid'))
   if not known or not isOld:continue
   ids=[str(x.get('containerID') or '') for x in states if x.get('containerID')]
   terminalIds=sorted({str(t['containerID']) for x in states for t in [(x.get('state') or {}).get('terminated') or {},(x.get('lastState') or {}).get('terminated') or {}] if t.get('containerID') in ids})
   predecessors.append(dict(uid=meta.get('uid'),name=meta.get('name'),nodeName=spec.get('nodeName'),
    deletionTimestamp=meta.get('deletionTimestamp'),podIP=status.get('podIP'),containerIds=ids,terminalContainerIds=terminalIds,phase=status.get('phase')))
 complete=bool(predecessors) and not ambiguous and all(x['uid'] and x['name'] and x['nodeName'] and x['podIP'] and x['containerIds'] for x in predecessors) and len({x['podIP'] for x in predecessors})==len(predecessors)
 predecessor=dict(kind='i5-predecessor-inventory-v1',owner=owner,phase=rolloutPhase,containerName=containerName,buildId=os.environ['BUILD_ID'],revision=revision,
  observedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),listResourceVersion=rv,podsSha256=hashlib.sha256(podsRaw).hexdigest(),
  imageDigest=oldDigest,predecessors=predecessors,ambiguousPodUids=ambiguous,complete=complete,watchComplete=False,runtimeAcceptance=False)
 (root/'i5-predecessor-inventory.json').write_text(json.dumps(predecessor,separators=(',',':'))+'\n')
 if owner=='ledger':
  assert predecessor['complete'], 'I5_LEDGER_PREDECESSOR_INCOMPLETE'
  source=base64.b64decode(os.environ['I5_LEDGER_DRAIN_B64'],validate=True);assert hashlib.sha256(source).hexdigest()==os.environ['I5_LEDGER_DRAIN_SHA256']
  wanted={x['uid'] for x in predecessors};ready=[x for x in items if (x.get('metadata') or {}).get('uid') in wanted and not (x.get('metadata') or {}).get('deletionTimestamp') and (x.get('status') or {}).get('phase')=='Running' and any(y.get('name')==containerName and y.get('ready') is True for y in (x.get('status') or {}).get('containerStatuses',[]))];assert ready
  ips=[x['podIP'] for x in predecessors if set(x['containerIds'])-set(x['terminalContainerIds'])];assert ips
  wrapper='const x=JSON.parse(require("node:fs").readFileSync(0,"utf8"));process.env.I5_OWNER_OBSERVE_EXECUTE="1";process.env.I5_LEDGER_BARRIER_MODE="before";process.env.I5_LEDGER_OLD_IPS_JSON=JSON.stringify(x.ips);require("node:vm").runInThisContext(Buffer.from(x.source,"base64").toString())'
  payload=json.dumps({'source':base64.b64encode(source).decode(),'ips':ips},separators=(',',':')).encode()
  observed=subprocess.run(['kubectl','--request-timeout=12s','-n','veyviz-staging','exec','-i',ready[0]['metadata']['name'],'-c',containerName,'--','node','-e',wrapper],input=payload,capture_output=True,timeout=12);assert observed.returncode==0
  receipt=json.loads(observed.stdout);hashes=sorted(hashlib.sha256(json.dumps(ip,separators=(',',':')).encode()).hexdigest() for ip in ips)
  assert receipt['kind']=='i5-ledger-unreserved-observation-v1' and receipt['phase']=='before' and receipt['tenantScope']=='all' and receipt['ipHashes']==hashes and receipt['mappedOldIpCount']==len(ips) and receipt['runtimeAcceptance'] is False
  assert isinstance(receipt['capturedAt'],int) and all(len(receipt[x])==64 and all(ch in '0123456789abcdef' for ch in receipt[x]) for x in ('principalHash','primaryHash'))
  (root/'i5-ledger-drain-before.json').write_bytes(observed.stdout)

s=json.loads(cmd(['kubectl','get','secret','sh.helm.release.v1.veyviz-staging.v'+str(revision),'--namespace','veyviz-staging','--output','json'],'helm-release.secret.json'))
r=json.loads(gzip.decompress(base64.b64decode(base64.b64decode(s['data']['release']))));assert r['name']=='veyviz-staging' and r['version']==revision and r['info']['status']=='deployed'
(root/'helm-release.decoded.json').write_text(json.dumps(r,separators=(',',':'))+'\n')
(root/'baseline-chart.json').write_bytes(json.dumps(r['chart'],sort_keys=True).encode())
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
if [[ "${I5_ROLLOUT_PHASE:-floor}" == drain || "${I5_ROLLOUT_PHASE:-floor}" == active ]]; then
 timeout --kill-after=1s 25 python3 - <<'PYMEMBER'
import base64,hashlib,os,pathlib,re,subprocess
p=pathlib.Path('/run/veyviz-private/capture-proof-'+os.environ['BUILD_ID']);phase=os.environ['I5_ROLLOUT_PHASE']
if phase=='drain':
 uri=os.environ['I5_FLOOR_MEMBER_URI'];generation=os.environ['I5_FLOOR_MEMBER_GENERATION'];expected=os.environ['I5_FLOOR_MEMBER_SHA256']
 assert re.fullmatch(r'gs://veyviz-staging-release-evidence/readiness/I1-compatible-sources/compatible-pair/[a-f0-9-]{36}/u1-proof-public/ledger-floor-closure\.json',uri) and re.fullmatch('[1-9][0-9]*',generation)
 result=subprocess.run(['gcloud','storage','cat',uri+'#'+generation,'--project=veyviz-staging'],capture_output=True,timeout=20);assert result.returncode==0;raw=result.stdout;name='i5-floor-member.original.json'
else:
 count=int(os.environ['I5_ACTIVE_OBSERVATION_PARTS']);assert 0<count<=2000;keys=['I5_ACTIVE_OBSERVATION_B64_'+str(i) for i in range(count)];assert {k for k in os.environ if k.startswith('I5_ACTIVE_OBSERVATION_B64_')}==set(keys);parts=[os.environ[k] for k in keys];assert all(0<len(x)<=4000 for x in parts);raw=base64.b64decode(''.join(parts),validate=True);expected=os.environ['I5_ACTIVE_OBSERVATION_SHA256'];name='i5-active-observation.json'
assert re.fullmatch('[a-f0-9]{64}',expected) and 0<len(raw)<=8*1024*1024 and hashlib.sha256(raw).hexdigest()==expected
fd=os.open(p/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
with os.fdopen(fd,'wb') as out:out.write(raw)
PYMEMBER
fi
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/ledger-fact-reservations-20261103/inputs/5dbee77f8a3c9dffa65ac61706ef6a3c7d229477635a8c20d0683ad4d427795e.provider.original.json#1793703848258305' "$proof/ledger-provider.original.json" --project=veyviz-staging --quiet
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/ledger-fact-reservations-20261103/inputs/d0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5.cloudbuild.original.json#1793703648646085' "$proof/ledger-build-config.json" --project=veyviz-staging --quiet
gcloud storage cp 'gs://veyviz-staging_cloudbuild/source/1793690800.434464-e2a6cac564704e56b19fe37c8a706f63.gz#1793690807760378' "$proof/ledger-source.tar.gz" --project=veyviz-staging --quiet
printf '%s' "$LEDGER_NATIVE_VERIFY_B64" | base64 -d > "$proof/ledger-native-verify.py"
printf '%s  %s\n' "$LEDGER_NATIVE_VERIFY_SHA256" "$proof/ledger-native-verify.py" | sha256sum --check --strict
python3 "$proof/ledger-native-verify.py"

# Successor image provenance is separate from the archived migration evidence above.
if test "${I5_SUCCESSOR_MODE:-}" = qualified_successor; then
 test "$I5_SUCCESSOR_REQUEST_URI" = 'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/a105c302-25d6-4ddc-bea8-191f598bc34b/image-build-request.original.json'
 test "$I5_SUCCESSOR_REQUEST_GENERATION" = 1793957825203113
 test "$I5_SUCCESSOR_REQUEST_SHA256" = 56e0c42bf391d78499713f0599f7fb16fa54e8291d4bf6a3014a9ffe1381fae7
 gcloud storage cp "$I5_SUCCESSOR_REQUEST_URI#$I5_SUCCESSOR_REQUEST_GENERATION" "$proof/i5-successor-request.json" --project=veyviz-staging --quiet
 printf '%s  %s\n' "$I5_SUCCESSOR_REQUEST_SHA256" "$proof/i5-successor-request.json" | sha256sum --check --strict >/dev/null
 gcloud builds describe a105c302-25d6-4ddc-bea8-191f598bc34b --project=veyviz-staging --region=asia-south1 --format=json > "$proof/i5-successor-provider.json"
 gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/a105c302-25d6-4ddc-bea8-191f598bc34b/image-defaults.safe.json#1793957588966463' "$proof/i5-successor-defaults.json" --project=veyviz-staging --quiet
 printf '%s  %s\n' ccbd849ccfaaa56e4559467fe09e6f5f86b8d77c5cbd778f38440c9b87231fde "$proof/i5-successor-defaults.json" | sha256sum --check --strict >/dev/null
elif test -n "${I5_SUCCESSOR_MODE:-}"; then
 echo I5_SUCCESSOR_MODE_REFUSED >&2; exit 1
fi

# Current-only expected Job preimages are fetched from the producer-owned,
# generation-pinned evidence object. The admission owner independently verifies
# the complete binding through the fixed official fetch path before submission.
if test -n "${I5_CURRENT_PREREQUISITE_B64:-}"; then
 python3 - <<'PYCURRENT'
import base64,hashlib,json,os,pathlib,re,subprocess
raw=base64.b64decode(os.environ['I5_CURRENT_PREREQUISITE_B64'],validate=True)
assert hashlib.sha256(raw).hexdigest()==os.environ['I5_CURRENT_PREREQUISITE_SHA256']
x=json.loads(raw);assert x['kind']=='i5-current-prerequisite-binding-v1';run=x['runId'];assert re.fullmatch(r'i5-prerequisite-[a-f0-9]{32}',run)
r=x['expectedJobs'];assert set(r)=={'uri','generation','sha256'} and r['uri'].startswith('gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+run+'/') and not any(v in r['uri'] for v in ['..','?','#']) and re.fullmatch(r'[1-9][0-9]*',r['generation']) and re.fullmatch(r'[a-f0-9]{64}',r['sha256'])
p=pathlib.Path('/run/veyviz-private/capture-proof-'+os.environ['BUILD_ID']);assert p.is_dir() and not p.is_symlink()
b=subprocess.check_output(['gcloud','storage','cat',r['uri']+'#'+r['generation'],'--project=veyviz-staging'],timeout=30);assert hashlib.sha256(b).hexdigest()==r['sha256'];out=p/'current-expected-jobs.json'
with out.open('xb') as f:f.write(b)
PYCURRENT
 if test -n "${I5_RUNTIME_CAPTURE_MEMBERS_B64:-}"; then
  python3 -c 'import base64,hashlib,os,pathlib; n=int(os.environ["I5_RUNTIME_CAPSULE_CODE_PARTS"]); assert 1<=n<=4; b=base64.b64decode("".join(os.environ["I5_RUNTIME_CAPSULE_CODE"+str(i)+"_B64"] for i in range(1,n+1)),validate=True); assert hashlib.sha256(b).hexdigest()==os.environ["I5_RUNTIME_CAPSULE_CODE_SHA256"]; p=pathlib.Path("/run/veyviz-private/capture-proof-"+os.environ["BUILD_ID"])/"current-runtime-capsule.py"; f=p.open("xb"); f.write(b); f.close()'
  python3 "/run/veyviz-private/capture-proof-$BUILD_ID/current-runtime-capsule.py"
 fi
fi
