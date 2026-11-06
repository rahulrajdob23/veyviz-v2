"""Cloud-only SOURCE orchestration fixtures; no staging commands or runtime acceptance."""
import base64,hashlib,importlib.util,json,os,pathlib,shutil,subprocess,unittest
HERE=pathlib.Path(__file__).parent
spec=importlib.util.spec_from_file_location('original_guards_fixture',HERE/'original-guards.test.py');base=importlib.util.module_from_spec(spec);spec.loader.exec_module(base)
class DrainSamplesTests(unittest.TestCase):
 def setUp(self):
  self.fixture=base.Step9CheckpointWrapperTests('test_checkpoint_accepts_exact_pinned_source_fixture');self.fixture.setUp();self.addCleanup(self.fixture.doCleanups)
  self.env=self.fixture.env;self.proof=self.fixture.proof;self.capture=pathlib.Path('/run/veyviz-private/capture-'+self.fixture.build);self.capture.mkdir(exist_ok=False);self.addCleanup(shutil.rmtree,self.capture,True)
  self.env['I5_ROLLOUT_PHASE']='drain'
  for key,name in [('I5_ALERTS_DRAIN','alerts-owner-barrier.cjs'),('I5_LEDGER_DRAIN','i5-owner-read-drain.cjs')]:
   raw=(HERE/name).read_bytes();self.env[key+'_B64']=base64.b64encode(raw).decode();self.env[key+'_SHA256']=hashlib.sha256(raw).hexdigest()
  workloads=json.loads((self.proof/'post-workloads.json').read_bytes());alerts=[w for w in workloads['items'] if w.get('kind')=='Pod' and any(c.get('name')=='alerts-service' for c in w.get('spec',{}).get('containers',[]))];self.assertTrue(alerts)
  for i,pod in enumerate(alerts):pod['metadata']['uid']='new-alert-'+str(i);pod['status']['podIP']='192.0.2.'+str(i+10)
  (self.proof/'post-workloads.json').write_text(json.dumps(workloads));oldIp='192.0.2.1';ipHash=hashlib.sha256(json.dumps(oldIp,separators=(',',':')).encode()).hexdigest()
  (self.capture/'i5-predecessor-inventory.json').write_text(json.dumps({'kind':'i5-predecessor-inventory-v1','owner':'alerts','phase':'drain','complete':True,'predecessors':[{'uid':'old-alert','podIP':oldIp,'containerIds':['containerd://old'],'terminalContainerIds':[]}]}))
  before={'kind':'alerts-owner-boundary-observation-v1','phase':'before','principalHash':'a'*64,'primaryHash':'b'*64,'ipHashes':[ipHash]};(self.proof/'i5-alerts-drain-before.json').write_text(json.dumps(before));self.env['I5_FIXTURE_BEFORE']=str(self.proof/'i5-alerts-drain-before.json')
  ledgerBefore={'predicateSha256':'f'*64,'kind':'i5-ledger-unreserved-observation-v1','phase':'before','principalHash':'c'*64,'primaryHash':'d'*64,'ipHashes':['e'*64]};floor=json.dumps({'kind':'i5-compatible-floor-install-closure-v1','revision':260,'ledgerPredecessors':{'kind':'i5-ledger-predecessors-v1','before':ledgerBefore}},separators=(',',':'));(self.proof/'i5-floor-member.original.json').write_text(floor);self.env['I5_FLOOR_MEMBER_SHA256']=hashlib.sha256(floor.encode()).hexdigest()
  fake=r"""#!/usr/bin/env python3
import sys,os,json,time
args=sys.argv
if 'mongodb-0' in args:print(json.dumps({'passed':True,'matchingDatabaseCount':0,'globalVisibilityRequired':True}));sys.exit(0)
if 'analytics-service' in args:print(json.dumps({'complete':True,'postCutoverGuardVerified':True,'collections':dict.fromkeys(['rule_episodes','analytics_business_outbox','_veyviz_index_migrations'],True)}));sys.exit(0)
if 'operations-ledger-service' in args:
 if any('LEDGER_FACT_RESERVATIONS_ENABLED' in x for x in args):print('false');sys.exit(0)
 if '-i' in args:
  json.load(sys.stdin);print(json.dumps({'predicateSha256':'f'*64,'kind':'i5-ledger-unreserved-observation-v1','phase':'after','tenantScope':'all','runtimeAcceptance':False,'attemptedUnreservedCount':int(os.environ.get('I5_FIXTURE_UNRESERVED','0')),'mappedOldIpCount':0,'ownerTransactionOrCommitCount':0,'ipHashes':['e'*64],'principalHash':'c'*64,'primaryHash':'d'*64,'capturedAt':int(time.time()*1000)}));sys.exit(0)
 counts=dict.fromkeys(['missingVersion','nullVersion','nonNumericVersion','task_assigned','task_accepted','task_attended','task_resolved','task_verified','taskUnknown','unreservedAttemptedFacts','legacyUnsettledOutbound','invalidDeliveryRecords','invalidFactRows','invalidNativeTaskEvents'],0);counts['deliveryRecords']=1
 print(json.dumps({'kind':'i5-native255-owner-index-admission','phase':'post-floor','owner':'ledger','complete':True,'passed':True,'writes':0,'newIndexEffects':[],'collections':{x:{'exists':True,'indexes':[{'state':'exact'}]} for x in ['events','audits','outbox']},'duplicates':{x:{'groups':0,'documents':0} for x in ['auditCommand','outboxIdempotency','eventIdentity','eventIdempotency']},'counts':counts,'reservationAdmissionEnabled':False,'reservationIndexes':[{'state':'exact'},{'state':'exact'}]}));sys.exit(0)
if 'alerts-service' in args:
 if '-i' in args:
  json.load(sys.stdin);v=json.load(open(os.environ['I5_FIXTURE_BEFORE']));v.update(phase='after',mappedOldIpCount=0,ownerTransactionOrCommitCount=0,majorityReadAfterClusterTime=True,capturedAt=int(time.time()*1000));print(json.dumps(v));sys.exit(0)
 print(json.dumps({'complete':True,'passed':True,'writes':0,'newIndexEffects':[]}));sys.exit(0)
sys.exit(92)
""";target=self.fixture.tools/'kubectl';target.write_text(fake);target.chmod(0o700)
 def run_source(self):return subprocess.run(['python3',str(HERE/'original17-step9-ledger.py')],env=self.env,capture_output=True,timeout=40)
 def test_two_samples_allow_legitimate_reservation_and_retain_each_owner_observation(self):
  result=self.run_source();self.assertEqual(result.returncode,0);observed=json.loads((self.proof/'i5-drain-owner-samples.json').read_bytes());self.assertEqual(len(observed['alerts']),2);self.assertEqual(len(observed['ledger']),2)
 def test_nonzero_unreserved_count_refuses_before_checkpoint_success(self):
  self.env['I5_FIXTURE_UNRESERVED']='1';result=self.run_source();self.assertNotEqual(result.returncode,0);self.assertFalse((self.proof/'i5-drain-owner-samples.json').exists())
if __name__=='__main__':unittest.main()
