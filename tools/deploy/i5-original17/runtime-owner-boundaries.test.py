"""Cloud-only source qualification of the actual preflight/capture adapters."""
import copy, importlib.util, json, os, pathlib, tempfile, types, unittest
from unittest import mock

def module(name):
 path=pathlib.Path(__file__).with_name(name+'.py')
 spec=importlib.util.spec_from_file_location(name.replace('-','_'),path)
 value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value

effect=module('current-prerequisite-effect')
capture=module('runtime-owner-capture')

class PreflightBoundary(unittest.TestCase):
 def operation(self, root, events, helper):
  op=object.__new__(effect.FixedOperations)
  op.capture=root/'capture';op.capture.mkdir()
  (op.capture/'history.after.json').write_text('[{"revision":264,"status":"deployed"}]')
  op.prepared=root/'prepared';op.repository=root;op.build_id='11111111-1111-1111-1111-111111111111'
  op.admission=root/'admission.json';op.kubeconfig=root/'kubeconfig'
  run='i5-prerequisite-'+'a'*32
  op.admission.write_text(json.dumps({'kind':'i5-current-prerequisite-effect-admission-v2','runId':run,'ownerAuthority':{'bound':'reference'}}))
  op.producer=types.SimpleNamespace(validate_live_baseline=lambda *args:(events.append('static-guards') or
   dict(baselineRevision=264,baselineHash='a'*64,preparedHash='b'*64,auditBindingSha256='c'*64,deadlineEpoch=9999999999)))
  op.run_evidence=lambda *args:(events.append('request-proof') or dict(kind='i5-current-prerequisite-inflight-request-v1',runId=run,producerId=op.build_id,runtimeAcceptance=False))
  op.claim_intent=mock.Mock(side_effect=lambda:events.append('intent'))
  op.helm_on=mock.Mock(return_value='SUCCESS')
  op.verify_current_run=mock.Mock();op.safe_to_restore_off=mock.Mock(return_value=True)
  op.helm_off=mock.Mock(return_value='SUCCESS');op.capture_and_seal_final_off=mock.Mock()
  return op

 def test_valid_current_owner_proof_is_last_before_intent(self):
  events=[]
  helper=types.SimpleNamespace(capture_preflight=lambda reference,history:events.append('fresh-owner-proof'))
  with tempfile.TemporaryDirectory() as tmp, mock.patch.object(effect,'load_sibling',return_value=helper), mock.patch.dict(os.environ,{},clear=False):
   op=self.operation(pathlib.Path(tmp),events,helper)
   self.assertEqual(effect.execute(op)['status'],'PRODUCER_EVIDENCE_ONLY')
   self.assertEqual(events,['static-guards','request-proof','fresh-owner-proof','intent'])
   op.helm_on.assert_called_once();op.helm_off.assert_called_once()

 def test_refused_current_owner_proof_never_claims_or_runs_helm(self):
  helper=types.SimpleNamespace(capture_preflight=mock.Mock(side_effect=ValueError('I5_OWNER_BASELINE_CHANGED')))
  with tempfile.TemporaryDirectory() as tmp, mock.patch.object(effect,'load_sibling',return_value=helper), mock.patch.dict(os.environ,{},clear=False):
   op=self.operation(pathlib.Path(tmp),[],helper)
   with self.assertRaisesRegex(ValueError,'I5_OWNER_BASELINE_CHANGED'):effect.execute(op)
   op.claim_intent.assert_not_called();op.helm_on.assert_not_called();op.helm_off.assert_not_called()

 def test_legacy_strict_route_does_not_invoke_owner_exception(self):
  helper=types.SimpleNamespace(capture_preflight=mock.Mock())
  with tempfile.TemporaryDirectory() as tmp, mock.patch.object(effect,'load_sibling',return_value=helper):
   op=self.operation(pathlib.Path(tmp),[],helper)
   value=json.loads(op.admission.read_text());value['kind']='i5-current-prerequisite-effect-admission-v1';value.pop('ownerAuthority')
   op.admission.write_text(json.dumps(value));op.preflight()
   helper.capture_preflight.assert_not_called()

class ObservationOrder(unittest.TestCase):
 def test_complete_inputs_bracket_native_protected_and_revisions(self):
  events=[];history=[{'revision':264,'status':'deployed'}]
  reference={key:'a'*64 for key in ('workloadsInvariantSha256','runtimeInvariantSha256','effectInvariantSha256')}
  def run(args,**kwargs):
   if args[0]=='helm':events.append('history');value=history
   elif capture.NATIVE_KINDS in args:events.append('native');value={'items':[]}
   else:events.append('protected');value={'items':[]}
   return types.SimpleNamespace(returncode=0,stdout=json.dumps(value).encode())
  def finish(proof):
   events.extend(['revisions','owner-after'])
  with tempfile.TemporaryDirectory() as tmp, mock.patch.object(capture,'owned_proof',return_value=pathlib.Path(tmp)), \
       mock.patch.object(capture,'begin',side_effect=lambda proof:events.append('owner-before')), \
       mock.patch.object(capture,'finish',side_effect=finish),mock.patch.object(capture,'verify',return_value=reference), \
       mock.patch.object(capture.subprocess,'run',side_effect=run):
   capture.capture_preflight(reference,history)
  self.assertEqual(events,['history','owner-before','native','protected','revisions','owner-after','history'])

 def test_closing_owner_read_follows_controller_revisions(self):
  events=[]
  with mock.patch.object(capture,'revisions',side_effect=lambda proof:(events.append('revisions') or True)), \
       mock.patch.object(capture,'observe',side_effect=lambda proof,phase:(events.append(phase) or True)):
   capture.finish(pathlib.Path('/unused'))
  self.assertEqual(events,['revisions','after'])

 def test_failed_revision_read_never_reports_closed_bracket(self):
  with mock.patch.object(capture,'revisions',return_value=False),mock.patch.object(capture,'observe') as observe:
   with self.assertRaisesRegex(ValueError,'I5_OWNER_REVISIONS_UNAVAILABLE'):capture.finish(pathlib.Path('/unused'))
   observe.assert_not_called()

class ChartIdentity(unittest.TestCase):
 def chart(self):
  return dict(metadata={'name':'veyviz-hub'},values={'immutable':True},schema='schema',schemamodtime='fixed',lock=None,
   modtime='2026-11-07T13:00:00Z',templates=[dict(name='templates/a.yaml',data='YQ==',modtime='2026-11-07T13:00:00Z')],
   files=[dict(name='files/a',data='Yg==',modtime='2026-11-07T13:00:00Z')])
 def test_only_validated_filesystem_times_can_change(self):
  before=self.chart();after=copy.deepcopy(before)
  for value in [after,*after['templates'],*after['files']]:value['modtime']='2026-11-07T14:00:00.123456Z'
  self.assertEqual(effect.chart_identity(before),effect.chart_identity(after))
  for fraction in ('1234567','12345678','123456789'):
   with self.subTest(fraction=fraction):
    current=copy.deepcopy(before)
    for value in [current,*current['templates'],*current['files']]:value['modtime']='2026-11-07T14:00:00.'+fraction+'Z'
    self.assertEqual(effect.chart_identity(before),effect.chart_identity(current))
  for group,field in [('templates','data'),('templates','name'),('files','data')]:
   changed=copy.deepcopy(after);changed[group][0][field]='changed'
   self.assertNotEqual(effect.chart_identity(before),effect.chart_identity(changed))
  for field in ['values','schema','schemamodtime','metadata']:
   changed=copy.deepcopy(after);changed[field]={'changed':True}
   self.assertNotEqual(effect.chart_identity(before),effect.chart_identity(changed))
 def test_malformed_or_missing_mtime_is_not_ignored(self):
  for value in [None,0,'not-a-time','2026-11-07T14:00:00','2026-02-30T14:00:00.123456789Z','2026-11-07T14:00:00.123456789+25:00','2026-11-07T14:00:00.123456789+24:00','2026-11-07T14:00:00.123456789+00:99','2026-11-07T14:00:00.Z','2026-11-07T14:00:00.1234567890Z','2026-11-07T14:00:00.123456789Zextra']:
   changed=self.chart();changed['templates'][0]['modtime']=value
   with self.assertRaisesRegex(ValueError,'I5_CAPTURE_CHART_MTIME'):effect.chart_identity(changed)

class ConvergenceSettling(unittest.TestCase):
 def response(self, converged):
  request={'generation':10,'mode':'enforce'}
  status={'observedGeneration':10 if converged else 9,'appliedGeneration':10 if converged else 9,'mode':'enforce',
   'targets':{target:{'state':'Applied'} for target in ('acl','processor','transcoder')}}
  body={'items':[{'metadata':{'name':'runtime-config-request'},'data':{'request.json':json.dumps(request)}},
   {'metadata':{'name':'runtime-config-status'},'data':{'status.json':json.dumps(status)}}]}
  return types.SimpleNamespace(returncode=0,stdout=json.dumps(body).encode(),stderr=b'')
 def test_settles_read_only_then_requires_separate_full_proof(self):
  with tempfile.TemporaryDirectory() as tmp, mock.patch.object(capture.subprocess,'run',side_effect=[self.response(False),self.response(True)]) as run, mock.patch('time.sleep'), mock.patch.object(capture,'verify') as verify:
   capture.wait_converged(pathlib.Path(tmp))
   self.assertEqual(run.call_count,2);verify.assert_not_called()
   for call in run.call_args_list:self.assertEqual(call.args[0][len(capture.KUBE)],'get')
 def test_nonconverged_state_expires_without_acceptance(self):
  with tempfile.TemporaryDirectory() as tmp, mock.patch.object(capture.subprocess,'run',return_value=self.response(False)), mock.patch('time.sleep'), mock.patch('time.monotonic',side_effect=[0,0,0,120,120]):
   with self.assertRaisesRegex(ValueError,'I5_OWNER_CONVERGENCE_TIMEOUT'):capture.wait_converged(pathlib.Path(tmp))
 def test_failed_read_is_not_a_converged_state(self):
  result=types.SimpleNamespace(returncode=1,stdout=b'',stderr=b'private error')
  with tempfile.TemporaryDirectory() as tmp, mock.patch.object(capture.subprocess,'run',return_value=result):
   with self.assertRaisesRegex(ValueError,'I5_OWNER_CONVERGENCE_READ_FAILED'):capture.wait_converged(pathlib.Path(tmp))

class WholeWorkloadHealth(unittest.TestCase):
 def test_unrelated_deployment_and_statefulset_still_require_readiness(self):
  deployment={'kind':'Deployment','metadata':{'name':'other','generation':2},'spec':{'replicas':1},'status':{'readyReplicas':1,'availableReplicas':1,'observedGeneration':2}}
  stateful={'kind':'StatefulSet','metadata':{'name':'other-state','generation':3},'spec':{'replicas':1},'status':{'readyReplicas':1,'observedGeneration':3}}
  effect.require_workload_readiness([deployment,stateful])
  for index in (0,1):
   items=copy.deepcopy([deployment,stateful]);items[index]['status']['readyReplicas']=0
   with self.assertRaisesRegex(ValueError,'I5_CAPTURE_WORKLOAD_NOT_READY'):effect.require_workload_readiness(items)
  deployment['status']['availableReplicas']=0
  with self.assertRaisesRegex(ValueError,'I5_CAPTURE_DEPLOYMENT_NOT_AVAILABLE'):effect.require_workload_readiness([deployment,stateful])

if __name__=='__main__':unittest.main()
