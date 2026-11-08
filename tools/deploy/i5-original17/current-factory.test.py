"""Cloud-only current qualification factory tests; representative and image providers are stub boundaries."""
import copy,hashlib,importlib.util,json,tempfile,unittest
from pathlib import Path
from unittest.mock import patch

p=Path(__file__).with_name('build-vertical-config.py');spec=importlib.util.spec_from_file_location('current_factory',p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
canon=lambda x:json.dumps(x,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
H=lambda raw:hashlib.sha256(raw).hexdigest()
class CurrentFactoryTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name)
 def pin(self,name,value):
  raw=canon(value);path=self.root/name;path.write_bytes(raw);return {'path':str(path),'sha256':H(raw)}
 def fixture(self,revision=262):
  source={'revision':'a'*40,'tree':'b'*40};descriptor={'kind':'synthetic-current-descriptor','capture':{'revision':revision}};binding={'descriptorSha256':H(canon(descriptor)),'capture':{'sha256':'c'*64}};request_sha='d'*64
  baseline=self.pin('baseline.json',{'baselineRevision':revision});scope=self.pin('scope.json',{'currentPrerequisite':binding,'currentPrerequisiteSha256':H(canon(binding))});plan=self.pin('plan.json',{'kind':'i5-original17-current-floor-plan-v1','phase':'floor','baselineRevision':revision,'requestSha256':request_sha,'source':source});current=self.pin('descriptor.json',descriptor)
  representative={'baseline':self.pin('rep.json',{'baselineRevision':259}),'scope':{'path':'synthetic'},'qualificationPlan':{'path':'synthetic'},'requestSha256':'e'*64};sha='f'*64;capsule={'privateMembers':{'uri':'gs://veyviz-staging_cloudbuild/source/i5-original17-current/'+sha+'.json','generation':'123','sha256':sha,'bytes':256}}
  image={'binding':{'path':'synthetic-binding','sha256':'1'*64},'request':{'path':'synthetic-request','sha256':'2'*64}};recipe={'baseline':baseline,'scope':scope,'qualificationPlan':plan,'representative259':representative,'currentPrerequisite':current,'currentSourceFixture':capsule,'imageBinding':image};admission={'source':source,'recipe':recipe,'currentPrerequisite':copy.deepcopy(current),'imageBinding':copy.deepcopy(image)};inputs={'sha256':request_sha,'uri':'gs://veyviz-staging_cloudbuild/source/synthetic.json','generation':'456'};return admission,inputs
 def invoke(self,admission,inputs,public=False):
  base={'steps':[{'id':'dependencies','args':['-c','pnpm --filter @veyviz/shared build )']},{'id':'original-wrapper-execution'},{'id':'cleanup'},{'id':'retain-originals'},{'id':'require-complete-source-proof','args':['-c','true']}]}
  with patch.object(m,'_build_representative_qualification_request',return_value=copy.deepcopy(base)) as representative,patch.object(m,'_attach_successor_image_proof',side_effect=lambda request,admission,**kw:request) as attach:
   if public:result=m.build_qualification_request(admission,inputs)
   else:result=m._build_current_qualification_request(admission,inputs,lambda pin:Path(pin['path']).read_bytes())
   self.assertEqual(representative.call_count,1);self.assertEqual(attach.call_count,1);self.assertEqual(attach.call_args.args[1]['imageBinding'],admission['imageBinding']);return result
 def test_valid_current_dispatch_at_262_and_later_preserves_bindings(self):
  for revision in [262,265]:
   with self.subTest(revision=revision):
    admission,inputs=self.fixture(revision);result=self.invoke(admission,inputs,public=True);ids=[x['id'] for x in result['steps']];self.assertIn('fetch-authentic-private-current',ids);self.assertIn('current-original-carrier',ids);self.assertIn('current-floor-drain-source-fixture',ids);self.assertIn('join-current-and-original-oracles',ids)
    deps=next(x for x in result['steps'] if x['id']=='dependencies')['args'][-1];self.assertIn('cp /usr/local/bin/node /workspace/i5-current-tools/node',deps);self.assertIn('chmod 755 /workspace/i5-current-tools/node',deps)
    for ident in ['current-native-derivation-and-request-validation','current-original-carrier','current-floor-drain-source-fixture']:
     step=next(x for x in result['steps'] if x['id']==ident);self.assertEqual(step['name'],'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae');self.assertIn('/workspace/i5-current-tools',step['args'][-1])
    bootstrap=next(x for x in result['steps'] if x['id']=='current-native-derivation-and-request-validation')['args'][-1]
    self.assertIn('command -v git python3 node gcloud',bootstrap);self.assertIn('git rev-parse --verify HEAD',bootstrap)
    self.assertNotIn('basic.python_location',bootstrap);self.assertNotIn('ln -s',bootstrap)
    carrier=next(x for x in result['steps'] if x['id']=='current-original-carrier')['args'][-1]
    self.assertIn('request.json:i5-successor-request.json provider.json:i5-successor-provider.json proof.json:i5-successor-defaults.json',carrier)
    self.assertIn('test -d "$$proof" && test ! -L "$$proof"',carrier);self.assertIn('test -f "$$src" && test ! -L "$$src"',carrier);self.assertIn('cmp -s "$$src" "$$dst"',carrier);self.assertIn('cp -n "$$src" "$$dst"',carrier)
    env=next(x for x in result['steps'] if x['id']=='fetch-authentic-private-current')['env'];obj=admission['recipe']['currentSourceFixture']['privateMembers'];self.assertIn('I5_CURRENT_SOURCE_FIXTURE_URI='+obj['uri'],env);self.assertIn('I5_CURRENT_SOURCE_FIXTURE_GENERATION='+obj['generation'],env);self.assertIn('I5_CURRENT_SOURCE_FIXTURE_SHA256='+obj['sha256'],env);self.assertIn('I5_CURRENT_SOURCE_FIXTURE_BYTES='+str(obj['bytes']),env)
 def test_current_mismatch_refusals_begin_from_valid_request(self):
  for mode,reason in [('descriptor','I5_CURRENT_QUALIFICATION_DESCRIPTOR_CHANGED'),('image','I5_QUALIFICATION_IMAGE_DESCRIPTOR_CHANGED'),('binding','I5_CURRENT_PRODUCER_BINDING_CHANGED'),('plan','I5_CURRENT_FLOOR_PLAN_REQUIRED'),('uri','I5_CURRENT_SOURCE_OBJECT_PIN_REQUIRED'),('generation','I5_CURRENT_SOURCE_OBJECT_PIN_REQUIRED'),('sha','I5_CURRENT_SOURCE_OBJECT_PIN_REQUIRED'),('bytes','I5_CURRENT_SOURCE_OBJECT_PIN_REQUIRED'),('name','I5_CURRENT_SOURCE_OBJECT_NAME_CHANGED')]:
   with self.subTest(mode=mode):
    admission,inputs=self.fixture();self.invoke(admission,inputs);bad=copy.deepcopy(admission)
    if mode=='descriptor':bad['currentPrerequisite']['sha256']='0'*64
    if mode=='image':bad['imageBinding']['binding']['sha256']='0'*64
    if mode=='binding':
     value=json.loads(Path(bad['recipe']['scope']['path']).read_bytes());value['currentPrerequisiteSha256']='0'*64;bad['recipe']['scope']=self.pin('bad-scope.json',value)
    if mode=='plan':
     value=json.loads(Path(bad['recipe']['qualificationPlan']['path']).read_bytes());value['baselineRevision']=263;bad['recipe']['qualificationPlan']=self.pin('bad-plan.json',value)
    obj=bad['recipe']['currentSourceFixture']['privateMembers']
    if mode=='uri':obj['uri']='https://invalid.example/x'
    if mode=='generation':obj['generation']='0'
    if mode=='sha':obj['sha256']='invalid'
    if mode=='bytes':obj['bytes']=0
    if mode=='name':obj['uri']=obj['uri'].replace('f'*64,'a'*64)
    with self.assertRaisesRegex(ValueError,reason):self.invoke(bad,inputs)
 def test_current_rejects_missing_dependency_setup_anchor(self):
  admission,inputs=self.fixture();self.invoke(admission,inputs)
  base={'steps':[{'id':'dependencies','args':['-c','unrelated']},{'id':'cleanup'},{'id':'retain-originals'},{'id':'require-complete-source-proof','args':['-c','true']}]}
  with patch.object(m,'_build_representative_qualification_request',return_value=base):
   with self.assertRaisesRegex(ValueError,'I5_CURRENT_DEPENDENCY_SETUP_CHANGED'):m._build_current_qualification_request(admission,inputs,lambda pin:Path(pin['path']).read_bytes())
 def test_legacy_plan_refuses_current_descriptors(self):
  for revision in [259,261,262]:
   with self.subTest(revision=revision):
    admission,inputs=self.fixture();self.invoke(admission,inputs);admission['recipe']['baseline']=self.pin('legacy-baseline.json',{'baselineRevision':revision});admission['recipe']['qualificationPlan']=self.pin('legacy-plan.json',{'kind':'legacy'})
    with self.assertRaisesRegex(ValueError,'I5_CURRENT_FLOOR_PLAN_REQUIRED'):m.build_qualification_request(admission,inputs)
 def test_legacy_dispatch_remains_separate_without_current_inputs(self):
  for revision in [259,261,262]:
   with self.subTest(revision=revision):
    admission,inputs=self.fixture();admission['recipe']['baseline']=self.pin('plain-baseline.json',{'baselineRevision':revision});admission['recipe']['qualificationPlan']=self.pin('plain-plan.json',{'kind':'legacy'})
    for key in ['currentPrerequisite','imageBinding']:admission.pop(key,None)
    for key in ['currentPrerequisite','currentSourceFixture','imageBinding','representative259']:admission['recipe'].pop(key,None)
    if revision==259:
     with patch.object(m,'_build_representative_qualification_request',return_value={'legacy':259}) as legacy:self.assertEqual(m.build_qualification_request(admission,inputs),{'legacy':259});legacy.assert_called_once()
    else:
     with patch.object(m.importlib.util,'spec_from_file_location',side_effect=RuntimeError('legacy-loader-'+str(revision))) as loader:
      with self.assertRaisesRegex(RuntimeError,'legacy-loader-'+str(revision)):m.build_qualification_request(admission,inputs)
      self.assertIn('captured262' if revision==262 else 'actual261',str(loader.call_args))
 def test_current_phase_preserves_floor_authority_and_proof_gates(self):
  admission,inputs=self.fixture(265);self.invoke(admission,inputs)
  floor_baseline=self.pin('floor-baseline.json',{'baselineRevision':265,'reservationNonce':'fixture-nonce'});floor_plan=admission['recipe']['qualificationPlan'];floor_scope=admission['recipe']['scope']
  admission['recipe']['floorQualification']={'baseline':floor_baseline,'scope':floor_scope,'qualificationPlan':floor_plan,'requestSha256':inputs['sha256']}
  admission['recipe']['qualificationPlan']=self.pin('phase-plan.json',{'kind':'synthetic-phase-plan','phase':'drain'})
  image=copy.deepcopy(admission['imageBinding']);image['binding']=self.pin('image-binding.json',{'kind':'synthetic-reviewed-image-binding'});admission['imageBinding']=image;admission['recipe']['imageBinding']=copy.deepcopy(image)
  gate='test CURRENT_GATE; test SUCCESSOR_GATE';base={'steps':[{'id':'fetch-pinned-inputs'},{'id':'start-disposable-mongo','args':['--network cloudbuild --name ledger-floor-owned-mongo']},{'id':'actual-carrier-execution','env':[]},{'id':'retain-originals'},{'id':'require-complete-source-proof','args':['-ceu',gate]}]}
  with patch.object(m,'build_qualification_request',return_value=copy.deepcopy(base)) as floor,patch.object(m,'_attach_successor_image_proof',side_effect=AssertionError('duplicate image fetch')):
   result=m.build_phase_qualification_request(admission,inputs)
  passed=floor.call_args.args[0];self.assertEqual(passed['currentPrerequisite'],admission['currentPrerequisite']);self.assertEqual(passed['recipe']['currentPrerequisite'],admission['recipe']['currentPrerequisite']);self.assertEqual(passed['imageBinding'],image);self.assertEqual(passed['recipe']['imageBinding'],image);self.assertEqual(passed['recipe']['currentSourceFixture'],admission['recipe']['currentSourceFixture'])
  final=next(x for x in result['steps'] if x['id']=='require-complete-source-proof')['args'][-1];self.assertIn('CURRENT_GATE',final);self.assertIn('SUCCESSOR_GATE',final);self.assertIn('phase-fixtures.status',final)
  proof=next(x for x in result['steps'] if x['id']=='write-strict-phase-proof');self.assertIn('currentPrerequisiteSha256',proof['args'][-1]);self.assertIn('imageBindingSha256',proof['args'][-1]);self.assertIn('successor-image-proof.status',proof['args'][-1]);self.assertEqual(sum(x['id']=='write-strict-phase-proof' for x in result['steps']),1)
 def test_control_transport_preserves_actual_size_and_refuses_tampering(self):
  import base64
  controls={'scope':b'S'*6803,'plan':b'P'*5200,'baseline':b'legacy-valid'}
  def envmap(items):
   pairs=[entry.split('=',1) for entry in items]
   self.assertEqual(len(pairs),len({k for k,_ in pairs}))
   self.assertTrue(all(len(entry)<=9000 for entry in items))
   return dict(pairs)
  env=envmap(m._current_control_env(controls))
  namespace={'base64':base64,'json':json,'hashlib':hashlib}
  exec(m._CURRENT_CONTROL_DECODER,namespace)
  decode=namespace['_decode_current_control']
  def verified(environment,key):
   wrapper=decode(environment,key)
   raw=base64.b64decode(wrapper['base64'],validate=True)
   if hashlib.sha256(raw).hexdigest()!=wrapper['sha256']:raise ValueError('sha mismatch')
   return raw
  for key,value in controls.items():self.assertEqual(verified(env,key),value)
  self.assertIn('I5_CURRENT_CONTROL_BASELINE',env)
  prefix='I5_CURRENT_CONTROL_SCOPE';self.assertIn(prefix+'_COUNT',env)
  count=int(env[prefix+'_COUNT']);self.assertGreaterEqual(count,2)
  first=prefix+'_CHUNK_000';second=prefix+'_CHUNK_001'
  variants=[]
  missing=dict(env);del missing[first];variants.append(missing)
  swapped=dict(env);swapped[first],swapped[second]=swapped[second],swapped[first];variants.append(swapped)
  altered=dict(env);altered[first]=('A' if altered[first][0]!='A' else 'B')+altered[first][1:];variants.append(altered)
  extra=dict(env);extra[prefix+'_CHUNK_%03d'%count]='QQ==';variants.append(extra)
  for badcount in ('0','9','01','not-a-number'):
   bad=dict(env);bad[prefix+'_COUNT']=badcount;variants.append(bad)
  mixed=dict(env);mixed[prefix]='e30=';variants.append(mixed)
  longpart=dict(env);longpart[first]='A'*7001;variants.append(longpart)
  for bad in variants:
   with self.subTest(keys=sorted(set(bad)-set(env))):
    with self.assertRaises(Exception):verified(bad,'scope')
  with self.assertRaises(Exception):m._current_control_env({'scope':b'X'*56001})
  admission,inputs=self.fixture(265)
  for key,padding in [('scope',6803),('qualificationPlan',5200)]:
   value=json.loads(Path(admission['recipe'][key]['path']).read_bytes())
   value['syntheticPadding']='X'*padding
   admission['recipe'][key]=self.pin('large-'+key+'.json',value)
  result=self.invoke(admission,inputs,public=True)
  for step_id in ('current-native-derivation-and-request-validation','join-current-and-original-oracles'):
   step=next(row for row in result['steps'] if row['id']==step_id)
   script=''.join(step['args'])
   self.assertIn(m._CURRENT_CONTROL_DECODER,script)
   self.assertIn('_decode_current_control(',script)
   self.assertNotIn("json.loads(base64.b64decode(os.environ['I5_CURRENT_CONTROL_'",script)
   actual=envmap(step['env'])
   for key in ('scope','plan'):
    self.assertEqual(verified(actual,key),Path(admission['recipe']['scope' if key=='scope' else 'qualificationPlan']['path']).read_bytes())

if __name__=='__main__':unittest.main()
