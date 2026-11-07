"""Canonical admission checks for the bounded current prerequisite producer."""
import base64,datetime,hashlib,importlib.util,json,re
from pathlib import Path,PureWindowsPath
from concurrent.futures import ThreadPoolExecutor
KIND='qualified-i5-current-prerequisite-producer-v1'
EFFECT='i5-current-prerequisite-producer'
SOURCE='1a68a54b06658de97832a40f007b2a7cf35c47d7'
TREE='accabba2ad20d22a4031d772c8e209a555693231'
ACCOUNT='projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com'
REPOSITORY='projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2'
E7='b1ea1cc9-71bf-4da7-bc4b-f171b82a4a33';E7_REQUEST='2e85c2bfa73e364ea6111438a62d97ecea158b83aba91e75dfb01327a545fabb';E7_SOURCE='8bc028a5b02a4ad48a5b7e2e50dc11392838614f'
VERIFIER=E7;VERIFIER_REQUEST=E7_REQUEST
REFERENCE='e617492a-55e6-4134-aa11-5c50052b328a';REFERENCE_REQUEST='e17330097c825703f95fa30f6d2920b9a76dcd140c1cc83fc9f721fcb29ae8b9'
OWNER_QUALIFICATION='76f6c155-42a7-483a-aee2-ac6c57461755'
OWNER_REQUEST='4a1ed0370e8c2378b76189481ebc9e5f18620e6f3b7c7057ec204b2d8a028fd2'
INDEX_SHA='22de521712fa8ca6eecce85c5ce0b9c80088ec28ac23eba858b37fb3f4f60724'
def require(ok,code):
 if not ok:raise ValueError(code)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def parsed(raw):
 def unique(pairs):
  value={}
  for k,v in pairs:require(k not in value,'I5_OUTER_DUPLICATE_KEY');value[k]=v
  return value
 return json.loads(raw,object_pairs_hook=unique)
def stamp(value):
 require(type(value) is str and value.endswith('Z'),'I5_OUTER_UTC_REQUIRED')
 return datetime.datetime.fromisoformat(value.replace('Z','+00:00'))
def metadata_stamp(value):
 require(type(value) is str and re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+0000|\+00:00)',value),'I5_OUTER_UTC_REQUIRED')
 try:return datetime.datetime.fromisoformat(value[:-5]+'+00:00' if value.endswith('+0000') else value.replace('Z','+00:00'))
 except ValueError:raise ValueError('I5_OUTER_UTC_REQUIRED') from None
class ScopedEvidenceRun:
 def __init__(self,run):self.run=run;self.cache={}
 def __call__(self,args):return self.run(args)
 def candidate(self,key,args):
  if key not in self.cache:return self.run(args)
  raw,digest=self.cache[key];require(sha(raw)==digest,'I5_OUTER_CACHE_CHANGED');return raw
 def verified(self,key,raw):self.cache[key]=(raw,sha(raw))
def scoped_evidence_run(run):return ScopedEvidenceRun(run)
def candidate(run,key,args):return run.candidate(key,args) if hasattr(run,'candidate') else run(args)
def verified(run,key,raw):
 if hasattr(run,'verified'):run.verified(key,raw)
def fetch_ref(ref,uri,run,gcloud):
 require(type(ref) is dict and set(ref)=={'uri','generation','sha256','bytes'} and ref['uri']==uri and re.fullmatch('[1-9][0-9]*',ref['generation']) and re.fullmatch('[a-f0-9]{64}',ref['sha256']) and type(ref['bytes']) is int and 0<ref['bytes']<=32*1024*1024,'I5_OUTER_REFERENCE_CHANGED')
 meta=parsed(run([gcloud,'storage','objects','describe',uri+'#'+ref['generation'],'--format=json','--project=veyviz-staging']))
 require(str(meta.get('generation'))==ref['generation'] and meta.get('bucket')=='veyviz-staging-release-evidence' and meta.get('name')==uri.split('/',3)[3] and int(meta.get('size',0))==ref['bytes'],'I5_OUTER_METADATA_CHANGED')
 key=('gcs',uri,ref['generation'],ref['bytes'],ref['sha256'],meta.get('md5_hash'))
 raw=candidate(run,key,[gcloud,'storage','cat',uri+'#'+ref['generation'],'--project=veyviz-staging'])
 require(len(raw)==ref['bytes'] and sha(raw)==ref['sha256'] and base64.b64encode(hashlib.md5(raw).digest()).decode()==meta.get('md5_hash'),'I5_OUTER_OBJECT_CHANGED')
 verified(run,key,raw);return raw,meta
def provider(build,request_raw,source,status,run,gcloud,steps_hash):
 key=('provider','veyviz-staging','asia-south1',build,sha(request_raw),source,status)
 args=[gcloud,'builds','describe',build,'--project=veyviz-staging','--region=asia-south1','--format=json']
 native_raw=candidate(run,key,args) if status=='SUCCESS' else run(args);native=parsed(native_raw);request=parsed(request_raw)
 require(native.get('id')==build and native.get('projectId')=='veyviz-staging' and native.get('status')==status and native.get('serviceAccount')==request.get('serviceAccount')==ACCOUNT and native.get('source')==request.get('source')=={'connectedRepository':{'repository':REPOSITORY,'revision':source}} and native.get('timeout')==request.get('timeout'),'I5_OUTER_PROVIDER_CHANGED')
 require(request.get('options')=={'logging':'CLOUD_LOGGING_ONLY'} and set(native.get('options',{}))<={'logging','pool','workerRelease'} and native['options'].get('logging')=='CLOUD_LOGGING_ONLY' and native['options'].get('pool',{})=={} and native['options'].get('workerRelease','legacy')=='legacy' and not request.get('images') and not request.get('secrets') and not request.get('availableSecrets'),'I5_OUTER_PROVIDER_OPTIONS_CHANGED')
 require(steps_hash(request['steps'],source)==steps_hash(native['steps'],source,build),'I5_OUTER_PROVIDER_STEPS_CHANGED')
 require(all(x.get('status')=='SUCCESS' for x in native['steps'][:-1]) and native['steps'][-1].get('status')==('SUCCESS' if status=='SUCCESS' else 'FAILURE'),'I5_OUTER_PROVIDER_STAGE_CHANGED')
 if status=='SUCCESS':verified(run,key,native_raw)
 return native,request
def object_from_build(uri,native,run,gcloud):
 meta=parsed(run([gcloud,'storage','objects','describe',uri,'--format=json','--project=veyviz-staging']));generation=str(meta.get('generation',''))
 require(re.fullmatch('[1-9][0-9]*',generation or '') and meta.get('bucket')=='veyviz-staging-release-evidence' and meta.get('name')==uri.split('/',3)[3] and stamp(native['startTime'])<=metadata_stamp(meta['creation_time'])<=stamp(native['finishTime'])+datetime.timedelta(seconds=300),'I5_OUTER_EVIDENCE_METADATA')
 key=('gcs',uri,generation,int(meta['size']),meta.get('md5_hash'))
 raw=candidate(run,key,[gcloud,'storage','cat',uri+'#'+generation,'--project=veyviz-staging']);require(len(raw)==int(meta['size']) and base64.b64encode(hashlib.md5(raw).digest()).decode()==meta.get('md5_hash'),'I5_OUTER_EVIDENCE_BYTES')
 verified(run,key,raw);return raw
def read_evidence_objects(prefix,names,native,run,gcloud):
 names=tuple(names)
 require(0<len(names)<=64 and len(set(names))==len(names),'I5_OUTER_EVIDENCE_SET_CHANGED')
 # Only independent immutable qualification artifacts are batched. Each task retains
 # its own live metadata read and exact-generation byte authentication; mutable
 # admission/source/inventory/lease checks remain on the caller's sequential path.
 with ThreadPoolExecutor(max_workers=min(4,len(names))) as executor:
  pending={name:executor.submit(object_from_build,prefix+name,native,run,gcloud) for name in names}
  return {name:pending[name].result() for name in names}

def status_zero(prefix,name,native,run,gcloud):
 require(object_from_build(prefix+name,native,run,gcloud).strip()==b'0','I5_OUTER_QUALIFICATION_STATUS')
def python_count(raw,count):
 text=raw.decode('utf-8');require(re.search(r'(?m)^Ran '+str(count)+r' tests? in ',text) and re.search(r'(?m)^OK\s*$',text) and not re.search(r'(?i)\bskipped\b|\bFAILED\b',text),'I5_OUTER_PYTHON_ORACLE')
def tap_count(raw,count):
 text=raw.decode('utf-8');require(all(re.search(r'(?m)^# '+key+' '+str(value)+r'\s*$',text) for key,value in [('tests',count),('pass',count),('fail',0),('skipped',0)]) and not re.search(r'(?m)^not ok ',text),'I5_OUTER_TAP_ORACLE')
def verify_known_qualifications(recipe,partial_ref,repo,run,gcloud,steps_hash):
 prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+recipe['runId']+'/'
 require(partial_ref['sha256']==E7_REQUEST,'I5_OUTER_PARTIAL_REQUEST_CHANGED')
 raw,_=fetch_ref(partial_ref,prefix+'qualification-requests/'+E7+'.json',run,gcloud)
 native,_=provider(E7,raw,E7_SOURCE,'SUCCESS',run,gcloud,steps_hash)
 base='gs://veyviz-staging-release-evidence/release-evidence/i5-current-producer-factory-2f3-source/'+E7+'/i5-current-control-source/'
 statuses=['source.status','setup.status','tests.status','cleanup.status','syntax.log.status','verifier-syntax.log.status']
 python_checks=[('baseline',8),('collector',3),('effect',16),('factory',6),('floor',3),('phase',3),('producer',6)]
 tap_checks=[('verifier',21),('proof',7),('capsule',6)]
 names=statuses+[name+suffix for name,_ in python_checks for suffix in ('.log.status','.log')]+[name+suffix for name,_ in tap_checks for suffix in ('.tap.status','.tap')]+['summary.json']
 evidence=read_evidence_objects(base,names,native,run,gcloud)
 for name in statuses:require(evidence[name].strip()==b'0','I5_OUTER_QUALIFICATION_STATUS')
 for name,count in python_checks:
  require(evidence[name+'.log.status'].strip()==b'0','I5_OUTER_QUALIFICATION_STATUS');python_count(evidence[name+'.log'],count)
 for name,count in tap_checks:
  require(evidence[name+'.tap.status'].strip()==b'0','I5_OUTER_QUALIFICATION_STATUS');tap_count(evidence[name+'.tap'],count)
 summary=parsed(evidence['summary.json'])
 require(summary=={'kind':'i5-current-producer-factory-source-summary-v1','verifier':21,'proof':7,'capsule':6,'factory':6,'floor':3,'phase':3,'effect':16,'collector':3,'producer':6,'baseline':8,'skipped':0,'sourceFixtureOnly':True,'runtimeAcceptance':False},'I5_OUTER_QUALIFICATION_SUMMARY_CHANGED')
 refs={x['providerId']:x['reference'] for x in recipe['priorRequests']}
 for build,expected in [(VERIFIER,VERIFIER_REQUEST),(REFERENCE,REFERENCE_REQUEST)]:
  require(build in refs and refs[build]['sha256']==expected,'I5_OUTER_PRIOR_REQUEST_CHANGED')
  prior,_=fetch_ref(refs[build],prefix+'prior-requests/'+build+'.json',run,gcloud);record,_=provider(build,prior,E7_SOURCE,'SUCCESS',run,gcloud,steps_hash)
  if build==VERIFIER:require(prior==raw,'I5_OUTER_PRIOR_REQUEST_CHANGED')
  else:
   p='gs://veyviz-staging-release-evidence/release-evidence/i5-current-real-helm-2f3-static-reference/'+build+'/u1-proof-public/'
   names=['producer-unit.status','owner-unit.status','owner-compare.status','capture.status','setup.status','prepare.status','seal.status','cleanup.status','public-validation.status']
   evidence=read_evidence_objects(p,names,record,run,gcloud)
   for name in names:require(evidence[name].strip()==b'0','I5_OUTER_QUALIFICATION_STATUS')
   require(b'Ran 6 tests' in prior,'I5_OUTER_REFERENCE_ORACLE_CHANGED')
def verify_owner_qualification(recipe,run,gcloud,steps_hash):
 prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+recipe['runId']+'/'
 refs={x['providerId']:x['reference'] for x in recipe['priorRequests']}
 require(OWNER_QUALIFICATION in refs and refs[OWNER_QUALIFICATION]['sha256']==OWNER_REQUEST,'I5_OUTER_OWNER_REQUEST_CHANGED')
 raw,_=fetch_ref(refs[OWNER_QUALIFICATION],prefix+'prior-requests/'+OWNER_QUALIFICATION+'.json',run,gcloud)
 native,_=provider(OWNER_QUALIFICATION,raw,SOURCE,'SUCCESS',run,gcloud,steps_hash)
 root='gs://veyviz-staging-release-evidence/release-evidence/i5-runtime-owner-1a68-source/'+OWNER_QUALIFICATION+'/'
 base=root+'i5-current-control-source/'
 statuses=['source.status','setup.status','tests.status','worker-runtime.status','owner-tests.status','owner-cleanup.status','cleanup.status']
 evidence=read_evidence_objects(base,statuses+['summary.json','owner-counts.json','owner-sealed-generation.txt'],native,run,gcloud)
 for name in statuses:require(evidence[name].strip()==b'0','I5_OUTER_QUALIFICATION_STATUS')
 summary=parsed(evidence['summary.json'])
 require(summary=={'kind':'i5-current-producer-factory-source-summary-v1','verifier':21,'proof':7,'capsule':6,'factory':6,'floor':3,'phase':3,'effect':16,'collector':4,'producer':6,'baseline':8,'skipped':0,'sourceFixtureOnly':True,'runtimeAcceptance':False},'I5_OUTER_OWNER_ORACLE_CHANGED')
 counts=parsed(evidence['owner-counts.json'])
 require(counts=={'kind':'runtime-owner-source-check-v1','reader':5,'comparison':8,'invariant':7,'boundaries':12,'finalCapture':4,'skipped':0,'todo':0,'runtimeAcceptance':False},'I5_OUTER_OWNER_ORACLE_CHANGED')
 generation=evidence['owner-sealed-generation.txt'].decode().strip()
 require(re.fullmatch('[1-9][0-9]*',generation or ''),'I5_OUTER_OWNER_CUSTODY_CHANGED')
 uri=root+'private/owner-originals.sealed.json'
 meta=parsed(run([gcloud,'storage','objects','describe',uri+'#'+generation,'--format=json','--project=veyviz-staging']))
 require(str(meta.get('generation'))==generation and meta.get('bucket')=='veyviz-staging-release-evidence' and meta.get('name')==uri.split('/',3)[3] and int(meta.get('size',0))>0 and stamp(native['startTime'])<=metadata_stamp(meta['creation_time'])<=stamp(native['finishTime'])+datetime.timedelta(seconds=300),'I5_OUTER_OWNER_CUSTODY_CHANGED')
def checked_module(repo,revision,relative,run):
 path=Path(repo)/relative
 require(path.is_file() and not path.is_symlink() and path.read_bytes()==run(['git','-C',str(repo),'show',revision+':'+relative]),'I5_OUTER_MODULE_SOURCE_CHANGED')
 spec=importlib.util.spec_from_file_location('i5_current_outer_'+path.stem.replace('-','_'),path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
def verify_executor_qualification(recipe,build,repo,run,gcloud,steps_hash):
 prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+recipe['runId']+'/'
 refs={x['providerId']:x['reference'] for x in recipe['priorRequests']};require(build in refs and build not in (VERIFIER,REFERENCE),'I5_OUTER_EXECUTOR_PROVIDER_REQUIRED')
 factory=checked_module(repo,recipe['executorRevision'],'tools/deploy/i5-original17/current-producer-request-factory.py',run)
 for relative in factory.SOURCE_FILES:
  require(run(['git','-C',str(repo),'show',SOURCE+':'+relative])==run(['git','-C',str(repo),'show',recipe['executorRevision']+':'+relative]),'I5_OUTER_CLOUD_EXECUTOR_INPUT_CHANGED')
 raw,_=fetch_ref(refs[build],prefix+'prior-requests/'+build+'.json',run,gcloud)
 q=checked_module(repo,recipe['executorRevision'],'tools/deploy/i5-original17/current-producer-executor-q-request.py',run)
 require(raw==q.request_bytes(recipe['executorRevision'],recipe['executorTree']),'I5_OUTER_EXECUTOR_REQUEST_CHANGED')
 native,_=provider(build,raw,recipe['executorRevision'],'SUCCESS',run,gcloud,steps_hash)
 root='gs://veyviz-staging-release-evidence/release-evidence/i5-current-executor-qualification/'+build+'/'
 stages=[('q-factory',9),('q-baseline',8),('q-outer',18),('q-legacy',13),('q-assets',7)]
 statuses=['retention.status','i5-executor-q-meta/run.status','i5-executor-q-meta/fixture-cleanup.status']+['i5-executor-q/'+name+'.status' for name,_ in stages]
 evidence=read_evidence_objects(root,statuses+['i5-executor-q/'+name+'.json' for name,_ in stages]+['i5-executor-q/summary.json'],native,run,gcloud)
 for name in statuses:require(evidence[name].strip()==b'0','I5_OUTER_QUALIFICATION_STATUS')
 for name,count in stages:
  result=parsed(evidence['i5-executor-q/'+name+'.json'])
  require(result=={'kind':'i5-executor-source-stage-v1','stage':name,'tests':count,'expected':count,'failures':0,'errors':0,'skipped':0,'expectedFailures':0,'unexpectedSuccesses':0,'exitCode':0,'sourceFixtureOnly':True,'runtimeAcceptance':False},'I5_OUTER_EXECUTOR_ORACLE_CHANGED')
 summary=parsed(evidence['i5-executor-q/summary.json'])
 require(summary=={'kind':'i5-executor-source-summary-v1','factory':9,'baseline':8,'outer':18,'legacy':13,'assets':7,'tests':55,'skipped':0,'sourceFixtureOnly':True,'runtimeAcceptance':False,'exitCode':0},'I5_OUTER_EXECUTOR_ORACLE_CHANGED')

def validate_request_bytes(raw,admission,repo,run,gcloud):
 recipe=admission['recipe'];revision=admission['executorSourceRevision'];run_id=recipe['runId']
 prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+run_id+'/'
 inner_raw,_=fetch_ref(recipe['admission'],prefix+'effect-admission.json',run,gcloud)
 factory=checked_module(repo,revision,'tools/deploy/i5-original17/current-producer-request-factory.py',run)
 expected=factory.request_bytes(recipe,repo,inner_raw)
 require(raw==expected,'I5_OUTER_REQUEST_RECONSTRUCTION_CHANGED')
 return inner_raw
def validate_journal_scope(inputs,run_id):
 expected=PureWindowsPath('C:/secure/veyviz-tool-958-private/i5-current-prerequisite/'+run_id+'/outer-admission.json')
 require(PureWindowsPath(inputs['admissionPath'])==expected,'I5_OUTER_JOURNAL_PATH_CHANGED')
 path=Path(inputs['admissionPath']);base=Path('C:/secure/veyviz-tool-958-private')
 require(path.is_file() and not path.is_symlink() and path.parent.is_dir() and not path.parent.is_symlink() and (base/'i5-current-prerequisite').is_dir() and not (base/'i5-current-prerequisite').is_symlink() and base.is_dir() and not base.is_symlink(),'I5_OUTER_JOURNAL_OWNER_CHANGED')
 require(PureWindowsPath(str(path.resolve()))==expected,'I5_OUTER_JOURNAL_OWNER_CHANGED')
def validate_lease(admission,now):
 issued,start,complete=[stamp(admission[k]) for k in ['issuedAt','startNotAfter','completeNotAfter']]
 require(issued<=now<start<complete and datetime.timedelta(0)<start-issued<=datetime.timedelta(seconds=930) and complete-issued<=datetime.timedelta(seconds=14400) and complete-now>=datetime.timedelta(seconds=8670),'I5_OUTER_LEASE_CHANGED')
 return complete

def validate_outer(inputs,admission,repo,now,run,gcloud,wrapper,dispatcher,control,steps_hash):
 fields=set('kind effectType project region canonicalEntryPoint rootReviewed runtimeEffectsAuthorized cloudRequest executorSourceRevision expectedOperatorAccount wrapperSha256 dispatcherSha256 controlSha256 issuedAt startNotAfter completeNotAfter source buildServiceAccount soleHelmEffectOwner noParallelBootstrapOrManualWriter noAutomaticRetry providerEffectsAuthorized phoneEffectsAuthorized sendAuthorized recipe qualification'.split())
 require(type(admission) is dict and set(admission)==fields and admission['kind']==KIND and admission['effectType']==EFFECT,'I5_OUTER_ADMISSION_KIND')
 require(admission['project']=='veyviz-staging' and admission['region']=='asia-south1' and admission['canonicalEntryPoint']==wrapper and admission['source']=={'connectedRepository':{'repository':REPOSITORY,'revision':SOURCE}} and admission['buildServiceAccount']==ACCOUNT,'I5_OUTER_TARGET_CHANGED')
 require(all(admission[k] is True for k in ['rootReviewed','runtimeEffectsAuthorized','soleHelmEffectOwner','noParallelBootstrapOrManualWriter','noAutomaticRetry']) and all(admission[k] is False for k in ['providerEffectsAuthorized','phoneEffectsAuthorized','sendAuthorized']),'I5_OUTER_AUTHORITY_CHANGED')
 recipe=admission['recipe'];require(type(recipe) is dict and set(recipe)=={'executorRevision','executorTree','runId','admission','expectedIndex','expectedJobsTemplateSha256','priorRequests'},'I5_OUTER_RECIPE_CHANGED')
 revision=inputs['sourceRevision'];run_id=recipe['runId'];require(re.fullmatch('[a-f0-9]{40}',revision or '') and revision==admission['executorSourceRevision']==recipe['executorRevision'] and re.fullmatch('i5-prerequisite-[a-f0-9]{32}',run_id or '') and inputs['caller']==admission['expectedOperatorAccount'] and re.fullmatch(r'[A-Za-z0-9_.+@-]+',inputs['caller'] or ''),'I5_OUTER_CALLER_CHANGED')
 require(PureWindowsPath(inputs['admissionPath'])==PureWindowsPath('C:/secure/veyviz-tool-958-private/i5-current-prerequisite/'+run_id+'/outer-admission.json'),'I5_OUTER_JOURNAL_PATH_CHANGED')
 require(run(['git','-C',str(repo),'rev-parse','HEAD']).decode().strip()==revision and run(['git','-C',str(repo),'rev-parse','HEAD^{tree}']).decode().strip()==recipe['executorTree'] and run(['git','-C',str(repo),'status','--porcelain'])==b'','I5_OUTER_EXECUTOR_CHANGED')
 for key,relative in [('wrapperSha256',wrapper),('dispatcherSha256',dispatcher),('controlSha256',control)]:
  path=Path(repo)/relative;require(path.is_file() and not path.is_symlink() and path.read_bytes()==run(['git','-C',str(repo),'show',revision+':'+relative]) and sha(path.read_bytes())==admission[key],'I5_OUTER_CONTROL_CHANGED')
 complete=validate_lease(admission,now)
 prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+run_id+'/'
 require(admission['cloudRequest']=={k:inputs[k] for k in ['uri','generation','sha256']} and inputs['uri']==prefix+'request.json' and re.fullmatch('[1-9][0-9]*',inputs['generation']) and re.fullmatch('[a-f0-9]{64}',inputs['sha256']),'I5_OUTER_REQUEST_PIN_CHANGED')
 meta=parsed(run([gcloud,'storage','objects','describe',inputs['uri']+'#'+inputs['generation'],'--format=json','--project=veyviz-staging']))
 require(str(meta['generation'])==inputs['generation'] and meta['bucket']=='veyviz-staging-release-evidence' and meta['name']==inputs['uri'].split('/',3)[3] and 0<int(meta['size'])<=4*1024*1024,'I5_OUTER_REQUEST_METADATA_CHANGED')
 raw=run([gcloud,'storage','cat',inputs['uri']+'#'+inputs['generation'],'--project=veyviz-staging']);require(len(raw)==int(meta['size']) and sha(raw)==inputs['sha256'] and base64.b64encode(hashlib.md5(raw).digest()).decode()==meta.get('md5_hash'),'I5_OUTER_REQUEST_BYTES_CHANGED')
 inner=parsed(validate_request_bytes(raw,admission,repo,run,gcloud));lease=inner['lease']
 require(set(lease)=={'id','expiresAtUtc','minimumRemainingSeconds','onTimeoutSeconds','offRecoveryTimeoutSeconds','captureSealReserveSeconds'} and re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',lease['id']) and stamp(lease['expiresAtUtc'])==complete and {k:lease[k] for k in ['minimumRemainingSeconds','onTimeoutSeconds','offRecoveryTimeoutSeconds','captureSealReserveSeconds']}=={'minimumRemainingSeconds':4470,'onTimeoutSeconds':1800,'offRecoveryTimeoutSeconds':1800,'captureSealReserveSeconds':600},'I5_OUTER_INNER_LEASE_CHANGED')
 expected=recipe['expectedIndex'];require(expected['sha256']==INDEX_SHA and expected['bytes']==15985,'I5_OUTER_EXPECTED_INDEX_CHANGED');fetch_ref(expected,prefix+'expected-indexes.json',run,gcloud)
 qualification=admission['qualification'];require(type(qualification) is dict and set(qualification)=={'partialRequest','executorProviderId'} and re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',qualification['executorProviderId'] or ''),'I5_OUTER_QUALIFICATION_CHANGED')
 owner_proof=inner['kind']=='i5-current-prerequisite-effect-admission-v2'
 prior=inner['priorQualifications'];expected_ids={VERIFIER,REFERENCE,qualification['executorProviderId']} | ({OWNER_QUALIFICATION} if owner_proof else set())
 require(len(expected_ids)==(4 if owner_proof else 3) and type(prior) is list and len(prior)==len(expected_ids) and {x['providerId'] for x in prior}==expected_ids,'I5_OUTER_PRIOR_SET_CHANGED')
 expected_sources={VERIFIER:E7_SOURCE,REFERENCE:E7_SOURCE,qualification['executorProviderId']:revision}
 if owner_proof:expected_sources[OWNER_QUALIFICATION]=SOURCE
 require(all(type(x) is dict and set(x)=={'providerId','requestSha256','sourceRevision'} and x['sourceRevision']==expected_sources[x['providerId']] for x in prior),'I5_OUTER_PRIOR_SOURCE_CHANGED')
 verify_known_qualifications(recipe,qualification['partialRequest'],repo,run,gcloud,steps_hash)
 verify_executor_qualification(recipe,qualification['executorProviderId'],repo,run,gcloud,steps_hash)
 if owner_proof:verify_owner_qualification(recipe,run,gcloud,steps_hash)
 for region in ['global','asia-south1']:
  active=parsed(run([gcloud,'builds','list','--project=veyviz-staging','--region='+region,'--filter=status=(QUEUED OR WORKING OR PENDING)','--format=json']))
  require(type(active) is list and not active,'I5_OUTER_ACTIVE_BUILD_REFUSED')
  seen=parsed(run([gcloud,'builds','list','--project=veyviz-staging','--region='+region,'--filter=tags='+run_id,'--limit=unlimited','--format=json']))
  require(type(seen) is list and not seen,'I5_OUTER_PRIOR_RUN_REFUSED')
