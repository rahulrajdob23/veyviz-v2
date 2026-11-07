"""Join current producer evidence before OFF; never issue a terminal binding."""

import datetime,hashlib,importlib.util,json,os,re,subprocess

from pathlib import Path

PRIVATE=Path('/run/veyviz-private')

CONTEXT='gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1'

ACCOUNT='projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com'

SCRIPT_SHA='db2c1165bf77f659b71b01089b26e8a496fb9c3c1c458f26c1d00d7df3976d4e'

NODE='/workspace/artifacts/i5-real-helm/node'

def require(ok,reason):

 if not ok:raise ValueError(reason)

def sha(raw):return hashlib.sha256(raw).hexdigest()

def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()

def command(args,input=None):

 result=subprocess.run(args,input=input,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=90)

 if result.returncode:

  build=os.environ.get('BUILD_ID','');control=PRIVATE/('i5-control-'+build)

  if re.fullmatch('[a-f0-9-]{36}',build) and control.is_dir() and not control.is_symlink() and read(control/'owner').decode()==build:

   path=control/('collector-command-'+sha(canonical(args))+'.private.log')

   if not path.exists():keep(path,result.stderr[:1024*1024])

  raise ValueError('I5_COLLECT_COMMAND_FAILED')

 return result.stdout

def stamp(value):

 require(type(value) is str,'I5_COLLECT_TIME_REQUIRED')

 parts=re.fullmatch(r'([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})(?:\.([0-9]{1,9}))?(Z|[+-][0-9]{2}:?[0-9]{2})',value)

 require(parts is not None,'I5_COLLECT_TIME_REQUIRED')

 offset=parts[3].replace(':','')

 require(offset!='-0000' and (offset=='Z' or int(offset[1:3])<24 and int(offset[3:])<60),'I5_COLLECT_TIME_REQUIRED')

 zone='+00:00' if offset=='Z' else offset[:3]+':'+offset[3:]

 try:

  whole=datetime.datetime.fromisoformat(parts[1]+zone)

  delta=whole.astimezone(datetime.timezone.utc)-datetime.datetime(1970,1,1,tzinfo=datetime.timezone.utc)

 except (ValueError,OverflowError):raise ValueError('I5_COLLECT_TIME_REQUIRED') from None

 return (delta.days*86400+delta.seconds)*1000000000+int((parts[2] or '').ljust(9,'0'))

def read(path):

 require(path.is_file() and not path.is_symlink(),'I5_COLLECT_FILE_REQUIRED');return path.read_bytes()

def keep(path,raw):

 require(not path.exists() and not path.is_symlink(),'I5_COLLECT_DUPLICATE_REFUSED')

 with path.open('xb') as stream:stream.write(raw)

 os.chmod(path,0o600)

def project_indexes(value):

 require(value.get('kind')=='i5-index-readonly-result-v1' and value.get('writesPerformed') is False and value.get('selfChecks')==5 and value.get('scriptSha256')==SCRIPT_SHA and len(value.get('rows',[]))==7,'I5_COLLECT_INDEX_AUDIT_REQUIRED')

 rows=[]

 for row in value['rows']:

  require(set(row)=={'authority','database','migration','collection','indexes','steps'} and type(row['indexes']) is list and bool(row['indexes']) and bool(row['steps']) and all(x['action']=='skip' and not x['drop'] for x in row['steps']),'I5_COLLECT_INDEX_CHANGE_REFUSED')

  indexes=sorted(row['indexes'],key=lambda x:x['name']);require(len({x['name'] for x in indexes})==len(indexes),'I5_COLLECT_INDEX_DUPLICATE')

  rows.append({**{k:row[k] for k in ['authority','database','migration','collection']},'indexes':indexes})

 require(len({(x['authority'],x['database'],x['migration'],x['collection']) for x in rows})==7,'I5_COLLECT_INDEX_SCOPE_CHANGED')

 # The original live planner proves compound-key order before its canonical JSON retention.

 return {'kind':'i5-current-index-readback-v1','scriptSha256':SCRIPT_SHA,'indexes':sorted(rows,key=lambda x:(x['authority'],x['database'],x['migration'],x['collection']))}

def gcloud(*args):return command(['gcloud',*args,'--project=veyviz-staging'])

def metadata(uri,generation=None):

 require(type(uri) is str and uri.startswith('gs://') and not any(x in uri for x in ['#','?','..']),'I5_COLLECT_OBJECT_SCOPE')

 value=json.loads(gcloud('storage','objects','describe',uri+('#'+generation if generation else ''),'--format=json'))

 require('gs://'+value['bucket']+'/'+value['name']==uri and re.fullmatch('[1-9][0-9]*',str(value['generation'])) and (generation is None or str(value['generation'])==generation),'I5_COLLECT_GENERATION_CHANGED');return value

def fetch(uri,generation=None,expected_sha=None,expected_bytes=None):

 meta=metadata(uri,generation);ref={'uri':uri,'generation':str(meta['generation'])};raw=gcloud('storage','cat',uri+'#'+ref['generation'])

 require(len(raw)==int(meta['size']) and (expected_bytes is None or len(raw)==expected_bytes) and (expected_sha is None or sha(raw)==expected_sha),'I5_COLLECT_OBJECT_CHANGED');return {**ref,'sha256':sha(raw)},raw,meta

def current_request(repository,build_id,admission,admission_raw):

 provider=json.loads(gcloud('builds','describe',build_id,'--region=asia-south1','--format=json'))

 require(provider['id']==build_id and provider['status']=='WORKING' and provider['serviceAccount']==ACCOUNT,'I5_COLLECT_WORKING_PROVIDER_REQUIRED')

 prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+admission['runId']+'/'

 require(admission['producerRequestUri']==prefix+'request.json','I5_COLLECT_OBJECT_SCOPE')

 request_ref,request_raw,request_meta=fetch(admission['producerRequestUri']);request=json.loads(request_raw)

 require(stamp(request_meta['creation_time'])<=stamp(provider['createTime']),'I5_COLLECT_REQUEST_NOT_PREPOST')

 require(request['substitutions']['_I5_EFFECT_ADMISSION_SHA256']==sha(admission_raw) and provider['substitutions']['_I5_EFFECT_ADMISSION_SHA256']==sha(admission_raw),'I5_COLLECT_REQUEST_ADMISSION_CHANGED')

 require(request['substitutions']['_I5_EXPECTED_JOBS_TEMPLATE_SHA256']==admission['prepared']['expectedJobsTemplateSha256'],'I5_COLLECT_REQUEST_JOBS_CHANGED')

 for key in ['timeout','secrets','availableSecrets','source']:require(request.get(key)==provider.get(key),'I5_COLLECT_PROVIDER_CARRIER_CHANGED')

 require(all(provider.get('options',{}).get(k)==v for k,v in request.get('options',{}).items()),'I5_COLLECT_PROVIDER_OPTIONS_CHANGED')

 require(command(['git','-C',str(repository),'rev-parse','HEAD']).decode().strip()==admission['source']['revision'] and command(['git','-C',str(repository),'rev-parse','HEAD^{tree}']).decode().strip()==admission['source']['tree'],'I5_COLLECT_SOURCE_CHANGED')

 return provider,request_ref,request_raw

def node_verify(name,payload,repository,revision):

 require(name in ['verifyInflightRequest','verifyInflightEvidence'],'I5_COLLECT_VERIFIER_REQUIRED');verifier=repository/'tools/deploy/i5-original17/i5-current-prerequisite-verifier.cjs'

 require(read(verifier)==command(['git','-C',str(repository),'show',revision+':tools/deploy/i5-original17/i5-current-prerequisite-verifier.cjs']),'I5_COLLECT_VERIFIER_SOURCE_CHANGED')

 code="const fs=require('node:fs'),v=require(process.argv[1]),x=JSON.parse(fs.readFileSync(0,'utf8'));for(const k of ['requestBytes','proofBytes','expectedJobsBytes','expectedIndexBytes','indexReadbackBytes'])if(k in x)x[k]=Buffer.from(x[k]);process.stdout.write(JSON.stringify(v[process.argv[2]](x)));"

 return json.loads(command([NODE,'-e',code,str(verifier),name],input=canonical(payload)))

def prepared_state(repository,build_id,admission):

 root=PRIVATE/('i5-current-prerequisite-'+build_id);raw=read(root/'prepared.json');plan=json.loads(raw);jobs_raw=read(root/'expected-jobs.json')

 producer=repository/'tools/deploy/i5-original17/current-prerequisite-producer.py'

 require(read(producer)==command(['git','-C',str(repository),'show',admission['source']['revision']+':tools/deploy/i5-original17/current-prerequisite-producer.py']),'I5_COLLECT_PREPARER_SOURCE_CHANGED')

 spec=importlib.util.spec_from_file_location('current_preparer',producer);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)

 template=module.prepared_template(plan,json.loads(jobs_raw),build_id,PRIVATE)

 require(sha(module.canonical(template))==admission['prepared']['planTemplateSha256'] and template['expectedJobsTemplateSha256']==admission['prepared']['expectedJobsTemplateSha256'],'I5_COLLECT_PLAN_TEMPLATE_CHANGED')

 runtime=json.loads(read(PRIVATE/('capture-proof-'+build_id)/'current-runtime-preflight.private.json'))

 require(runtime.get('kind')=='i5-current-prerequisite-runtime-preflight-v1' and runtime.get('producerBuildId')==build_id and runtime.get('source')==admission['source'] and runtime.get('runId')==admission['runId'] and runtime.get('admissionSha256')==os.environ.get('I5_CURRENT_EFFECT_ADMISSION_SHA256') and runtime.get('planSha256')==sha(raw),'I5_COLLECT_PREFLIGHT_CHANGED')

 return plan,raw,jobs_raw

def verify_current_request(repository,build_id,admission_path):

 repository=Path(repository);admission_path=Path(admission_path);control=PRIVATE/('i5-control-'+build_id)

 require(re.fullmatch('[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',build_id) and admission_path==control/'effect-admission.json' and control.is_dir() and not control.is_symlink() and read(control/'owner').decode()==build_id,'I5_COLLECT_OWNER')

 raw=read(admission_path);require(sha(raw)==os.environ.get('I5_CURRENT_EFFECT_ADMISSION_SHA256'),'I5_COLLECT_ADMISSION_CHANGED');admission=json.loads(raw)

 require(admission['kind'] in ('i5-current-prerequisite-effect-admission-v1','i5-current-prerequisite-effect-admission-v2') and re.fullmatch('i5-prerequisite-[a-f0-9]{32}',admission['runId']),'I5_COLLECT_ADMISSION_KIND')

 prepared_state(repository,build_id,admission)

 provider,ref,request=current_request(repository,build_id,admission,raw)

 descriptor={'source':admission['source'],'runId':admission['runId'],'producer':{'id':build_id,'request':ref},'expectedIndexReadback':admission['expectedIndexReadback']}

 value=node_verify('verifyInflightRequest',{'descriptor':descriptor,'requestBytes':request.decode(),'provider':provider,'buildId':build_id},repository,admission['source']['revision'])

 require(value.get('kind')=='i5-current-prerequisite-inflight-request-v1' and value.get('runtimeAcceptance') is False and value.get('producerId')==build_id and value.get('runId')==admission['runId'] and value.get('requestSha256')==ref['sha256'],'I5_COLLECT_REQUEST_VERIFICATION_REQUIRED')

 proof={**value,'request':ref,'admissionSha256':sha(raw)};keep(control/'producer-request.pre.original.json',request);keep(control/'producer-provider.pre.private.json',canonical(provider));keep(control/'current-request-proof.private.json',canonical(proof));return {key:value[key] for key in ['kind','runId','producerId','runtimeAcceptance']}

def collect_current_run(capture_root,prepared_root,repository,build_id,admission_path):

 require(type(build_id) is str and re.fullmatch('[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',build_id),'I5_COLLECT_BUILD_REQUIRED')

 capture_root=Path(capture_root);prepared_root=Path(prepared_root);repository=Path(repository);admission_path=Path(admission_path)

 control=PRIVATE/('i5-control-'+build_id);proof=PRIVATE/('capture-proof-'+build_id)

 require(capture_root==PRIVATE/('capture-'+build_id) and prepared_root==PRIVATE/('i5-current-prerequisite-'+build_id) and admission_path==control/'effect-admission.json','I5_COLLECT_PATH_SCOPE')

 require(all(p.is_dir() and not p.is_symlink() for p in [capture_root,prepared_root,control,proof]) and read(control/'owner').decode()==build_id,'I5_COLLECT_OWNER')

 admission_raw=read(admission_path);require(sha(admission_raw)==os.environ.get('I5_CURRENT_EFFECT_ADMISSION_SHA256'),'I5_COLLECT_ADMISSION_CHANGED');admission=json.loads(admission_raw)

 require(admission['kind'] in ('i5-current-prerequisite-effect-admission-v1','i5-current-prerequisite-effect-admission-v2'),'I5_COLLECT_ADMISSION_KIND')

 plan,plan_raw,expected_jobs_raw=prepared_state(repository,build_id,admission)

 require(plan['source']==admission['source'] and plan['runId']==admission['runId'] and re.fullmatch('i5-prerequisite-[a-f0-9]{32}',plan['runId']),'I5_COLLECT_SOURCE_CHANGED')

 require(command(['git','-C',str(repository),'rev-parse','HEAD']).decode().strip()==admission['source']['revision'] and command(['git','-C',str(repository),'rev-parse','HEAD^{tree}']).decode().strip()==admission['source']['tree'],'I5_COLLECT_SOURCE_CHANGED')

 prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+plan['runId']+'/'

 require(admission['producerRequestUri']==prefix+'request.json' and plan['archiveUri']=='gs://veyviz-staging-mongodb-backups/ops-backups/mongodb/'+plan['runId']+'/mongodb.archive.gz' and plan['proofUri']=='gs://veyviz-staging-mongodb-backups/ops-backups/mongodb/'+plan['runId']+'/restore-proof.json','I5_COLLECT_OBJECT_SCOPE')

 provider,request_ref,request_raw=current_request(repository,build_id,admission,admission_raw)

 pre=json.loads(read(control/'current-request-proof.private.json'))

 require(pre.get('request')==request_ref and pre.get('admissionSha256')==sha(admission_raw) and pre.get('runtimeAcceptance') is False and pre.get('producerId')==build_id,'I5_COLLECT_PRE_REQUEST_CHANGED')

 require(sha(expected_jobs_raw)==plan['expectedJobsSha256'],'I5_COLLECT_EXPECTED_JOBS_CHANGED')

 expected_index=admission['expectedIndexReadback'];require(set(expected_index)=={'uri','generation','sha256','bytes'} and expected_index['uri']==prefix+'expected-indexes.json','I5_COLLECT_INDEX_REF_CHANGED')

 expected_ref,expected_raw,_=fetch(expected_index['uri'],expected_index['generation'],expected_index['sha256'],expected_index['bytes'])

 config=PRIVATE/('bootstrap-'+build_id)/'kubeconfig';kube=['kubectl','--kubeconfig',str(config),'--context',CONTEXT,'--namespace','veyviz-staging','--request-timeout=45s']

 require(command(['kubectl','--kubeconfig',str(config),'config','current-context']).decode().strip()==CONTEXT,'I5_COLLECT_CONTEXT_CHANGED')

 workloads={'items':[]}

 for kind in ['jobs','pods']:

  rows=json.loads(command([*kube,'get',kind,'--output=json']));require(type(rows.get('items')) is list,'I5_COLLECT_WORKLOAD_INVENTORY_REQUIRED');workloads['items'].extend(rows['items'])

 bindings={}

 for role,name in [('checkpoint','mongodb-backup-restore-proof'),('index','mongodb-index-migrations')]:

  matches=[x for x in workloads['items'] if x.get('kind')=='Job' and x.get('metadata',{}).get('name')==name];require(len(matches)==1,'I5_COLLECT_JOB_COUNT');job=matches[0]

  require(job['metadata'].get('labels',{}).get('veyviz.io/i5-prerequisite-run')==plan['runId'] and job['metadata'].get('annotations',{}).get('veyviz.io/i5-producer-build')==build_id and job.get('status',{}).get('succeeded',0)>0 and not job['status'].get('active') and any(x.get('type')=='Complete' and x.get('status')=='True' for x in job['status'].get('conditions',[])),'I5_COLLECT_JOB_NOT_CURRENT_COMPLETE')

  pods=[x for x in workloads['items'] if x.get('kind')=='Pod' and any(o.get('kind')=='Job' and o.get('uid')==job['metadata']['uid'] for o in x.get('metadata',{}).get('ownerReferences',[]))]

  bindings[role]={'uid':job['metadata']['uid'],'specSha256':sha(canonical(job['spec'])),'pods':sorted([{'uid':p['metadata']['uid'],'specSha256':sha(canonical(p['spec']))} for p in pods],key=lambda x:x['uid'])}

 index_job=next(x for x in workloads['items'] if x.get('kind')=='Job' and x['metadata']['name']=='mongodb-index-migrations')

 post_raw=read(proof/'index-readonly-binding.post.private.json');post=json.loads(post_raw)

 require(post['buildId']==build_id and post['sourceRevision']==admission['source']['revision'] and stamp(post['observedAtUtc'])>=stamp(index_job['status']['completionTime']),'I5_COLLECT_POST_INDEX_NOT_CURRENT')

 index_bytes=canonical(project_indexes(post))+b'\n';require(index_bytes==expected_raw,'I5_COLLECT_INDEX_READBACK_CHANGED')

 proof_ref,proof_bytes,proof_meta=fetch(plan['proofUri']);backup=json.loads(proof_bytes);archive_meta=metadata(plan['archiveUri'],str(backup['sourceArchiveGeneration']))

 archive={'uri':plan['archiveUri'],'generation':str(archive_meta['generation']),'sha256':backup['archiveSha256'],'size':int(archive_meta['size']),'md5':archive_meta['md5_hash'],'crc32c':archive_meta['crc32c_hash'],'archiveFormat':'tar-gzip-bson-directories-v1'}

 descriptor={'kind':'i5-current-prerequisite-inflight-descriptor-v1','source':admission['source'],'runId':plan['runId'],'producer':{'id':build_id,'request':request_ref},'archive':archive,'proof':proof_ref,'expectedJobs':{'sha256':sha(expected_jobs_raw)},'expectedIndexReadback':expected_ref,'indexReadback':{'sha256':sha(index_bytes)},'jobs':bindings}

 payload={'descriptor':descriptor,'requestBytes':request_raw.decode(),'provider':provider,'archiveMetadata':archive_meta,'proofBytes':proof_bytes.decode(),'proofMetadata':proof_meta,'workloads':workloads,'expectedJobsBytes':expected_jobs_raw.decode(),'expectedIndexBytes':expected_raw.decode(),'indexReadbackBytes':index_bytes.decode(),'buildId':build_id}

 result=node_verify('verifyInflightEvidence',payload,repository,admission['source']['revision'])

 require(result.get('kind')=='i5-current-prerequisite-inflight-evidence-v1' and result.get('runtimeAcceptance') is False and result.get('producerId')==build_id and result.get('runId')==plan['runId'] and result.get('jobs')==bindings,'I5_COLLECT_INFLIGHT_VERIFICATION_REQUIRED')

 # Retain real immutable references only after the actual shared verifier succeeds.

 def publish(name,raw):

  path=proof/name;keep(path,raw);uri=prefix+name;gcloud('storage','cp',str(path),uri,'--if-generation-match=0','--quiet');ref,actual,_=fetch(uri);require(actual==raw,'I5_COLLECT_PUBLISHED_BYTES_CHANGED');return ref

 descriptor['expectedJobs']=publish('expected-jobs.json',expected_jobs_raw);descriptor['indexReadback']=publish('index-readback.json',index_bytes)

 keep(proof/'current-producer-request.original.json',request_raw);keep(proof/'current-provider.inflight.private.json',canonical(provider));keep(proof/'current-producer-workloads.private.json',canonical(workloads));keep(proof/'current-inflight-descriptor.private.json',canonical(descriptor));keep(proof/'current-inflight-evidence.private.json',canonical(result))

 return {'descriptor':descriptor,'inflightEvidence':result}

