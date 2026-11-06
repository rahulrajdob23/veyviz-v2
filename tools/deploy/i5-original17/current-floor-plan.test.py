import hashlib,importlib.util,json,os,pathlib,unittest
D=pathlib.Path(__file__).parent
spec=importlib.util.spec_from_file_location('current_qualification',D/'qualification.py');q=importlib.util.module_from_spec(spec);spec.loader.exec_module(q)
spec=importlib.util.spec_from_file_location('current_controls',D.parent/'mobile-csa-bridge-control.py');core=importlib.util.module_from_spec(spec);spec.loader.exec_module(core)
def canonical(x):return json.dumps(x,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
class CurrentFloorPlanTests(unittest.TestCase):
 def fixture(self):
  path=os.environ.get('I5_CURRENT_IMAGE_BINDING_PATH');self.assertTrue(path,'I5_CURRENT_IMAGE_BINDING_FIXTURE_REQUIRED');image=json.loads(pathlib.Path(path).read_bytes());self.assertEqual(hashlib.sha256(canonical(image)).hexdigest(),'7c84ad49bb2eeb43ec37638d02699a32366eeb22a4677562d60d32a759af66eb')
  capture={'revision':263,'gatewayDigest':core.I5_QUALIFIED_GATEWAY_BASELINE,'sha256':'a'*64};fields={'history':'historySha256','values':'valuesSha256','manifest':'manifestSha256','hooks':'hooksSha256','workloads':'workloadsSha256','chart':'chartSha256'}
  for i,key in enumerate(fields.values()):capture[key]=format(i+1,'064x')
  current={'kind':'i5-current-prerequisite-binding-v1','capture':capture,'producer':{'id':'fixture'}};current_sha=hashlib.sha256(canonical(current)).hexdigest();pins=lambda value:{'path':'/workspace/fixture','sha256':value}
  plan={'kind':'i5-original17-current-floor-plan-v1','phase':'floor','baselineRevision':263,'baselineHashes':{k:capture[v] for k,v in fields.items()},'gatewayBaselineDigest':core.I5_QUALIFIED_GATEWAY_BASELINE,'images':{'operations-ledger-service':{'fromDigest':'sha256:36c2abb483b283d5c0cf82d2c50139572ec48ba0eca76878229242ac2bee8794','toDigest':image['floorDigest'],'sourceRevision':image['sourceRevision'],'providerNative':pins('1'*64),'sourceArchive':pins('938f0c6e838cff5e29f76bda89265670bd6ed2d262d1b5be0702fafa3aa5e4d5'),'buildConfig':pins(image['requestSha256']),'reservationAdmissionEnabled':False}},'indexes':core.I5_TWO_PHASE_INDEXES,'guards':dict.fromkeys(core.I5_TWO_PHASE_GUARDS+['zeroExistingReservationsBeforeFloor','floorCannotCreateReservations'],True),'operationBudget':{'reserveSeconds':4470,'maximumPreEffectAgeSeconds':930,'helmTimeoutSeconds':1800,'rollbackTimeoutSeconds':1800,'hardDeadlineUtc':'2030-01-01T00:00:00Z'},'requestSha256':'9'*64,'source':{'connectedRepository':{'repository':'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2','revision':'eb62eeb1e67c9424d347e3d6fee26c4a02fe90b5'}},'floorClosure':None,'provenance':{'kind':'i5-current-floor-provenance-v1','currentPrerequisiteSha256':current_sha,'capture':capture,'producer':current['producer']}}
  return plan,image,current
 def test_current_floor_accepts_exact_verified_capture_then_refuses_stale_component(self):
  plan,image,current=self.fixture();q.stable_qualification_plan_sha256(canonical(plan),image,current);plan['baselineHashes']['workloads']='f'*64
  with self.assertRaisesRegex(ValueError,'I5_CURRENT_BASELINE_HASH_CHANGED'):q.stable_qualification_plan_sha256(canonical(plan),image,current)
 def test_current_floor_refuses_old_revision_after_valid(self):
  plan,image,current=self.fixture();q.stable_qualification_plan_sha256(canonical(plan),image,current);plan['baselineRevision']=262
  with self.assertRaisesRegex(ValueError,'I5_CURRENT_CLOSED_FLOOR_REQUIRED'):q.stable_qualification_plan_sha256(canonical(plan),image,current)
 def test_current_floor_refuses_changed_binding_after_valid(self):
  plan,image,current=self.fixture();q.stable_qualification_plan_sha256(canonical(plan),image,current);current['producer']['id']='old'
  with self.assertRaisesRegex(ValueError,'I5_CURRENT_PROVENANCE_CHANGED'):q.stable_qualification_plan_sha256(canonical(plan),image,current)
if __name__=='__main__':unittest.main()
