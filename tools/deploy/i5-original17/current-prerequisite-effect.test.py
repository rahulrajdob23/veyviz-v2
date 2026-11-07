import copy,importlib.util,pathlib,unittest
from unittest import mock
spec=importlib.util.spec_from_file_location('effect',pathlib.Path(__file__).with_name('current-prerequisite-effect.py'))
effect=importlib.util.module_from_spec(spec);spec.loader.exec_module(effect)

class Quiescence(unittest.TestCase):
 def setUp(self):
  self.run='i5-prerequisite-'+'a'*32;self.build='12345678-1234-1234-1234-123456789abc'
  self.history=[{'status':'deployed','revision':263,'description':self.run}]
  self.jobs=[{'metadata':{'name':'mongodb-index-migrations','uid':'job-1','labels':{'veyviz.io/i5-prerequisite-run':self.run},'annotations':{'veyviz.io/i5-producer-build':self.build}},'status':{'conditions':[{'type':'Complete','status':'True'}]}}]
  self.jobs.append({'metadata':{'name':'mongodb-backup-restore-proof','uid':'job-2','labels':{'veyviz.io/i5-prerequisite-run':self.run},'annotations':{'veyviz.io/i5-producer-build':self.build}},'status':{'conditions':[{'type':'Complete','status':'True'}]}})
  self.pods=[{'metadata':{'ownerReferences':[{'kind':'Job','name':name,'uid':uid}]},'spec':{'containers':[{'name':'main'}]},'status':{'phase':'Succeeded','containerStatuses':[{'name':'main','state':{'terminated':{'exitCode':0}}}]}} for name,uid in [('mongodb-index-migrations','job-1'),('mongodb-backup-restore-proof','job-2')]]
 def check(self):return effect.observe_quiescence(self.history,self.jobs,self.pods,self.run,self.build)
 def test_valid_then_pending_helm_refused(self):
  self.assertTrue(self.check());self.history[-1]['status']='pending-upgrade';self.assertFalse(self.check())
 def test_valid_then_active_or_orphan_refused(self):
  self.assertTrue(self.check());self.jobs[0]['status']['active']=1;self.assertFalse(self.check());self.jobs[0]['status']['active']=0;self.assertTrue(self.check());self.pods[0]['metadata']['ownerReferences'][0]['uid']='other';self.assertFalse(self.check())
 def test_valid_then_missing_job_or_unterminated_container_refused(self):
  self.assertTrue(self.check());job=self.jobs.pop();self.assertFalse(self.check());self.jobs.append(job);self.assertTrue(self.check());self.pods[0]['status']['containerStatuses'][0]['state']={'running':{}};self.assertFalse(self.check())
 def test_valid_then_missing_or_boolean_exit_code_refused(self):
  self.assertTrue(self.check());term=self.pods[0]['status']['containerStatuses'][0]['state']['terminated'];term.clear();self.assertFalse(self.check());term['exitCode']=1;self.assertTrue(self.check());term['exitCode']=True;self.assertFalse(self.check())
 def test_valid_then_unexpected_run_job_refused(self):
  self.assertTrue(self.check());self.jobs.append({'metadata':{'name':'unexpected','labels':{'veyviz.io/i5-prerequisite-run':self.run}},'status':{'active':1}});self.assertFalse(self.check())
 def test_commands_are_fixed_and_off_suppresses_hooks(self):
  on=effect.helm_upgrade_args('on','/run/veyviz-private/i5-current-prerequisite-id','/run/veyviz-private/bootstrap-id/kubeconfig',1800,self.run);off=effect.helm_upgrade_args('off','/run/veyviz-private/i5-current-prerequisite-id','/run/veyviz-private/bootstrap-id/kubeconfig',1800,self.run)
  self.assertNotIn('--no-hooks',on);self.assertIn('--no-hooks',off);self.assertNotIn('--atomic',on)
  self.assertEqual(on[on.index('--description')+1],self.run)
  with self.assertRaisesRegex(ValueError,'I5_EFFECT_COMMAND_SCOPE'):effect.helm_upgrade_args('on','x','y',1801,self.run)
 def test_upgrade_timeouts_preserve_all_remaining_reserves(self):
  self.assertEqual(effect.remaining_upgrade_timeout(10000,1330,'on'),1800)
  self.assertEqual(effect.remaining_upgrade_timeout(10000,1430,'on'),1700)
  self.assertEqual(effect.remaining_upgrade_timeout(10000,3130,'on'),0)
  self.assertEqual(effect.remaining_upgrade_timeout(10000,3130,'off'),1800)
  self.assertEqual(effect.remaining_upgrade_timeout(10000,4930,'off'),0)
 def test_valid_same_attempt_then_foreign_description_or_revision_refused(self):
  self.assertEqual(effect.classify_on(self.history,self.jobs,self.pods,self.run,self.build,262),'SUCCESS')
  self.history[-1]['description']='other';self.assertIsNone(effect.classify_on(self.history,self.jobs,self.pods,self.run,self.build,262));self.history[-1]['description']=self.run
  self.assertEqual(effect.classify_on(self.history,self.jobs,self.pods,self.run,self.build,262),'SUCCESS');self.history[-1]['revision']=264;self.assertIsNone(effect.classify_on(self.history,self.jobs,self.pods,self.run,self.build,262))

class Operations:
 def __init__(self,on='SUCCESS',witness=True,safe=True,off='SUCCESS',reconciled='UNKNOWN'):self.on=on;self.witness=witness;self.safe=safe;self.off=off;self.reconciled=reconciled;self.calls=[]
 def preflight(self):self.calls.append('preflight')
 def claim_intent(self):self.calls.append('claim')
 def helm_on(self):self.calls.append('on');return self.on
 def reconcile_on(self):self.calls.append('reconcile');return self.reconciled
 def verify_current_run(self):
  self.calls.append('witness')
  if not self.witness:raise ValueError('witness refused')
 def safe_to_restore_off(self,expected):self.calls.append('quiescence');return self.safe
 def helm_off(self):self.calls.append('off');return self.off
 def capture_and_seal_final_off(self):self.calls.append('capture')

class StateMachine(unittest.TestCase):
 def test_normal(self):
  op=Operations();result=effect.execute(op);self.assertEqual(result['status'],'PRODUCER_EVIDENCE_ONLY');self.assertFalse(result['currentBinding']);self.assertEqual(op.calls,['preflight','claim','on','witness','quiescence','off','capture'])
 def test_witness_failure_recovers_once_without_binding(self):
  op=Operations(witness=False);result=effect.execute(op);self.assertEqual(result['status'],'RECOVERED_WITHOUT_BINDING');self.assertFalse(result['currentBinding']);self.assertEqual(op.calls.count('off'),1);self.assertIn('capture',op.calls)
 def test_unknown_or_pending_never_repeats_helm(self):
  for op in (Operations(on='UNKNOWN'),Operations(safe=False)):
   result=effect.execute(op);self.assertIn(result['status'],('HELD_UNKNOWN','HELD_PENDING'));self.assertNotIn('off',op.calls)
 def test_unknown_same_attempt_terminal_can_recover_without_second_on(self):
  op=Operations(on='UNKNOWN',reconciled='SUCCESS');self.assertEqual(effect.execute(op)['status'],'PRODUCER_EVIDENCE_ONLY');self.assertEqual(op.calls.count('on'),1);self.assertEqual(op.calls.count('off'),1)
 def test_off_failure_does_not_claim_capture(self):
  op=Operations(off='FAILED');self.assertEqual(effect.execute(op)['status'],'HELD_OFF_FAILED');self.assertNotIn('capture',op.calls)
 def test_refused_baseline_or_duplicate_intent_never_invokes_helm(self):
  for method in ('preflight','claim_intent'):
   op=Operations();self.assertEqual(effect.execute(op)['status'],'PRODUCER_EVIDENCE_ONLY')
   op=Operations()
   def refuse():raise ValueError('fixed refusal')
   setattr(op,method,refuse)
   with self.assertRaisesRegex(ValueError,'fixed refusal'):effect.execute(op)
   self.assertNotIn('on',op.calls);self.assertNotIn('off',op.calls)
 def test_final_capture_timer_is_bounded_and_cleared(self):
  op=object.__new__(effect.FixedOperations);op.baseline={'deadlineEpoch':10000};op._capture_and_seal_final_off=mock.Mock()
  with mock.patch.object(effect.time,'time',return_value=4700),mock.patch.object(effect.signal,'getsignal',return_value='previous'),mock.patch.object(effect.signal,'signal') as install,mock.patch.object(effect.signal,'setitimer') as timer:
   op.capture_and_seal_final_off()
  self.assertEqual(timer.call_args_list,[mock.call(effect.signal.ITIMER_REAL,600),mock.call(effect.signal.ITIMER_REAL,0)]);self.assertEqual(install.call_args_list[-1],mock.call(effect.signal.SIGALRM,'previous'));op._capture_and_seal_final_off.assert_called_once()

class ProtectedInventory(unittest.TestCase):
 def test_each_protected_resource_change_is_visible(self):
  kinds=('ConfigMap','ServiceAccount','SecretProviderClass','NetworkPolicy','DaemonSet','CronJob','HorizontalPodAutoscaler')
  rows=[]
  for kind in kinds:
   item={'kind':kind,'metadata':{'namespace':'veyviz-staging','name':kind.lower(),'uid':'uid-'+kind},'spec':{'fixed':True}}
   if kind=='ConfigMap':item['data']={'key':'value'}
   if kind=='ServiceAccount':item['automountServiceAccountToken']=False
   rows.append(item)
  base={'items':rows};original=effect.protected_projection(base)
  for i,kind in enumerate(kinds):
   self.assertEqual(effect.protected_projection(base),original)
   changed=copy.deepcopy(base);row=changed['items'][i]
   if kind=='ConfigMap':row['data']['key']='changed'
   elif kind=='ServiceAccount':row['automountServiceAccountToken']=True
   else:row['spec']['fixed']=False
   self.assertNotEqual(effect.protected_projection(changed),original)
  changed=copy.deepcopy(base);changed['items'].append({'kind':'Job','metadata':{'name':'run-owned'}});self.assertEqual(effect.protected_projection(changed),original)
  spec=importlib.util.spec_from_file_location('status_projection_fixture',pathlib.Path(__file__).with_name('current-prerequisite-producer.test.py'))
  fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)
  fixture.assert_runtime_status_projection(self,effect.protected_projection)

if __name__=='__main__':unittest.main()
