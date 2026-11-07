"""Cloud-only fixture of the command-backed current admission boundary."""
import base64,copy,datetime,gzip,importlib.util,json,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
s=importlib.util.spec_from_file_location('f',Path(__file__).with_name('current-prerequisite-producer.test.py'));f=importlib.util.module_from_spec(s);s.loader.exec_module(f);m=f.m
NOW=1800000000
class LiveBaselineTests(unittest.TestCase):
 def fixture(self,absent=False):
  tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup);private=Path(tmp.name);capture=private/('capture-'+f.BUILD);capture.mkdir();value,installed=f.fixture(capture);plan=f.run(value,capture,installed);prepared=private/('i5-current-prerequisite-'+f.BUILD);(capture/'out').rename(prepared)
  plan['charts']={k:str(prepared/k/'veyviz-hub') for k in ['on','off']};plan['values']={k:str(prepared/(k+'.values.json')) for k in ['on','off']};(prepared/'prepared.json').write_bytes(m.canonical(plan)+b'\n')
  names={'release':'stored-release.before.private.json','values':'values.before.json','manifest':'manifest.before.yaml','hooks':'hooks.before.yaml','workloads':'workloads.before.json','runtime':'runtime.before.private.json'}
  members={k:(capture/(k+'.json')).read_bytes() for k in ['release','values','manifest','hooks']}
  job=copy.deepcopy(installed[-1]);job['metadata']['uid']='job-uid'
  pod={'kind':'Pod','metadata':{'name':'tenant-pod','uid':'pod-uid','ownerReferences':[{'kind':'Job','name':'tenant-client-reconcile','uid':'job-uid'}]},'spec':{'containers':[]}}
  runtime=[] if absent else [job,pod]
  for kind in ['Deployment','StatefulSet']:runtime.append({'kind':kind,'metadata':{'name':kind,'uid':kind+'-uid','generation':1},'spec':{'replicas':1},'status':{'observedGeneration':1,'readyReplicas':1}})
  members['workloads']=members['runtime']=json.dumps({'items':runtime}).encode()
  for k,raw in members.items():(capture/names[k]).write_bytes(raw)
  proof=private/('capture-proof-'+f.BUILD);proof.mkdir();control=private/('i5-control-'+f.BUILD);control.mkdir();(control/'owner').write_text(f.BUILD);image=b'fixture-image-binding';(control/'image-binding.json').write_bytes(image)
  (proof/'complete-capture-binding.json').write_text(json.dumps({'producerBuildId':f.BUILD,'revision':265,'beforeAfterHistoryIdentical':True,'captureRuntimeMutations':0}))
  audit_source=capture/'tools/deploy/i5-original17/current-prerequisite-index-readback.py';audit_source.parent.mkdir(parents=True);audit_source.write_bytes(b'fixture-readonly-driver')
  helper=audit_source.with_name('current-producer-evidence.py');helper.write_bytes(Path(__file__).with_name('current-producer-evidence.py').read_bytes());sp=importlib.util.spec_from_file_location('fixture_projection',helper);projection=importlib.util.module_from_spec(sp);sp.loader.exec_module(projection)
  index_data={'kind':'i5-index-readonly-result-v1','buildId':f.BUILD,'sourceRevision':f.REV,'writesPerformed':False,'selfChecks':5,'scriptSha256':projection.SCRIPT_SHA,'observedAtUtc':datetime.datetime.fromtimestamp(NOW,datetime.timezone.utc).isoformat(),'rows':[{'authority':'authority','database':'scoped','migration':'migration','collection':'c'+str(n),'indexes':[{'name':'fixed','key':{'tenantId':1}}],'steps':[{'action':'skip','drop':[]}]} for n in range(7)]}
  expected_raw=m.canonical(projection.project_indexes(index_data))+b'\n';(control/'expected-indexes.json').write_bytes(expected_raw)
  baseline={'revision':265,**{k+'Sha256':m.sha(raw) for k,raw in members.items() if k not in ['runtime','workloads']},**{k+'StableSha256':m.sha(m.canonical(m.stable_runtime(json.loads(members[k])))) for k in ['runtime','workloads']}}
  prior=[];providers={}
  for n in range(3):
   key=str(n+3)*36;rev=str(n+4)*40;request={'source':{'connectedRepository':{'revision':rev}},'serviceAccount':'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com','steps':[{'id':'checked','args':['fixed']}]};p=control/'prior-qualifications'/(key+'.request.json');p.parent.mkdir(exist_ok=True);p.write_text(json.dumps(request));prior.append({'providerId':key,'sourceRevision':rev,'requestSha256':m.sha(p.read_bytes())});providers[key]={'id':key,'status':'SUCCESS','source':request['source'],'serviceAccount':request['serviceAccount'],'steps':[{'id':'checked','args':['fixed'],'status':'SUCCESS','exitCode':0}]}
  admission={'kind':'i5-current-prerequisite-effect-admission-v1','source':{'revision':f.REV,'tree':f.TREE},'runId':f.RUN,'lease':{'id':'a'*36,'expiresAtUtc':datetime.datetime.fromtimestamp(NOW+9000,datetime.timezone.utc).isoformat(),'minimumRemainingSeconds':4470,'onTimeoutSeconds':1800,'offRecoveryTimeoutSeconds':1800,'captureSealReserveSeconds':600},'baseline':baseline,'prepared':{'planTemplateSha256':m.sha(m.canonical(m.prepared_template(plan,json.loads((prepared/'expected-jobs.json').read_bytes()),f.BUILD,private))),'expectedJobsTemplateSha256':plan['expectedJobsTemplateSha256']},'imageBindingSha256':m.sha(image),'audit':{'sourceSha256':m.sha(audit_source.read_bytes())},'priorQualifications':prior}
  prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+f.RUN+'/'
  admission.update(producerRequestUri=prefix+'request.json',expectedIndexReadback={'uri':prefix+'expected-indexes.json','generation':'123','sha256':m.sha(expected_raw),'bytes':len(expected_raw)})
  state={'index':index_data,'runtime':copy.deepcopy(runtime),'providers':providers,'history':[{'revision':265,'status':'deployed'}],'commands':[]};expected=json.loads((prepared/'expected-jobs.json').read_bytes())
  def command(args,**kwargs):
   state['commands'].append(args)
   if args[0]=='git':return b'' if args[1]=='status' else ((f.REV if args[2]=='HEAD' else f.TREE)+'\n').encode()
   if args[0]==sys.executable:
    self.assertEqual(args[1],str(audit_source));(proof/'index-readonly-binding.private.json').write_bytes(m.canonical(state['index']));return b''
   if args[:4]==['gcloud','storage','objects','describe']:
    uri=admission['expectedIndexReadback']['uri'];bucket,name=uri[5:].split('/',1);return m.canonical({'bucket':bucket,'name':name,'generation':'123','size':len(expected_raw)})
   if args[0]=='gcloud':return json.dumps(providers[args[3]]).encode()
   if args[0]=='kubectl':
    if args[-2:]==['config','current-context']:return (m.CONTEXT+'\n').encode()
    kind=args[args.index('get')+1]
    if kind=='secret':return json.dumps({'metadata':{'name':'sh.helm.release.v1.veyviz-staging.v265','namespace':'veyviz-staging'},'data':{'release':base64.b64encode(base64.b64encode(gzip.compress(members['release']))).decode()}}).encode()
    actual={'jobs':'Job','pods':'Pod','Deployment':'Deployment','StatefulSet':'StatefulSet'}[kind];return json.dumps({'items':[x for x in state['runtime'] if x['kind']==actual]}).encode()
   if 'history' in args:return json.dumps(state['history']).encode()
   if 'get' in args:
    field=args[args.index('get')+1];return state.get('live-'+field,members[field])
   if 'template' in args:
    role='off' if '/off/' in args[args.index('template')+2] else 'on';result=copy.deepcopy(installed)
    if role=='on':result[1]=expected['index'];result[-1]['metadata']['annotations']['helm.sh/hook']='post-install';result.append(expected['checkpoint'])
    if state.get(role+'-drift'):result[-1 if role=='off' else -2]['metadata']['annotations']['helm.sh/hook']='post-install,post-upgrade' if role=='on' else 'post-install'
    return json.dumps(result).encode()
   raise AssertionError('unexpected command')
  def invoke():
   path=control/'effect-admission.json';path.write_text(json.dumps(admission))
   # Fixture-only reset of generated evidence; actual preflight is once per owned build.
   for name in ['index-readonly-binding.private.json','current-runtime-preflight.private.json']:
    generated=proof/name
    if generated.exists():generated.unlink()
   with patch.object(m,'INDEX_AUDIT_SOURCE_SHA256',m.sha(audit_source.read_bytes())),patch.object(m,'PRIVATE_ROOT',private),patch.object(m,'CURRENT_I5_IMAGE_BINDING_SHA256',m.sha(image)),patch.object(m.subprocess,'check_output',side_effect=command),patch.object(m,'yaml_documents',side_effect=lambda raw,_:json.loads(raw)),patch.dict(m.os.environ,{'I5_CURRENT_EFFECT_ADMISSION_SHA256':state.get('pin',m.sha(path.read_bytes())),'SOURCE_REVISION':f.REV}),patch('time.time',return_value=NOW):
    return m.validate_live_baseline(capture,prepared,capture,f.BUILD,path)
  self.assertEqual(invoke()['baselineRevision'],265)
  return state,admission,invoke
 def test_normal_command_backed_admission_has_no_effect_calls(self):
  state,admission,invoke=self.fixture();self.assertEqual(invoke()['deadlineEpoch'],NOW+9000);self.assertFalse(any(x in call for call in state['commands'] for x in ['upgrade','install','apply','delete','rollback','exec']))
 def test_absent_baseline_is_preserved_and_orphan_or_labeled_pod_refused(self):
  for labels,refs in [({},[{'kind':'Job','name':'tenant-client-reconcile','uid':'foreign'}]),({'job-name':'tenant-client-reconcile'},[])]:
   state,admission,invoke=self.fixture(absent=True);state['runtime'].append({'kind':'Pod','metadata':{'name':'orphan','labels':labels,'ownerReferences':refs}})
   with self.assertRaisesRegex(AssertionError,'I5_LIVE_TENANT_ABSENCE_CHANGED'):invoke()
 def test_present_baseline_cannot_disappear_or_change_uid(self):
  state,admission,invoke=self.fixture();state['runtime'][0]['metadata']['uid']='changed'
  with self.assertRaisesRegex(AssertionError,'I5_LIVE_TENANT_UID_CHANGED'):invoke()
  state,admission,invoke=self.fixture();state['runtime']=[x for x in state['runtime'] if x['kind'] not in ['Job','Pod']]
  with self.assertRaisesRegex(AssertionError,'I5_LIVE_TENANT_JOB_REQUIRED'):invoke()
 def test_valid_first_source_reserve_helm_and_chart_mutants(self):
  for fault,reason in [('pin','I5_LIVE_INPUT_CHANGED'),('source','I5_LIVE_SOURCE_CHANGED'),('lease','I5_LIVE_RECOVERY_RESERVE_REQUIRED'),('manifest','I5_LIVE_BASELINE_CHANGED'),('on','I5_LIVE_ON_CHANGED'),('off','I5_LIVE_OFF_CHANGED'),('history','I5_LIVE_HISTORY_CHANGED'),('request-uri','I5_LIVE_REQUEST_URI_CHANGED'),('index-ref','I5_LIVE_EXPECTED_INDEX_REF_CHANGED')]:
   with self.subTest(fault=fault):
    state,admission,invoke=self.fixture()
    if fault=='pin':state['pin']='0'*64
    if fault=='request-uri':admission['producerRequestUri']='gs://other/request.json'
    if fault=='index-ref':admission['expectedIndexReadback']['generation']='0'
    if fault=='source':admission['source']['tree']='f'*40
    if fault=='lease':admission['lease']['expiresAtUtc']=datetime.datetime.fromtimestamp(NOW+8669,datetime.timezone.utc).isoformat()
    if fault=='manifest':state['live-manifest']=b'changed'
    if fault in ['on','off']:state[fault+'-drift']=True
    if fault=='history':state['history'][-1]['status']='pending-upgrade'
    with self.assertRaisesRegex(AssertionError,reason):invoke()
 def test_genuine_prior_success_does_not_authorize_substituted_plan_template(self):
  state,admission,invoke=self.fixture()
  original_providers=copy.deepcopy(state['providers'])
  self.assertEqual(invoke()['baselineRevision'],265)
  admission['prepared']['planTemplateSha256']='0'*64
  with self.assertRaisesRegex(AssertionError,'I5_LIVE_PLAN_TEMPLATE_CHANGED'):invoke()
  self.assertEqual(state['providers'],original_providers)
  self.assertTrue(all(provider['status']=='SUCCESS' for provider in state['providers'].values()))
  self.assertFalse(any(value in call for call in state['commands'] for value in ['upgrade','install','apply','delete','rollback','exec']))
 def test_prior_provider_request_join_and_deployed_health_are_real_checks(self):
  for fault,reason in [('provider','I5_LIVE_PRIOR_QUALIFICATION_CHANGED'),('step','I5_LIVE_PRIOR_STEPS_CHANGED'),('health','I5_LIVE_WORKLOAD_NOT_READY')]:
   state,admission,invoke=self.fixture()
   if fault=='provider':next(iter(state['providers'].values()))['status']='WORKING'
   if fault=='step':next(iter(state['providers'].values()))['steps'][0]['args']=['changed']
   if fault=='health':next(x for x in state['runtime'] if x['kind']=='Deployment')['status']['readyReplicas']=0
   with self.assertRaisesRegex(AssertionError,reason):invoke()
 def test_template_two_build_ids_preserves_static_hash_and_rejects_unknown_slots(self):
  state,admission,invoke=self.fixture();self.assertEqual(invoke()['baselineRevision'],265)
  audit_call=next(call for call in state['commands'] if call[0]==sys.executable);repository=Path(audit_call[1]).parents[3];private=repository.parent
  prepared=private/('i5-current-prerequisite-'+f.BUILD);plan=json.loads((prepared/'prepared.json').read_bytes());jobs=json.loads((prepared/'expected-jobs.json').read_bytes())
  original=m.prepared_template(plan,jobs,f.BUILD,private);second='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';other=copy.deepcopy(jobs)
  for role in ['checkpoint','index']:other[role]['metadata']['annotations']['veyviz.io/i5-producer-build']=second
  for c in other['checkpoint']['spec']['template']['spec']['initContainers']+other['checkpoint']['spec']['template']['spec']['containers']:
   next(x for x in c['env'] if x['name']=='I5_PRODUCER_BUILD_ID')['value']=second
  changed=copy.deepcopy(plan);changed['charts']={role:str(private/('i5-current-prerequisite-'+second)/role/'veyviz-hub') for role in ['on','off']};changed['values']={role:str(private/('i5-current-prerequisite-'+second)/(role+'.values.json')) for role in ['on','off']};changed['expectedJobsSha256']=m.sha(m.canonical(other)+b'\n')
  for hook in changed['upgradeHookInventory']:hook['bodySha256']=m.sha(m.canonical(other['checkpoint' if hook['name']=='mongodb-backup-restore-proof' else 'index']))
  self.assertEqual(m.canonical(original),m.canonical(m.prepared_template(changed,other,second,private)))
  self.assertNotEqual(m.sha(m.canonical(plan)),m.sha(m.canonical(changed)));self.assertNotEqual(m.sha(m.canonical(jobs)),m.sha(m.canonical(other)))
  for kind in ['command','image','path']:
   bad=copy.deepcopy(changed);badjobs=copy.deepcopy(other)
   if kind=='path':bad['charts']['on']='/outside/scope'
   else:
    container=badjobs['checkpoint']['spec']['template']['spec']['containers'][0];container[kind]='changed' if kind=='image' else ['changed'];bad['expectedJobsSha256']=m.sha(m.canonical(badjobs)+b'\n')
   with self.assertRaisesRegex(AssertionError,'I5_PREPARED_TEMPLATE_(JOBS|PATH)_CHANGED'):m.prepared_template(bad,badjobs,second,private)
 def test_fresh_index_and_stable_inventory_failures_begin_from_valid_admission(self):
  for fault,reason in [('audit','I5_LIVE_INDEX_AUDIT_CHANGED'),('index','I5_LIVE_INDEX_READBACK_CHANGED')]:
   state,admission,invoke=self.fixture();self.assertEqual(invoke()['baselineRevision'],265)
   if fault=='audit':state['index']['buildId']='foreign'
   else:state['index']['rows'][0]['indexes'][0]['unique']=True
   with self.assertRaisesRegex(AssertionError,reason):invoke()
  original={'items':[{'kind':'Deployment','metadata':{'name':'fixed','uid':'same'},'spec':{'replicas':1},'status':{'readyReplicas':1}}]};changed=copy.deepcopy(original);changed['items'][0]['status']['readyReplicas']=0
  self.assertEqual(m.stable_runtime(original),m.stable_runtime(changed));changed['items'][0]['metadata']['uid']='foreign';self.assertNotEqual(m.stable_runtime(original),m.stable_runtime(changed))
  f.assert_runtime_status_projection(self,m.stable_runtime)
if __name__=='__main__':unittest.main()

