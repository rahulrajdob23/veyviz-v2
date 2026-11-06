"""Cloud-only source fixtures for the new phase qualification plan."""
import copy,datetime,importlib.util,json,pathlib,unittest
p=pathlib.Path(__file__).with_name('qualification.py');s=importlib.util.spec_from_file_location('i5_phase_qualification',p);q=importlib.util.module_from_spec(s);s.loader.exec_module(q)
class PhasePlanTests(unittest.TestCase):
 def setUp(self):
  self.plan={'kind':'i5-original17-phase-plan-v1','phase':'drain','baselineRevision':260,'baselineHashes':dict.fromkeys(['history','values','manifest','hooks','workloads','chart'],'1'*64),'overlay':{'i5LedgerDrain':{'alertsNonce':'a'*24}},'retainedJob':{'name':'ledger-reservation-indexes-'+'a'*16,'jobUid':'fixture-job','jobSpecSha256':'2'*64,'podSpecs':{'fixture-pod':'3'*64}},'floorMemberSha256':'4'*64,'drainMemberSha256':None,'observationSha256':None,'source':{'connectedRepository':{'repository':'fixture','revision':'5'*40}},'requestSha256':'6'*64,'operationBudget':{'reserveSeconds':4470,'maximumPreEffectAgeSeconds':930,'helmTimeoutSeconds':1800,'rollbackTimeoutSeconds':1800,'hardDeadlineUtc':'2026-11-04T05:00:00Z'}}
 def digest(self):return q.stable_phase_plan_sha256(json.dumps(self.plan).encode())
 def test_drain_and_active_are_closed_distinct_profiles(self):
  first=self.digest();self.plan['phase']='active';self.plan['overlay']={'images':{'operations-ledger-service':{'digest':'sha256:fb58b785f361db07d4be309119649858a79c432bc46d677dc601bb852f3b2af6'}}};self.plan['drainMemberSha256']='7'*64;self.plan['observationSha256']='8'*64;self.assertNotEqual(first,self.digest())
 def test_successor_active_requires_exact_selected_binding(self):
  binding={'activeDigest':'sha256:90c28034cf81bf2d59e903be473c968c35ffaa9f4beb189d8e417303bc1fe4ee','floorDigest':'sha256:7371fed1dc0b7954e259ab206ad044d30404cf7e45b24075dd5c154b50eded35','kind':'i5-ledger-image-binding-v1','proofGeneration':'1793957588966463','proofSha256':'ccbd849ccfaaa56e4559467fe09e6f5f86b8d77c5cbd778f38440c9b87231fde','providerId':'a105c302-25d6-4ddc-bea8-191f598bc34b','requestSha256':'56e0c42bf391d78499713f0599f7fb16fa54e8291d4bf6a3014a9ffe1381fae7','sourceRevision':'1942194f19c3044774591ebec6b84627cb1154d8','sourceTree':'d917201e73cf318b03667d15e06f72221f64403c','variant':'qualified_successor'}
  self.plan['phase']='active';self.plan['overlay']={'images':{'operations-ledger-service':{'digest':binding['activeDigest']}}};self.plan['drainMemberSha256']='7'*64;self.plan['observationSha256']='8'*64;raw=json.dumps(self.plan).encode()
  good=q.stable_phase_plan_sha256(raw,binding);self.assertTrue(good)
  with self.assertRaisesRegex(ValueError,'^I5_PHASE_ACTIVE_SCOPE_CHANGED$'):q.stable_phase_plan_sha256(raw)
  changed=copy.deepcopy(binding);changed['activeDigest']='sha256:'+'0'*64
  with self.assertRaisesRegex(ValueError,'^I5_PHASE_IMAGE_BINDING_REFUSED$'):q.stable_phase_plan_sha256(raw,changed)
 def test_missing_job_hash_unknown_field_and_budget_refuse(self):
  for edit in (lambda p:p['retainedJob'].update(podSpecs={}),lambda p:p.update(unreviewed=True),lambda p:p['operationBudget'].update(reserveSeconds=0)):
   original=copy.deepcopy(self.plan);edit(self.plan)
   with self.assertRaises(ValueError):self.digest()
   self.plan=original
if __name__=='__main__':unittest.main()
