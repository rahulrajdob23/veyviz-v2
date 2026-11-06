"""Prepare the two native Helm charts; this entry point never installs or submits."""
import argparse,base64,copy,hashlib,json,os,re,subprocess
from pathlib import Path,PurePosixPath

TARGET={'project':'veyviz-staging','namespace':'veyviz-staging','release':'veyviz-staging','cluster':'veyviz-staging-gke-asia-south1'}
CONTEXT='gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1'
GATEWAY='sha256:aa4d3ed8660026c619a5170ac6b51541b1fbbaa812e86d491e647c14bc76a31a'
MARKER='${BUILD_ID}'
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
def main():
 parser=argparse.ArgumentParser();parser.add_argument('--input',required=True);args=parser.parse_args();build=os.environ.get('BUILD_ID','');assert re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',build),'I5_PREPARE_CLOUD_BUILD_REQUIRED'
 os.umask(0o077);root=Path('/run/veyviz-private/capture-'+build);path=Path(args.input).resolve();assert path.is_relative_to(root.resolve()),'I5_PREPARE_INPUT_SCOPE'
 raw=path.read_bytes();assert sha(raw)==os.environ.get('I5_CURRENT_PREPARATION_INPUT_SHA256'),'I5_PREPARE_INPUT_HASH'
 repository=Path(__file__).resolve().parents[3];plan=prepare(json.loads(raw),root,Path('/run/veyviz-private/i5-current-prerequisite-'+build),repository,build)
 print(json.dumps({'kind':plan['kind'],'runId':plan['runId'],'effectPerformed':False,'preparedSha256':sha(canonical(plan)+b'\n')}))
if __name__=='__main__':main()
