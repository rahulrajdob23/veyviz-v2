"""Prepare the two native Helm charts; this entry point never installs or submits."""
import argparse,base64,copy,datetime,hashlib,json,os,re,subprocess
from pathlib import Path,PurePosixPath

TARGET={'project':'veyviz-staging','namespace':'veyviz-staging','release':'veyviz-staging','cluster':'veyviz-staging-gke-asia-south1'}
CONTEXT='gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1'
GATEWAY='sha256:aa4d3ed8660026c619a5170ac6b51541b1fbbaa812e86d491e647c14bc76a31a'
MARKER='${BUILD_ID}'
PRIVATE_ROOT=Path('/run/veyviz-private')
INDEX_AUDIT_SOURCE_SHA256='7ebd762c4cbfe32c4fd67eacecbaeeb8ccc639f751ca7bfa665f260d56112bba'
CURRENT_I5_IMAGE_BINDING_SHA256='9414b2f5ca04a9d23430966e3017b99c1377753151e41f9f69d2d1c4efc0bf31'
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
def exact(value,keys,reason):
 assert isinstance(value,dict) and set(value)==set(keys),reason
def read_member(member,root):
 exact(member,['path','sha256'],'I5_PREPARE_MEMBER_FIELDS');path=Path(member['path']).resolve()
 assert path.is_relative_to(root.resolve()) and path.is_file(),'I5_PREPARE_MEMBER_SCOPE'
 raw=path.read_bytes();assert sha(raw)==member['sha256'],'I5_PREPARE_MEMBER_HASH';return raw
def write(path,raw):
 path.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
 with path.open('xb') as stream:stream.write(raw)
 path.chmod(0o600)
def reconstruct(chart,destination):
 assert chart.get('lock') is None and not chart.get('dependencies'),'I5_PREPARE_CHART_DEPENDENCIES'
 assert isinstance(chart.get('metadata'),dict) and isinstance(chart.get('values'),dict),'I5_PREPARE_CHART_SHAPE'
 write(destination/'Chart.yaml',canonical(chart['metadata'])+b'\n');write(destination/'values.yaml',canonical(chart['values'])+b'\n')
 seen={'Chart.yaml','values.yaml','values.schema.json'}
 for group in ['templates','files']:
  assert isinstance(chart.get(group),list),'I5_PREPARE_CHART_ENTRIES'
  for entry in chart[group]:
   assert set(entry)<=set(['name','data','modtime']),'I5_PREPARE_CHART_ENTRY_FIELDS'
   name=entry['name'];parts=PurePosixPath(name).parts
   assert isinstance(name,str) and parts and not name.startswith('/') and '\\' not in name and all(x not in ['.','..',''] for x in name.split('/')),'I5_PREPARE_CHART_PATH'
   assert name not in seen and (group!='templates' or name.startswith('templates/')) and not name.startswith('charts/'),'I5_PREPARE_CHART_ENTRY_SCOPE'
   seen.add(name);raw=base64.b64decode(entry['data'],validate=True);assert base64.b64encode(raw).decode()==entry['data'],'I5_PREPARE_CHART_ENCODING';write(destination/name,raw)
 if chart.get('schema') is not None:write(destination/'values.schema.json',base64.b64decode(chart['schema'],validate=True))
def yaml_documents(raw,repository):
 script="const fs=require('fs'),y=require('js-yaml');process.stdout.write(JSON.stringify(y.loadAll(fs.readFileSync(0,'utf8')).filter(Boolean)))"
 return json.loads(subprocess.check_output(['node','-e',script],cwd=repository,input=raw))
def identity(obj):
 metadata=obj.get('metadata',{});part='hooks' if metadata.get('annotations',{}).get('helm.sh/hook') else 'manifest'
 return (part,obj['apiVersion'],obj['kind'],metadata.get('namespace','veyviz-staging'),metadata['name'])

def inventory(objects,expected_part=None):
 values={}
 for obj in objects:
  key=identity(obj);assert expected_part is None or key[0]==expected_part,'I5_PREPARE_RESOURCE_CATEGORY_CHANGED'
  values.setdefault(key,[]).append(obj)
 return values
def normalize_jobs(jobs,build_id):
 result=copy.deepcopy(jobs)
 for role in ['checkpoint','index']:
  assert result[role]['metadata']['annotations']['veyviz.io/i5-producer-build']==build_id
  result[role]['metadata']['annotations']['veyviz.io/i5-producer-build']=MARKER
 pod=result['checkpoint']['spec']['template']['spec']
 for container in pod['initContainers']+pod['containers']:
  env=[x for x in container['env'] if x['name']=='I5_PRODUCER_BUILD_ID'];assert len(env)==1 and env[0]['value']==build_id
  env[0]['value']=MARKER
 return result
def prepared_template(plan,jobs,build_id,private_root=None):
 private_root=PRIVATE_ROOT if private_root is None else Path(private_root)
 exact(plan,['kind','executionState','target','source','runId','baselineRevision','baselineMembers','charts','values','expectedJobsSha256','expectedJobsTemplateSha256','archiveFormat','archiveUri','proofUri','normalEffectsRequire','effectPerformed','upgradeHookInventory','preservedTenantHook'],'I5_PREPARED_TEMPLATE_FIELDS')
 result=copy.deepcopy(plan);normalized=normalize_jobs(jobs,build_id)
 assert plan['expectedJobsSha256']==sha(canonical(jobs)+b'\n') and plan['expectedJobsTemplateSha256']==sha(canonical(normalized)),'I5_PREPARED_TEMPLATE_JOBS_CHANGED'
 for role in ['on','off']:
  assert plan['charts'][role]==str(private_root/('i5-current-prerequisite-'+build_id)/role/'veyviz-hub') and plan['values'][role]==str(private_root/('i5-current-prerequisite-'+build_id)/(role+'.values.json')),'I5_PREPARED_TEMPLATE_PATH_CHANGED'
  result['charts'][role]=str(private_root/('i5-current-prerequisite-'+MARKER)/role/'veyviz-hub');result['values'][role]=str(private_root/('i5-current-prerequisite-'+MARKER)/(role+'.values.json'))
 exact(plan['charts'],['on','off'],'I5_PREPARED_TEMPLATE_PATH_CHANGED');exact(plan['values'],['on','off'],'I5_PREPARED_TEMPLATE_PATH_CHANGED')
 assert len(result['upgradeHookInventory'])==2,'I5_PREPARED_TEMPLATE_HOOK_CHANGED'
 seen=set()
 for hook in result['upgradeHookInventory']:
  role={'mongodb-backup-restore-proof':'checkpoint','mongodb-index-migrations':'index'}.get(hook['name']);assert role and role not in seen,'I5_PREPARED_TEMPLATE_HOOK_CHANGED';seen.add(role)
  assert hook['bodySha256']==sha(canonical(jobs[role])),'I5_PREPARED_TEMPLATE_HOOK_CHANGED';hook['bodySha256']=sha(canonical(normalized[role]))
 result['expectedJobsSha256']=sha(canonical(normalized)+b'\n');return result

def comparison_configmap_data(item):
 data=copy.deepcopy(item.get('data',{}));metadata=item.get('metadata',{})
 if item.get('kind')!='ConfigMap' or metadata.get('namespace')!='veyviz-staging' or metadata.get('name')!='runtime-config-status':return data
 def unique(pairs):
  result={}
  for key,value in pairs:
   assert key not in result,'I5_RUNTIME_STATUS_INVALID'
   result[key]=value
  return result
 try:status=json.loads(data['status.json'],object_pairs_hook=unique)
 except (KeyError,TypeError,ValueError):raise AssertionError('I5_RUNTIME_STATUS_INVALID') from None
 assert isinstance(status,dict) and isinstance(status.get('targets'),dict) and set(status['targets'])=={'acl','processor','transcoder'},'I5_RUNTIME_STATUS_TARGETS_CHANGED'
 # Match the existing release comparator: only these four controller heartbeat clocks are volatile.
 for parent,key in [(status,'lastReconcileAt')]+[(status['targets'][name],'lastAppliedAt') for name in ['acl','processor','transcoder']]:
  assert isinstance(parent,dict) and isinstance(parent.get(key),str),'I5_RUNTIME_STATUS_CLOCK_INVALID'
  try:parsed=datetime.datetime.strptime(parent[key],'%Y-%m-%dT%H:%M:%S.%fZ')
  except ValueError:raise AssertionError('I5_RUNTIME_STATUS_CLOCK_INVALID') from None
  assert parsed.isoformat(timespec='milliseconds')+'Z'==parent[key],'I5_RUNTIME_STATUS_CLOCK_INVALID'
  parent[key]='CONTROLLER_CLOCK'
 data['status.json']=canonical(status).decode('utf-8');return data

def stable_runtime(value):
 assert isinstance(value,dict) and isinstance(value.get('items'),list),'I5_STABLE_INVENTORY_REQUIRED'
 result=[];seen=set()
 for item in value['items']:
  metadata=item['metadata'];key=(item['kind'],metadata.get('namespace','veyviz-staging'),metadata['name'])
  assert key not in seen and isinstance(metadata.get('uid'),str) and metadata['uid'],'I5_STABLE_IDENTITY_REQUIRED';seen.add(key)
  row={'apiVersion':item.get('apiVersion'),'kind':item['kind'],'metadata':{k:metadata[k] for k in ['name','namespace','uid','labels','annotations'] if k in metadata}}
  for field in ['spec','data','binaryData','immutable','type','secrets','imagePullSecrets','automountServiceAccountToken']:
    if field in item:row[field]=comparison_configmap_data(item) if item['kind']=='ConfigMap' and field=='data' else item[field]
  if item['kind']=='Pod':row['containerImages']={group:sorted([{'name':x['name'],'imageID':x.get('imageID')} for x in item.get('status',{}).get(group,[])],key=lambda x:x['name']) for group in ['containerStatuses','initContainerStatuses']}
  result.append((key,row))
 return [row for _,row in sorted(result)]

def prepare(value,capture_root,output,repository,build_id):
 exact(value,['kind','source','runId','baseline'],'I5_PREPARE_INPUT_FIELDS');assert value['kind']=='i5-current-prerequisite-preparation-v1'
 assert re.fullmatch(r'i5-prerequisite-[a-f0-9]{32}',value['runId']) and re.fullmatch(r'[a-f0-9-]{36}',build_id),'I5_PREPARE_IDENTITY'
 exact(value['source'],['revision','tree'],'I5_PREPARE_SOURCE_FIELDS')
 actual=lambda spec:subprocess.check_output(['git','rev-parse',spec],cwd=repository).decode().strip()
 assert value['source']=={'revision':actual('HEAD'),'tree':actual('HEAD^{tree}')},'I5_PREPARE_SOURCE_CHANGED'
 assert subprocess.check_output(['git','status','--porcelain'],cwd=repository)==b'','I5_PREPARE_SOURCE_DIRTY'
 baseline=value['baseline'];exact(baseline,['revision','release','values','manifest','hooks'],'I5_PREPARE_BASELINE_FIELDS')
 assert type(baseline['revision']) is int and baseline['revision']>=262,'I5_PREPARE_BASELINE_REVISION'
 raw={key:read_member(baseline[key],capture_root) for key in ['release','values','manifest','hooks']}
 release=json.loads(raw['release']);values=json.loads(raw['values'])
 assert release['name']=='veyviz-staging' and release['namespace']=='veyviz-staging' and release['version']==baseline['revision'] and release.get('info',{}).get('status')=='deployed','I5_PREPARE_RELEASE_IDENTITY'
 assert values['images']['api-gateway']['digest']==GATEWAY and values['mongodb']['backup']['enabled'] is True and values['mongodb']['backup']['proofJob']['enabled'] is False,'I5_PREPARE_GATEWAY_BACKUP_BASELINE'
 assert not output.exists(),'I5_PREPARE_OUTPUT_EXISTS';output.mkdir(mode=0o700,parents=True)
 on=output/'on/veyviz-hub';off=output/'off/veyviz-hub'
 reconstruct(release['chart'],on);reconstruct(release['chart'],off)
 on_values=copy.deepcopy(values);on_values['mongodb']['backup']['proofJob'].update(enabled=True,runId=value['runId'])
 write(output/'on.values.json',canonical(on_values)+b'\n');write(output/'off.values.json',raw['values'])
 kubeconfig=capture_root.parent/('bootstrap-'+build_id)/'kubeconfig'
 assert subprocess.check_output(['kubectl','--kubeconfig',str(kubeconfig),'config','current-context'],cwd=repository).decode().strip()==CONTEXT,'I5_PREPARE_CONTEXT_CHANGED'
 def render(chart,values_path):
  # Live read-only lookup preserves existing PKI; client rendering would generate new certificates.
  return yaml_documents(subprocess.check_output(['helm','template','veyviz-staging',str(chart),'--namespace','veyviz-staging','--is-upgrade','--dry-run=server','--kubeconfig',str(kubeconfig),'--kube-context',CONTEXT,'--values',str(values_path)],cwd=repository),repository)
 installed=inventory(yaml_documents(raw['manifest'],repository),'manifest')|inventory(yaml_documents(raw['hooks'],repository),'hooks');off_objects=inventory(render(off,output/'off.values.json'))
 assert canonical(list(sorted(installed)))==canonical(list(sorted(off_objects))) and all(canonical(installed[k])==canonical(off_objects[k]) for k in installed),'I5_PREPARE_BASELINE_RENDER_CHANGED'
 initial=render(on,output/'on.values.json')
 def one(kind,name):
  found=[x for x in initial if x['kind']==kind and x['metadata']['name']==name];assert len(found)==1,'I5_PREPARE_RENDERED_OWNER_REQUIRED';return found[0]
 job=one('Job','mongodb-backup-restore-proof');cron=one('CronJob','mongodb-logical-backup');index=copy.deepcopy(one('Job','mongodb-index-migrations'))
 tenant=copy.deepcopy(one('Job','tenant-client-reconcile'));tenant_original=copy.deepcopy(tenant)
 for resource,events,weight in [(job,'post-install,post-upgrade','45'),(index,'pre-install','-5'),(tenant,'post-install,post-upgrade','41')]:
  annotations=resource['metadata'].get('annotations',{})
  assert resource['metadata'].get('namespace','veyviz-staging')=='veyviz-staging' and annotations.get('helm.sh/hook')==events and annotations.get('helm.sh/hook-weight')==weight and annotations.get('helm.sh/hook-delete-policy')=='before-hook-creation','I5_PREPARE_HOOK_EVENTS_CHANGED'
 def upgrade_hooks(objects):
  return {identity(resource):resource for resource in objects if set(resource.get('metadata',{}).get('annotations',{}).get('helm.sh/hook','').split(','))&{'pre-upgrade','post-upgrade'}}
 assert set(upgrade_hooks(initial))=={identity(job),identity(tenant)},'I5_PREPARE_UPGRADE_HOOK_SCOPE_CHANGED'
 # The retained index was install-only; this run needs it before the upgrade, with its existing dependencies ready.
 index['metadata']['annotations']['helm.sh/hook']='pre-upgrade'
 # This prerequisite must not converge unrelated native clients during its upgrade.
 tenant['metadata']['annotations']['helm.sh/hook']='post-install'
 for pod in [job['spec']['template']['spec'],cron['spec']['jobTemplate']['spec']['template']['spec']]:
  assert [v for v in pod.get('volumes',[]) if isinstance(v,dict) and v.get('name')=='backup']==[{'name':'backup','emptyDir':{}}],'I5_PREPARE_BACKUP_VOLUME_NOT_EPHEMERAL'
 source={'kind':'i5-current-backup-input-v1','runId':value['runId'],'producerBuildId':build_id,'sourceRevision':value['source']['revision'],'sourceTree':value['source']['tree'],'expectedJobSha256':sha(canonical(job)),'expectedCronJobSha256':sha(canonical(cron))}
 template=on/'templates/mongodb-logical-backup.yaml';before=template.read_bytes();packet={'job':job,'cronJob':cron,'input':source,'templateBase64':base64.b64encode(before).decode(),'templateSha256':sha(before)}
 adapter=repository/'tools/deploy/i5-original17/current-prerequisite-backup.cjs'
 transformed=json.loads(subprocess.check_output(['node',str(adapter)],cwd=repository,input=canonical(packet)))
 next_template=base64.b64decode(transformed['templateBase64'],validate=True);assert sha(next_template)==transformed['templateSha256'];template.write_bytes(next_template)
 index['metadata'].setdefault('labels',{})['veyviz.io/i5-prerequisite-run']=value['runId'];index['metadata'].setdefault('annotations',{})['veyviz.io/i5-producer-build']=build_id
 index_template=on/'templates/mongodb-index-migrations.yaml';assert index_template.is_file(),'I5_PREPARE_INDEX_TEMPLATE_REQUIRED'
 index_template.write_text('{{ "'+base64.b64encode(canonical(index)).decode()+'" | b64dec }}\n',encoding='utf-8')
 tenant_template=on/'templates/tenant-client-reconcile-job.yaml';assert tenant_template.is_file(),'I5_PREPARE_TENANT_TEMPLATE_REQUIRED'
 tenant_template.write_text('{{ "'+base64.b64encode(canonical(tenant)).decode()+'" | b64dec }}\n',encoding='utf-8')
 after=inventory(render(on,output/'on.values.json'));allowed={identity(job),identity(index),identity(tenant)}
 assert set(after)==set(installed)|{identity(job)},'I5_PREPARE_RESOURCE_SET_CHANGED'
 for key in set(installed)-allowed:assert canonical(after[key])==canonical(installed[key]),'I5_PREPARE_UNRELATED_RESOURCE_CHANGED'
 assert canonical(after[identity(job)])==canonical([transformed['job']]) and canonical(after[identity(index)])==canonical([index]),'I5_PREPARE_JOB_RENDER_CHANGED'
 assert canonical(after[identity(tenant)])==canonical([tenant]),'I5_PREPARE_TENANT_HOOK_CHANGED'
 hooks=upgrade_hooks([resource for group in after.values() for resource in group]);assert set(hooks)=={identity(job),identity(index)},'I5_PREPARE_UPGRADE_HOOK_SCOPE_CHANGED'
 final_off=inventory(render(off,output/'off.values.json'))
 assert set(final_off)==set(off_objects) and all(canonical(final_off[key])==canonical(off_objects[key]) for key in off_objects),'I5_PREPARE_OFF_CHART_CHANGED'
 expected={'checkpoint':transformed['job'],'index':index};write(output/'expected-jobs.json',canonical(expected)+b'\n')
 template_hash=sha(canonical(normalize_jobs(expected,build_id)))
 # This is a concrete preparation receipt, never an effect/admission receipt.
 plan={'kind':'i5-current-prerequisite-prepared-v1','executionState':'PREPARED_NOT_ADMITTED','target':TARGET,'source':value['source'],'runId':value['runId'],'baselineRevision':baseline['revision'],'baselineMembers':{k:sha(v) for k,v in raw.items()},'charts':{'on':str(on),'off':str(off)},'values':{'on':str(output/'on.values.json'),'off':str(output/'off.values.json')},'expectedJobsSha256':sha((output/'expected-jobs.json').read_bytes()),'expectedJobsTemplateSha256':template_hash,'archiveFormat':'tar-gzip-bson-directories-v1','archiveUri':'gs://veyviz-staging-mongodb-backups/ops-backups/mongodb/'+value['runId']+'/mongodb.archive.gz','proofUri':'gs://veyviz-staging-mongodb-backups/ops-backups/mongodb/'+value['runId']+'/restore-proof.json','normalEffectsRequire':'Exact canonical request, once-only owner, fresh baseline and unchanged qualification/recovery reserves','effectPerformed':False}
 plan['upgradeHookInventory']=[{'kind':resource['kind'],'name':resource['metadata']['name'],'namespace':resource['metadata'].get('namespace','veyviz-staging'),'events':resource['metadata']['annotations']['helm.sh/hook'],'weight':resource['metadata']['annotations']['helm.sh/hook-weight'],'bodySha256':sha(canonical(resource))} for _,resource in sorted(hooks.items())]
 plan['preservedTenantHook']={'originalBodySha256':sha(canonical(tenant_original)),'preparedBodySha256':sha(canonical(tenant)),'onlyChange':'omit-post-upgrade-event','mustPreserveLiveJobAndPodUids':True}
 plan['normalEffectsRequire']+='; baseline index dependencies ready and tenant-client Job/Pod UIDs/specs preserved through ON/OFF'
 write(output/'prepared.json',canonical(plan)+b'\n');return plan
def validate_live_baseline(capture_root,prepared_root,repository,build_id,admission_path):
 """Read-only, current-slot admission; terminal provider proof is verified after this run."""
 import datetime,gzip,time
 capture_root=Path(capture_root);prepared_root=Path(prepared_root);repository=Path(repository);admission_path=Path(admission_path)
 private=PRIVATE_ROOT;control=private/('i5-control-'+build_id);proof=private/('capture-proof-'+build_id)
 assert re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',build_id),'I5_LIVE_BUILD_REQUIRED'
 assert capture_root==private/('capture-'+build_id) and prepared_root==private/('i5-current-prerequisite-'+build_id) and admission_path==control/'effect-admission.json','I5_LIVE_PATH_SCOPE'
 for path in [capture_root,prepared_root,control,proof]:
  assert path.is_dir() and not path.is_symlink(),'I5_LIVE_OWNED_DIRECTORY'
 assert (control/'owner').read_text()==build_id,'I5_LIVE_OWNER'
 def pinned(path,digest):
  assert isinstance(digest,str) and re.fullmatch('[a-f0-9]{64}',digest) and path.is_file() and not path.is_symlink(),'I5_LIVE_PIN_REQUIRED'
  raw=path.read_bytes();assert sha(raw)==digest,'I5_LIVE_INPUT_CHANGED';return raw
 admission_raw=pinned(admission_path,os.environ.get('I5_CURRENT_EFFECT_ADMISSION_SHA256'))
 admission=json.loads(admission_raw)
 owner_proof=admission.get('kind')=='i5-current-prerequisite-effect-admission-v2'
 exact(admission,['kind','source','runId','lease','baseline','prepared','imageBindingSha256','audit','priorQualifications','producerRequestUri','expectedIndexReadback']+(['ownerAuthority'] if owner_proof else []),'I5_LIVE_ADMISSION')
 assert admission['kind'] in ('i5-current-prerequisite-effect-admission-v1','i5-current-prerequisite-effect-admission-v2'),'I5_LIVE_ADMISSION_KIND'
 exact(admission['source'],['revision','tree'],'I5_LIVE_SOURCE')
 assert all(isinstance(x,str) and re.fullmatch('[a-f0-9]{40}',x) for x in admission['source'].values()),'I5_LIVE_SOURCE'
 lease=admission['lease'];exact(lease,['id','expiresAtUtc','minimumRemainingSeconds','onTimeoutSeconds','offRecoveryTimeoutSeconds','captureSealReserveSeconds'],'I5_LIVE_LEASE')
 assert re.fullmatch(r'[a-f0-9-]{36}',lease['id']),'I5_LIVE_LEASE_ID'
 assert {key:lease[key] for key in ['minimumRemainingSeconds','onTimeoutSeconds','offRecoveryTimeoutSeconds','captureSealReserveSeconds']}=={'minimumRemainingSeconds':4470,'onTimeoutSeconds':1800,'offRecoveryTimeoutSeconds':1800,'captureSealReserveSeconds':600},'I5_LIVE_RESERVE_CHANGED'
 deadline=datetime.datetime.fromisoformat(lease['expiresAtUtc'].replace('Z','+00:00'));assert deadline.tzinfo==datetime.timezone.utc,'I5_LIVE_LEASE_UTC'
 assert deadline.timestamp()-time.time()>=8670,'I5_LIVE_RECOVERY_RESERVE_REQUIRED'
 def command(args):return subprocess.check_output(args,cwd=repository,stderr=subprocess.DEVNULL,timeout=60)
 assert command(['git','rev-parse','HEAD']).decode().strip()==admission['source']['revision'] and command(['git','rev-parse','HEAD^{tree}']).decode().strip()==admission['source']['tree'] and command(['git','status','--porcelain'])==b'','I5_LIVE_SOURCE_CHANGED'
 prepared=admission['prepared'];exact(prepared,['planTemplateSha256','expectedJobsTemplateSha256'],'I5_LIVE_PREPARED')
 plan_path=prepared_root/'prepared.json';assert plan_path.is_file() and not plan_path.is_symlink(),'I5_LIVE_PLAN_REQUIRED';plan_raw=plan_path.read_bytes();plan=json.loads(plan_raw)
 assert plan['kind']=='i5-current-prerequisite-prepared-v1' and plan['executionState']=='PREPARED_NOT_ADMITTED' and plan['effectPerformed'] is False and plan['target']==TARGET and plan['source']==admission['source'] and plan['runId']==admission['runId'],'I5_LIVE_PLAN_CHANGED'
 assert plan['charts']=={role:str(prepared_root/role/'veyviz-hub') for role in ['on','off']} and plan['values']=={role:str(prepared_root/(role+'.values.json')) for role in ['on','off']},'I5_LIVE_PATH_SCOPE'
 assert re.fullmatch(r'i5-prerequisite-[a-f0-9]{32}',plan['runId']),'I5_LIVE_RUN'
 prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+plan['runId']+'/'
 assert admission['producerRequestUri']==prefix+'request.json','I5_LIVE_REQUEST_URI_CHANGED'
 index_ref=admission['expectedIndexReadback'];exact(index_ref,['uri','generation','sha256','bytes'],'I5_LIVE_EXPECTED_INDEX_REF')
 assert index_ref['uri']==prefix+'expected-indexes.json' and type(index_ref['generation']) is str and re.fullmatch('[1-9][0-9]*',index_ref['generation']) and type(index_ref['sha256']) is str and re.fullmatch('[a-f0-9]{64}',index_ref['sha256']) and type(index_ref['bytes']) is int and 0<index_ref['bytes']<=32*1024*1024,'I5_LIVE_EXPECTED_INDEX_REF_CHANGED'

 assert plan['expectedJobsTemplateSha256']==prepared['expectedJobsTemplateSha256'],'I5_LIVE_JOB_TEMPLATE_CHANGED'
 expected=json.loads(pinned(prepared_root/'expected-jobs.json',plan['expectedJobsSha256']))
 assert sha(canonical(normalize_jobs(expected,build_id)))==prepared['expectedJobsTemplateSha256'],'I5_LIVE_JOB_TEMPLATE_CHANGED'
 assert sha(canonical(prepared_template(plan,expected,build_id)))==prepared['planTemplateSha256'],'I5_LIVE_PLAN_TEMPLATE_CHANGED'
 baseline=admission['baseline'];exact(baseline,['revision','releaseSha256','valuesSha256','manifestSha256','hooksSha256','workloadsStableSha256','runtimeStableSha256'],'I5_LIVE_BASELINE')
 assert type(baseline['revision']) is int and baseline['revision']>=262 and plan['baselineRevision']==baseline['revision'],'I5_LIVE_REVISION_CHANGED'
 members={}
 for field,name in [('release','stored-release.before.private.json'),('values','values.before.json'),('manifest','manifest.before.yaml'),('hooks','hooks.before.yaml'),('workloads','workloads.before.json'),('runtime','runtime.before.private.json')]:
  if field in ['workloads','runtime']:
   path=capture_root/name;assert path.is_file() and not path.is_symlink(),'I5_LIVE_MEMBER_REQUIRED';members[field]=path.read_bytes()
   assert owner_proof or sha(canonical(stable_runtime(json.loads(members[field]))))==baseline[field+'StableSha256'],'I5_LIVE_STABLE_BASELINE_CHANGED'
  else:members[field]=pinned(capture_root/name,baseline[field+'Sha256'])
 for name in ['release','values','manifest','hooks']:assert plan['baselineMembers'][name]==sha(members[name]),'I5_LIVE_BASELINE_CHANGED'
 expected_values=json.loads(members['values']);expected_values['mongodb']['backup']['proofJob'].update(enabled=True,runId=plan['runId'])
 assert canonical(json.loads((prepared_root/'on.values.json').read_bytes()))==canonical(expected_values) and (prepared_root/'off.values.json').read_bytes()==members['values'],'I5_LIVE_VALUES_CHANGED'
 capture_path=proof/'complete-capture-binding.json';assert capture_path.is_file() and not capture_path.is_symlink(),'I5_LIVE_CAPTURE_REQUIRED';capture_raw=capture_path.read_bytes();capture=json.loads(capture_raw)
 assert capture['producerBuildId']==build_id and capture['revision']==baseline['revision'] and capture['beforeAfterHistoryIdentical'] is True and capture['captureRuntimeMutations']==0,'I5_LIVE_CAPTURE_CHANGED'
 pinned(control/'image-binding.json',admission['imageBindingSha256'])
 assert admission['imageBindingSha256']==CURRENT_I5_IMAGE_BINDING_SHA256,'I5_LIVE_IMAGE_BINDING_CHANGED'
 exact(admission['audit'],['sourceSha256'],'I5_LIVE_AUDIT')
 assert admission['audit']['sourceSha256']==INDEX_AUDIT_SOURCE_SHA256,'I5_LIVE_AUDIT_SOURCE_CHANGED'
 audit_source=repository/'tools/deploy/i5-original17/current-prerequisite-index-readback.py';pinned(audit_source,INDEX_AUDIT_SOURCE_SHA256)
 index_path=proof/'index-readonly-binding.private.json';assert not index_path.exists() and not index_path.is_symlink(),'I5_LIVE_AUDIT_ALREADY_EXISTS'
 assert os.environ.get('SOURCE_REVISION')==admission['source']['revision'],'I5_LIVE_AUDIT_SOURCE_CHANGED'
 audit_started=time.time();subprocess.check_output([__import__('sys').executable,str(audit_source)],cwd=repository,stderr=subprocess.DEVNULL,timeout=300)
 assert index_path.is_file() and not index_path.is_symlink(),'I5_LIVE_INDEX_AUDIT_REQUIRED';index_raw=index_path.read_bytes();index=json.loads(index_raw)
 observed=datetime.datetime.fromisoformat(index['observedAtUtc'].replace('Z','+00:00')).timestamp()
 assert index['buildId']==build_id and index['sourceRevision']==admission['source']['revision'] and index['writesPerformed'] is False and index['selfChecks']==5 and len(index['rows'])==7 and audit_started<=observed<=time.time(),'I5_LIVE_INDEX_AUDIT_CHANGED'
 assert all(step['action']=='skip' and not step['drop'] for row in index['rows'] for step in row['steps']),'I5_LIVE_INDEX_CHANGE_REQUIRES_REVIEW'
 expected_index_raw=pinned(control/'expected-indexes.json',index_ref['sha256']);assert len(expected_index_raw)==index_ref['bytes'],'I5_LIVE_EXPECTED_INDEX_REF_CHANGED'
 meta=json.loads(command(['gcloud','storage','objects','describe',index_ref['uri']+'#'+index_ref['generation'],'--project=veyviz-staging','--format=json']))
 assert 'gs://'+meta['bucket']+'/'+meta['name']==index_ref['uri'] and str(meta['generation'])==index_ref['generation'] and int(meta['size'])==len(expected_index_raw),'I5_LIVE_EXPECTED_INDEX_REF_CHANGED'
 import importlib.util
 helper=repository/'tools/deploy/i5-original17/current-producer-evidence.py';assert helper.is_file() and not helper.is_symlink(),'I5_LIVE_INDEX_PROJECTION_REQUIRED'
 spec=importlib.util.spec_from_file_location('current_index_projection',helper);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
 assert canonical(module.project_indexes(index))+b'\n'==expected_index_raw,'I5_LIVE_INDEX_READBACK_CHANGED'
 config=private/('bootstrap-'+build_id)/'kubeconfig'
 assert command(['kubectl','--kubeconfig',str(config),'config','current-context']).decode().strip()==CONTEXT,'I5_LIVE_CONTEXT_CHANGED'
 helm=lambda *args:command(['helm','--kubeconfig',str(config),'--kube-context',CONTEXT,'--namespace','veyviz-staging',*args])
 kube=lambda *args:command(['kubectl','--kubeconfig',str(config),'--context',CONTEXT,'--namespace','veyviz-staging','--request-timeout=45s',*args])
 history=json.loads(helm('history','veyviz-staging','--output=json'))
 assert isinstance(history,list) and history and int(history[-1]['revision'])==baseline['revision'] and history[-1]['status']=='deployed' and sum(x['status']=='deployed' for x in history)==1,'I5_LIVE_HISTORY_CHANGED'
 for field,extra in [('values',['--all','--output=json']),('manifest',[]),('hooks',[])]:
  assert sha(helm('get',field,'veyviz-staging','--revision',str(baseline['revision']),*extra))==baseline[field+'Sha256'],'I5_LIVE_BASELINE_CHANGED'
 secret=json.loads(kube('get','secret','sh.helm.release.v1.veyviz-staging.v'+str(baseline['revision']),'--output=json'))
 assert secret['metadata']['name']=='sh.helm.release.v1.veyviz-staging.v'+str(baseline['revision']) and secret['metadata']['namespace']=='veyviz-staging','I5_LIVE_RELEASE_IDENTITY'
 release_raw=gzip.decompress(base64.b64decode(base64.b64decode(secret['data']['release'],validate=True),validate=True))
 assert sha(release_raw)==baseline['releaseSha256'],'I5_LIVE_RELEASE_CHANGED'
 installed=inventory(yaml_documents(members['manifest'],repository),'manifest')|inventory(yaml_documents(members['hooks'],repository),'hooks')
 def rendered(role):
  return inventory(yaml_documents(helm('template','veyviz-staging',str(prepared_root/role/'veyviz-hub'),'--is-upgrade','--dry-run=server','--values',str(prepared_root/(role+'.values.json'))),repository))
 off=rendered('off');assert set(off)==set(installed) and all(canonical(off[k])==canonical(installed[k]) for k in installed),'I5_LIVE_OFF_CHANGED'
 original_tenants=[x for values in installed.values() for x in values if x['kind']=='Job' and x['metadata']['name']=='tenant-client-reconcile'];assert len(original_tenants)==1,'I5_LIVE_TENANT_REQUIRED'
 original_tenant=original_tenants[0];tenant=copy.deepcopy(original_tenant);assert tenant['metadata']['annotations']['helm.sh/hook']=='post-install,post-upgrade','I5_LIVE_TENANT_SOURCE_CHANGED';tenant['metadata']['annotations']['helm.sh/hook']='post-install'
 assert plan['preservedTenantHook']=={'originalBodySha256':sha(canonical(original_tenant)),'preparedBodySha256':sha(canonical(tenant)),'onlyChange':'omit-post-upgrade-event','mustPreserveLiveJobAndPodUids':True},'I5_LIVE_TENANT_CHANGED'
 on=rendered('on');allowed={identity(expected['checkpoint']),identity(expected['index']),identity(tenant)}
 assert set(on)==set(installed)|{identity(expected['checkpoint'])},'I5_LIVE_ON_CHANGED'
 assert all(canonical(on[k])==canonical(installed[k]) for k in installed if k not in allowed),'I5_LIVE_UNRELATED_RESOURCE_CHANGED'
 for resource in [expected['checkpoint'],expected['index'],tenant]:assert canonical(on[identity(resource)])==canonical([resource]),'I5_LIVE_ON_CHANGED'
 executable=[x['metadata']['name'] for values in on.values() for x in values if set(x.get('metadata',{}).get('annotations',{}).get('helm.sh/hook','').split(','))&{'pre-upgrade','post-upgrade'}]
 assert sorted(executable)==['mongodb-backup-restore-proof','mongodb-index-migrations'],'I5_LIVE_UPGRADE_HOOK_SCOPE_CHANGED'
 runtime=json.loads(members['runtime'])['items']
 def tenant_resources(items):
  assert isinstance(items,list),'I5_LIVE_TENANT_INVENTORY_REQUIRED'
  name='tenant-client-reconcile'
  suspect=lambda x:any(x.get('metadata',{}).get('labels',{}).get(key)==name for key in ['job-name','batch.kubernetes.io/job-name','app.kubernetes.io/name','app.kubernetes.io/component'])
  jobs=[x for x in items if x.get('kind')=='Job' and (x['metadata']['name']==name or suspect(x))]
  pods=[x for x in items if x.get('kind')=='Pod' and (suspect(x) or any(o.get('kind')=='Job' and o.get('name')==name for o in x['metadata'].get('ownerReferences',[])))]
  return jobs,pods
 before_jobs,before_pods=tenant_resources(runtime)
 actual_jobs=json.loads(kube('get','jobs','--output=json'))['items'];actual_pods=json.loads(kube('get','pods','--output=json'))['items'];live_jobs,live_pods=tenant_resources(actual_jobs+actual_pods)
 if not before_jobs:
  assert not before_pods and not live_jobs and not live_pods,'I5_LIVE_TENANT_ABSENCE_CHANGED'
 else:
  assert len(before_jobs)==len(live_jobs)==1 and before_jobs[0]['metadata']['name']=='tenant-client-reconcile','I5_LIVE_TENANT_JOB_REQUIRED'
  before=before_jobs[0];live=live_jobs[0]
  assert live['metadata']['uid']==before['metadata']['uid'] and canonical(live['spec'])==canonical(before['spec']),'I5_LIVE_TENANT_UID_CHANGED'
  def owned(pods):
   assert pods and all(any(o.get('kind')=='Job' and o.get('name')=='tenant-client-reconcile' and o.get('uid')==before['metadata']['uid'] for o in x['metadata'].get('ownerReferences',[])) for x in pods),'I5_LIVE_TENANT_PODS_CHANGED'
   return sorted([dict(uid=x['metadata']['uid'],spec=x['spec']) for x in pods],key=lambda x:x['uid'])
  assert canonical(owned(before_pods))==canonical(owned(live_pods)),'I5_LIVE_TENANT_PODS_CHANGED'
 if not owner_proof:
  for kind in ['Deployment','StatefulSet']:
   actual=json.loads(kube('get',kind,'--output=json'))['items'];old=[x for x in runtime if x.get('kind')==kind]
   stable=lambda x:dict(name=x['metadata']['name'],uid=x['metadata']['uid'],spec=x['spec'])
   assert canonical(sorted(map(stable,actual),key=lambda x:x['name']))==canonical(sorted(map(stable,old),key=lambda x:x['name'])),'I5_LIVE_WORKLOAD_CHANGED'
   assert all(x['status'].get('observedGeneration',0)>=x['metadata']['generation'] and x['status'].get('readyReplicas',0)>=x['spec'].get('replicas',1) for x in actual),'I5_LIVE_WORKLOAD_NOT_READY'
 prior=admission['priorQualifications'];assert isinstance(prior,list) and len(prior)>=3 and len({x['providerId'] for x in prior})==len(prior),'I5_LIVE_QUALIFICATIONS_REQUIRED'
 for entry in prior:
  exact(entry,['providerId','requestSha256','sourceRevision'],'I5_LIVE_QUALIFICATION')
  assert re.fullmatch('[a-f0-9-]{36}',entry['providerId']) and re.fullmatch('[a-f0-9]{64}',entry['requestSha256']) and re.fullmatch('[a-f0-9]{40}',entry['sourceRevision']),'I5_LIVE_QUALIFICATION_REF'
  provider=json.loads(command(['gcloud','builds','describe',entry['providerId'],'--project=veyviz-staging','--region=asia-south1','--format=json']))
  assert provider['id']==entry['providerId'] and provider['status']=='SUCCESS' and provider['source']['connectedRepository']['revision']==entry['sourceRevision'] and provider['serviceAccount']=='projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com','I5_LIVE_PRIOR_QUALIFICATION_CHANGED'
  request=json.loads(pinned(control/'prior-qualifications'/(entry['providerId']+'.request.json'),entry['requestSha256']))
  assert request['source']['connectedRepository']['revision']==entry['sourceRevision'] and request['serviceAccount']==provider['serviceAccount'],'I5_LIVE_PRIOR_REQUEST_CHANGED'
  def resolved(value):
   if isinstance(value,str):
    def replace(match):
     if match.group(0)=='$$':return '$'
     key=match.group(1) or match.group(2)
     if key=='BUILD_ID':return provider['id']
     assert key in request.get('substitutions',{}),'I5_LIVE_PRIOR_SUBSTITUTION_CHANGED'
     return request['substitutions'][key]
    return re.sub(r'\$\$|\$\{(BUILD_ID|_[A-Z0-9_]+)\}|\$(BUILD_ID|_[A-Z0-9_]+)\b',replace,value)
   if isinstance(value,list):return [resolved(x) for x in value]
   if isinstance(value,dict):return {key:resolved(x) for key,x in value.items()}
   return value
  assert len(provider.get('steps',[]))==len(request['steps']) and request['steps'],'I5_LIVE_PRIOR_STEPS_CHANGED'
  for actual,wanted in zip(provider['steps'],request['steps']):
   assert actual.get('status')=='SUCCESS' and actual.get('exitCode',0)==0,'I5_LIVE_PRIOR_STEPS_CHANGED'
   clean={key:value for key,value in actual.items() if key not in ['status','timing','pullTiming','exitCode']}
   assert canonical(clean)==canonical(resolved(wanted)),'I5_LIVE_PRIOR_STEPS_CHANGED'
 assert json.loads(helm('history','veyviz-staging','--output=json'))==history,'I5_LIVE_HISTORY_CHANGED'
 assert deadline.timestamp()-time.time()>=8670,'I5_LIVE_RECOVERY_RESERVE_REQUIRED'
 runtime={'kind':'i5-current-prerequisite-runtime-preflight-v1','producerBuildId':build_id,'source':admission['source'],'runId':admission['runId'],'admissionSha256':sha(admission_raw),'planSha256':sha(plan_raw),'captureBindingSha256':sha(capture_raw),'indexBindingSha256':sha(index_raw),'memberHashes':{k:sha(v) for k,v in members.items()},'staticBaselineSha256':sha(canonical(baseline))}
 write(proof/'current-runtime-preflight.private.json',canonical(runtime)+b'\n')
 return {'baselineRevision':baseline['revision'],'baselineHash':sha(canonical(baseline)),'preparedHash':sha(plan_raw),'auditBindingSha256':sha(index_raw),'deadlineEpoch':deadline.timestamp()}


def main():
 parser=argparse.ArgumentParser();parser.add_argument('--input',required=True);args=parser.parse_args();build=os.environ.get('BUILD_ID','');assert re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',build),'I5_PREPARE_CLOUD_BUILD_REQUIRED'
 os.umask(0o077);root=Path('/run/veyviz-private/capture-'+build);path=Path(args.input).resolve();assert path.is_relative_to(root.resolve()),'I5_PREPARE_INPUT_SCOPE'
 raw=path.read_bytes();assert sha(raw)==os.environ.get('I5_CURRENT_PREPARATION_INPUT_SHA256'),'I5_PREPARE_INPUT_HASH'
 repository=Path(__file__).resolve().parents[3];plan=prepare(json.loads(raw),root,Path('/run/veyviz-private/i5-current-prerequisite-'+build),repository,build)
 print(json.dumps({'kind':plan['kind'],'runId':plan['runId'],'effectPerformed':False,'preparedSha256':sha(canonical(plan)+b'\n')}))
if __name__=='__main__':main()
