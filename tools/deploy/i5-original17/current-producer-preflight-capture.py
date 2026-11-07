"""Cloud-only original17-scope read; raw bodies stay in the owned private volume.

This preflight capture is read-only. It does not execute the original17
runtime, owner reads, reservation code, Terraform, Helm upgrade, or submission.
"""
import base64,datetime as dt,gzip,hashlib,json,os,re,subprocess
from pathlib import Path

NATIVE_KINDS='deployment,statefulset,daemonset,cronjob,pod,replicaset,job,networkpolicy'
PROTECTED_KINDS='deployment,statefulset,daemonset,cronjob,replicaset,pod,job,hpa,configmap,serviceaccount,secretproviderclasses.secrets-store.csi.x-k8s.io,networkpolicy'
CTX='gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1'
sha=lambda b:hashlib.sha256(b).hexdigest()
STAGE='ENTRY'
def require(ok,code):
 if not ok:raise ValueError(code)
def main():
 job=os.environ.get('BUILD_ID','');require(re.fullmatch('[a-f0-9-]{36}',job),'I5_CAPTURE_BUILD_REQUIRED')
 require(os.environ.get('PROJECT_ID')=='veyviz-staging' and os.environ.get('I5_CURRENT_PRODUCER_PREFLIGHT')=='1' and re.fullmatch('i5-prerequisite-[a-f0-9]{32}',os.environ.get('I5_RUN_ID','')),'I5_CURRENT_PREFLIGHT_SCOPE_REQUIRED')
 root=Path('/run/veyviz-private/capture-'+job);proof=Path('/run/veyviz-private/capture-proof-'+job);bootstrap=Path('/run/veyviz-private/bootstrap-'+job)
 for p in [root,proof,bootstrap]:require(not p.exists(),'I5_CAPTURE_OWNED_DIRECTORY_EXISTS');p.mkdir(mode=0o700)
 os.umask(0o077);os.environ['KUBECONFIG']=str(bootstrap/'kubeconfig')
 def run(args,name):
  global STAGE
  STAGE={'credentials':'CREDENTIALS','context':'CONTEXT','history.before.json':'HISTORY_BEFORE','values.before.json':'VALUES','manifest.before.yaml':'MANIFEST','hooks.before.yaml':'HOOKS','workloads.before.json':'NATIVE_WORKLOADS','runtime.before.private.json':'PROTECTED_WORKLOADS','helm-secret':'STORED_RELEASE','history.after.json':'HISTORY_AFTER'}[name]
  with (bootstrap/(name+'.stderr.private')).open('wb') as err:r=subprocess.run(args,stdout=subprocess.PIPE,stderr=err,timeout=120)
  require(r.returncode==0,'I5_CAPTURE_READ_FAILED');return r.stdout
 run(['gcloud','container','clusters','get-credentials','veyviz-staging-gke-asia-south1','--location=asia-south1-b','--project=veyviz-staging','--quiet'],'credentials')
 require(run(['kubectl','config','current-context'],'context').decode().strip()==CTX,'I5_CAPTURE_CONTEXT_CHANGED')
 def save(args,name):
  b=run(args,name);(root/name).write_bytes(b);return b
 helm=lambda *a:['helm','--kube-context',CTX,'--namespace','veyviz-staging',*a]
 before=json.loads(save(helm('history','veyviz-staging','--output=json'),'history.before.json'))
 require(isinstance(before,list) and before and before[-1]['status']=='deployed','I5_CAPTURE_CURRENT_REVISION_CHANGED');REVISION=int(before[-1]['revision']);require(REVISION>=262,'I5_CAPTURE_CURRENT_REVISION_CHANGED')
 for action,name,args in [('values','values.before.json',['--all','--output=json']),('manifest','manifest.before.yaml',[]),('hooks','hooks.before.yaml',[])]:
  save(helm('get',action,'veyviz-staging','--revision',str(REVISION),*args),name)
 kube=lambda kinds:['kubectl','--context',CTX,'--namespace','veyviz-staging','--request-timeout=45s','get',kinds,'--output=json']
 # Two genuine reads preserve both exact source contracts; neither is synthesized.
 native=save(kube(NATIVE_KINDS),'workloads.before.json');protected=save(kube(PROTECTED_KINDS),'runtime.before.private.json')
 for raw in [native,protected]:require(isinstance(json.loads(raw).get('items'),list),'I5_CAPTURE_WORKLOADS_REQUIRED')
 secret=json.loads(run(kube('secret/sh.helm.release.v1.veyviz-staging.v'+str(REVISION)),'helm-secret'))
 require(secret['metadata']['name']=='sh.helm.release.v1.veyviz-staging.v'+str(REVISION) and secret['metadata']['namespace']=='veyviz-staging','I5_CAPTURE_RELEASE_SECRET_CHANGED')
 raw=gzip.decompress(base64.b64decode(base64.b64decode(secret['data']['release'],validate=True),validate=True));release=json.loads(raw)
 require(release['name']==release['namespace']=='veyviz-staging' and release['version']==REVISION and release['info']['status']=='deployed','I5_CAPTURE_STORED_RELEASE_CHANGED')
 CHART_SHA=sha(json.dumps(release['chart'],sort_keys=True).encode())
 (root/'stored-release.before.private.json').write_bytes(raw)
 after=json.loads(save(helm('history','veyviz-staging','--output=json'),'history.after.json'));require(before==after and (root/'history.before.json').read_bytes()==(root/'history.after.json').read_bytes(),'I5_CAPTURE_HISTORY_ADVANCED')
 require(len(list(root.iterdir()))==8,'I5_CAPTURE_MEMBER_SET_CHANGED')
 binding={'kind':'i5-current-prerequisite-preflight-capture-v1','producerBuildId':job,'revision':REVISION,'atUtc':dt.datetime.now(dt.timezone.utc).isoformat(),'beforeAfterHistoryIdentical':True,'captureRuntimeMutations':0,'ownerReads':0,'sourceFixtureOnly':False,'runtimeAcceptance':False,'nativeWorkloadKinds':NATIVE_KINDS.split(','),'protectedWorkloadKinds':PROTECTED_KINDS.split(','),'chartSha256':CHART_SHA,'members':[{ 'name':p.name,'sha256':sha(p.read_bytes()),'bytes':p.stat().st_size} for p in sorted(root.iterdir())]}
 (proof/'complete-capture-binding.json').write_text(json.dumps(binding)+'\n')
 return binding
if __name__=='__main__':
 try:main()
 except Exception as error:
  # Message is never printed; the caller retains a closed stage/status separately.
  code=error.args[0] if isinstance(error,ValueError) and len(error.args)==1 and isinstance(error.args[0],str) and re.fullmatch('I5_[A-Z0-9_]+',error.args[0]) else 'I5_CAPTURE_PRIVATE_OPERATION_FAILED'
  print(json.dumps({'kind':'i5-current-preflight-capture-stage-v1','passed':False,'stage':STAGE,'code':code}));raise SystemExit(1)
