"""Cloud-only fixture of the command-backed current admission boundary."""
import base64,copy,datetime,gzip,importlib.util,json,tempfile,unittest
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
  (proof/'index-readonly-binding.private.json').write_text(json.dumps({'buildId':f.BUILD,'sourceRevision':f.REV,'writesPerformed':False,'selfChecks':5,'rows':[{'steps':[{'action':'skip','drop':[]}]}]*7}))
  baseline={'revision':265,'captureBindingSha256':m.sha((proof/'complete-capture-binding.json').read_bytes()),**{k+'Sha256':m.sha(raw) for k,raw in members.items()}}
  prior=[];providers={}
  for n in range(3):
   key=str(n+3)*36;rev=str(n+4)*40;request={'source':{'connectedRepository':{'revision':rev}},'serviceAccount':'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com','steps':[{'id':'checked','args':['fixed']}]};p=control/'prior-qualifications'/(key+'.request.json');p.parent.mkdir(exist_ok=True);p.write_text(json.dumps(request));prior.append({'providerId':key,'sourceRevision':rev,'requestSha256':m.sha(p.read_bytes())});providers[key]={'id':key,'status':'SUCCESS','source':request['source'],'serviceAccount':request['serviceAccount'],'steps':[{'id':'checked','args':['fixed'],'status':'SUCCESS','exitCode':0}]}
  admission={'kind':'i5-current-prerequisite-effect-admission-v1','source':{'revision':f.REV,'tree':f.TREE},'runId':f.RUN,'lease':{'id':'a'*36,'expiresAtUtc':datetime.datetime.fromtimestamp(NOW+9000,datetime.timezone.utc).isoformat(),'minimumRemainingSeconds':4470,'onTimeoutSeconds':1800,'offRecoveryTimeoutSeconds':1800,'captureSealReserveSeconds':600},'baseline':baseline,'prepared':{'planSha256':m.sha((prepared/'prepared.json').read_bytes()),'expectedJobsTemplateSha256':plan['expectedJobsTemplateSha256']},'imageBindingSha256':m.sha(image),'audit':{'indexBindingSha256':m.sha((proof/'index-readonly-binding.private.json').read_bytes())},'priorQualifications':prior}
  prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+f.RUN+'/'
  admission.update(producerRequestUri=prefix+'request.json',expectedIndexReadback={'uri':prefix+'expected-indexes.json','generation':'123','sha256':'a'*64,'bytes':17})
  state={'runtime':copy.deepcopy(runtime),'providers':providers,'history':[{'revision':265,'status':'deployed'}],'commands':[]};expected=json.loads((prepared/'expected-jobs.json').read_bytes())
  def command(args,**kwargs):
   state['commands'].append(args)
   if args[0]=='git':return b'' if args[1]=='status' else ((f.REV if args[2]=='HEAD' else f.TREE)+'\n').encode()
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
   with patch.object(m,'PRIVATE_ROOT',private),patch.object(m,'CURRENT_I5_IMAGE_BINDING_SHA256',m.sha(image)),patch.object(m.subprocess,'check_output',side_effect=command),patch.object(m,'yaml_documents',side_effect=lambda raw,_:json.loads(raw)),patch.dict(m.os.environ,{'I5_CURRENT_EFFECT_ADMISSION_SHA256':state.get('pin',m.sha(path.read_bytes()))}),patch('time.time',return_value=NOW):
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
 def test_prior_provider_request_join_and_deployed_health_are_real_checks(self):
  for fault,reason in [('provider','I5_LIVE_PRIOR_QUALIFICATION_CHANGED'),('step','I5_LIVE_PRIOR_STEPS_CHANGED'),('health','I5_LIVE_WORKLOAD_NOT_READY')]:
   state,admission,invoke=self.fixture()
   if fault=='provider':next(iter(state['providers'].values()))['status']='WORKING'
   if fault=='step':next(iter(state['providers'].values()))['steps'][0]['args']=['changed']
   if fault=='health':next(x for x in state['runtime'] if x['kind']=='Deployment')['status']['readyReplicas']=0
   with self.assertRaisesRegex(AssertionError,reason):invoke()
if __name__=='__main__':unittest.main()

