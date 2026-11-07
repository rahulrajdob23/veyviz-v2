import copy,datetime,hashlib,importlib.util,json,pathlib,tempfile,types,unittest
from unittest import mock
HERE=pathlib.Path(__file__).resolve().parent
def load(name,path):
 spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load('outer',HERE/'current-producer-outer-admission.py')
REAL_FETCH=m.fetch_ref
REAL_EXECUTOR=m.verify_executor_qualification
REAL_KNOWN=m.verify_known_qualifications
REAL_REQUEST=m.validate_request_bytes
REAL_OWNER=m.verify_owner_qualification
class CurrentProducerOuterAdmission(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.repo=pathlib.Path(self.tmp.name);self.rev='a'*40;self.tree='b'*40;self.run_id='i5-prerequisite-'+'c'*32;self.qid='cccccccc-cccc-cccc-cccc-cccccccccccc';self.now=datetime.datetime(2030,1,1,tzinfo=datetime.timezone.utc);self.prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+self.run_id+'/'
  self.controls={}
  for name in ('wrapper.ps1','dispatcher.ps1','control.py'):
   path=self.repo/name;path.write_bytes(('fixed-'+name).encode());self.controls[name]=path.read_bytes()
  def ref(name,sha='d'*64,size=12):return {'uri':self.prefix+name,'generation':'10','sha256':sha,'bytes':size}
  self.recipe={'executorRevision':self.rev,'executorTree':self.tree,'runId':self.run_id,'admission':ref('effect-admission.json'),'expectedIndex':ref('expected-indexes.json',m.INDEX_SHA,15985),'expectedJobsTemplateSha256':'e'*64,'priorRequests':[{'providerId':bid,'reference':ref('prior-requests/'+bid+'.json')} for bid in (m.VERIFIER,m.REFERENCE,self.qid)]}
  self.inner={'kind':'i5-current-prerequisite-effect-admission-v1','lease':{'id':'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','expiresAtUtc':(self.now+datetime.timedelta(seconds=9000)).isoformat().replace('+00:00','Z'),'minimumRemainingSeconds':4470,'onTimeoutSeconds':1800,'offRecoveryTimeoutSeconds':1800,'captureSealReserveSeconds':600},'priorQualifications':[{'providerId':bid,'requestSha256':'d'*64,'sourceRevision':source} for bid,source in [(m.VERIFIER,m.E7_SOURCE),(m.REFERENCE,m.E7_SOURCE),(self.qid,self.rev)]]}
  self.raw=b'{"fixed":true}\n';self.inputs={'sourceRevision':self.rev,'caller':'operator@example.test','admissionPath':'C:/secure/veyviz-tool-958-private/i5-current-prerequisite/'+self.run_id+'/outer-admission.json','uri':self.prefix+'request.json','generation':'11','sha256':hashlib.sha256(self.raw).hexdigest()}
  self.admission={'kind':m.KIND,'effectType':m.EFFECT,'project':'veyviz-staging','region':'asia-south1','canonicalEntryPoint':'wrapper.ps1','rootReviewed':True,'runtimeEffectsAuthorized':True,'cloudRequest':{k:self.inputs[k] for k in ('uri','generation','sha256')},'executorSourceRevision':self.rev,'expectedOperatorAccount':self.inputs['caller'],'wrapperSha256':hashlib.sha256(self.controls['wrapper.ps1']).hexdigest(),'dispatcherSha256':hashlib.sha256(self.controls['dispatcher.ps1']).hexdigest(),'controlSha256':hashlib.sha256(self.controls['control.py']).hexdigest(),'issuedAt':(self.now-datetime.timedelta(seconds=60)).isoformat().replace('+00:00','Z'),'startNotAfter':(self.now+datetime.timedelta(seconds=300)).isoformat().replace('+00:00','Z'),'completeNotAfter':self.inner['lease']['expiresAtUtc'],'source':{'connectedRepository':{'repository':m.REPOSITORY,'revision':m.SOURCE}},'buildServiceAccount':m.ACCOUNT,'soleHelmEffectOwner':True,'noParallelBootstrapOrManualWriter':True,'noAutomaticRetry':True,'providerEffectsAuthorized':False,'phoneEffectsAuthorized':False,'sendAuthorized':False,'recipe':self.recipe,'qualification':{'partialRequest':ref('qualification-requests/'+m.E7+'.json',m.E7_REQUEST),'executorProviderId':self.qid}}
  self.inner_raw=json.dumps(self.inner).encode()
  def fake_run(args):
   if args[:3]==['git','-C',str(self.repo)]:
    if args[3:] == ['rev-parse','HEAD']:return (self.rev+'\n').encode()
    if args[3:] == ['rev-parse','HEAD^{tree}']:return (self.tree+'\n').encode()
    if args[3:] == ['status','--porcelain']:return b''
    if args[3]=='show':return self.controls[args[4].split(':',1)[1]]
   if 'objects' in args:
    return json.dumps({'generation':'11','bucket':'veyviz-staging-release-evidence','name':self.inputs['uri'].split('/',3)[3],'size':len(self.raw),'md5_hash':__import__('base64').b64encode(hashlib.md5(self.raw).digest()).decode()}).encode()
   if 'cat' in args:return self.raw
   if 'list' in args:return b'[]'
   raise AssertionError(args)
  self.run=fake_run
  for name,value in [('validate_request_bytes',lambda *a:self.inner_raw),('fetch_ref',lambda *a:(b'index',{})),('verify_known_qualifications',lambda *a:None),('verify_executor_qualification',lambda *a:None)]:
   patch=mock.patch.object(m,name,side_effect=value);patch.start();self.addCleanup(patch.stop)
 def valid(self):return m.validate_outer(self.inputs,self.admission,self.repo,self.now,self.run,'gcloud','wrapper.ps1','dispatcher.ps1','control.py',lambda *x:'fixed')
 def test_valid_preview_reconstructs_exact_request(self):
  self.assertIsNone(self.valid())
  test_module=load('outer_factory_fixture',HERE/'current-producer-request-factory.test.py');case=test_module.Factory('test_valid_is_deterministic_and_fixed_scope');case.setUp();self.addCleanup(case.doCleanups)
  factory=test_module.factory;raw=factory.request_bytes(case.recipe,case.repo,case.raw_admission);admission={'recipe':case.recipe,'executorSourceRevision':case.rev}
  with mock.patch.object(m,'fetch_ref',return_value=(case.raw_admission,{})),mock.patch.object(m,'checked_module',return_value=factory):
   self.assertEqual(REAL_REQUEST(raw,admission,case.repo,self.run,'gcloud'),case.raw_admission)
   changed=json.loads(raw);changed['steps'][0]['timeout']='301s';bad=factory.canonical(changed)+b'\n'
   with self.assertRaisesRegex(ValueError,'I5_OUTER_REQUEST_RECONSTRUCTION_CHANGED'):REAL_REQUEST(bad,admission,case.repo,self.run,'gcloud')
 def test_inner_admission_and_refs_tamper_refused(self):
  self.valid();inner=copy.deepcopy(self.inner);inner['lease']['minimumRemainingSeconds']=0;self.inner_raw=json.dumps(inner).encode()
  with self.assertRaisesRegex(ValueError,'I5_OUTER_INNER_LEASE_CHANGED'):self.valid()
 def test_request_and_asset_tamper_refused(self):
  self.valid();self.inputs['sha256']='0'*64;self.admission['cloudRequest']['sha256']='0'*64
  with self.assertRaisesRegex(ValueError,'I5_OUTER_REQUEST_BYTES_CHANGED'):self.valid()
 def test_prior_success_provider_and_recipe_tamper_refused(self):
  self.valid();inner=copy.deepcopy(self.inner);inner['priorQualifications'][0]['sourceRevision']='f'*40;self.inner_raw=json.dumps(inner).encode()
  with self.assertRaisesRegex(ValueError,'I5_OUTER_PRIOR_SOURCE_CHANGED'):self.valid()
  request={'source':{'connectedRepository':{'repository':m.REPOSITORY,'revision':m.E7_SOURCE}},'serviceAccount':m.ACCOUNT,'timeout':'1800s','options':{'logging':'CLOUD_LOGGING_ONLY'},'steps':[{'id':'q','name':'fixed'}]}
  native={**copy.deepcopy(request),'id':m.VERIFIER,'projectId':'veyviz-staging','status':'SUCCESS','steps':[{'id':'q','name':'fixed','status':'SUCCESS'}]};command=lambda args:json.dumps(native).encode();step_hash=lambda *args:'same'
  m.provider(m.VERIFIER,json.dumps(request).encode(),m.E7_SOURCE,'SUCCESS',command,'gcloud',step_hash)
  native['status']='WORKING'
  with self.assertRaisesRegex(ValueError,'I5_OUTER_PROVIDER_CHANGED'):m.provider(m.VERIFIER,json.dumps(request).encode(),m.E7_SOURCE,'SUCCESS',command,'gcloud',step_hash)
 def test_partial_qualification_named_oracle_tamper_refused(self):
  self.assertEqual(m.metadata_stamp('2026-11-07T00:51:39+0000'),m.stamp('2026-11-07T00:51:39Z'))
  for invalid in ('2026-11-07T00:51:39','2026-11-07T00:51:39+0100','2026-11-07T99:51:39+0000'):
   with self.assertRaisesRegex(ValueError,'I5_OUTER_UTC_REQUIRED'):m.metadata_stamp(invalid)
  m.python_count(b'Ran 7 tests in 0.1s\n\nOK\n',7)
  with self.assertRaisesRegex(ValueError,'I5_OUTER_PYTHON_ORACLE'):m.python_count(b'Ran 7 tests in 0.1s\n\nOK (skipped=1)\n',7)
  m.tap_count(b'# tests 7\n# pass 7\n# fail 0\n# skipped 0\n',7)
  with self.assertRaisesRegex(ValueError,'I5_OUTER_TAP_ORACLE'):m.tap_count(b'# tests 7\n# pass 6\n# fail 1\n# skipped 0\n',7)
  recipe=copy.deepcopy(self.recipe)
  for entry in recipe['priorRequests']:
   if entry['providerId']==m.VERIFIER:entry['reference']['sha256']=m.VERIFIER_REQUEST
   if entry['providerId']==m.REFERENCE:entry['reference']['sha256']=m.REFERENCE_REQUEST
  partial={'sha256':m.E7_REQUEST};counts={'baseline':8,'collector':3,'effect':16,'factory':6,'floor':3,'phase':3,'producer':6,'proof':7,'capsule':6,'verifier':21};bad=[None];seen=[]
  def obj(uri,*args):
   name=uri.rsplit('/',1)[-1]
   if name.endswith('.status'):
    seen.append(uri);return b'1' if bad[0]==name else b'0'
   if name=='summary.json':return json.dumps({'kind':'i5-current-producer-factory-source-summary-v1','verifier':21,'proof':7,'capsule':6,'factory':6,'floor':3,'phase':3,'effect':16,'collector':3,'producer':6,'baseline':8,'skipped':0,'sourceFixtureOnly':True,'runtimeAcceptance':False}).encode()
   label=name.split('.')[0];n=counts[label]
   return (f'# tests {n}\n# pass {n}\n# fail 0\n# skipped 0\n' if name.endswith('.tap') else f'Ran {n} tests in 0.1s\n\nOK\n').encode()
  def fetch(ref,uri,*args):return (b'Ran 6 tests' if m.REFERENCE in uri else b'whole79 request',{})
  with mock.patch.object(m,'fetch_ref',side_effect=fetch),mock.patch.object(m,'provider',return_value=({},{})),mock.patch.object(m,'object_from_build',side_effect=obj):
   REAL_KNOWN(recipe,partial,self.repo,self.run,'gcloud',lambda *a:'fixed')
   for name in ('owner-unit.status','owner-compare.status'):
    self.assertTrue(any('/'+m.REFERENCE+'/' in uri and uri.endswith('/'+name) for uri in seen))
   for name in ('baseline.log.status','owner-unit.status','owner-compare.status'):
    bad[0]=name
    with self.assertRaisesRegex(ValueError,'I5_OUTER_QUALIFICATION_STATUS'):REAL_KNOWN(recipe,partial,self.repo,self.run,'gcloud',lambda *a:'fixed')
 def test_executor_qualification_tamper_refused(self):
  counts={'q-factory':9,'q-baseline':8,'q-outer':18,'q-legacy':13,'q-assets':7};expected=b'fixed executor request';q=types.SimpleNamespace(request_bytes=lambda *a:expected,SOURCE_FILES=())
  def obj(uri,*_):
   name=uri.rsplit('/',1)[-1]
   if name.endswith('.status'):return b'0'
   if name=='summary.json':return json.dumps({'kind':'i5-executor-source-summary-v1','factory':9,'baseline':8,'outer':18,'legacy':13,'assets':7,'tests':55,'skipped':0,'sourceFixtureOnly':True,'runtimeAcceptance':False,'exitCode':0}).encode()
   stage=name.removesuffix('.json');count=counts[stage];return json.dumps({'kind':'i5-executor-source-stage-v1','stage':stage,'tests':count,'expected':count,'failures':0,'errors':0,'skipped':0,'expectedFailures':0,'unexpectedSuccesses':0,'exitCode':0,'sourceFixtureOnly':True,'runtimeAcceptance':False}).encode()
  with mock.patch.object(m,'fetch_ref',return_value=(expected,{})) as fetch,mock.patch.object(m,'checked_module',return_value=q),mock.patch.object(m,'provider',return_value=({},{})),mock.patch.object(m,'status_zero'),mock.patch.object(m,'object_from_build',side_effect=obj):
   REAL_EXECUTOR(self.recipe,self.qid,self.repo,self.run,'gcloud',lambda *a:'fixed')
   fetch.return_value=(b'tampered request',{})
   with self.assertRaisesRegex(ValueError,'I5_OUTER_EXECUTOR_REQUEST_CHANGED'):REAL_EXECUTOR(self.recipe,self.qid,self.repo,self.run,'gcloud',lambda *a:'fixed')
   fetch.return_value=(expected,{});q.SOURCE_FILES=('fixed-input',)
   def different(args):return b'cloud' if args[-1].startswith(m.SOURCE+':') else b'executor'
   with self.assertRaisesRegex(ValueError,'I5_OUTER_CLOUD_EXECUTOR_INPUT_CHANGED'):REAL_EXECUTOR(self.recipe,self.qid,self.repo,different,'gcloud',lambda *a:'fixed')
 def test_lease_and_target_tamper_refused(self):
  for key,value,code in [('region','global','I5_OUTER_TARGET_CHANGED'),('sendAuthorized',True,'I5_OUTER_AUTHORITY_CHANGED')]:
   self.valid();original=self.admission[key];self.admission[key]=value
   with self.assertRaisesRegex(ValueError,code):self.valid()
   self.admission[key]=original
  self.valid();self.admission['completeNotAfter']=(self.now+datetime.timedelta(seconds=8669)).isoformat().replace('+00:00','Z')
  with self.assertRaisesRegex(ValueError,'I5_OUTER_LEASE_CHANGED'):self.valid()
 def test_once_journal_refuses_duplicate_submission(self):
  self.valid();original=self.run;self.run=lambda args:b'[{"id":"prior"}]' if any(str(x).startswith('--filter=tags=') for x in args) else original(args)
  with self.assertRaisesRegex(ValueError,'I5_OUTER_PRIOR_RUN_REFUSED'):self.valid()
  self.run=original;self.valid()
  bridge=load('bridge_outer',HERE.parent/'mobile-csa-bridge-control.py');request={'source':self.admission['source'],'serviceAccount':m.ACCOUNT,'timeout':'10800s'};raw=json.dumps(request).encode();path=self.repo/'outer.json';path.write_text(json.dumps(self.admission));inputs={'admissionPath':str(path),'admissionSha256':bridge.digest(path.read_bytes()),'sourceRevision':self.rev,'caller':self.inputs['caller'],'uri':'gs://example/request','generation':'1','sha256':bridge.digest(raw),'execute':True};posts=[]
  fake=lambda args: self.inputs['caller'].encode() if 'auth' in args else raw
  helper=types.SimpleNamespace(scoped_evidence_run=lambda run:run,validate_request_bytes=lambda *a:None,validate_journal_scope=lambda *a:None,validate_lease=lambda *a:None)
  with mock.patch.object(bridge,'validate'),mock.patch.object(bridge,'current_producer_admission',return_value=helper),mock.patch.dict('os.environ',{},clear=True):
   result=bridge.submit(inputs,self.repo,run=fake,send=lambda body,token,region:posts.append(body) or {'metadata':{'build':{'id':'id','status':'QUEUED'}}},now=lambda:self.now);self.assertTrue(result['submitted'])
   with self.assertRaisesRegex(ValueError,'BRIDGE_PRIOR_SUBMISSION_REQUIRES_ROOT_RECONCILIATION'):bridge.submit(inputs,self.repo,run=fake,send=lambda *a,**k:None,now=lambda:self.now)
  self.assertEqual(posts,[raw])

 def test_refusal_diagnostic_allowlists_codes_and_redacts_unknown_data(self):
  bridge=load('diagnostic_bridge_redaction',HERE.parent/'mobile-csa-bridge-control.py')
  d={'stage':'final_validation','started':bridge.time.monotonic(),'startNotAfter':(self.now-datetime.timedelta(seconds=1)).isoformat().replace('+00:00','Z'),'completeNotAfter':(self.now+datetime.timedelta(seconds=8669)).isoformat().replace('+00:00','Z'),'intentCreated':False,'postStarted':False}
  value=bridge.safe_submission_refusal(ValueError('I5_OUTER_LEASE_CHANGED'),d,self.now)
  self.assertEqual(value['code'],'I5_OUTER_LEASE_CHANGED');self.assertEqual(value['stage'],'final_validation');self.assertTrue(value['startNotAfterPassed']);self.assertFalse(value['recoveryReserveRemaining']);self.assertFalse(value['intentCreated']);self.assertFalse(value['postStarted'])
  for error in (ValueError('secret-provider-response'),RuntimeError('secret-provider-response'),ValueError('BRIDGE_UNREVIEWED_SECRET')):
   safe=bridge.safe_submission_refusal(error,d,self.now);self.assertEqual(safe['code'],'unclassified');self.assertNotIn('secret',json.dumps(safe).lower())
  import ast,contextlib,io,sys
  main=next(node for node in ast.parse((HERE.parent/'mobile-csa-bridge-control.py').read_text()).body if isinstance(node,ast.If) and isinstance(node.test,ast.Compare) and isinstance(node.test.left,ast.Name) and node.test.left.id=='__name__')
  argv=['control','--uri','fixture','--generation','1','--sha256','a'*64,'--admissionPath','fixture','--admissionSha256','b'*64,'--sourceRevision','c'*40,'--caller','fixture','--parentPid','7','--execute','true']
  errors=[(bridge.urllib.error.HTTPError('https://private-original-error-sentinel',400,'private-original-error-sentinel',{'private-header':'private-original-error-sentinel'},io.BytesIO(b'private-original-error-sentinel')),'http_error',400),(bridge.urllib.error.URLError('private-original-error-sentinel'),'url_error',None),(TimeoutError('private-original-error-sentinel'),'timeout',None),(RuntimeError('private-original-error-sentinel'),'other',None)]
  for error,kind,status in errors:
   with self.subTest(post_kind=kind):
    def fail_post(*args,**kwargs):
     kwargs['diagnostic'].update(i5Current=True,stage='post',started=bridge.time.monotonic(),startNotAfter=self.admission['startNotAfter'],completeNotAfter=self.admission['completeNotAfter'],intentCreated=True,postStarted=True)
     raise error
    namespace=dict(vars(bridge),__name__='__main__',submit=fail_post);stderr=io.StringIO()
    with mock.patch.object(sys,'argv',argv),mock.patch.dict(bridge.os.environ,{'VEYVIZ_MOBILE_CSA_CANONICAL_PARENT':'7:'+bridge.WRAPPER}),contextlib.redirect_stderr(stderr):
     with self.assertRaises(SystemExit) as exit_result:exec(compile(ast.Module(body=[main],type_ignores=[]),'<actual-control-main>','exec'),namespace)
    self.assertEqual(exit_result.exception.code,1);lines=stderr.getvalue().splitlines();self.assertEqual(lines[-1],'MOBILE_CSA_BRIDGE_CONTROL_REFUSED');safe=json.loads(lines[0]);self.assertEqual(safe['code'],'unclassified');self.assertEqual(safe['postFailureKind'],kind);self.assertEqual(safe['postHttpStatus'],status);self.assertTrue(safe['intentCreated']);self.assertTrue(safe['postStarted']);self.assertNotIn('Traceback',stderr.getvalue());self.assertNotIn('private-original-error-sentinel',stderr.getvalue())
    safe=bridge.safe_submission_refusal(error,d,self.now);self.assertIsNone(safe['postFailureKind']);self.assertIsNone(safe['postHttpStatus'])
  for deadline in ['<missing>',None,3,[],{},'invalid']:
   with self.subTest(deadline=deadline):
    def fail_submit(*args,**kwargs):
     kwargs['diagnostic'].update(i5Current=True,stage='initial_validation',started=bridge.time.monotonic(),startNotAfter=deadline,completeNotAfter=deadline,intentCreated=False,postStarted=False)
     if deadline=='<missing>':kwargs['diagnostic'].pop('startNotAfter');kwargs['diagnostic'].pop('completeNotAfter')
     raise RuntimeError('private-original-error-sentinel')
    namespace=dict(vars(bridge),__name__='__main__',submit=fail_submit);stderr=io.StringIO()
    with mock.patch.object(sys,'argv',argv),mock.patch.dict(bridge.os.environ,{'VEYVIZ_MOBILE_CSA_CANONICAL_PARENT':'7:'+bridge.WRAPPER}),contextlib.redirect_stderr(stderr):
     with self.assertRaises(SystemExit) as exit_result:exec(compile(ast.Module(body=[main],type_ignores=[]),'<actual-control-main>','exec'),namespace)
    self.assertEqual(exit_result.exception.code,1);lines=stderr.getvalue().splitlines();self.assertEqual(lines[-1],'MOBILE_CSA_BRIDGE_CONTROL_REFUSED');value=json.loads(lines[0]);self.assertEqual(value['code'],'unclassified');self.assertIsNone(value['startNotAfterPassed']);self.assertIsNone(value['recoveryReserveRemaining']);self.assertFalse(value['intentCreated']);self.assertFalse(value['postStarted']);self.assertNotIn('Traceback',stderr.getvalue());self.assertNotIn('private-original-error-sentinel',stderr.getvalue())
 def test_each_real_submit_validation_refuses_before_intent_or_post(self):
  bridge=load('diagnostic_bridge_boundaries',HERE.parent/'mobile-csa-bridge-control.py')
  for fail_at,expected in [(1,'initial_validation'),(2,'final_validation'),(3,'producer_final_validation')]:
   with self.subTest(fail_at=fail_at),tempfile.TemporaryDirectory() as directory:
    path=pathlib.Path(directory)/'admission.json';admission={'kind':bridge.I5_CURRENT_PRODUCER_KIND,'source':{'fixed':'source'},'buildServiceAccount':'fixed-account','recipe':{'runId':'fixture'}};raw=json.dumps(admission).encode();path.write_bytes(raw)
    request=json.dumps({'source':admission['source'],'serviceAccount':admission['buildServiceAccount'],'timeout':'10800s'}).encode();inputs={'admissionPath':str(path),'admissionSha256':hashlib.sha256(raw).hexdigest(),'execute':True,'caller':'fixture','uri':'fixture','generation':'1','sha256':hashlib.sha256(request).hexdigest(),'sourceRevision':'a'*40};diagnostic={};calls=[]
    def validate(*args):
     calls.append(True)
     if len(calls)==fail_at:raise ValueError('I5_OUTER_LEASE_CHANGED')
    helper=types.SimpleNamespace(scoped_evidence_run=lambda run:run,validate_request_bytes=lambda *a:None,validate_journal_scope=lambda *a:None,validate_lease=lambda *a:None)
    def command(args):return b'fixture' if 'auth' in args else request
    with mock.patch.object(bridge,'validate',side_effect=validate),mock.patch.object(bridge,'current_producer_admission',return_value=helper),mock.patch.dict(bridge.os.environ,{'CLOUDSDK_AUTH_ACCESS_TOKEN':'fixture-only'}):
     sent=mock.Mock()
     with self.assertRaisesRegex(ValueError,'^I5_OUTER_LEASE_CHANGED$'):bridge.submit(inputs,pathlib.Path(directory),run=command,send=sent,now=lambda:self.now,diagnostic=diagnostic)
     self.assertEqual(diagnostic['stage'],expected);self.assertFalse(diagnostic['intentCreated']);self.assertFalse(diagnostic['postStarted']);sent.assert_not_called();self.assertEqual(sorted(x.name for x in pathlib.Path(directory).iterdir()),['admission.json'])
 def test_diagnostic_does_not_skip_any_validation_or_change_once_only_request(self):
  bridge=load('diagnostic_bridge_once',HERE.parent/'mobile-csa-bridge-control.py')
  with tempfile.TemporaryDirectory() as directory:
   path=pathlib.Path(directory)/'admission.json';admission={'kind':bridge.I5_CURRENT_PRODUCER_KIND,'source':{'fixed':'source'},'buildServiceAccount':'fixed-account','recipe':{'runId':'fixture'}};raw=json.dumps(admission).encode();path.write_bytes(raw)
   request=json.dumps({'source':admission['source'],'serviceAccount':admission['buildServiceAccount'],'timeout':'10800s'}).encode();inputs={'admissionPath':str(path),'admissionSha256':hashlib.sha256(raw).hexdigest(),'execute':True,'caller':'fixture','uri':'fixture','generation':'1','sha256':hashlib.sha256(request).hexdigest(),'sourceRevision':'a'*40};diagnostic={};helper=types.SimpleNamespace(scoped_evidence_run=lambda run:run,validate_request_bytes=lambda *a:None,validate_journal_scope=lambda *a:None,validate_lease=lambda *a:None)
   def command(args):return b'fixture' if 'auth' in args else request
   sent=mock.Mock(return_value={'name':'fixture-operation','metadata':{'build':{'id':'fixture','status':'QUEUED'}}})
   with mock.patch.object(bridge,'validate') as validation,mock.patch.object(bridge,'current_producer_admission',return_value=helper),mock.patch.dict(bridge.os.environ,{'CLOUDSDK_AUTH_ACCESS_TOKEN':'fixture-only'}):
    result=bridge.submit(inputs,pathlib.Path(directory),run=command,send=sent,now=lambda:self.now,diagnostic=diagnostic);self.assertTrue(result['submitted']);self.assertEqual(validation.call_count,3);sent.assert_called_once_with(request,'fixture-only',region='asia-south1');self.assertTrue(diagnostic['intentCreated']);self.assertTrue(diagnostic['postStarted'])
    with self.assertRaisesRegex(ValueError,'BRIDGE_PRIOR_SUBMISSION_REQUIRES_ROOT_RECONCILIATION'):bridge.submit(inputs,pathlib.Path(directory),run=command,send=sent,now=lambda:self.now,diagnostic={})
    self.assertEqual(sent.call_count,1)

  # Provider reads and intent persistence may consume the admission reserve.
  for boundary in ('start','reserve'):
   for crossing in ('none','final-read','intent-write'):
    with self.subTest(boundary=boundary,crossing=crossing),tempfile.TemporaryDirectory() as directory:
     clock=[self.now];admission=copy.deepcopy(self.admission)
     admission['startNotAfter']=(self.now+datetime.timedelta(seconds=1 if boundary=='start' else 300)).isoformat().replace('+00:00','Z')
     admission['completeNotAfter']=(self.now+datetime.timedelta(seconds=8671 if boundary=='reserve' else 9000)).isoformat().replace('+00:00','Z')
     m.validate_lease(admission,clock[0])
     path=pathlib.Path(directory)/'admission.json';raw=json.dumps(admission).encode();path.write_bytes(raw)
     request=json.dumps({'source':admission['source'],'serviceAccount':admission['buildServiceAccount'],'timeout':'10800s'}).encode()
     inputs={'admissionPath':str(path),'admissionSha256':hashlib.sha256(raw).hexdigest(),'execute':True,'caller':self.inputs['caller'],'uri':'fixture','generation':'1','sha256':hashlib.sha256(request).hexdigest(),'sourceRevision':self.rev}
     helper=types.SimpleNamespace(scoped_evidence_run=lambda run:run,validate_request_bytes=lambda *a:None,validate_journal_scope=lambda *a:None,validate_lease=m.validate_lease)
     reads=[];diagnostic={};sent=mock.Mock(return_value={'metadata':{'build':{'id':'fixture','status':'QUEUED'}}});real_dump=json.dump
     def command(args):
      if 'auth' in args:return self.inputs['caller'].encode()
      reads.append(True)
      if len(reads)==2 and crossing=='final-read':clock[0]+=datetime.timedelta(seconds=2)
      return request
     def persist(*args,**kwargs):
      value=real_dump(*args,**kwargs)
      if crossing=='intent-write':clock[0]+=datetime.timedelta(seconds=2)
      return value
     def validated(*args):m.validate_lease(args[1],args[3])
     with mock.patch.object(bridge,'validate',side_effect=validated),mock.patch.object(bridge,'current_producer_admission',return_value=helper),mock.patch.object(bridge.json,'dump',side_effect=persist),mock.patch.dict(bridge.os.environ,{'CLOUDSDK_AUTH_ACCESS_TOKEN':'fixture-only'}):
      if crossing=='none':
       self.assertTrue(bridge.submit(inputs,pathlib.Path(directory),run=command,send=sent,now=lambda:clock[0],diagnostic=diagnostic)['submitted']);sent.assert_called_once_with(request,'fixture-only',region='asia-south1')
      else:
       with self.assertRaisesRegex(ValueError,'^I5_OUTER_LEASE_CHANGED$'):bridge.submit(inputs,pathlib.Path(directory),run=command,send=sent,now=lambda:clock[0],diagnostic=diagnostic)
       sent.assert_not_called();self.assertFalse(diagnostic['postStarted'])
       self.assertEqual(diagnostic['intentCreated'],crossing=='intent-write')
       self.assertEqual(diagnostic['stage'],'producer_pre_intent_lease' if crossing=='final-read' else 'producer_pre_post_lease')
       intents=list(pathlib.Path(directory).glob('*.intent.actual.json'));self.assertEqual(len(intents),1 if crossing=='intent-write' else 0)
       if intents:self.assertTrue(json.loads(intents[0].read_bytes())['noAutomaticRetry'])

  import io
  for region,endpoint in [('global',bridge.ENDPOINT),('asia-south1','https://cloudbuild.googleapis.com/v1/projects/veyviz-staging/locations/asia-south1/builds?projectId=veyviz-staging')]:
   with self.subTest(region=region),mock.patch.object(bridge.urllib.request,'urlopen',return_value=io.BytesIO(b'{}')) as opened:
    self.assertEqual(bridge.post(request,'fixture-only',region=region),{});opened.assert_called_once();actual=opened.call_args.args[0]
    self.assertEqual(actual.full_url,endpoint);self.assertEqual(actual.get_method(),'POST');self.assertEqual(actual.data,request);self.assertEqual(actual.get_header('Authorization'),'Bearer fixture-only');self.assertEqual(actual.get_header('Content-type'),'application/json');self.assertEqual(opened.call_args.kwargs,{'timeout':60})
  with mock.patch.object(bridge.urllib.request,'urlopen') as opened:
   with self.assertRaisesRegex(ValueError,'^BRIDGE_POST_REGION_REFUSED$'):bridge.post(request,'fixture-only',region='unreviewed')
   opened.assert_not_called()

 def test_scoped_immutable_bytes_reused_only_after_validation(self):
  raw=b'authenticated';uri='gs://veyviz-staging-release-evidence/test';ref={'uri':uri,'generation':'1','sha256':hashlib.sha256(raw).hexdigest(),'bytes':len(raw)};hits=[];generation=['1']
  def call(args):
   hits.append(args)
   if 'describe' in args:return json.dumps({'generation':generation[0],'bucket':'veyviz-staging-release-evidence','name':'test','size':len(raw),'md5_hash':__import__('base64').b64encode(hashlib.md5(raw).digest()).decode()}).encode()
   return raw
  run=m.scoped_evidence_run(call);self.assertEqual(REAL_FETCH(ref,uri,run,'gcloud')[0],raw);self.assertEqual(REAL_FETCH(ref,uri,run,'gcloud')[0],raw);self.assertEqual(sum('cat' in x for x in hits),1);self.assertEqual(sum('describe' in x for x in hits),2)
  bad=copy.deepcopy(ref);bad['sha256']='0'*64
  with self.assertRaisesRegex(ValueError,'I5_OUTER_OBJECT_CHANGED'):REAL_FETCH(bad,uri,run,'gcloud')
  generation[0]='2'
  with self.assertRaisesRegex(ValueError,'I5_OUTER_METADATA_CHANGED'):REAL_FETCH(ref,uri,run,'gcloud')
  generation[0]='1';key=next(iter(run.cache));run.cache[key]=(b'corrupt',run.cache[key][1])
  with self.assertRaisesRegex(ValueError,'I5_OUTER_CACHE_CHANGED'):REAL_FETCH(ref,uri,run,'gcloud')
  state={'generation':'1','body':b'one'};calls=[];native={'startTime':'2026-11-07T00:00:00Z','finishTime':'2026-11-07T01:00:00Z'}
  def live(args):
   calls.append(args);body=state['body']
   if 'describe' in args:return json.dumps({'generation':state['generation'],'bucket':'veyviz-staging-release-evidence','name':'test','size':len(body),'md5_hash':__import__('base64').b64encode(hashlib.md5(body).digest()).decode(),'creation_time':'2026-11-07T00:51:39+0000'}).encode()
   return body
  current=m.scoped_evidence_run(live);self.assertEqual(m.object_from_build(uri,native,current,'gcloud'),b'one');self.assertEqual(m.object_from_build(uri,native,current,'gcloud'),b'one');self.assertEqual(sum('cat' in x for x in calls),1)
  state.update(generation='2',body=b'two');self.assertEqual(m.object_from_build(uri,native,current,'gcloud'),b'two');self.assertEqual(sum('cat' in x for x in calls),2)
  with self.assertRaisesRegex(ValueError,'I5_OUTER_QUALIFICATION_STATUS'):m.status_zero('gs://veyviz-staging-release-evidence/','test',native,current,'gcloud')
 def test_scoped_success_provider_cache_is_keyed_and_per_invocation(self):
  request={'source':{'connectedRepository':{'repository':m.REPOSITORY,'revision':m.E7_SOURCE}},'serviceAccount':m.ACCOUNT,'timeout':'1800s','options':{'logging':'CLOUD_LOGGING_ONLY'},'steps':[{'id':'q','name':'fixed'}]};raw=json.dumps(request).encode();native={**copy.deepcopy(request),'id':m.VERIFIER,'projectId':'veyviz-staging','status':'SUCCESS','steps':[{'id':'q','name':'fixed','status':'SUCCESS'}]};hits=[]
  def call(args):hits.append(args);return json.dumps(native).encode()
  run=m.scoped_evidence_run(call);m.provider(m.VERIFIER,raw,m.E7_SOURCE,'SUCCESS',run,'gcloud',lambda *a:'same');m.provider(m.VERIFIER,raw,m.E7_SOURCE,'SUCCESS',run,'gcloud',lambda *a:'same');self.assertEqual(len(hits),1)
  with self.assertRaisesRegex(ValueError,'I5_OUTER_PROVIDER_CHANGED'):m.provider(m.VERIFIER,raw,'f'*40,'SUCCESS',run,'gcloud',lambda *a:'same')
  self.assertEqual(len(hits),2)
  with self.assertRaisesRegex(ValueError,'I5_OUTER_PROVIDER_STEPS_CHANGED'):m.provider(m.VERIFIER,raw,m.E7_SOURCE,'SUCCESS',run,'gcloud',lambda steps,source,*rest:'native' if rest else 'request')
  self.assertEqual(len(hits),2);m.provider(m.VERIFIER,raw,m.E7_SOURCE,'SUCCESS',m.scoped_evidence_run(call),'gcloud',lambda *a:'same');self.assertEqual(len(hits),3)
 def test_scoped_run_keeps_mutable_checks_and_admission_guards_live(self):
  self.valid();wrapped=m.scoped_evidence_run(self.run);calls=[]
  def changed(args):
   calls.append(args)
   if 'list' in args:return b'[{"id":"active"}]'
   return self.run(args)
  wrapped=m.scoped_evidence_run(changed)
  with self.assertRaisesRegex(ValueError,'I5_OUTER_ACTIVE_BUILD_REFUSED'):m.validate_outer(self.inputs,self.admission,self.repo,self.now,wrapped,'gcloud','wrapper.ps1','dispatcher.ps1','control.py',lambda *a:'fixed')
  def prior_run(args):
   if 'list' in args and any(str(value).startswith('--filter=tags=') for value in args):return b'[{"id":"prior"}]'
   return self.run(args)
  with self.assertRaisesRegex(ValueError,'I5_OUTER_PRIOR_RUN_REFUSED'):m.validate_outer(self.inputs,self.admission,self.repo,self.now,m.scoped_evidence_run(prior_run),'gcloud','wrapper.ps1','dispatcher.ps1','control.py',lambda *a:'fixed')
  self.assertTrue(any('list' in x for x in calls));self.valid();old=self.admission['startNotAfter'];self.admission['startNotAfter']=(self.now-datetime.timedelta(seconds=1)).isoformat().replace('+00:00','Z')
  with self.assertRaisesRegex(ValueError,'I5_OUTER_LEASE_CHANGED'):self.valid()
  self.admission['startNotAfter']=old;self.valid()
  def wrong_source(args):
   if args[-1]=='HEAD':return ('f'*40+'\n').encode()
   return self.run(args)
  with self.assertRaisesRegex(ValueError,'I5_OUTER_EXECUTOR_CHANGED'):m.validate_outer(self.inputs,self.admission,self.repo,self.now,m.scoped_evidence_run(wrong_source),'gcloud','wrapper.ps1','dispatcher.ps1','control.py',lambda *a:'fixed')
  self.valid();self.admission['completeNotAfter']=(self.now+datetime.timedelta(seconds=8669)).isoformat().replace('+00:00','Z')
  with self.assertRaisesRegex(ValueError,'I5_OUTER_LEASE_CHANGED'):self.valid()

 def v2_real_fixture(self):
  import base64,os,shutil
  directory=pathlib.Path(os.environ['I5_OUTER_QUALIFICATION_FIXTURES'])
  owner_request=pathlib.Path(os.environ['I5_OWNER_QUALIFICATION_REQUEST']).read_bytes()
  files={m.E7:(directory/'b1ea.request.json').read_bytes(),m.REFERENCE:(directory/'e617.request.json').read_bytes(),m.OWNER_QUALIFICATION:owner_request}
  index=(directory/'expected-indexes.json').read_bytes()
  self.assertEqual(hashlib.sha256(files[m.E7]).hexdigest(),m.E7_REQUEST);self.assertEqual(hashlib.sha256(files[m.REFERENCE]).hexdigest(),m.REFERENCE_REQUEST);self.assertEqual(hashlib.sha256(owner_request).hexdigest(),m.OWNER_REQUEST);self.assertEqual(hashlib.sha256(index).hexdigest(),m.INDEX_SHA)
  for name in ['current-producer-request-factory.py','current-producer-executor-q-request.py']:
   path=self.repo/'tools/deploy/i5-original17'/name;path.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(HERE/name,path)
  factory=load('full_v2_factory',self.repo/'tools/deploy/i5-original17/current-producer-request-factory.py')
  q=load('full_v2_q',self.repo/'tools/deploy/i5-original17/current-producer-executor-q-request.py')
  for name in factory.ASSETS:
   path=self.repo/'tools/deploy/i5-original17'/name;path.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(HERE/name,path)
  for name in factory.SOURCE_FILES:
   path=self.repo/name;path.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(HERE.parents[2]/name,path)
  qbytes=q.request_bytes(self.rev,self.tree);files[self.qid]=qbytes
  def ref(uri,raw):return {'uri':uri,'generation':'10','sha256':hashlib.sha256(raw).hexdigest(),'bytes':len(raw)}
  self.recipe['priorRequests']=[{'providerId':bid,'reference':ref(self.prefix+'prior-requests/'+bid+'.json',raw)} for bid,raw in files.items()]
  self.recipe['expectedIndex']=ref(self.prefix+'expected-indexes.json',index)
  self.inner.update({'kind':'i5-current-prerequisite-effect-admission-v2','source':{'revision':factory.SOURCE,'tree':factory.TREE},'runId':self.run_id,'baseline':{},'prepared':{'expectedJobsTemplateSha256':'e'*64},'imageBindingSha256':'9414b2f5ca04a9d23430966e3017b99c1377753151e41f9f69d2d1c4efc0bf31','audit':{'sourceSha256':'7ebd762c4cbfe32c4fd67eacecbaeeb8ccc639f751ca7bfa665f260d56112bba'},'producerRequestUri':self.prefix+'request.json','expectedIndexReadback':self.recipe['expectedIndex'],'ownerAuthority':{'admitted':copy.deepcopy(factory.OWNER_ADMITTED),'renderer':{'image':factory.OWNER_ADMITTED['controllerImage'],'sourceRevision':factory.OWNER_ADMITTED['rendererSourceRevision']},'workloadsInvariantSha256':'1'*64,'runtimeInvariantSha256':'2'*64,'effectInvariantSha256':'3'*64}})
  self.inner['priorQualifications']=[{'providerId':x['providerId'],'requestSha256':x['reference']['sha256'],'sourceRevision':(m.SOURCE if x['providerId']==m.OWNER_QUALIFICATION else self.rev if x['providerId']==self.qid else m.E7_SOURCE)} for x in self.recipe['priorRequests']]
  raw_inner=json.dumps(self.inner,sort_keys=True,separators=(',',':')).encode();self.recipe['admission']=ref(self.prefix+'effect-admission.json',raw_inner)
  def git_call(args,**kwargs):
   if args[-2:]==['rev-parse','HEAD']:return (self.rev+'\n').encode()
   if args[-2:]==['rev-parse','HEAD^{tree}']:return (self.tree+'\n').encode()
   if args[-2:]==['status','--porcelain']:return b''
   if 'show' in args:
    name=args[-1].split(':',1)[1];path=self.repo/name
    return path.read_bytes()
   raise AssertionError('unexpected git command')
  with mock.patch('subprocess.check_output',side_effect=git_call):self.raw=factory.request_bytes(self.recipe,self.repo,raw_inner)
  self.inputs['generation']='10';self.admission['cloudRequest']['generation']='10';self.inputs['sha256']=hashlib.sha256(self.raw).hexdigest();self.admission['cloudRequest']['sha256']=self.inputs['sha256'];self.admission['recipe']=self.recipe;self.admission['qualification']['partialRequest']=ref(self.prefix+'qualification-requests/'+m.E7+'.json',files[m.E7])
  objects={self.inputs['uri']:self.raw,self.recipe['admission']['uri']:raw_inner,self.recipe['expectedIndex']['uri']:index,self.admission['qualification']['partialRequest']['uri']:files[m.E7]}
  for entry in self.recipe['priorRequests']:objects[entry['reference']['uri']]=files[entry['providerId']]
  def enc(x):return json.dumps(x,sort_keys=True,separators=(',',':')).encode()
  e7base='gs://veyviz-staging-release-evidence/release-evidence/i5-current-producer-factory-2f3-source/'+m.E7+'/i5-current-control-source/'
  for name in ['source.status','setup.status','tests.status','cleanup.status','syntax.log.status','verifier-syntax.log.status']:objects[e7base+name]=b'0'
  for name,count in [('baseline',8),('collector',3),('effect',16),('factory',6),('floor',3),('phase',3),('producer',6)]:objects[e7base+name+'.log.status']=b'0';objects[e7base+name+'.log']=('Ran '+str(count)+' tests in 0.1s\n\nOK\n').encode()
  for name,count in [('verifier',21),('proof',7),('capsule',6)]:objects[e7base+name+'.tap.status']=b'0';objects[e7base+name+'.tap']=('\n'.join('# '+k+' '+str(v) for k,v in [('tests',count),('pass',count),('fail',0),('skipped',0)])+'\n').encode()
  objects[e7base+'summary.json']=enc({'kind':'i5-current-producer-factory-source-summary-v1','verifier':21,'proof':7,'capsule':6,'factory':6,'floor':3,'phase':3,'effect':16,'collector':3,'producer':6,'baseline':8,'skipped':0,'sourceFixtureOnly':True,'runtimeAcceptance':False})
  rb='gs://veyviz-staging-release-evidence/release-evidence/i5-current-real-helm-2f3-static-reference/'+m.REFERENCE+'/u1-proof-public/'
  for n in ['producer-unit.status','owner-unit.status','owner-compare.status','capture.status','setup.status','prepare.status','seal.status','cleanup.status','public-validation.status']:objects[rb+n]=b'0'
  self.assertEqual(m.SOURCE,'c391a9c329a59e6aca7d2cb8d203f18723d864ff');self.assertEqual(m.OWNER_QUALIFICATION,'b9938ff2-b26a-4fec-92b8-9937e361a508');self.assertEqual(m.OWNER_REQUEST,'df63b9412cd51db81c3aa40f5d712a71e5cff783bb681424ed8bc91fe18724f2')
  ob='gs://veyviz-staging-release-evidence/release-evidence/i5-runtime-owner-c391-source/'+m.OWNER_QUALIFICATION+'/';base=ob+'i5-current-control-source/'
  for n in ['source.status','setup.status','tests.status','worker-runtime.status','owner-tests.status','owner-cleanup.status','cleanup.status']:objects[base+n]=b'0'
  objects[base+'summary.json']=enc({'kind':'i5-current-producer-factory-source-summary-v1','verifier':21,'proof':7,'capsule':6,'factory':6,'floor':3,'phase':3,'effect':16,'collector':4,'producer':6,'baseline':8,'skipped':0,'sourceFixtureOnly':True,'runtimeAcceptance':False})
  objects[base+'owner-counts.json']=enc({'kind':'runtime-owner-source-check-v1','reader':5,'comparison':8,'invariant':7,'boundaries':12,'finalCapture':4,'skipped':0,'todo':0,'runtimeAcceptance':False});objects[base+'owner-sealed-generation.txt']=b'10';objects[ob+'private/owner-originals.sealed.json']=b'synthetic encrypted witness'
  eb='gs://veyviz-staging-release-evidence/release-evidence/i5-current-executor-qualification/'+self.qid+'/'
  for n in ['retention.status','i5-executor-q-meta/run.status','i5-executor-q-meta/fixture-cleanup.status']:objects[eb+n]=b'0'
  for name,count in [('q-factory',9),('q-baseline',8),('q-outer',18),('q-legacy',13),('q-assets',7)]:
   objects[eb+'i5-executor-q/'+name+'.status']=b'0';objects[eb+'i5-executor-q/'+name+'.json']=enc({'kind':'i5-executor-source-stage-v1','stage':name,'tests':count,'expected':count,'failures':0,'errors':0,'skipped':0,'expectedFailures':0,'unexpectedSuccesses':0,'exitCode':0,'sourceFixtureOnly':True,'runtimeAcceptance':False})
  objects[eb+'i5-executor-q/summary.json']=enc({'kind':'i5-executor-source-summary-v1','factory':9,'baseline':8,'outer':18,'legacy':13,'assets':7,'tests':55,'skipped':0,'sourceFixtureOnly':True,'runtimeAcceptance':False,'exitCode':0})
  def expand(value,bid,source,substitutions):
   import re
   if isinstance(value,str):
    value=value.replace('$$','\0DOLLAR\0')
    bindings={'PROJECT_ID':'veyviz-staging','BUILD_ID':bid,'_SOURCE_REVISION':source,**substitutions}
    value=re.sub(r'\$(?:\{([A-Z_][A-Z0-9_]*)\}|([A-Z_][A-Z0-9_]*)\b)',lambda match:bindings.get(match.group(1) or match.group(2),match.group(0)),value)
    return value.replace('\0DOLLAR\0','$')
   if isinstance(value,list):return [expand(x,bid,source,substitutions) for x in value]
   if isinstance(value,dict):return {k:expand(v,bid,source,substitutions) for k,v in value.items()}
   return value
  def external(args):
   if args[0]=='git':return git_call(args)
   if 'builds' in args and 'list' in args:return b'[]'
   if 'builds' in args and 'describe' in args:
    bid=args[args.index('describe')+1];request=json.loads(files[bid]);native={**request,'id':bid,'projectId':'veyviz-staging','status':'SUCCESS','startTime':'2029-12-31T23:59:00Z','finishTime':'2030-01-01T00:00:30Z','steps':[{**expand(step,bid,request['source']['connectedRepository']['revision'],request.get('substitutions',{})),'status':'SUCCESS'} for step in request['steps']]};return enc(native)
   if 'storage' in args:
    uri=next(x for x in args if str(x).startswith('gs://')).split('#')[0];raw=objects[uri]
    if 'cat' in args:return raw
    return enc({'generation':'10','bucket':'veyviz-staging-release-evidence','name':uri.split('/',3)[3],'size':len(raw),'md5_hash':base64.b64encode(hashlib.md5(raw).digest()).decode(),'creation_time':'2030-01-01T00:00:00Z'})
   raise AssertionError('unexpected synthetic external request')
  bridge=load('v2_real_steps_bridge',HERE.parent/'mobile-csa-bridge-control.py');step_hash=bridge.report_owner_summary_check_steps_sha256
  def validate():
   with mock.patch.object(m,'validate_request_bytes',new=REAL_REQUEST),mock.patch.object(m,'fetch_ref',new=REAL_FETCH),mock.patch.object(m,'verify_known_qualifications',new=REAL_KNOWN),mock.patch.object(m,'verify_executor_qualification',new=REAL_EXECUTOR),mock.patch('subprocess.check_output',side_effect=git_call):
    return m.validate_outer(self.inputs,self.admission,self.repo,self.now,external,'gcloud','wrapper.ps1','dispatcher.ps1','control.py',step_hash)
  def rebind(reconstruct=False):
   raw=json.dumps(self.inner,sort_keys=True,separators=(',',':')).encode();objects[self.recipe['admission']['uri']]=raw;self.recipe['admission']['sha256']=hashlib.sha256(raw).hexdigest();self.recipe['admission']['bytes']=len(raw)
   if reconstruct:
    with mock.patch('subprocess.check_output',side_effect=git_call):self.raw=factory.request_bytes(self.recipe,self.repo,raw)
    objects[self.inputs['uri']]=self.raw;self.inputs['sha256']=hashlib.sha256(self.raw).hexdigest();self.admission['cloudRequest']['sha256']=self.inputs['sha256']
  return validate,objects,base,rebind
 def test_v2_real_factory_and_outer_valid_first_source_and_prior_negatives(self):
  validate,objects,base,rebind=self.v2_real_fixture();self.assertIsNone(validate())
  old=self.admission['source']['connectedRepository']['revision'];self.admission['source']['connectedRepository']['revision']=m.E7_SOURCE
  with self.assertRaisesRegex(ValueError,'I5_OUTER_TARGET_CHANGED'):validate()
  self.admission['source']['connectedRepository']['revision']=old
  saved_recipe=copy.deepcopy(self.recipe);saved_inner=copy.deepcopy(self.inner)
  self.recipe['priorRequests']=[x for x in self.recipe['priorRequests'] if x['providerId']!=m.OWNER_QUALIFICATION];self.inner['priorQualifications']=[x for x in self.inner['priorQualifications'] if x['providerId']!=m.OWNER_QUALIFICATION];rebind()
  with self.assertRaisesRegex(ValueError,'I5_FACTORY_OWNER_QUALIFICATION_REQUIRED'):validate()
  self.recipe.clear();self.recipe.update(saved_recipe);self.inner=copy.deepcopy(saved_inner);rebind(reconstruct=True);self.assertIsNone(validate())
  extra='dddddddd-dddd-dddd-dddd-dddddddddddd';self.recipe['priorRequests'].append({'providerId':extra,'reference':{'uri':self.prefix+'prior-requests/'+extra+'.json','generation':'10','sha256':'e'*64,'bytes':12}});self.inner['priorQualifications'].append({'providerId':extra,'requestSha256':'e'*64,'sourceRevision':self.rev});rebind(reconstruct=True)
  with self.assertRaisesRegex(ValueError,'I5_OUTER_PRIOR_SET_CHANGED'):validate()
 def test_v2_owner_qualification_status_and_counts_refuse(self):
  validate,objects,base,rebind=self.v2_real_fixture();self.assertIsNone(validate())
  for suffix,value,reason in [('owner-tests.status',b'1','I5_OUTER_QUALIFICATION_STATUS'),('owner-counts.json',b'{}','I5_OUTER_OWNER_ORACLE_CHANGED')]:
   old=objects[base+suffix];objects[base+suffix]=value
   with self.subTest(suffix=suffix),self.assertRaisesRegex(ValueError,reason):validate()
   objects[base+suffix]=old
 def test_v2_coherent_changed_owner_prior_request_refuses(self):
  validate,objects,base,rebind=self.v2_real_fixture();self.assertIsNone(validate())
  entry=next(x for x in self.recipe['priorRequests'] if x['providerId']==m.OWNER_QUALIFICATION);entry['reference']['sha256']='0'*64
  next(x for x in self.inner['priorQualifications'] if x['providerId']==m.OWNER_QUALIFICATION)['requestSha256']='0'*64
  raw=json.dumps(self.inner,sort_keys=True,separators=(',',':')).encode();objects[self.recipe['admission']['uri']]=raw;self.recipe['admission']['sha256']=hashlib.sha256(raw).hexdigest();self.recipe['admission']['bytes']=len(raw)
  with self.assertRaisesRegex(ValueError,'I5_FACTORY_OWNER_QUALIFICATION_REQUIRED'):validate()

 def test_parallel_evidence_reads_are_bounded_complete_and_fail_closed(self):
  import base64,threading
  prefix='gs://veyviz-staging-release-evidence/evidence/'
  names=[f'item-{i}' for i in range(8)]
  bodies={name:('content-'+name).encode() for name in names}
  native={'startTime':'2026-11-07T00:00:00Z','finishTime':'2026-11-07T00:10:00Z'}
  lock=threading.Lock();barrier=threading.Barrier(4,timeout=10);state={'active':0,'peak':0,'starts':0,'bad':None};seen=[]
  def run(args):
   uri=next(x for x in args if x.startswith('gs://'));name=uri.split('/')[-1].split('#')[0];body=bodies[name]
   if 'describe' in args:
    with lock:
     state['active']+=1;state['starts']+=1;state['peak']=max(state['peak'],state['active']);first=state['starts']<=4;seen.append(('describe',name))
    if first:barrier.wait()
    return json.dumps({'generation':'123','bucket':'veyviz-staging-release-evidence','name':'evidence/'+name,'size':len(body),'md5_hash':base64.b64encode(hashlib.md5(body).digest()).decode(),'creation_time':'2026-11-07T00:05:00Z'}).encode()
   self.assertIn('cat',args);self.assertTrue(uri.endswith('#123'))
   with lock:
    seen.append(('cat',name));state['active']-=1;bad=state['bad']==name
   return b'tampered' if bad else body
  result=m.read_evidence_objects(prefix,names,native,run,'gcloud')
  self.assertEqual(result,bodies);self.assertEqual(list(result),names);self.assertEqual(state['peak'],4);self.assertEqual(state['active'],0)
  self.assertCountEqual(seen,[(op,name) for name in names for op in ('describe','cat')])
  state['bad']=names[2]
  with self.assertRaisesRegex(ValueError,'I5_OUTER_EVIDENCE_BYTES'):m.read_evidence_objects(prefix,names,native,run,'gcloud')
  with self.assertRaisesRegex(ValueError,'I5_OUTER_EVIDENCE_SET_CHANGED'):m.read_evidence_objects(prefix,[names[0],names[0]],native,run,'gcloud')
if __name__=='__main__':unittest.main()
