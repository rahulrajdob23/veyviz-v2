"""Cloud-only source tests. Git, Helm, YAML and adapter are explicitly synthetic boundaries."""
import base64,copy,hashlib,importlib.util,json,re,tempfile,unittest
from pathlib import Path
from unittest.mock import patch

P=Path(__file__).with_name('current-prerequisite-producer.py')
spec=importlib.util.spec_from_file_location('i5_current_producer',P);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
REV='1'*40;TREE='2'*40;BUILD='12345678-1234-4234-8234-123456789abc';RUN='i5-prerequisite-'+'a'*32

def obj(kind,name):return {'apiVersion':'batch/v1','kind':kind,'metadata':{'name':name,'namespace':'veyviz-staging'}}
def fixture(root):
 values={'images':{'api-gateway':{'digest':m.GATEWAY}},'mongodb':{'backup':{'enabled':True,'proofJob':{'enabled':False}}}}
 chart={'lock':None,'dependencies':[],'metadata':{'name':'veyviz-hub','version':'0.1.0'},'values':{},'templates':[{'name':'templates/mongodb-logical-backup.yaml','data':base64.b64encode(b'native').decode()},{'name':'templates/mongodb-index-migrations.yaml','data':base64.b64encode(b'index').decode()},{'name':'templates/tenant-client-reconcile-job.yaml','data':base64.b64encode(b'tenant').decode()}],'files':[],'schema':None}
 release={'name':'veyviz-staging','namespace':'veyviz-staging','version':265,'info':{'status':'deployed'},'chart':chart}
 cron=obj('CronJob','mongodb-logical-backup');cron['spec']={'jobTemplate':{'spec':{'template':{'spec':{'volumes':[{'name':'backup','emptyDir':{}}]}}}}};index=obj('Job','mongodb-index-migrations');index['metadata']['annotations']={'helm.sh/hook':'pre-install','helm.sh/hook-weight':'-5','helm.sh/hook-delete-policy':'before-hook-creation'};unrelated=obj('ConfigMap','unrelated')
 tenant=obj('Job','tenant-client-reconcile');tenant['metadata']['annotations']={'helm.sh/hook':'post-install,post-upgrade','helm.sh/hook-weight':'41','helm.sh/hook-delete-policy':'before-hook-creation'};tenant['spec']={'template':{'spec':{'containers':[{'name':'iam','image':'iam@sha256:'+'f'*64}]}}}
 service1=obj('Service','runtime-config-controller');service1['spec']={'ports':[{'port':80}]};service2=copy.deepcopy(service1);service2['spec']['ports'][0]['port']=443
 installed=[cron,index,unrelated,service1,service2,tenant]
 docs={'release':json.dumps(release).encode(),'values':json.dumps(values).encode(),'manifest':json.dumps([cron,unrelated,service1,service2]).encode(),'hooks':json.dumps([index,tenant]).encode()}
 baseline={'revision':265}
 for key,raw in docs.items():
  p=root/(key+'.json');p.write_bytes(raw);baseline[key]={'path':str(p),'sha256':hashlib.sha256(raw).hexdigest()}
 return {'kind':'i5-current-prerequisite-preparation-v1','source':{'revision':REV,'tree':TREE},'runId':RUN,'baseline':baseline},installed

def run(value,root,installed,*,dirty=False,foreign_tree=False,render_changed=False,adapter_changed=False,pvc=False,group_fault=None,wrong_context=False,hook_fault=None):
 state={}
 def command(args,**kw):
  if args[0]=='git':
   if args[1]=='status':return b'dirty' if dirty else b''
   return ((REV if args[2]=='HEAD' else ('f'*40 if foreign_tree else TREE))+'\n').encode()
  if args[0]=='kubectl':
   assert args==['kubectl','--kubeconfig',str(root.parent/('bootstrap-'+BUILD)/'kubeconfig'),'config','current-context']
   return (('foreign-context' if wrong_context else m.CONTEXT)+'\n').encode()
  if args[0]=='helm':
   assert '--dry-run=server' in args and '--is-upgrade' in args
   assert args[args.index('--kube-context')+1]==m.CONTEXT
   assert args[args.index('--kubeconfig')+1]==str(root.parent/('bootstrap-'+BUILD)/'kubeconfig')
   chart=Path(args[3]);on='/on/' in chart.as_posix()
   if not on:return b'off'
   if 'checkpoint' not in state:return b'on'
   return b'after'
  if args[0]=='node':
   packet=json.loads(kw['input']);job=copy.deepcopy(packet['job']);job['metadata'].setdefault('labels',{})['veyviz.io/i5-prerequisite-run']=RUN;job['metadata'].setdefault('annotations',{})['veyviz.io/i5-producer-build']=BUILD
   job['spec']={'template':{'spec':{'initContainers':[{'env':[{'name':'I5_PRODUCER_BUILD_ID','value':BUILD}]} for _ in range(4)],'containers':[{'env':[{'name':'I5_PRODUCER_BUILD_ID','value':BUILD}]}]}}}
   state['checkpoint']=job;raw=b'patched-template';return json.dumps({'job':job,'templateBase64':base64.b64encode(raw).decode(),'templateSha256':('0'*64 if adapter_changed else hashlib.sha256(raw).hexdigest())}).encode()
  raise AssertionError('unexpected subprocess')
 def documents(raw,repo):
  if raw==b'off':
   result=copy.deepcopy(installed)
   if render_changed:result[-1]['metadata']['name']='different'
   if hook_fault=='off-tenant-event' and 'checkpoint' in state:result[-1]['metadata']['annotations']['helm.sh/hook']='post-install'
   return result
  if raw==b'on':
   result=copy.deepcopy(installed);job=obj('Job','mongodb-backup-restore-proof');job['metadata']['annotations']={'helm.sh/hook':'post-install,post-upgrade','helm.sh/hook-weight':'45','helm.sh/hook-delete-policy':'before-hook-creation'};vol={'name':'backup','emptyDir':{}} if not pvc else {'name':'backup','persistentVolumeClaim':{'claimName':'other'}}
   if hook_fault=='index-event':result[1]['metadata']['annotations']['helm.sh/hook']='post-upgrade'
   if hook_fault=='extra-upgrade':result[2]['metadata']['annotations']={'helm.sh/hook':'post-upgrade'}
   result[0]['spec']['jobTemplate']['spec']['template']['spec']['volumes']=[copy.deepcopy(vol)];job['spec']={'template':{'spec':{'volumes':[copy.deepcopy(vol)]}}};return result+[job,copy.deepcopy(job)] if group_fault=='duplicate-job' else result+[job]
  if raw==b'after':
   result=copy.deepcopy(installed);index=result[1];index['metadata'].setdefault('labels',{})['veyviz.io/i5-prerequisite-run']=RUN;index['metadata'].setdefault('annotations',{})['veyviz.io/i5-producer-build']=BUILD;index['metadata']['annotations']['helm.sh/hook']='pre-upgrade'
   result[-1]['metadata']['annotations']['helm.sh/hook']='post-install'
   if hook_fault=='tenant-event':result[-1]['metadata']['annotations']['helm.sh/hook']='post-install,post-upgrade'
   if hook_fault=='tenant-weight':result[-1]['metadata']['annotations']['helm.sh/hook-weight']='42'
   if hook_fault=='tenant-input':result[-1]['spec']['template']['spec']['containers'][0]['image']='different@sha256:'+'0'*64
   if group_fault=='drop':result.pop(4)
   if group_fault=='change':result[4]['spec']['ports'][0]['port']=8443
   if group_fault=='reverse':result[3],result[4]=result[4],result[3]
   return result+[state['checkpoint']]
  if not raw.strip():return []
  return json.loads(raw.split(b'\n---\n')[0])
 with patch.object(m.subprocess,'check_output',side_effect=command),patch.object(m,'yaml_documents',side_effect=documents):
  return m.prepare(value,root,root/'out',root,BUILD)

class CurrentPrerequisiteProducerTests(unittest.TestCase):
 def valid(self):
  tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup);root=Path(tmp.name);value,installed=fixture(root);plan=run(value,root,installed);self.assertEqual(plan['executionState'],'PREPARED_NOT_ADMITTED');return root,value,installed,plan
 def test_valid_fresh_baseline_emits_no_effect_plan_and_binds_jobs(self):
  root,value,installed,plan=self.valid();self.assertEqual(plan['baselineRevision'],265);self.assertFalse(plan['effectPerformed']);self.assertEqual(plan['runId'],RUN);self.assertEqual(plan['source'],value['source']);self.assertEqual(plan['expectedJobsSha256'],m.sha((root/'out/expected-jobs.json').read_bytes()));self.assertTrue((root/'out/on/veyviz-hub/templates/mongodb-logical-backup.yaml').is_file())
 def test_rejects_foreign_source_dirty_checkout_and_changed_render(self):
  for mutation,opts,reason in [(lambda x:x['source'].__setitem__('revision','3'*40),{},'I5_PREPARE_SOURCE_CHANGED'),(lambda x:None,{'foreign_tree':True},'I5_PREPARE_SOURCE_CHANGED'),(lambda x:None,{'dirty':True},'I5_PREPARE_SOURCE_DIRTY'),(lambda x:None,{'wrong_context':True},'I5_PREPARE_CONTEXT_CHANGED'),(lambda x:None,{'render_changed':True},'I5_PREPARE_BASELINE_RENDER_CHANGED'),(lambda x:None,{'adapter_changed':True},None)]:
   with self.subTest(reason=reason):
    root,value,installed,_=self.valid();root2=root/'second';root2.mkdir();v2,i2=fixture(root2);mutation(v2)
    with self.assertRaises(AssertionError) as error:run(v2,root2,i2,**opts)
    if reason:self.assertIn(reason,str(error.exception))
 def test_rejects_tampered_member_scope_revision_and_unknown_fields(self):
  for mode in ['hash','scope','revision','extra','run','pending']:
   with self.subTest(mode=mode):
    root,value,installed,_=self.valid();root2=root/'second';root2.mkdir();v,i=fixture(root2)
    if mode=='hash':v['baseline']['values']['sha256']='0'*64
    if mode=='scope':v['baseline']['values']['path']=str(root/'values.json')
    if mode=='revision':v['baseline']['revision']=261
    if mode=='extra':v['extra']=True
    if mode=='run':v['runId']='old-run'
    if mode=='pending':
     path=Path(v['baseline']['release']['path']);release=json.loads(path.read_bytes());release['info']['status']='pending-upgrade';raw=json.dumps(release).encode();path.write_bytes(raw);v['baseline']['release']['sha256']=hashlib.sha256(raw).hexdigest()
    with self.assertRaises(AssertionError):run(v,root2,i)
  with self.subTest(mode='matching-pvc'):
   root,value,installed,_=self.valid();other=root/'second';other.mkdir();bad,items=fixture(other)
   with self.assertRaisesRegex(AssertionError,'I5_PREPARE_BACKUP_VOLUME_NOT_EPHEMERAL'):run(bad,other,items,pvc=True)
  for mode in ['drop','change','reverse','duplicate-job','wrong-part']:
   with self.subTest(mode=mode):
    root,value,installed,_=self.valid();other=root/'group-fault';other.mkdir();bad,items=fixture(other)
    if mode=='wrong-part':
     path=Path(bad['baseline']['manifest']['path']);docs=json.loads(path.read_bytes());docs[3]['metadata']['annotations']={'helm.sh/hook':'pre-install'};raw=json.dumps(docs).encode();path.write_bytes(raw);bad['baseline']['manifest']['sha256']=hashlib.sha256(raw).hexdigest()
    reason={'drop':'I5_PREPARE_UNRELATED_RESOURCE_CHANGED','change':'I5_PREPARE_UNRELATED_RESOURCE_CHANGED','reverse':'I5_PREPARE_UNRELATED_RESOURCE_CHANGED','duplicate-job':'I5_PREPARE_RENDERED_OWNER_REQUIRED','wrong-part':'I5_PREPARE_RESOURCE_CATEGORY_CHANGED'}[mode]
    with self.assertRaisesRegex(AssertionError,reason):run(bad,other,items,group_fault=mode)
 def test_reconstruct_rejects_parent_path_and_duplicate_from_valid_chart(self):
  root,value,installed,_=self.valid();chart=json.loads((root/'release.json').read_bytes())['chart']
  for name in ['../outside','templates/mongodb-logical-backup.yaml']:
   changed=copy.deepcopy(chart);changed['files'].append({'name':name,'data':base64.b64encode(b'x').decode()})
   with self.assertRaises(AssertionError):m.reconstruct(changed,root/('bad-'+str(len(name))))
 def test_index_runs_before_upgrade_and_unrelated_hook_inputs_are_preserved(self):
  root,value,installed,plan=self.valid();jobs=json.loads((root/'out/expected-jobs.json').read_bytes());self.assertEqual(jobs['index']['metadata']['annotations']['helm.sh/hook'],'pre-upgrade');self.assertEqual((root/'out/off/veyviz-hub/templates/mongodb-index-migrations.yaml').read_bytes(),b'index')
  self.assertEqual([(row['name'],row['events'],row['weight']) for row in plan['upgradeHookInventory']],[('mongodb-backup-restore-proof','post-install,post-upgrade','45'),('mongodb-index-migrations','pre-upgrade','-5')])
  self.assertEqual((root/'out/off/veyviz-hub/templates/tenant-client-reconcile-job.yaml').read_bytes(),b'tenant')
  self.assertEqual(plan['preservedTenantHook']['onlyChange'],'omit-post-upgrade-event');self.assertTrue(plan['preservedTenantHook']['mustPreserveLiveJobAndPodUids'])
  for fault,reason in [('index-event','I5_PREPARE_HOOK_EVENTS_CHANGED'),('extra-upgrade','I5_PREPARE_UPGRADE_HOOK_SCOPE_CHANGED'),('tenant-input','I5_PREPARE_TENANT_HOOK_CHANGED')]:
   with self.subTest(fault=fault):
    other=root/fault;other.mkdir();bad,items=fixture(other)
    with self.assertRaisesRegex(AssertionError,reason):run(bad,other,items,hook_fault=fault)

 def test_rejects_restored_tenant_upgrade_weight_and_changed_off_from_valid_plan(self):
  root,value,installed,plan=self.valid();self.assertEqual(len(plan['upgradeHookInventory']),2)
  for fault,reason in [('tenant-event','I5_PREPARE_TENANT_HOOK_CHANGED'),('tenant-weight','I5_PREPARE_TENANT_HOOK_CHANGED'),('off-tenant-event','I5_PREPARE_OFF_CHART_CHANGED')]:
   with self.subTest(fault=fault):
    other=root/fault;other.mkdir();bad,items=fixture(other)
    with self.assertRaisesRegex(AssertionError,reason):run(bad,other,items,hook_fault=fault)

def assert_runtime_status_projection(test,project):
 clock='2026-11-07T01:00:00.000Z';later='2026-11-07T01:01:00.000Z'
 status={'observedGeneration':7,'appliedGeneration':7,'mode':'Enabled','lastReconcileAt':clock,
  'targets':{name:{'state':'Applied','hash':name,'message':'unchanged','lastAppliedAt':clock} for name in ['acl','processor','transcoder']},
  'conditions':[{'type':'Ready','status':True,'lastTransitionTime':clock}]}
 base={'items':[{'kind':'ConfigMap','metadata':{'namespace':'veyviz-staging','name':'runtime-config-status','uid':'status-uid'},
  'data':{'status.json':json.dumps(status),'other':'fixed'},'binaryData':{'fixed':'eA=='}}]};original=copy.deepcopy(base);expected=project(base)
 def snapshot(value):
  result=copy.deepcopy(base);result['items'][0]['data']['status.json']=json.dumps(value);return result
 changed=copy.deepcopy(status);changed['lastReconcileAt']=later
 for name in changed['targets']:changed['targets'][name]['lastAppliedAt']=later
 test.assertEqual(project(snapshot(changed)),expected);test.assertEqual(base,original)
 for field in ['observedGeneration','appliedGeneration','mode','conditions']:
  changed=copy.deepcopy(status);changed[field]='changed';test.assertNotEqual(project(snapshot(changed)),expected,field)
 for name in ['acl','processor','transcoder']:
  for field in ['state','hash','message']:
   changed=copy.deepcopy(status);changed['targets'][name][field]='changed';test.assertNotEqual(project(snapshot(changed)),expected,name+'/'+field)
 changed=copy.deepcopy(status);changed['conditions'][0]['lastTransitionTime']=later;test.assertNotEqual(project(snapshot(changed)),expected)
 for field in ['uid','other','binaryData']:
  changed=copy.deepcopy(base)
  if field=='uid':changed['items'][0]['metadata']['uid']='foreign'
  elif field=='other':changed['items'][0]['data']['other']='changed'
  else:changed['items'][0]['binaryData']['fixed']='eQ=='
  test.assertNotEqual(project(changed),expected,field)
 for name in [None,'acl','processor','transcoder']:
  for bad in [None,'not-a-clock','2026-11-07T01:00:00+0000','2026-11-07T01:00:00.000001Z','2026-99-07T01:00:00.000Z']:
   changed=copy.deepcopy(status);parent=changed if name is None else changed['targets'][name];key='lastReconcileAt' if name is None else 'lastAppliedAt'
   if bad is None:parent.pop(key)
   else:parent[key]=bad
   test.assertEqual(project(base),expected)
   with test.assertRaisesRegex(AssertionError,'I5_RUNTIME_STATUS_CLOCK_INVALID'):project(snapshot(changed))
 for extra in [False,True]:
  changed=copy.deepcopy(status)
  if extra:changed['targets']['extra']=copy.deepcopy(changed['targets']['acl'])
  else:changed['targets'].pop('acl')
  with test.assertRaisesRegex(AssertionError,'I5_RUNTIME_STATUS_TARGETS_CHANGED'):project(snapshot(changed))
 duplicate=copy.deepcopy(base);duplicate['items'][0]['data']['status.json']='{"targets":{},'+json.dumps(status)[1:]
 with test.assertRaisesRegex(AssertionError,'I5_RUNTIME_STATUS_INVALID'):project(duplicate)
 for field,value in [('namespace','other-tenant'),('name','other-config')]:
  scoped=copy.deepcopy(base);scoped['items'][0]['metadata'][field]=value;changed=copy.deepcopy(scoped)
  data=copy.deepcopy(status);data['lastReconcileAt']=later;changed['items'][0]['data']['status.json']=json.dumps(data)
  test.assertNotEqual(project(scoped),project(changed),field)
 test.assertEqual(base,original)

if __name__=='__main__':unittest.main()
