"""Fetch and bind the operator-authenticated current producer capsule in original17 step 0."""
import base64, hashlib, json, os, pathlib, re, subprocess
NAMES={'history.before.json','history.after.json','values.before.json','manifest.before.yaml','hooks.before.yaml','workloads.before.json','runtime.before.private.json','stored-release.before.private.json','complete-capture-binding.json'}
KEY='160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c'
ACCOUNT='projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com'
def require(value,code):
 if not value:raise ValueError(code)
def sha(value):return hashlib.sha256(value).hexdigest()
def run(args):return subprocess.check_output(['gcloud',*args],timeout=90)
def exact(value,keys,code):require(type(value) is dict and set(value)==set(keys),code)
def verify(reference,binding,io=run):
 exact(reference,{'uri','generation','sha256','bytes'},'I5_RUNTIME_CAPSULE_FIELDS');h=reference['sha256'];require(type(h) is str and re.fullmatch('[a-f0-9]{64}',h),'I5_RUNTIME_CAPSULE_HASH');require(reference['uri']=='gs://veyviz-staging_cloudbuild/source/i5-original17-current/'+h+'.json' and type(reference['generation']) is str and re.fullmatch('[1-9][0-9]*',reference['generation']) and type(reference['bytes']) is int and 0<reference['bytes']<=32*1024*1024,'I5_RUNTIME_CAPSULE_REF')
 require(type(binding) is dict and binding.get('kind')=='i5-current-prerequisite-binding-v1','I5_RUNTIME_BINDING');run_id=binding['runId'];prod=binding['producer'];capture=binding['capture'];source=binding['source'];require(re.fullmatch('i5-prerequisite-[a-f0-9]{32}',run_id) and re.fullmatch('[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',prod['id']),'I5_RUNTIME_IDENTITY')
 def ref(obj):
  require(type(obj) is dict and type(obj.get('uri')) is str and type(obj.get('generation')) is str and re.fullmatch('[1-9][0-9]*',obj['generation']) and re.fullmatch('[a-f0-9]{64}',obj.get('sha256','')),'I5_RUNTIME_REF');return obj['uri']+'#'+obj['generation']
 def cat(obj):return io(['storage','cat',ref(obj),'--project=veyviz-staging'])
 def metadata(obj):
  v=json.loads(io(['storage','objects','describe',ref(obj),'--project=veyviz-staging','--format=json']));require('gs://'+v['bucket']+'/'+v['name']==obj['uri'] and str(v['generation'])==obj['generation'],'I5_RUNTIME_GENERATION');return v
 cap=cat(reference);cm=metadata(reference);require(len(cap)==reference['bytes']==int(cm['size']) and sha(cap)==h,'I5_RUNTIME_CAPSULE_CHANGED')
 require(capture['uri'].startswith('gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+run_id+'/') and not any(x in capture['uri'] for x in ['..','?','#']),'I5_RUNTIME_ENVELOPE_SCOPE');envelope=cat(capture);em=metadata(capture);require(len(envelope)==int(em['size']) and sha(envelope)==capture['sha256'],'I5_RUNTIME_ENVELOPE_CHANGED')
 prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+run_id+'/';require(prod['request']['uri'].startswith(prefix) and not any(x in prod['request']['uri'] for x in ['..','?','#']),'I5_RUNTIME_REQUEST_SCOPE');require(type(source) is dict and set(source)=={'revision','tree'} and all(re.fullmatch('[a-f0-9]{40}',source[k]) for k in source),'I5_RUNTIME_SOURCE');req=cat(prod['request']);require(sha(req)==prod['request']['sha256'],'I5_RUNTIME_REQUEST_CHANGED');request=json.loads(req);provider=json.loads(io(['builds','describe',prod['id'],'--project=veyviz-staging','--region=asia-south1','--format=json']));require(provider['id']==prod['id'] and provider['status']=='SUCCESS' and provider['serviceAccount']==request['serviceAccount']==ACCOUNT and provider['source']['connectedRepository']['revision']==request['source']['connectedRepository']['revision']==source['revision'],'I5_RUNTIME_PROVIDER_CHANGED')
 require(request.get('substitutions',{}).get('_I5_RUN_ID')==run_id and request.get('substitutions',{}).get('_I5_SOURCE_TREE')==source['tree'],'I5_RUNTIME_REQUEST_BINDING')
 for o in (request.get('options',{}),provider.get('options',{})):
  require(o.get('env',[])==[] and o.get('secretEnv',[])==[] and o.get('automapSubstitutions',False) is False,'I5_RUNTIME_GLOBAL_ENV')
 def resolve(value):
  if type(value) is str:
   def sub(match):
    token=match.group(0)
    if token=='$$':return '$'
    key=match.group(1) or match.group(2)
    if key=='BUILD_ID':return prod['id']
    require(key in request.get('substitutions',{}),'I5_RUNTIME_SUBSTITUTION');return request['substitutions'][key]
   return re.sub(r'\$\$|\$\{(BUILD_ID|_[A-Z0-9_]+)\}|\$(BUILD_ID|_[A-Z0-9_]+)\b',sub,value)
  if type(value) is list:return [resolve(x) for x in value]
  if type(value) is dict:return {k:resolve(v) for k,v in value.items()}
  return value
 require(type(request.get('steps')) is list and request['steps'] and len(request['steps'])==len(provider.get('steps',[])),'I5_RUNTIME_PROVIDER_STEPS')
 for expected,actual in zip(request['steps'],provider['steps']):
  require(actual.get('status')=='SUCCESS' and not actual.get('exitCode') and {k:v for k,v in actual.items() if k not in {'status','timing','pullTiming','exitCode'}}==resolve(expected),'I5_RUNTIME_PROVIDER_STEP_CHANGED')
 seal=json.loads(envelope);require(seal['kind']=='canonical-cloud-runtime-sealed-originals-v1' and seal['algorithm']=='RSA-OAEP-SHA256+AES-256-GCM' and seal['publicKeySHA256']==KEY and seal['accepted'] is False and seal['buildId']==prod['id'] and seal['attempt']==run_id and seal['plaintextSHA256']==h,'I5_RUNTIME_SEAL_CHANGED')
 plain=json.loads(cap);exact(plain,{'buildId','attempt','files'},'I5_RUNTIME_PLAINTEXT_FIELDS');require(plain['buildId']==prod['id'] and plain['attempt']==run_id and type(plain['files']) is list and len(plain['files'])==9,'I5_RUNTIME_PLAINTEXT_CHANGED');inventory=seal['inventory'];require(type(inventory) is list and len(inventory)==9,'I5_RUNTIME_INVENTORY');records={row['relative']:row for row in inventory};require(set(records)==NAMES and len(records)==9,'I5_RUNTIME_INVENTORY');members={}
 for row in plain['files']:
  exact(row,{'root','relative','sha256','bytes','base64'},'I5_RUNTIME_MEMBER_FIELDS');name=row['relative'];require(name in NAMES and name not in members,'I5_RUNTIME_MEMBER_NAME');expected=dict(root=row['root'],relative=name,sha256=row['sha256'],bytes=row['bytes']);require(records[name]==expected,'I5_RUNTIME_MEMBER_INVENTORY');require(row['root']=='/run/veyviz-private/'+('capture-final-proof-' if name=='complete-capture-binding.json' else 'capture-final-')+prod['id'],'I5_RUNTIME_MEMBER_ROOT');data=base64.b64decode(row['base64'],validate=True);require(base64.b64encode(data).decode()==row['base64'] and len(data)==row['bytes'] and sha(data)==row['sha256'],'I5_RUNTIME_MEMBER_CHANGED');members[name]=data
 require(set(members)==NAMES and sha(members['workloads.before.json'])==capture['workloadsSha256'],'I5_RUNTIME_WORKLOAD_CHANGED');b=json.loads(members['complete-capture-binding.json']);exact(b,{'kind','producerBuildId','runId','source','revision','proofJobEnabled','beforeAfterHistoryIdentical','chartSha256','members'},'I5_RUNTIME_CAPTURE_FIELDS');require(b.get('kind')=='i5-current-prerequisite-final-capture-v1' and b.get('producerBuildId')==prod['id'] and b.get('runId')==run_id and b.get('source')==source and b.get('revision')==capture['revision'] and b.get('proofJobEnabled') is False and b.get('beforeAfterHistoryIdentical') is True,'I5_RUNTIME_CAPTURE_CHANGED');require(members['history.before.json']==members['history.after.json'],'I5_RUNTIME_HISTORY_CHANGED');rows=b.get('members');require(type(rows) is list and len(rows)==8 and all(type(row) is dict and set(row)=={'name','sha256','bytes'} for row in rows),'I5_RUNTIME_CAPTURE_MEMBERS');declared={row['name']:(row['sha256'],row['bytes']) for row in rows};require(len(declared)==8 and set(declared)==NAMES-{'complete-capture-binding.json'} and all(declared[name]==(sha(value),len(value)) for name,value in members.items() if name!='complete-capture-binding.json'),'I5_RUNTIME_CAPTURE_MEMBERS')
 return members['workloads.before.json']
def materialize(reference,binding,proof_root,io=run):
 native=verify(reference,binding,io);proof_root=pathlib.Path(proof_root);require(proof_root.is_dir() and not proof_root.is_symlink(),'I5_RUNTIME_PROOF_ROOT');out=proof_root/'current-native-workloads.original.json';fd=os.open(out,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
 with os.fdopen(fd,'wb') as stream:stream.write(native)
 return {'kind':'i5-runtime-capsule-materialized-v1','nativeSha256':sha(native),'runtimeAcceptance':False}
def main():
 build=os.environ['BUILD_ID'];require(re.fullmatch('[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',build),'I5_RUNTIME_BUILD');decode=lambda key:base64.b64decode(os.environ[key],validate=True);raw=decode('I5_CURRENT_PREREQUISITE_B64');require(sha(raw)==os.environ['I5_CURRENT_PREREQUISITE_SHA256'],'I5_RUNTIME_BINDING_HASH');descriptor=decode('I5_RUNTIME_CAPTURE_MEMBERS_B64');require(sha(descriptor)==os.environ['I5_RUNTIME_CAPTURE_MEMBERS_SHA256'],'I5_RUNTIME_CAPSULE_HASH');materialize(json.loads(descriptor),json.loads(raw),'/run/veyviz-private/capture-proof-'+build)
if __name__=='__main__':main()
