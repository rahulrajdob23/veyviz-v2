"""Cloud-only SOURCE fixtures. No staging commands, credentials or runtime acceptance."""
import base64,hashlib,importlib.util,json,os,pathlib,shutil,subprocess,tempfile,unittest,uuid
HERE=pathlib.Path(__file__).parent
class Step5DrainTests(unittest.TestCase):
 def setUp(self):
  self.build=str(uuid.uuid4());self.root=pathlib.Path('/run/veyviz-private/capture-'+self.build);self.proof=pathlib.Path('/run/veyviz-private/capture-proof-'+self.build)
  assert self.root.parent==self.proof.parent==pathlib.Path('/run/veyviz-private')
  self.root.mkdir(parents=True,exist_ok=False);self.proof.mkdir(exist_ok=False)
  self.addCleanup(shutil.rmtree,self.root,True);self.addCleanup(shutil.rmtree,self.proof,True)
  self.tmp=tempfile.TemporaryDirectory(prefix='i5-step5-source-fixture-');self.addCleanup(self.tmp.cleanup);bindir=pathlib.Path(self.tmp.name)
  fake=bindir/'kubectl';fake.write_text("#!/bin/sh\ncat \"$I5_FIXTURE_BEFORE\"\nexit \"${I5_FIXTURE_EXIT:-0}\"\n");fake.chmod(0o700)
  digest='sha256:'+'a'*64;pod={'kind':'Pod','metadata':{'uid':'alert-old','name':'alert-old','ownerReferences':[{'uid':'rs'}]},'status':{'phase':'Running','podIP':'192.0.2.1','containerStatuses':[{'name':'alerts-service','ready':True,'imageID':'repo@'+digest}]}}
  workloads={'items':[{'kind':'Deployment','metadata':{'name':'alerts-service','uid':'dep'}},{'kind':'ReplicaSet','metadata':{'uid':'rs','ownerReferences':[{'uid':'dep'}]}},pod]};(self.root/'workloads.before.json').write_text(json.dumps(workloads));(self.root/'history.before.json').write_text(json.dumps([{'revision':260,'status':'deployed'}]))
  raw=json.dumps({'metadata':{'resourceVersion':'100'},'items':[pod]}).encode();(self.root/'i5-predecessor-pods.json').write_bytes(raw)
  inventory={'kind':'i5-predecessor-inventory-v1','owner':'alerts','phase':'drain','buildId':self.build,'revision':260,'complete':True,'watchComplete':False,'podsSha256':hashlib.sha256(raw).hexdigest(),'imageDigest':digest,'predecessors':[{'uid':'alert-old','podIP':'192.0.2.1','containerIds':['containerd://old'],'terminalContainerIds':[]}]};(self.root/'i5-predecessor-inventory.json').write_text(json.dumps(inventory))
  iphash=hashlib.sha256(json.dumps('192.0.2.1',separators=(',',':')).encode()).hexdigest();before={'kind':'alerts-owner-boundary-observation-v1','phase':'before','ipHashes':[iphash],'mappedOldIpCount':1,'activationSafe':False,'capturedAt':123,'principalHash':'a'*64,'primaryHash':'b'*64};self.before=bindir/'before.json';self.before.write_text(json.dumps(before))
  source=(HERE/'alerts-owner-barrier.cjs').read_bytes();self.env={**os.environ,'PATH':str(bindir)+os.pathsep+os.environ.get('PATH',''),'BUILD_ID':self.build,'I5_ROLLOUT_PHASE':'drain','I5_ALERTS_DRAIN_B64':base64.b64encode(source).decode(),'I5_ALERTS_DRAIN_SHA256':hashlib.sha256(source).hexdigest(),'I5_FIXTURE_BEFORE':str(self.before)}
 def run_source(self):return subprocess.run(['python3',str(HERE/'original17-step5-drain.py')],env=self.env,capture_output=True,timeout=20)
 def test_current_owner_mapping_is_retained_privately(self):
  result=self.run_source();self.assertEqual(result.returncode,0);out=json.loads((self.proof/'i5-alerts-drain-before.json').read_bytes());self.assertEqual(out['mappedOldIpCount'],1);self.assertFalse(out['activationSafe'])
 def test_failed_owner_or_unmapped_ip_never_produces_receipt(self):
  for variant in ('exit','mapping'):
   with self.subTest(variant=variant):
    if variant=='exit':self.env['I5_FIXTURE_EXIT']='2'
    else:
     self.env.pop('I5_FIXTURE_EXIT',None);obj=json.loads(self.before.read_bytes());obj['mappedOldIpCount']=0;self.before.write_text(json.dumps(obj))
    self.assertNotEqual(self.run_source().returncode,0);self.assertFalse((self.proof/'i5-alerts-drain-before.json').exists())
class OriginalStep5WrapperTests(unittest.TestCase):
 def test_exact_original_runs_in_child_and_failure_stops_observer(self):
  raw=pathlib.Path(os.environ['I5_ORIGINAL_REQUEST_FIXTURE']).read_bytes();self.assertEqual(hashlib.sha256(raw).hexdigest(),'233f080e38e18686550a85cd420a299cfdba7d22773d3af4905eceef50a83aa3');envs=json.loads(raw)['steps'][5]['env'];original=[x.split('=',1)[1] for x in envs if x.startswith('SCRIPT_B64=')];self.assertEqual(len(original),1)
  spec=importlib.util.spec_from_file_location('i5_assembler',HERE/'assemble-original17-ledger.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
  with tempfile.TemporaryDirectory(prefix='i5-step5-wrapper-') as tmp:
   d=pathlib.Path(tmp);child=d/'bash';child.write_text('#!/bin/sh\ncat >/dev/null\nprintf child > "$I5_CHILD_MARKER"\nexit "$I5_CHILD_STATUS"\n');child.chmod(0o700);marker=d/'observer';childMarker=d/'child';observer=b'import os,pathlib;pathlib.Path(os.environ["I5_OBSERVER_MARKER"]).write_text("observer")\n';env={**os.environ,'PATH':str(d)+os.pathsep+os.environ['PATH'],'I5_ORIGINAL_STEP5_B64':original[0],'I5_STEP5_DRAIN_B64':base64.b64encode(observer).decode(),'I5_STEP5_DRAIN_SHA256':hashlib.sha256(observer).hexdigest(),'I5_CHILD_MARKER':str(childMarker),'I5_OBSERVER_MARKER':str(marker),'I5_CHILD_STATUS':'0'}
   def run():return subprocess.run(['/bin/bash','-c',module.drain_step5_wrapper()],env=env,capture_output=True,timeout=10)
   self.assertEqual(run().returncode,0);self.assertTrue(marker.exists());marker.unlink();childMarker.unlink();env['I5_CHILD_STATUS']='17';self.assertEqual(run().returncode,17);self.assertFalse(marker.exists());self.assertTrue(childMarker.exists());childMarker.unlink();env['I5_ORIGINAL_STEP5_B64']=base64.b64encode(b'changed').decode();self.assertNotEqual(run().returncode,0);self.assertFalse(childMarker.exists());self.assertFalse(marker.exists())
if __name__=='__main__':unittest.main()
