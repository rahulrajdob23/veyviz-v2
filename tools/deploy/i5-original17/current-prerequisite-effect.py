"""Bounded staging prerequisite ON/OFF, recovery and final evidence capture."""
import base64,datetime as dt,gzip,hashlib,importlib.util,json,os,re,signal,subprocess,sys,time,traceback
from pathlib import Path

NATIVE_KINDS='deployment,statefulset,daemonset,cronjob,pod,replicaset,job,networkpolicy'
PROTECTED_KINDS='deployment,statefulset,daemonset,cronjob,replicaset,pod,job,hpa,configmap,serviceaccount,secretproviderclasses.secrets-store.csi.x-k8s.io,networkpolicy'
CTX='gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1'
sha=lambda b:hashlib.sha256(b).hexdigest()
STAGE='ENTRY'
def require(ok,code):
 if not ok:raise ValueError(code)

def observe_quiescence(history, jobs, pods, run_id, build_id):
 """Classify a fresh Helm/Job/Pod observation; unknown always prevents OFF."""
 if not isinstance(history,list) or not history: return False
 state=history[-1].get('status')
 if state not in ('deployed','failed'): return False
 if not isinstance(jobs,list) or not isinstance(pods,list): return False
 names={'mongodb-backup-restore-proof','mongodb-index-migrations'}
 owned={}
 for job in jobs:
  metadata=job.get('metadata',{});name=metadata.get('name')
  if name not in names:
   if metadata.get('labels',{}).get('veyviz.io/i5-prerequisite-run')==run_id:return False
   continue
  if name in owned:return False
  if metadata.get('labels',{}).get('veyviz.io/i5-prerequisite-run')!=run_id or metadata.get('annotations',{}).get('veyviz.io/i5-producer-build')!=build_id: return False
  uid=metadata.get('uid');status=job.get('status',{})
  if not isinstance(uid,str) or not uid or status.get('active',0): return False
  if not any(x.get('type') in ('Complete','Failed') and x.get('status')=='True' for x in status.get('conditions',[])): return False
  owned[name]=uid
 if set(owned)!=names:return False
 observed=set()
 for pod in pods:
  metadata=pod.get('metadata',{});labels=metadata.get('labels',{});refs=metadata.get('ownerReferences',[])
  relevant=labels.get('veyviz.io/i5-prerequisite-run')==run_id or any(labels.get(k) in names for k in ('job-name','batch.kubernetes.io/job-name')) or any(x.get('kind')=='Job' and x.get('name') in names for x in refs)
  if not relevant: continue
  matches=[x for x in refs if x.get('kind')=='Job' and x.get('name') in names and owned.get(x.get('name'))==x.get('uid')]
  if len(matches)!=1 or pod.get('status',{}).get('phase') not in ('Succeeded','Failed'): return False
  observed.add(matches[0]['name'])
  spec=pod.get('spec',{});status=pod.get('status',{})
  if not isinstance(spec.get('containers'),list) or not spec['containers']:return False
  for containers,states in [('containers','containerStatuses'),('initContainers','initContainerStatuses')]:
   names_expected=[x.get('name') for x in spec.get(containers,[])];statuses=status.get(states,[])
   if len(names_expected)!=len(set(names_expected)) or sorted(names_expected)!=sorted(x.get('name') for x in statuses):return False
   if any(not isinstance(x.get('state',{}).get('terminated'),dict) or type(x['state']['terminated'].get('exitCode')) is not int for x in statuses):return False
 return observed==names

def classify_on(history,jobs,pods,run_id,build_id,baseline_revision):
 if not observe_quiescence(history,jobs,pods,run_id,build_id):return None
 latest=history[-1]
 try:revision=int(latest['revision'])
 except (KeyError,TypeError,ValueError):return None
 if revision!=baseline_revision+1 or latest.get('description')!=run_id:return None
 return 'SUCCESS' if latest['status']=='deployed' else 'FAILED'

def helm_upgrade_args(role,prepared_root,kubeconfig,timeout_seconds,run_id):
 require(role in ('on','off') and timeout_seconds==1800 and re.fullmatch('i5-prerequisite-[a-f0-9]{32}',run_id),'I5_EFFECT_COMMAND_SCOPE')
 root=Path(prepared_root);args=['helm','--kubeconfig',str(kubeconfig),'--kube-context',CTX,'--namespace','veyviz-staging','upgrade','veyviz-staging',str(root/role/'veyviz-hub'),'--values',str(root/(role+'.values.json')),'--wait','--timeout','1800s','--description',run_id if role=='on' else run_id+':off']
 if role=='off':args.append('--no-hooks')
 return args

def remaining_upgrade_timeout(deadline,now,role):
 require(role in ('on','off'),'I5_EFFECT_COMMAND_SCOPE')
 reserve=4470+600+(1800 if role=='on' else 0)
 return max(0,min(1800,int(deadline-now-reserve)))

def protected_projection(value):
 kinds={'ConfigMap','ServiceAccount','SecretProviderClass','NetworkPolicy','DaemonSet','CronJob','HorizontalPodAutoscaler'}
 require(isinstance(value,dict) and isinstance(value.get('items'),list),'I5_CAPTURE_PROTECTED_INVENTORY')
 result={}
 for item in value['items']:
  kind=item.get('kind')
  if kind not in kinds:continue
  metadata=item.get('metadata',{});key=(kind,metadata.get('namespace'),metadata.get('name'))
  require(all(isinstance(x,str) and x for x in key) and key not in result and isinstance(metadata.get('uid'),str) and metadata['uid'],'I5_CAPTURE_PROTECTED_IDENTITY')
  row={'uid':metadata['uid']}
  fields={'ConfigMap':('data','binaryData','immutable'),'ServiceAccount':('secrets','imagePullSecrets','automountServiceAccountToken')}.get(kind,('spec',))
  for field in fields:
    if field in item:row[field]=load_sibling('current-prerequisite-producer').comparison_configmap_data(item) if kind=='ConfigMap' and field=='data' else item[field]
  result[key]=row
 return result
def require_workload_readiness(items):
 deployments=[x for x in items if x.get('kind')=='Deployment']
 require(deployments,'I5_CAPTURE_DEPLOYMENTS_REQUIRED')
 for current in items:
  kind=current.get('kind')
  if kind not in ('Deployment','StatefulSet'):continue
  desired=current.get('spec',{}).get('replicas',1);status=current.get('status',{});metadata=current.get('metadata',{})
  require(type(desired) is int and desired>=0 and not metadata.get('deletionTimestamp') and status.get('readyReplicas',0)>=desired and status.get('observedGeneration',0)>=metadata.get('generation',1),'I5_CAPTURE_WORKLOAD_NOT_READY')
  if kind=='Deployment':require(status.get('availableReplicas',0)>=desired,'I5_CAPTURE_DEPLOYMENT_NOT_AVAILABLE')

def chart_identity(chart):
 """Ignore only validated filesystem mtimes lost by chart reconstruction."""
 import copy
 result=copy.deepcopy(chart)
 require(isinstance(result,dict),'I5_CAPTURE_CHART_SHAPE')
 def clear(value):
  stamp=value.get('modtime')
  require(isinstance(stamp,str),'I5_CAPTURE_CHART_MTIME')
  try: parsed=dt.datetime.fromisoformat(stamp.replace('Z','+00:00'))
  except ValueError: raise ValueError('I5_CAPTURE_CHART_MTIME') from None
  require(parsed.tzinfo is not None,'I5_CAPTURE_CHART_MTIME')
  value['modtime']='<validated-filesystem-mtime>'
 clear(result)
 for group in ('templates','files'):
  require(isinstance(result.get(group),list),'I5_CAPTURE_CHART_SHAPE')
  for entry in result[group]:
   require(isinstance(entry,dict) and isinstance(entry.get('name'),str) and isinstance(entry.get('data'),str),'I5_CAPTURE_CHART_SHAPE')
   clear(entry)
 return result

def capture_final_off(run_id,source,minimum_revision,owner_reference=None):
 job=os.environ.get('BUILD_ID','');require(re.fullmatch('[a-f0-9-]{36}',job),'I5_CAPTURE_BUILD_REQUIRED')
 require(os.environ.get('PROJECT_ID')=='veyviz-staging','I5_CAPTURE_PROJECT_CHANGED');require(re.fullmatch('i5-prerequisite-[a-f0-9]{32}',run_id),'I5_CAPTURE_RUN_CHANGED');require(set(source)=={'revision','tree'} and all(re.fullmatch('[a-f0-9]{40}',source[k]) for k in source),'I5_CAPTURE_SOURCE_CHANGED')
 root=Path('/run/veyviz-private/capture-final-'+job);proof=Path('/run/veyviz-private/capture-final-proof-'+job);bootstrap=Path('/run/veyviz-private/bootstrap-final-'+job)
 os.umask(0o077)
 require(all(not os.path.lexists(p) for p in (root,proof,bootstrap)),'I5_CAPTURE_OWNED_DIRECTORY_EXISTS')
 bootstrap.mkdir(mode=0o700)
 with (bootstrap/'owner').open('x',encoding='utf-8') as f:f.write(job)
 for p in (root,proof):p.mkdir(mode=0o700)
 os.environ['KUBECONFIG']=str(bootstrap/'kubeconfig')
 def run(args,name):
  global STAGE
  STAGE={'credentials':'CREDENTIALS','context':'CONTEXT','history.before.json':'HISTORY_BEFORE','values.before.json':'VALUES','manifest.before.yaml':'MANIFEST','hooks.before.yaml':'HOOKS','workloads.before.json':'NATIVE_WORKLOADS','runtime.before.private.json':'PROTECTED_WORKLOADS','helm-secret':'STORED_RELEASE','history.after.json':'HISTORY_AFTER'}[name]
  with (bootstrap/(name+'.stderr.private')).open('wb') as err:r=subprocess.run(args,stdout=subprocess.PIPE,stderr=err,timeout=120)
  require(r.returncode==0,'I5_CAPTURE_READ_FAILED');return r.stdout
 run(['gcloud','container','clusters','get-credentials','veyviz-staging-gke-asia-south1','--location=asia-south1-b','--project=veyviz-staging','--quiet'],'credentials')
 require(run(['kubectl','config','current-context'],'context').decode().strip()==CTX,'I5_CAPTURE_CONTEXT_CHANGED')
 owner_capture=load_sibling('runtime-owner-capture') if owner_reference is not None else None
 owner_proof=owner_capture.owned_proof('final') if owner_capture else None
 if owner_capture:
  owner_capture.wait_converged(owner_proof)
  owner_capture.begin(owner_proof)
 def save(args,name):
  b=run(args,name);(root/name).write_bytes(b);return b
 helm=lambda *a:['helm','--kube-context',CTX,'--namespace','veyviz-staging',*a]
 before=json.loads(save(helm('history','veyviz-staging','--output=json'),'history.before.json'))
 require(isinstance(before,list) and before and before[-1]['status']=='deployed','I5_CAPTURE_CURRENT_REVISION_CHANGED');REVISION=int(before[-1]['revision']);require(REVISION>minimum_revision and REVISION>262,'I5_CAPTURE_CURRENT_REVISION_CHANGED')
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
 if owner_capture:owner_capture.finish(owner_proof)
 after=json.loads(save(helm('history','veyviz-staging','--output=json'),'history.after.json'));require(before==after and (root/'history.before.json').read_bytes()==(root/'history.after.json').read_bytes(),'I5_CAPTURE_HISTORY_ADVANCED')
 require(len(list(root.iterdir()))==8,'I5_CAPTURE_MEMBER_SET_CHANGED')
 values=json.loads((root/'values.before.json').read_bytes());require(values['mongodb']['backup']['proofJob']['enabled'] is False,'I5_CAPTURE_PROOFJOB_NOT_OFF');require(values['images']['api-gateway']['digest']=='sha256:aa4d3ed8660026c619a5170ac6b51541b1fbbaa812e86d491e647c14bc76a31a','I5_CAPTURE_GATEWAY_CHANGED')
 baseline=Path('/run/veyviz-private/capture-'+job);require(baseline.is_dir() and not baseline.is_symlink(),'I5_CAPTURE_BASELINE_REQUIRED')
 if owner_capture:
  owner_result=owner_capture.verify(owner_proof,native,protected,owner_reference)
  require(owner_result['effectInvariantSha256']==owner_reference['effectInvariantSha256'],'I5_CAPTURE_OWNER_INVARIANT_CHANGED')
 else:
  require(protected_projection(json.loads(protected))==protected_projection(json.loads((baseline/'runtime.before.private.json').read_bytes())),'I5_CAPTURE_PROTECTED_CHANGED')
 baseline_values=json.loads((baseline/'values.before.json').read_bytes());require(values==baseline_values,'I5_CAPTURE_FINAL_VALUES_CHANGED')
 before_release=json.loads((baseline/'stored-release.before.private.json').read_bytes());require((chart_identity(release['chart'])==chart_identity(before_release['chart'])) if owner_capture else release['chart']==before_release['chart'],'I5_CAPTURE_FINAL_CHART_CHANGED')
 for name in ['manifest.before.yaml','hooks.before.yaml']:require((root/name).read_bytes()==(baseline/name).read_bytes(),'I5_CAPTURE_FINAL_RENDER_CHANGED')
 old=json.loads((baseline/'workloads.before.json').read_bytes())['items'];now=json.loads(native)['items'];name='tenant-client-reconcile'
 require_workload_readiness(now)
 def tenant(items):
  suspect=lambda x:any(x.get('metadata',{}).get('labels',{}).get(k)==name for k in ('job-name','batch.kubernetes.io/job-name','app.kubernetes.io/name','app.kubernetes.io/component'))
  jobs=[x for x in items if x.get('kind')=='Job' and (x.get('metadata',{}).get('name')==name or suspect(x))]
  pods=[x for x in items if x.get('kind')=='Pod' and (suspect(x) or any(o.get('kind')=='Job' and o.get('name')==name for o in x.get('metadata',{}).get('ownerReferences',[])))]
  require(len(jobs)<=1,'I5_CAPTURE_TENANT_JOB_COUNT')
  if not jobs:require(not pods,'I5_CAPTURE_TENANT_ORPHAN');return None
  require(jobs[0]['metadata']['name']==name,'I5_CAPTURE_TENANT_JOB_CHANGED')
  uid=jobs[0]['metadata']['uid'];require(pods and all(any(o.get('kind')=='Job' and o.get('name')==name and o.get('uid')==uid for o in p.get('metadata',{}).get('ownerReferences',[])) for p in pods),'I5_CAPTURE_TENANT_OWNERS')
  return {'uid':uid,'spec':jobs[0]['spec'],'pods':sorted([{'uid':p['metadata']['uid'],'spec':p['spec']} for p in pods],key=lambda x:x['uid'])}
 require(tenant(old)==tenant(now),'I5_CAPTURE_TENANT_CHANGED')
 if not owner_capture:
  for kind in ('Deployment','StatefulSet'):
   before={x['metadata']['name']:x for x in old if x.get('kind')==kind};after_workloads={x['metadata']['name']:x for x in now if x.get('kind')==kind};require((kind!='Deployment' or before) and set(before)==set(after_workloads),'I5_CAPTURE_WORKLOAD_SET_CHANGED')
   for name,was in before.items():
    current=after_workloads[name];desired=current.get('spec',{}).get('replicas',1);status=current.get('status',{});require(current['metadata']['uid']==was['metadata']['uid'] and current['spec']==was['spec'] and status.get('readyReplicas',0)>=desired and status.get('observedGeneration',0)>=current['metadata'].get('generation',1),'I5_CAPTURE_WORKLOAD_CHANGED')
    if kind=='Deployment':require(status.get('availableReplicas',0)>=desired,'I5_CAPTURE_DEPLOYMENT_NOT_AVAILABLE')

 binding={'kind':'i5-current-prerequisite-final-capture-v1','producerBuildId':job,'runId':run_id,'source':source,'revision':REVISION,'proofJobEnabled':False,'beforeAfterHistoryIdentical':True,'chartSha256':CHART_SHA,'members':[{'name':p.name,'sha256':sha(p.read_bytes()),'bytes':p.stat().st_size} for p in sorted(root.iterdir())]}
 (proof/'complete-capture-binding.json').write_text(json.dumps(binding)+'\n')
 return binding


# The state machine owns a single ON attempt and, only after an authoritative
# non-pending observation, at most one bounded OFF recovery.
def execute(ops):
    ops.preflight()
    ops.claim_intent()
    on=ops.helm_on()
    if on == 'UNKNOWN':
        on=ops.reconcile_on()
        if on == 'UNKNOWN':return {'status':'HELD_UNKNOWN','currentBinding':False}
    if on not in ('SUCCESS','FAILED'): raise ValueError('I5_EFFECT_ON_STATUS')
    witness=False
    if on == 'SUCCESS':
        try: ops.verify_current_run(); witness=True
        except Exception: witness=False
    if not ops.safe_to_restore_off(on): return {'status':'HELD_PENDING','currentBinding':False}
    off=ops.helm_off()
    if off != 'SUCCESS': return {'status':'HELD_OFF_FAILED','currentBinding':False}
    try: ops.capture_and_seal_final_off()
    except Exception: return {'status':'HELD_FINAL_CAPTURE','currentBinding':False}
    if not witness: return {'status':'RECOVERED_WITHOUT_BINDING','currentBinding':False}
    return {'status':'PRODUCER_EVIDENCE_ONLY','currentBinding':False}

def load_sibling(name):
    path=Path(__file__).with_name(name+'.py')
    require(path.is_file() and not path.is_symlink(),'I5_EFFECT_MODULE_REQUIRED')
    spec=importlib.util.spec_from_file_location(name.replace('-','_'),path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module

class FixedOperations:
    """Fixed-target adapter. Inputs and helpers are pinned by the reviewed request."""
    def __init__(self,repository,build_id):
        require(repository==Path('/workspace') and re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',build_id),'I5_EFFECT_SCOPE')
        self.repository=repository;self.build_id=build_id;root=Path('/run/veyviz-private')
        self.capture=root/('capture-'+build_id);self.prepared=root/('i5-current-prerequisite-'+build_id)
        self.control=root/('i5-control-'+build_id);self.proof=root/('capture-proof-'+build_id)
        self.admission=self.control/'effect-admission.json';self.kubeconfig=root/('bootstrap-'+build_id)/'kubeconfig'
        self.producer=load_sibling('current-prerequisite-producer')
    def command(self,args,timeout=60,input_bytes=None):
        return subprocess.check_output(args,cwd=self.repository,input=input_bytes,stderr=subprocess.DEVNULL,timeout=timeout)
    def preflight(self):
        self.baseline=self.producer.validate_live_baseline(self.capture,self.prepared,self.repository,self.build_id,self.admission)
        require(set(self.baseline)=={'baselineRevision','baselineHash','preparedHash','auditBindingSha256','deadlineEpoch'},'I5_EFFECT_BASELINE_RESULT')
        self.descriptor=json.loads(self.admission.read_bytes());self.run_id=self.descriptor['runId']
        request=self.run_evidence('request',120)
        require(request=={'kind':'i5-current-prerequisite-inflight-request-v1','runId':self.run_id,'producerId':self.build_id,'runtimeAcceptance':False},'I5_EFFECT_REQUEST_IDENTITY_CHANGED')
        if self.descriptor['kind']=='i5-current-prerequisite-effect-admission-v2':
            os.environ['KUBECONFIG']=str(self.kubeconfig)
            history=json.loads((self.capture/'history.after.json').read_bytes())
            load_sibling('runtime-owner-capture').capture_preflight(self.descriptor['ownerAuthority'],history)
    def claim_intent(self):
        require(time.time()+8670<=self.baseline['deadlineEpoch'],'I5_EFFECT_RESERVE_EXHAUSTED')
        with (self.control/'on-reconciliation.private.jsonl').open('x',encoding='utf-8'):pass
        local=self.control/'effect-intent.json';require(not local.exists(),'I5_EFFECT_INTENT_EXISTS')
        with local.open('x',encoding='utf-8') as f:json.dump({'kind':'i5-current-prerequisite-intent-v1','buildId':self.build_id,'runId':self.run_id,'admissionSha256':sha(self.admission.read_bytes())},f,sort_keys=True,separators=(',',':'))
        uri='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+self.run_id+'/intent.json'
        self.command(['gcloud','storage','cp','--if-generation-match=0',str(local),uri,'--project=veyviz-staging','--quiet'],timeout=120)
    def upgrade(self,role):
        available=remaining_upgrade_timeout(self.baseline['deadlineEpoch'],time.time(),role)
        if available<=0:return 'UNKNOWN'
        try:
            with (self.control/(role+'.stdout.private.log')).open('xb') as out,(self.control/(role+'.stderr.private.log')).open('xb') as err:
                completed=subprocess.run(helm_upgrade_args(role,self.prepared,self.kubeconfig,1800,self.run_id),cwd=self.repository,stdout=out,stderr=err,timeout=min(1800,available))
        except subprocess.TimeoutExpired:return 'UNKNOWN'
        return 'SUCCESS' if completed.returncode==0 else 'FAILED'
    def helm_on(self):return self.upgrade('on')
    def run_evidence(self,mode,timeout):
        require(mode in ('request','collect') and timeout>0,'I5_EFFECT_EVIDENCE_TIMEOUT')
        script="import importlib.util,json,pathlib,sys; p=pathlib.Path(sys.argv[1]); s=importlib.util.spec_from_file_location('evidence',p); m=importlib.util.module_from_spec(s);s.loader.exec_module(m); a=[pathlib.Path(x) for x in sys.argv[2:5]]; b=sys.argv[5]; c=pathlib.Path(sys.argv[6]); r=m.verify_current_request(a[2],b,c) if sys.argv[7]=='request' else m.collect_current_run(a[0],a[1],a[2],b,c); print(json.dumps(r,sort_keys=True,separators=(',',':')))"
        path=Path(__file__).with_name('current-producer-evidence.py');require(path.is_file() and not path.is_symlink(),'I5_EFFECT_EVIDENCE_MODULE_REQUIRED')
        args=[sys.executable,'-c',script,str(path),str(self.capture),str(self.prepared),str(self.repository),self.build_id,str(self.admission),mode]
        with (self.control/('evidence-'+mode+'.stderr.private.log')).open('xb') as err:
            result=subprocess.run(args,cwd=self.repository,stdout=subprocess.PIPE,stderr=err,timeout=timeout,check=True)
        return json.loads(result.stdout)
    def verify_current_run(self):
        try:
            self.read_post_indexes()
            available=int(self.baseline['deadlineEpoch']-time.time()-4470-1800-600)
            result=self.run_evidence('collect',min(300,available))
            require(set(result)=={'descriptor','inflightEvidence'},'I5_EFFECT_EVIDENCE_RESULT')
            evidence=result['inflightEvidence'];require(evidence.get('kind')=='i5-current-prerequisite-inflight-evidence-v1' and evidence.get('runtimeAcceptance') is False and evidence.get('runId')==self.run_id and evidence.get('producerId')==self.build_id,'I5_EFFECT_EVIDENCE_IDENTITY_CHANGED')
            output=self.proof/'inflight-evidence.private.json';require(not output.exists(),'I5_EFFECT_EVIDENCE_EXISTS')
            with output.open('x',encoding='utf-8') as f:json.dump(result,f,sort_keys=True,separators=(',',':'))
        except Exception:
            with (self.control/'inflight-error.private.log').open('x',encoding='utf-8') as f:traceback.print_exc(file=f)
            raise
    def read_post_indexes(self):
        script=Path('/workspace/artifacts/i5-real-helm/index-readonly-audit.py')
        require(script.is_file() and not script.is_symlink() and sha(script.read_bytes())=='7ebd762c4cbfe32c4fd67eacecbaeeb8ccc639f751ca7bfa665f260d56112bba','I5_EFFECT_INDEX_SCRIPT_CHANGED')
        require(os.environ.get('SOURCE_REVISION')==self.descriptor['source']['revision'],'I5_EFFECT_INDEX_SOURCE_CHANGED')
        original=self.proof/'index-readonly-binding.private.json';before=self.proof/'index-readonly-binding.before.private.json';backup=self.proof/'index-readonly-binding.backup.private.json';post=self.proof/'index-readonly-binding.post.private.json'
        require(original.is_file() and not original.is_symlink() and sha(original.read_bytes())==self.baseline['auditBindingSha256'] and not any(x.exists() for x in (before,backup,post)),'I5_EFFECT_INDEX_BASELINE_CHANGED')
        with before.open('xb') as f:f.write(original.read_bytes())
        original.rename(backup)
        try:
            available=int(self.baseline['deadlineEpoch']-time.time()-4470-1800-600)
            require(available>0,'I5_EFFECT_INDEX_RESERVE_EXHAUSTED')
            self.command([sys.executable,str(script)],timeout=min(300,available))
            require(original.is_file() and not original.is_symlink(),'I5_EFFECT_INDEX_POST_MISSING')
            original.rename(post)
        finally:
            if original.exists():original.unlink()
            backup.rename(original)
    def reconcile_on(self):
        # Preserve the OFF, final capture, and original phase reserves.
        stop=self.baseline['deadlineEpoch']-4470-1800-600
        helm=['helm','--kubeconfig',str(self.kubeconfig),'--kube-context',CTX,'--namespace','veyviz-staging']
        kube=['kubectl','--kubeconfig',str(self.kubeconfig),'--context',CTX,'--namespace','veyviz-staging','--request-timeout=45s']
        while time.time()<stop:
            try:
                def bounded(args):
                    remaining=int(stop-time.time());require(remaining>0,'I5_EFFECT_QUIESCENCE_TIMEOUT')
                    return self.command(args,timeout=min(60,remaining))
                history=json.loads(bounded(helm+['history','veyviz-staging','--output=json']))
                jobs=json.loads(bounded(kube+['get','jobs','--output=json']))['items']
                pods=json.loads(bounded(kube+['get','pods','--output=json']))['items']
                state=classify_on(history,jobs,pods,self.run_id,self.build_id,self.baseline['baselineRevision'])
                if state:
                    self.record_reconciliation(state)
                    return state
            except (subprocess.SubprocessError,ValueError,KeyError,TypeError):pass
            time.sleep(max(0,min(5,stop-time.time())))
        self.record_reconciliation('UNKNOWN')
        return 'UNKNOWN'
    def record_reconciliation(self,state):
        require(state in ('SUCCESS','FAILED','UNKNOWN'),'I5_EFFECT_RECONCILIATION_STATE')
        path=self.control/'on-reconciliation.private.jsonl'
        require(not path.is_symlink(),'I5_EFFECT_RECONCILIATION_PATH')
        with path.open('a',encoding='utf-8') as f:f.write(json.dumps({'kind':'i5-current-on-reconciliation-v1','state':state},sort_keys=True)+'\n')
    def safe_to_restore_off(self,expected):return self.reconcile_on()==expected
    def helm_off(self):return self.upgrade('off')
    def capture_and_seal_final_off(self):
        remaining=min(600,self.baseline['deadlineEpoch']-time.time()-4470)
        require(remaining>0,'I5_EFFECT_CAPTURE_RESERVE_EXHAUSTED')
        previous=signal.getsignal(signal.SIGALRM)
        def timeout_handler(_signum,_frame):raise TimeoutError('I5_EFFECT_CAPTURE_TIMEOUT')
        signal.signal(signal.SIGALRM,timeout_handler);signal.setitimer(signal.ITIMER_REAL,remaining)
        try:self._capture_and_seal_final_off()
        except Exception:
            with (self.control/'final-capture-error.private.log').open('x',encoding='utf-8') as f:traceback.print_exc(file=f)
            raise
        finally:
            signal.setitimer(signal.ITIMER_REAL,0);signal.signal(signal.SIGALRM,previous)
    def _capture_and_seal_final_off(self):
        capture_final_off(self.run_id,self.descriptor['source'],self.baseline['baselineRevision'],self.descriptor.get('ownerAuthority'))
        key_uri='gs://veyviz-staging-release-evidence/release-evidence/stg133-20261010-r01/cloud-inputs/b4c1bc8a-b065-4d10-9a69-59683d59777f/assets/160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c.bin'
        public=self.command(['gcloud','storage','cat',key_uri,'--project=veyviz-staging'])
        require(sha(public)=='160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c','I5_EFFECT_PUBLIC_KEY_CHANGED')
        module=(self.repository/'tools/deploy/cloud-runtime/seal-runtime-originals.mjs').as_uri()
        script="import fs from 'node:fs';import {sealCurrentPrerequisiteOriginals as seal} from "+json.dumps(module)+";const x=JSON.parse(fs.readFileSync(0,'utf8'));process.stdout.write(JSON.stringify(seal(x)));"
        args={'roots':['/run/veyviz-private/capture-final-'+self.build_id,'/run/veyviz-private/capture-final-proof-'+self.build_id],'publicKey':public.decode(),'buildId':self.build_id,'runId':self.run_id}
        sealed=self.command(['/workspace/artifacts/i5-real-helm/node','--input-type=module','-e',script],timeout=120,input_bytes=json.dumps(args).encode())
        parsed=json.loads(sealed);require(parsed['buildId']==self.build_id and parsed['attempt']==self.run_id and parsed['accepted'] is False,'I5_EFFECT_SEAL_CHANGED')
        local=self.control/'capture.sealed.json';require(not local.exists(),'I5_EFFECT_SEAL_EXISTS')
        with local.open('xb') as f:f.write(sealed)
        uri='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+self.run_id+'/capture.json'
        self.command(['gcloud','storage','cp','--if-generation-match=0',str(local),uri,'--project=veyviz-staging','--quiet'],timeout=120)
        meta=json.loads(self.command(['gcloud','storage','objects','describe',uri,'--format=json','--project=veyviz-staging']))
        generation=str(meta['generation']);require(re.fullmatch('[1-9][0-9]*',generation) and int(meta['size'])==len(sealed),'I5_EFFECT_SEAL_METADATA')
        reread=self.command(['gcloud','storage','cat',uri+'#'+generation,'--project=veyviz-staging'],timeout=120)
        require(sha(reread)==sha(sealed),'I5_EFFECT_SEAL_READBACK_CHANGED')
        ref={'uri':uri,'generation':generation,'sha256':sha(sealed),'bytes':len(sealed)}
        with (self.control/'capture-seal-ref.private.json').open('x',encoding='utf-8') as f:json.dump(ref,f,sort_keys=True,separators=(',',':'))

if __name__=='__main__':
    os.umask(0o077)
    result=execute(FixedOperations(Path('/workspace'),os.environ.get('BUILD_ID','')))
    print(json.dumps(result,sort_keys=True))
    if result['status']!='PRODUCER_EVIDENCE_ONLY':raise SystemExit(1)
