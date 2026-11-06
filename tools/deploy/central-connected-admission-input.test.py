"""Cloud-only checks for immutable producer input binding."""
import copy,hashlib,importlib.util
from pathlib import Path
import unittest
spec=importlib.util.spec_from_file_location('central_admission_input',Path(__file__).with_name('central-connected-admission.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class InputBindingTest(unittest.TestCase):
 def fixture(self):
  h='a'*64;source={'revision':'b'*40,'tree':'c'*40};baseline={'revision':262,'valuesSha256':h,'manifestSha256':h,'hooksSha256':h,'chartSha256':h};p={'applicationSource':source,'baseline':baseline};x={'uri':'gs://veyviz-staging-release-evidence/release-evidence/fixture/input','generation':'1','sha256':h,'operationSha256':'d'*64,'policySha256':'e'*64,'baselineSha256':hashlib.sha256(m.canonical(baseline)).hexdigest(),'baselineRevision':262,'leaseSha256':hashlib.sha256(m.canonical({'owner':'fixture'})).hexdigest()};r={'inputClosureSha256':x['sha256'],'operationSha256':x['operationSha256'],'policySha256':x['policySha256'],'source':source,'baseline':baseline,'baselineSha256':x['baselineSha256'],'leaseSha256':x['leaseSha256']};return p,x,r
 def test_fixed_tokens_resolve_only_from_admitted_identity(self):
  p,x,r=self.fixture();v=m.resolve_template({'args':['$INPUT_URI','$INPUT_GENERATION','$INPUT_SHA256','$EXECUTOR_SOURCE']},'a'*40,'a'*40,x);self.assertEqual(v['args'],[x['uri'],'1',x['sha256'],'a'*40]);
  with self.assertRaisesRegex(Exception,'CENTRAL_INPUT_TOKEN_REFUSED'):m.resolve_template('$INPUT_URI','a'*40,'a'*40)
 def test_build_id_only_resolves_exact_owned_step_environment(self):
  build='11111111-1111-4111-8111-111111111111';self.assertEqual(m.resolve_template('BUILD_ID=$BUILD_ID','a'*40,'a'*40,None,build),'BUILD_ID='+build)
  self.assertEqual(m.resolve_template('echo $$BUILD_ID','a'*40,'a'*40,None,build),'echo $$BUILD_ID')
 def test_actual_readback_is_bound_to_every_reviewed_identity(self):
  p,x,r=self.fixture();m.verify_input_readback(x,r,p,x['policySha256'],{'owner':'fixture'})
  for key in ['inputClosureSha256','operationSha256','policySha256','source','baseline','baselineSha256','leaseSha256']:
   bad=copy.deepcopy(r);bad[key]='changed'
   with self.subTest(key=key),self.assertRaisesRegex(Exception,'CENTRAL_READBACK_INPUT_BINDING_CHANGED'):m.verify_input_readback(x,bad,p,x['policySha256'],{'owner':'fixture'})
  for key in ['baselineRevision','baselineSha256','policySha256']:
   bad=copy.deepcopy(x);bad[key]='changed'
   with self.subTest(key=key),self.assertRaisesRegex(Exception,'CENTRAL_READBACK_INPUT_BINDING_CHANGED'):m.verify_input_readback(bad,r,p,x['policySha256'],{'owner':'fixture'})
 def test_provider_global_environment_is_closed(self):
  m.provider_global_options({});m.provider_global_options({'env':[],'secretEnv':[],'automapSubstitutions':False,'logging':'CLOUD_LOGGING_ONLY'})
  for option in ({'env':['X=1']},{'secretEnv':['X']},{'automapSubstitutions':True},{'env':None},{'automapSubstitutions':0}):
   with self.subTest(option=option),self.assertRaisesRegex(Exception,'CENTRAL_PROVIDER_GLOBAL_ENV_REFUSED'):m.provider_global_options(option)
 def test_shared_lease_is_finite_and_reserves_full_recovery(self):
  import datetime as dt
  now=dt.datetime(2026,11,6,tzinfo=dt.timezone.utc);iso=lambda value:value.isoformat();a={'issuedAt':iso(now),'startNotAfter':iso(now+dt.timedelta(minutes=48,seconds=30)),'completeNotAfter':iso(now+dt.timedelta(minutes=120))};m.validate_window(a,now)
  for key,value in [('startNotAfter',now+dt.timedelta(minutes=48,seconds=31)),('completeNotAfter',now+dt.timedelta(minutes=120,seconds=1)),('startNotAfter',now-dt.timedelta(seconds=1))]:
   bad=dict(a);bad[key]=iso(value)
   with self.subTest(key=key),self.assertRaisesRegex(Exception,'CENTRAL_LEASE_REFUSED'):m.validate_window(bad,now)
if __name__=='__main__':unittest.main()
