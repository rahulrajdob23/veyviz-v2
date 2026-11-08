"""Fixed read-only controller observation; all output is private custody.

The caller must run observe(before), capture native/protected resources and
ControllerRevisions, then observe(after), before invoking the pure comparator.
An observation alone is not a current-baseline or release acceptance.
"""
import json, os, pathlib, subprocess

EXPECTED_IMAGE='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/runtime-config-controller@sha256:4336ff4c0d6af7af38f527790297af236f9865c008b064a0df179cbce2646792'
CONTEXT='gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1'
KUBE=['kubectl','--context',CONTEXT,'--namespace','veyviz-staging','--request-timeout=45s']
SOURCE=pathlib.Path('/workspace/tools/deploy/i5-original17/runtime-owner-readonly.cjs')

def _write(path, data):
 assert path.parent.is_dir() and not path.parent.is_symlink() and not path.is_symlink()
 if path.suffix=='.json':
  try: json.loads(data)
  except (ValueError,TypeError): data=b'{"kind":"runtime-owner-observation-unavailable"}\n'
 with path.open('xb') as f: f.write(data if data else b'NONE\n')

def skipped(proof, phase):
 assert phase in ('before','after')
 for suffix in ('.private.json','.stderr.private','-pod.private.json'):
  _write(proof/('runtime-owner-'+phase+suffix),b'RUNTIME_OWNER_UNIT_GATE_FAILED\n')
 return False

def skipped_revisions(proof):
 _write(proof/'runtime-owner-controller-revisions.private.json',b'RUNTIME_OWNER_UNIT_GATE_FAILED\n'); return False

def observe(proof, phase):
 assert phase in ('before','after')
 out=proof/('runtime-owner-'+phase+'.private.json'); err=proof/('runtime-owner-'+phase+'.stderr.private')
 identity=proof/('runtime-owner-'+phase+'-pod.private.json')
 try:
  result=subprocess.run(KUBE+['get','pods','-l','app.kubernetes.io/name=runtime-config-controller','-o','json'],capture_output=True,timeout=60,check=True)
  pods=json.loads(result.stdout)['items']; assert len(pods)==1
  pod=pods[0]; assert pod['metadata']['namespace']=='veyviz-staging' and pod['status']['phase']=='Running'
  assert any(x['type']=='Ready' and x['status']=='True' for x in pod['status']['conditions'])
  containers=pod['spec']['containers']; assert len(containers)==1 and containers[0]['name']=='runtime-config-controller' and containers[0]['image']==EXPECTED_IMAGE
  statuses=pod['status']['containerStatuses']; assert len(statuses)==1 and statuses[0]['ready'] and statuses[0]['imageID'].endswith(EXPECTED_IMAGE.split('@')[1])
  assert any(x.get('name')=='RUNTIME_CONFIG_MONGO_URI_FILE' and x.get('value')=='/run/secrets/veyviz/MONGO_URI' for x in containers[0].get('env',[]))
  _write(identity,json.dumps(pod,separators=(',',':')).encode())
  program=SOURCE.read_text()+"\nreadOwner().then(x=>process.stdout.write(JSON.stringify(x)+'\\n')).catch(()=>{process.stderr.write('RUNTIME_OWNER_OBSERVATION_UNAVAILABLE\\n');process.exitCode=1});\n"
  run=subprocess.run(KUBE+['exec',pod['metadata']['name'],'-c','runtime-config-controller','--','node','-e',program],capture_output=True,timeout=120)
  observed=json.loads(subprocess.run(KUBE+['get','pod',pod['metadata']['name'],'-o','json'],capture_output=True,timeout=60,check=True).stdout)
  assert observed['metadata']['uid']==pod['metadata']['uid'] and observed['spec']==pod['spec']
  assert [(x['name'],x['imageID']) for x in observed['status']['containerStatuses']]==[(x['name'],x['imageID']) for x in pod['status']['containerStatuses']]
  assert len(run.stdout)<32*1024*1024 and len(run.stderr)<16384
  _write(out,run.stdout); _write(err,run.stderr)
  return run.returncode==0
 except Exception:
  for path in (identity,out,err):
   if not path.exists(): _write(path,b'RUNTIME_OWNER_OBSERVATION_UNAVAILABLE\n')
  return False

def revisions(proof):
 path=proof/'runtime-owner-controller-revisions.private.json'
 try:
  r=subprocess.run(KUBE+['get','controllerrevisions','-o','json'],capture_output=True,timeout=60,check=True)
  assert len(r.stdout)<32*1024*1024
  _write(path,r.stdout); return True
 except Exception:
  _write(path,b'RUNTIME_OWNER_REVISION_UNAVAILABLE\n'); return False

NATIVE_KINDS='deployment,statefulset,daemonset,cronjob,pod,replicaset,job,networkpolicy'
PROTECTED_KINDS='deployment,statefulset,daemonset,cronjob,replicaset,pod,job,hpa,configmap,serviceaccount,secretproviderclasses.secrets-store.csi.x-k8s.io,networkpolicy'

def require(value, code):
 if not value: raise ValueError(code)

def owned_proof(phase):
 import re
 build=os.environ.get('BUILD_ID','')
 require(re.fullmatch('[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',build) and phase in ('preflight','final'),'I5_OWNER_CAPTURE_SCOPE')
 parent=pathlib.Path('/run/veyviz-private/capture-proof-'+build)
 control=pathlib.Path('/run/veyviz-private/i5-control-'+build)
 require(parent.is_dir() and not parent.is_symlink() and control.is_dir() and not control.is_symlink(),'I5_OWNER_CAPTURE_ROOT')
 require((control/'owner').is_file() and not (control/'owner').is_symlink() and (control/'owner').read_text()==build,'I5_OWNER_CAPTURE_OWNER')
 proof=parent/('owner-'+phase)
 require(not os.path.lexists(proof),'I5_OWNER_CAPTURE_EXISTS')
 proof.mkdir(mode=0o700)
 return proof

def wait_converged(proof):
 # Read-only settling within the existing enclosing final-capture 600s alarm.
 # This is not acceptance: the complete owner/Kubernetes bracket still follows.
 import time
 stop=time.monotonic()+120
 attempt=0
 while time.monotonic()<stop:
  attempt+=1
  remaining=stop-time.monotonic()
  require(remaining>0,'I5_OWNER_CONVERGENCE_TIMEOUT')
  result=subprocess.run(KUBE+['get','configmap/runtime-config-request','configmap/runtime-config-status','-o','json'],capture_output=True,timeout=min(30,remaining))
  require(len(result.stdout)<1024*1024 and len(result.stderr)<16384,'I5_OWNER_CONVERGENCE_SIZE')
  _write(proof/('convergence-'+str(attempt)+'.private.json'),result.stdout)
  _write(proof/('convergence-'+str(attempt)+'.stderr.private'),result.stderr)
  require(result.returncode==0,'I5_OWNER_CONVERGENCE_READ_FAILED')
  items=json.loads(result.stdout)['items']
  require(len(items)==2,'I5_OWNER_CONVERGENCE_SHAPE')
  by_name={x['metadata']['name']:x for x in items}
  request=json.loads(by_name['runtime-config-request']['data']['request.json'])
  status=json.loads(by_name['runtime-config-status']['data']['status.json'])
  generation=request['generation']
  if (type(generation) is int and generation>0 and request.get('mode')=='enforce' and status.get('mode')=='enforce'
      and status.get('observedGeneration')==generation and status.get('appliedGeneration')==generation
      and all(status.get('targets',{}).get(target,{}).get('state')=='Applied' for target in ('acl','processor','transcoder'))):
   return
  time.sleep(max(0,min(5,stop-time.monotonic())))
 raise ValueError('I5_OWNER_CONVERGENCE_TIMEOUT')

def begin(proof):
 require(observe(proof,'before'),'I5_OWNER_BEFORE_UNAVAILABLE')

def finish(proof):
 # ControllerRevision objects participate in the parent proof and MUST be read
 # before the closing complete owner-input observation.
 require(revisions(proof),'I5_OWNER_REVISIONS_UNAVAILABLE')
 require(observe(proof,'after'),'I5_OWNER_AFTER_UNAVAILABLE')

def verify(proof, native, protected, reference):
 import re
 require(type(reference) is dict and set(reference)=={'admitted','renderer','workloadsInvariantSha256','runtimeInvariantSha256','effectInvariantSha256'},'I5_OWNER_REFERENCE_FIELDS')
 for field in ('workloadsInvariantSha256','runtimeInvariantSha256','effectInvariantSha256'):
  require(type(reference[field]) is str and re.fullmatch('[a-f0-9]{64}',reference[field]),'I5_OWNER_REFERENCE_HASH')
 read=lambda name:json.loads((proof/name).read_bytes())
 observation={'before':read('runtime-owner-before.private.json'),'after':read('runtime-owner-after.private.json'),
  'runtime':json.loads(protected),'revisions':read('runtime-owner-controller-revisions.private.json'),
  'podBefore':read('runtime-owner-before-pod.private.json'),'podAfter':read('runtime-owner-after-pod.private.json'),
  'admitted':reference['admitted'],'renderer':reference['renderer']}
 script="const fs=require('node:fs');const {invariant}=require('/workspace/tools/deploy/i5-original17/runtime-owner-invariant.cjs');process.stdout.write(JSON.stringify(invariant(JSON.parse(fs.readFileSync(0,'utf8'))))+'\\n');"
 with (proof/'invariant.stderr.private').open('xb') as err:
  result=subprocess.run(['/workspace/artifacts/i5-real-helm/node','-e',script],input=json.dumps({'observation':observation,'native':json.loads(native)},ensure_ascii=True).encode(),stdout=subprocess.PIPE,stderr=err,timeout=120)
 _write(proof/'invariant.stdout.private',result.stdout)
 require(result.returncode==0,'I5_OWNER_INVARIANT_REFUSED')
 value=json.loads(result.stdout)
 require(set(value)=={'kind','runtimeAcceptance','referenceSha256','workloadsInvariantSha256','runtimeInvariantSha256','effectInvariantSha256'} and value['kind']=='runtime-owner-invariant-v1' and value['runtimeAcceptance'] is False,'I5_OWNER_INVARIANT_RESULT')
 for field in ('referenceSha256','workloadsInvariantSha256','runtimeInvariantSha256','effectInvariantSha256'):
  require(type(value[field]) is str and re.fullmatch('[a-f0-9]{64}',value[field]),'I5_OWNER_INVARIANT_RESULT')
 _write(proof/'invariant.private.json',json.dumps(value,sort_keys=True,separators=(',',':')).encode())
 return value

def capture_preflight(reference, expected_history):
 proof=owned_proof('preflight')
 def read(args,name):
  with (proof/(name+'.stderr.private')).open('xb') as err:
   result=subprocess.run(args,stdout=subprocess.PIPE,stderr=err,timeout=120)
  _write(proof/name,result.stdout)
  require(result.returncode==0,'I5_OWNER_CAPTURE_READ_FAILED')
  return result.stdout
 helm=['helm','--kube-context',CONTEXT,'--namespace','veyviz-staging','history','veyviz-staging','--output=json']
 before=read(helm,'history.before.json')
 require(json.loads(before)==expected_history,'I5_OWNER_HISTORY_CHANGED')
 begin(proof)
 native=read(KUBE+['get',NATIVE_KINDS,'--output=json'],'workloads.before.json')
 protected=read(KUBE+['get',PROTECTED_KINDS,'--output=json'],'runtime.before.private.json')
 finish(proof)
 after=read(helm,'history.after.json')
 require(before==after,'I5_OWNER_HISTORY_CHANGED')
 result=verify(proof,native,protected,reference)
 require(all(result[field]==reference[field] for field in ('workloadsInvariantSha256','runtimeInvariantSha256','effectInvariantSha256')),'I5_OWNER_BASELINE_CHANGED')
 return result
