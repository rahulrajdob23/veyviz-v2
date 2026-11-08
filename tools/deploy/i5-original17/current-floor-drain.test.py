"""Cloud-only synthetic current FLOOR/lineage fixture; never runtime acceptance."""
import base64,hashlib,importlib.util,json,os,pathlib,re,shutil,subprocess,unittest,uuid
HERE=pathlib.Path(__file__).parent;ROOT=HERE.parents[2]
def load(name,path):
 spec=importlib.util.spec_from_file_location(name,path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
ASSEMBLER=load('i5_current_assembler',HERE/'assemble-original17-ledger.py')
def sha(data):return hashlib.sha256(data).hexdigest()
def raw(value):return json.dumps(value,separators=(',',':'),ensure_ascii=False).encode()
class CurrentFloorDrainTest(unittest.TestCase):
 def test_real_floor_step2_then_drain_lineage_and_old_uid_refusal(self):
  build=os.environ['BUILD_ID'];self.assertRegex(build,r'^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$');parent=(pathlib.Path('/run/veyviz-private/i5-current-fixture') if os.environ.get('I5_CURRENT_ACTUAL_CONTEXT')=='1' else pathlib.Path('/run/veyviz-private/i5-current-prerequisite-'+build))/'source-fixture';self.assertTrue(parent.is_dir());self.assertFalse(parent.is_symlink());marker_path=parent/'owner.marker';self.assertTrue(marker_path.is_file());self.assertFalse(marker_path.is_symlink());self.assertEqual(marker_path.read_text(),build)
  retained=pathlib.Path('/run/veyviz-private/capture-proof-'+build+'-current-phase-fixture');self.assertFalse(retained.exists());retained.mkdir(mode=0o700);(retained/'owner.marker').write_text(build)
  def retain_diagnostics(source,prefix):
   if source.exists():
    self.assertTrue(source.is_dir());self.assertFalse(source.is_symlink())
    for name in ('stdout.private','stderr.private'):
     item=source/name
     if item.exists():
      self.assertTrue(item.is_file());self.assertFalse(item.is_symlink())
      with (retained/(prefix+'-'+name)).open('xb') as out:out.write(item.read_bytes())
  path=parent/'current-floor-source-fixture.json';self.assertTrue(path.is_file());self.assertFalse(path.is_symlink());fixture=json.loads(path.read_bytes());self.assertEqual(set(fixture),{'kind','sourceFixtureOnly','runtimeAcceptance','baseline','scope','imageRequestNative'});self.assertEqual(fixture['kind'],'i5-current-floor-source-fixture-v1');self.assertIs(fixture['sourceFixtureOnly'],True);self.assertIs(fixture['runtimeAcceptance'],False)
  baseline=fixture['baseline'];scope=fixture['scope'];self.assertGreater(baseline['baselineRevision'],262);self.assertEqual(scope['baselineRevision'],baseline['baselineRevision']);self.assertEqual(scope['currentPrerequisite']['capture']['revision'],baseline['baselineRevision'])
  original=pathlib.Path('/workspace/inputs/original.json');self.assertTrue(original.is_file());base=original.read_bytes();request=ASSEMBLER.assemble(baseline,raw(scope),base,None,fixture['imageRequestNative']);variables=dict(item.split('=',1) for item in request['steps'][2]['env']);script=base64.b64decode(variables['SCRIPT_B64'],validate=True);self.assertEqual(script,(HERE/'original17-step2-ledger.mjs').read_bytes())
  run_id=build+'-current-floor-'+uuid.uuid4().hex;private=pathlib.Path('/run/veyviz-private');scripts=pathlib.Path('/workspace/u1-private');scripts.mkdir(parents=True,exist_ok=True);self.assertFalse(scripts.is_symlink());targets=[private/('capture-'+run_id),private/('capture-proof-'+run_id),private/('nativechart-'+run_id),private/('nativechart-baseline-'+run_id),scripts/run_id];marker=raw({'kind':'i5-current-floor-source-owner-v1','buildId':build,'fixture':run_id})
  try:
   for target in targets:self.assertFalse(target.exists());target.mkdir(mode=0o700);(target/'owner.json').write_bytes(marker)
   capture,proof,_,_,script_dir=targets
   for source,name in [('stored-release.before.private.json','helm-release.decoded.json'),('values.before.json','live.values.json'),('manifest.before.yaml','live.manifest.yaml'),('hooks.before.yaml','live.hooks.yaml')]:
    src=parent/source;self.assertTrue(src.is_file());self.assertFalse(src.is_symlink());(capture/name).write_bytes(src.read_bytes())
   jobs=parent/'expected-jobs.json';self.assertTrue(jobs.is_file());self.assertFalse(jobs.is_symlink());self.assertEqual(sha(jobs.read_bytes()),scope['currentPrerequisite']['expectedJobs']['sha256']);(proof/'current-expected-jobs.json').write_bytes(jobs.read_bytes())
   image_dir=private/('i5-successor-image-'+build);self.assertTrue(image_dir.is_dir());self.assertFalse(image_dir.is_symlink())
   for source,name in [('request.json','i5-successor-request.json'),('provider.json','i5-successor-provider.json'),('proof.json','i5-successor-defaults.json')]:
    src=image_dir/source;self.assertTrue(src.is_file());self.assertFalse(src.is_symlink());(proof/name).write_bytes(src.read_bytes())
   substitutions={**request['substitutions'],'BUILD_ID':run_id};env=dict(os.environ)
   for key,value in variables.items():env[key]=re.sub(r'\$\{([A-Z0-9_]+)\}',lambda match:substitutions[match[1]],value)
   env['BUILD_ID']=run_id;executable=script_dir/'actual-step2.mjs';executable.write_bytes(script)
   with (proof/'stdout.private').open('wb') as out,(proof/'stderr.private').open('wb') as err:result=subprocess.run(['node',str(executable)],cwd=ROOT,env=env,stdout=out,stderr=err,timeout=90)
   self.assertEqual(result.returncode,0,'I5_CURRENT_REAL_FLOOR_STEP2_FAILED');status=json.loads((proof/'ledger-native-chart.actual.json').read_bytes());self.assertIs(status['nativeChartReconstructed'],True);self.assertIs(status['existingIndexTemplateUnchanged'],True);self.assertIs(status['runtimeAcceptance'],False)
   # The exact assembled FLOOR request is the only source of the DRAIN lineage.
   node="const fs=require('fs'),assert=require('assert/strict'),h=require('./tools/deploy/i5-original17/ledger-phase-scope.cjs');const x=JSON.parse(fs.readFileSync(0,'utf8'));const crypto=require('crypto'),hash=x=>crypto.createHash('sha256').update(x).digest('hex'),provider=JSON.stringify({id:'source-fixture-only',sourceFixtureOnly:true,runtimeAcceptance:false}),member=JSON.stringify({revision:x.revision+1,sourceFixtureOnly:true,runtimeAcceptance:false}),b={request:{sha256:x.hash},provider:{sha256:hash(provider)}},v={provider:{id:'source-fixture-only'},requestSha256:x.hash,request:x.request},m={raw:member,sha256:hash(member)};const a=h.floorGatewayLineage(v,b,m,x.image);assert.equal(a.kind,'i5-floor-gateway-lineage-v2');assert.equal(a.currentPrerequisiteSha256,x.binding);if(x.negative){const env=v.request.steps[2].env,key=env.findIndex(s=>s.startsWith('LEDGER_SCOPE_B64=')),i=env.findIndex(s=>s.startsWith('LEDGER_SCOPE_SHA256=')),scope=JSON.parse(Buffer.from(env[key].split('=')[1],'base64'));scope.checkpointJobUid='99999999-9999-4999-8999-999999999999';const bytes=Buffer.from(JSON.stringify(scope));env[key]='LEDGER_SCOPE_B64='+bytes.toString('base64');env[i]='LEDGER_SCOPE_SHA256='+require('crypto').createHash('sha256').update(bytes).digest('hex');assert.throws(()=>h.floorGatewayLineage(v,b,m,x.image),/I5_CURRENT_JOB_CHANGED/);}process.stdout.write(JSON.stringify(a));"
   payload={'request':request,'hash':sha(raw(request)),'revision':baseline['baselineRevision'],'image':scope['imageBinding'],'binding':scope['currentPrerequisiteSha256']};child=subprocess.run(['node','-e',node],input=raw(payload),cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=90);self.assertEqual(child.returncode,0,'I5_CURRENT_DRAIN_LINEAGE_FIXTURE_FAILED')
   lineage=json.loads(child.stdout)
   # Build a hypothetical post-FLOOR release from the actual reconstructed chart.
   # The copied live input and all fabricated phase witnesses remain source fixtures.
   import copy
   floor_release=json.loads((capture/'helm-release.decoded.json').read_bytes());floor_values=json.loads((capture/'live.values.json').read_bytes());floor_values['images']['operations-ledger-service']['digest']=scope['imageBinding']['floorDigest'];floor_release['version']=baseline['baselineRevision']+1
   pack=private/('nativechart-'+run_id)/'veyviz-hub';template_dir=pack/'templates';floor_release['chart']['templates']=[{'name':'templates/'+p.relative_to(template_dir).as_posix(),'data':base64.b64encode(p.read_bytes()).decode()} for p in sorted(template_dir.rglob('*')) if p.is_file() and not p.is_symlink()]
   chart=floor_release['chart'];shape={k:chart[k] for k in ('metadata','values','schema','lock')};shape.update({k:{v['name']:v['data'] for v in chart[k]} for k in ('templates','files')});floor_values_raw=raw(floor_values);chart_raw=json.dumps(chart,sort_keys=True).encode();shape_program="const fs=require('fs'),c=require('crypto'),v=JSON.parse(fs.readFileSync(0,'utf8')),sort=x=>Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x;process.stdout.write(c.createHash('sha256').update(JSON.stringify(sort(v))).digest('hex'))";shape_sha=subprocess.check_output(['node','-e',shape_program],input=raw(shape),cwd=ROOT,timeout=30).decode();drain_baseline=dict(baseline);drain_baseline.update(baselineRevision=floor_release['version'],valuesSha256=sha(floor_values_raw),chartSha256=sha(chart_raw),chartShapeSha256=shape_sha)
   retained_plan=json.loads((proof/'ledger-index-plan.json').read_bytes());nonce='fixture_drain_'+build.replace('-','');overlay={'i5LedgerDrain':{'alertsNonce':nonce}};template=(template_dir/'runtime-bundle-cost-cell.yaml').read_bytes();anchor=b'        identity.veyviz.com/service-account-ref: alerts-service\n';fragment=b'{{- with .Values.i5LedgerDrain }}\n        rollout.veyviz.com/i5-drain: {{ .alertsNonce | quote }}\n{{- end }}\n';self.assertEqual(template.count(anchor),1);self.assertNotIn(fragment,template)
   drain=dict(scope);drain.update(phase='drain',baselineRevision=drain_baseline['baselineRevision'],gatewayLineage=lineage,overlay=overlay,drainNonce=nonce,pairOverlaySha256=sha(raw(overlay)),i5OwnerReadSha256=sha((HERE/'i5-owner-read-post-floor.cjs').read_bytes()),retainedPlan=retained_plan,floorMemberSha256=lineage['floorMemberSha256'],floorMemberSource={'uri':'gs://veyviz-staging-release-evidence/readiness/I1-compatible-sources/compatible-pair/11111111-1111-4111-8111-111111111111/u1-proof-public/ledger-floor-closure.json','generation':'1','sha256':lineage['floorMemberSha256']},templatePatch={'oldSha256':sha(template),'newSha256':sha(template.replace(anchor,anchor+fragment)),'fragmentSha256':sha(fragment)})
   packet={'phase':{'phase':'drain','floorProvider':{'request':{'sha256':lineage['floorRequestSha256']},'provider':{'sha256':lineage['floorProviderSha256']}},'originalFloor':{'sha256':lineage['floorMemberSha256']}}};phase=raw(packet);drain['phaseInputSha256']=sha(phase);drain_request=ASSEMBLER.assemble(drain_baseline,raw(drain),base,phase,fixture['imageRequestNative']);drain_env=dict(row.split('=',1) for row in drain_request['steps'][2]['env']);self.assertEqual(base64.b64decode(drain_env['SCRIPT_B64'],validate=True),script);self.assertEqual(json.loads(base64.b64decode(drain_env['LEDGER_SCOPE_B64'],validate=True))['gatewayLineage'],lineage)
   missing=dict(drain);del missing['gatewayLineage']
   with self.assertRaisesRegex(AssertionError,'I5_CURRENT_GATEWAY_LINEAGE_REQUIRED'):ASSEMBLER.assemble(drain_baseline,raw(missing),base,phase,fixture['imageRequestNative'])
   drain_id=build+'-current-drain-'+uuid.uuid4().hex;extra=[private/('capture-'+drain_id),private/('capture-proof-'+drain_id),private/('nativechart-'+drain_id),private/('nativechart-baseline-'+drain_id),scripts/drain_id];extra_marker=raw({'kind':'i5-current-floor-source-owner-v1','buildId':build,'fixture':drain_id})
   try:
    for target in extra:self.assertFalse(target.exists());target.mkdir(mode=0o700);(target/'owner.json').write_bytes(extra_marker)
    dc,dp,_,_,ds=extra;(dc/'helm-release.decoded.json').write_bytes(raw(floor_release));(dc/'live.values.json').write_bytes(floor_values_raw);(dc/'live.manifest.yaml').write_bytes((capture/'live.manifest.yaml').read_bytes());(dc/'live.hooks.yaml').write_bytes((capture/'live.hooks.yaml').read_bytes());(dp/'current-expected-jobs.json').write_bytes(jobs.read_bytes())
    for source,name in [('request.json','i5-successor-request.json'),('provider.json','i5-successor-provider.json'),('proof.json','i5-successor-defaults.json')]:(dp/name).write_bytes((image_dir/source).read_bytes())
    substitutions={**drain_request['substitutions'],'BUILD_ID':drain_id};environment=dict(os.environ)
    for key,value in drain_env.items():environment[key]=re.sub(r'\$\{([A-Z0-9_]+)\}',lambda match:substitutions[match[1]],value)
    environment['BUILD_ID']=drain_id;program=ds/'actual-step2.mjs';program.write_bytes(script)
    with (dp/'stdout.private').open('wb') as out,(dp/'stderr.private').open('wb') as err:executed=subprocess.run(['node',str(program)],cwd=ROOT,env=environment,stdout=out,stderr=err,timeout=90)
    self.assertEqual(executed.returncode,0,'I5_CURRENT_REAL_DRAIN_STEP2_FAILED');actual=json.loads((dp/'ledger-native-chart.actual.json').read_bytes());self.assertIs(actual['nativeChartReconstructed'],True);self.assertIs(actual['existingIndexTemplateUnchanged'],True);self.assertIs(actual['runtimeAcceptance'],False)
    negative=subprocess.run(['node','-e',node],input=raw({**payload,'negative':True}),cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=90);self.assertEqual(negative.returncode,0,'I5_CURRENT_OLD_UID_NEGATIVE_FAILED')
   finally:
    retain_diagnostics(extra[1],'drain')
    for i,target in enumerate(extra):
     if target.exists():self.assertFalse(target.is_symlink());self.assertEqual((target/'owner.json').read_bytes(),extra_marker);self.assertEqual(target.resolve().parent,(private if i<4 else scripts).resolve());shutil.rmtree(target)

  finally:
   retain_diagnostics(targets[1],'floor')
   for i,target in enumerate(targets):
    if target.exists():self.assertFalse(target.is_symlink());self.assertEqual((target/'owner.json').read_bytes(),marker);self.assertEqual(target.resolve().parent,(private if i<4 else scripts).resolve());shutil.rmtree(target)
  summary={'kind':'i5-current-floor-drain-source-summary-v1','sourceFixtureOnly':True,'runtimeAcceptance':False,'floorStep2Passed':True,'drainStep2Passed':True,'oldUidRejected':True,'missingLineageRejected':True}
  with pathlib.Path('/workspace/results/current-floor-drain-summary.json').open('x',encoding='utf-8') as out:json.dump(summary,out,separators=(',',':'));out.write('\n')
if __name__=='__main__':unittest.main()
