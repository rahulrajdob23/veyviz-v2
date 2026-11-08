import copy,hashlib,importlib.util,json,pathlib,tempfile,unittest
from unittest import mock
spec=importlib.util.spec_from_file_location('factory',pathlib.Path(__file__).with_name('current-producer-request-factory.py'));factory=importlib.util.module_from_spec(spec);spec.loader.exec_module(factory)
class Factory(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.repo=pathlib.Path(self.tmp.name);self.rev='a'*40;self.tree='b'*40;self.run='i5-prerequisite-'+'c'*32;self.prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+self.run+'/'
  self.raw={}
  for name in factory.ASSETS:
   path='tools/deploy/i5-original17/'+name;file=self.repo/path;file.parent.mkdir(parents=True,exist_ok=True);data=('asset:'+name).encode();file.write_bytes(data);self.raw[path]=data
  def source(repo,revision,path):return self.raw.get(path,b'fixed-cloud-source')
  def git(repo,*args):
   if args==('rev-parse','HEAD'):return (self.rev+'\n').encode()
   if args==('rev-parse','HEAD^{tree}'):return (self.tree+'\n').encode()
   if args==('status','--porcelain'):return b''
   raise AssertionError(args)
  self.source=mock.patch.object(factory,'source_bytes',side_effect=source);self.git=mock.patch.object(factory,'git',side_effect=git);self.source.start();self.git.start();self.addCleanup(self.source.stop);self.addCleanup(self.git.stop);self.addCleanup(self.tmp.cleanup)
  def ref(name):return {'uri':self.prefix+name,'generation':'10','sha256':'d'*64,'bytes':12}
  self.recipe={'executorRevision':self.rev,'executorTree':self.tree,'runId':self.run,'admission':ref('effect-admission.json'),'expectedIndex':ref('expected-indexes.json'),'expectedJobsTemplateSha256':'e'*64,'priorRequests':[{'providerId':f'00000000-0000-0000-0000-{i:012d}','reference':ref(f'prior-requests/00000000-0000-0000-0000-{i:012d}.json')} for i in range(3)]}
  self.recipe['expectedIndex'].update(sha256='22de521712fa8ca6eecce85c5ce0b9c80088ec28ac23eba858b37fb3f4f60724',bytes=15985)
  admission={'kind':'i5-current-prerequisite-effect-admission-v1','source':{'revision':factory.SOURCE,'tree':factory.TREE},'runId':self.run,'lease':{},'baseline':{},'prepared':{'expectedJobsTemplateSha256':'e'*64},'imageBindingSha256':'9414b2f5ca04a9d23430966e3017b99c1377753151e41f9f69d2d1c4efc0bf31','audit':{'sourceSha256':'7ebd762c4cbfe32c4fd67eacecbaeeb8ccc639f751ca7bfa665f260d56112bba'},'priorQualifications':[{'providerId':x['providerId'],'requestSha256':x['reference']['sha256'],'sourceRevision':'a'*40} for x in self.recipe['priorRequests']],'producerRequestUri':self.prefix+'request.json','expectedIndexReadback':self.recipe['expectedIndex']}
  self.raw_admission=json.dumps(admission,sort_keys=True,separators=(',',':')).encode();self.recipe['admission'].update(sha256=hashlib.sha256(self.raw_admission).hexdigest(),bytes=len(self.raw_admission))
 def valid(self):return factory.assemble(self.recipe,self.repo,self.raw_admission)
 def test_valid_is_deterministic_and_fixed_scope(self):
  request=self.valid();self.assertEqual(request,self.valid());self.assertEqual(factory.request_bytes(self.recipe,self.repo,self.raw_admission),factory.request_bytes(self.recipe,self.repo,self.raw_admission));self.assertEqual(request['source']['connectedRepository']['revision'],factory.SOURCE);self.assertEqual(request['serviceAccount'],factory.ACCOUNT);self.assertEqual(request['tags'],['i5-current-prerequisite-producer',self.run]);self.assertEqual(len(request['steps']),12);self.assertFalse(request.get('images'));self.assertFalse(request.get('secrets'));self.assertFalse(request.get('availableSecrets'));self.assertNotIn('I5_SOURCE_CAPTURE_ONLY',str(request))
  self.assertIs(factory.validate_template_substitutions(request),request)
  for key in request['substitutions']:
   for escaped in [False,True]:
    bad=copy.deepcopy(request)
    for step in bad['steps']:
     step['env']=[value for value in step['env'] if '${'+key+'}' not in value]
    if escaped:bad['steps'][0]['env'].append('LITERAL=$${'+key+'}')
    with self.assertRaisesRegex(ValueError,'^I5_FACTORY_UNUSED_SUBSTITUTION$'):factory.validate_template_substitutions(bad)
  bad=copy.deepcopy(request);bad['steps'][0]['env'].append('UNREVIEWED=${_NOT_DEFINED}')
  with self.assertRaisesRegex(ValueError,'^I5_FACTORY_UNKNOWN_SUBSTITUTION$'):factory.validate_template_substitutions(bad)
  bad=copy.deepcopy(request);bad['options']['substitutionOption']='ALLOW_LOOSE'
  with self.assertRaisesRegex(ValueError,'^I5_FACTORY_SUBSTITUTION_OPTIONS$'):factory.validate_template_substitutions(bad)
  self.valid();saved=copy.deepcopy(self.recipe);self.recipe['expectedJobsTemplateSha256']='0'*64
  with self.assertRaisesRegex(ValueError,'^I5_FACTORY_ADMISSION_JOIN$'):self.valid()
  self.recipe=saved;self.recipe['expectedIndex']['sha256']='0'*64
  with self.assertRaisesRegex(ValueError,'^I5_FACTORY_ADMISSION_JOIN$'):self.valid()

 def test_valid_then_unreviewed_prefix_refused(self):
  self.valid();self.recipe['admission']['uri']='gs://other/admission.json'
  with self.assertRaisesRegex(ValueError,'I5_FACTORY_REFERENCE'):self.valid()
 def test_valid_then_duplicate_prior_refused(self):
  self.valid();self.recipe['priorRequests'][1]=copy.deepcopy(self.recipe['priorRequests'][0])
  with self.assertRaisesRegex(ValueError,'I5_FACTORY_PRIOR_CHANGED'):self.valid()
 def test_valid_then_changed_asset_refused(self):
  self.valid();path=self.repo/'tools/deploy/i5-original17'/factory.ASSETS[0];path.write_text('changed')
  with self.assertRaisesRegex(ValueError,'I5_FACTORY_ASSET_CHANGED'):self.valid()
 def test_valid_then_arbitrary_recipe_key_refused(self):
  self.valid();self.recipe['script']='caller code'
  with self.assertRaisesRegex(ValueError,'I5_FACTORY_RECIPE'):self.valid()
 def test_valid_then_admission_bytes_changed_refused(self):
  self.valid()
  with self.assertRaisesRegex(ValueError,'I5_FACTORY_ADMISSION_BYTES'):factory.assemble(self.recipe,self.repo,self.raw_admission+b' ')
  self.valid();bad=json.loads(self.raw_admission);bad['imageBindingSha256']='0'*64;raw=json.dumps(bad,sort_keys=True,separators=(',',':')).encode();self.recipe['admission'].update(sha256=hashlib.sha256(raw).hexdigest(),bytes=len(raw))
  with self.assertRaisesRegex(ValueError,'I5_FACTORY_FIXED_INPUT_CHANGED'):factory.assemble(self.recipe,self.repo,raw)

 def v2_admission(self):
  admission=json.loads(self.raw_admission);admission['kind']='i5-current-prerequisite-effect-admission-v2'
  admission['ownerAuthority']={'admitted':copy.deepcopy(factory.OWNER_ADMITTED),'renderer':{'image':factory.OWNER_ADMITTED['controllerImage'],'sourceRevision':factory.OWNER_ADMITTED['rendererSourceRevision']},'workloadsInvariantSha256':'1'*64,'runtimeInvariantSha256':'2'*64,'effectInvariantSha256':'3'*64}
  provider='b9938ff2-b26a-4fec-92b8-9937e361a508';request_sha='df63b9412cd51db81c3aa40f5d712a71e5cff783bb681424ed8bc91fe18724f2'
  self.recipe['priorRequests'].append({'providerId':provider,'reference':{'uri':self.prefix+'prior-requests/'+provider+'.json','generation':'10','sha256':request_sha,'bytes':12}})
  admission['priorQualifications'].append({'providerId':provider,'requestSha256':request_sha,'sourceRevision':'c391a9c329a59e6aca7d2cb8d203f18723d864ff'})
  return admission
 def assemble_admission(self,admission):
  raw=json.dumps(admission,sort_keys=True,separators=(',',':')).encode();self.recipe['admission'].update(sha256=hashlib.sha256(raw).hexdigest(),bytes=len(raw));return factory.assemble(self.recipe,self.repo,raw)
 def test_v2_valid_reference_binds_exact_source_script_pins(self):
  admission=self.v2_admission();request=self.assemble_admission(admission);self.assertEqual(request,self.assemble_admission(admission))
  verify=next(step for step in request['steps'] if step['id']=='verify-source')['args'][-1]
  for name in ['runtime-owner-readonly.cjs','runtime-owner-comparison.cjs','runtime-owner-invariant.cjs','runtime-owner-capture.py']:
   path='tools/deploy/i5-original17/'+name;self.assertIn(path,verify);self.assertIn(hashlib.sha256(b'fixed-cloud-source').hexdigest(),verify)
  path='tools/deploy/i5-original17/runtime-owner-invariant.cjs';self.raw[path]=b'changed-source-bytes';changed=self.assemble_admission(admission);script=next(step for step in changed['steps'] if step['id']=='verify-source')['args'][-1];self.assertIn(hashlib.sha256(b'changed-source-bytes').hexdigest(),script);self.assertNotEqual(verify,script)
 def test_v2_valid_first_rejects_changed_admitted_authority(self):
  original=self.v2_admission();self.assemble_admission(original)
  for field in ['tenantIdsSha256','configSha256','authorityDatabaseSha256','authorityUriSha256','rendererSourceRevision','controllerImage']:
   with self.subTest(field=field):
    bad=copy.deepcopy(original);bad['ownerAuthority']['admitted'][field]='changed';
    with self.assertRaisesRegex(ValueError,'^I5_FACTORY_OWNER_AUTHORITY_CHANGED$'):self.assemble_admission(bad)
  for field in ['image','sourceRevision']:
   with self.subTest(renderer=field):
    bad=copy.deepcopy(original);bad['ownerAuthority']['renderer'][field]='changed';
    with self.assertRaisesRegex(ValueError,'^I5_FACTORY_OWNER_AUTHORITY_CHANGED$'):self.assemble_admission(bad)
 def test_v2_valid_first_rejects_unknown_shapes_and_bad_invariants(self):
  original=self.v2_admission();self.assemble_admission(original)
  bad=copy.deepcopy(original);bad['kind']='i5-current-prerequisite-effect-admission-v3'
  with self.assertRaisesRegex(ValueError,'^I5_FACTORY_ADMISSION_JOIN$'):self.assemble_admission(bad)
  for path in ['ownerAuthority','admitted','renderer']:
   with self.subTest(extra=path):
    bad=copy.deepcopy(original);target=bad['ownerAuthority'] if path=='ownerAuthority' else bad['ownerAuthority'][path];target['extra']='unexpected'
    with self.assertRaisesRegex(ValueError,'^I5_FACTORY_OWNER_(FIELDS|AUTHORITY_CHANGED)$'):self.assemble_admission(bad)
  saved=copy.deepcopy(self.recipe);bad=copy.deepcopy(original);bad['priorQualifications'][-1]['requestSha256']='0'*64;self.recipe['priorRequests'][-1]['reference']['sha256']='0'*64
  with self.assertRaisesRegex(ValueError,'^I5_FACTORY_OWNER_QUALIFICATION_REQUIRED$'):self.assemble_admission(bad)
  self.recipe=copy.deepcopy(saved);bad=copy.deepcopy(original);bad['priorQualifications'][-1]['sourceRevision']='0'*40
  with self.assertRaisesRegex(ValueError,'^I5_FACTORY_OWNER_QUALIFICATION_REQUIRED$'):self.assemble_admission(bad)
  self.recipe=copy.deepcopy(saved);self.recipe['priorRequests'].pop();bad=copy.deepcopy(original);bad['priorQualifications'].pop()
  with self.assertRaisesRegex(ValueError,'^I5_FACTORY_OWNER_QUALIFICATION_REQUIRED$'):self.assemble_admission(bad)
  self.recipe=saved
  for field in ['workloadsInvariantSha256','runtimeInvariantSha256','effectInvariantSha256']:
   for value in ['', 'A'*64, '0'*63, None]:
    with self.subTest(field=field,value=value):
     bad=copy.deepcopy(original);bad['ownerAuthority'][field]=value
     with self.assertRaisesRegex(ValueError,'^I5_FACTORY_OWNER_INVARIANT_HASH$'):self.assemble_admission(bad)

if __name__=='__main__':unittest.main()
