"""Cloud-only complete-capture derivation and real original17 request assertions."""
import base64
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import unittest
import uuid

ROOT = Path(__file__).resolve().parents[3]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


HERE = Path(__file__).parent
PROFILE = load('complete262_profile', HERE / 'captured262.py')
CONTROL = load('complete262_control', ROOT / 'tools/deploy/mobile-csa-bridge-control.py')
ASSEMBLER = load('complete262_assembler', HERE / 'assemble-original17-ledger.py')
SAFE_CODES=set()
for file in ['capture-material.py','captured262.py','assemble-original17-ledger.py','ledger-phase-scope.cjs','captured262-qualification.test.py']:
    SAFE_CODES.update(re.findall(r"['\"](I5_[A-Z0-9_]+)['\"]",(HERE/file).read_text()))


def phase_node_failure_summary(stdout,stderr,status):
    # Never return arbitrary test output, assertion values, messages or absolute paths.
    allowed_codes={'ERR_ASSERTION','ENOENT','MODULE_NOT_FOUND','ERR_MODULE_NOT_FOUND'}
    allowed_files={'ledger-phase-scope.test.cjs','ledger-phase-scope.cjs',
                   'derive-ledger-scope.cjs','ledger-original17-adapter.cjs'}
    text=stdout+'\n'+stderr
    ordinals=sorted({int(n) for n in re.findall(r'^not ok ([0-9]{1,4})(?: |$)',stdout,re.M) if 0<int(n)<=9999})[:8]
    codes=sorted(set(re.findall(r"^\s*code: ['\"]([A-Z_]+)['\"]",text,re.M))&allowed_codes)
    frames=[]
    for name,line,column in re.findall(r'/workspace/tools/deploy/i5-original17/([A-Za-z0-9_.-]+):([0-9]{1,6}):([0-9]{1,6})',text):
        item={'sourceFile':'tools/deploy/i5-original17/'+name,'line':int(line),'column':int(column)}
        if name in allowed_files and item['line']>0 and item['column']>0 and item not in frames:
            frames.append(item)
        if len(frames)==8:break
    return {'kind':'i5-structural-phase-node-failure-v1','stage':'STRUCTURAL_PHASE_NODE',
            'exitCode':status if type(status) is int and 0<=status<=255 else 255,
            'failedCaseOrdinals':ordinals,'errorCodes':codes,'ownedFrames':frames}


class SafeResult(unittest.TextTestResult):
    def __init__(self,*args,**kwargs):
        super().__init__(*args,**kwargs)
        self.safe_failures=[]

    def record(self,test,error):
        kind,value,_=error
        code=value.args[0] if len(value.args)==1 and isinstance(value.args[0],str) else None
        classes={'AssertionError','ValueError','TypeError','KeyError','FileNotFoundError','CalledProcessError'}
        case=test.id().split('.')[-1]
        self.safe_failures.append({'caseId':case if case in Complete262Tests.__dict__ else 'SETUP_CLASS',
            'exceptionClass':kind.__name__ if kind.__name__ in classes else 'UNKNOWN',
            'sourceCode':code if code in SAFE_CODES else 'UNCLASSIFIED'})

    def addError(self,test,error):
        self.record(test,error);super().addError(test,error)

    def addFailure(self,test,error):
        self.record(test,error);super().addFailure(test,error)


class Complete262Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = Path('/run/veyviz-private/i5-complete262-fixture')
        cls.public = Path('/workspace/inputs/complete262')
        cls.records = json.loads((cls.public / 'records.json').read_bytes())
        cls.admission = json.loads((cls.public / 'request-admission.json').read_bytes())
        recipe = cls.admission['recipe']
        cls.baseline_raw = CONTROL.fresh_bytes(recipe['baseline'])
        cls.scope_raw = CONTROL.fresh_bytes(recipe['scope'])
        cls.plan_raw = CONTROL.fresh_bytes(recipe['qualificationPlan'])
        cls.original_raw = CONTROL.fresh_bytes(recipe['originalRequest'])
        cls.baseline = PROFILE.CAPTURE.decoded(cls.baseline_raw)
        cls.plan = PROFILE.CAPTURE.decoded(cls.plan_raw)
        cls.image_binding=None
        if cls.admission.get('imageBinding') is not None:
            if Path('/workspace/results/successor-image-proof.status').read_text().strip()!='0':raise ValueError('I5_CAPTURED262_SUCCESSOR_UNVERIFIED')
            cls.image_binding=PROFILE.CAPTURE.decoded(CONTROL.fresh_bytes(cls.admission['imageBinding']['binding']))
            cls.request = ASSEMBLER.assemble(cls.baseline, cls.scope_raw, cls.original_raw, None, cls.admission['imageBinding']['requestNative'])
        else:cls.request = ASSEMBLER.assemble(cls.baseline, cls.scope_raw, cls.original_raw)
        # Native YAML parsing and the shared kernel must reproduce the static preparation.
        driver = r'''const fs=require('fs');let stage='MODULE_LOAD';try{const {deriveCapturedInputsFromNativeYaml}=require('./tools/deploy/i5-original17/derive-captured-inputs.cjs');
stage='INPUT_MEMBER_READ';
const raw={};for(const name of JSON.parse(process.argv[1]))raw[name]=fs.readFileSync(process.argv[2]+'/'+name);
stage='CANONICAL_NATIVE_YAML_AND_SCOPE';
const result=deriveCapturedInputsFromNativeYaml(raw,fs.readFileSync(process.argv[3]),process.argv[4],JSON.parse(process.argv[6]));
stage='DERIVED_WRITE';fs.writeFileSync(process.argv[5],JSON.stringify(result),{flag:'wx',mode:0o600});
}catch(error){const classes=new Set(['AssertionError','TypeError','SyntaxError','Error']);fs.writeFileSync('/workspace/results/complete262-derivation-diagnostic.json',JSON.stringify({kind:'i5-complete262-derivation-failure-v1',stage,exceptionClass:classes.has(error.name)?error.name:'UNKNOWN',moduleMissing:error.code==='MODULE_NOT_FOUND'}));process.exitCode=1;}'''
        cls.derived_path = cls.folder / 'canonical-derived.private.json'
        subprocess.run(['node','-e',driver,json.dumps(sorted(PROFILE.CAPTURE.MEMBERS)),str(cls.folder / 'members'),
                        recipe['originalRequest']['path'], cls.baseline['reservationNonce'],str(cls.derived_path),json.dumps(cls.image_binding)],
                       cwd=ROOT,check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        cls.derived = json.loads(cls.derived_path.read_bytes())
        # Fixed field names and booleans only: never publish any capture value.
        allowed=('project','namespace','release','baselineRevision','selectedImages','ledgerJobName','ledgerJobSpecSha256','checkpointJobUid','checkpointProofGeneration','checkpointProofSha256','checkpointJobSpecSha256','checkpointPodUidsB64','checkpointPodSpecHashesB64','retainedIndexJobUid','retainedIndexJobSpecSha256','retainedIndexPodUidsB64','retainedIndexPodSpecHashesB64','pairOverlaySha256','disableProofOverlaySha256','i5OwnerReadSha256','ledgerAuthoritySha256','archiveObject','archiveGeneration','checkpointProofObject','migrationTemplateSha256','ledgerProviderSha256','ledgerArchiveSha256','ledgerConfigSha256','regularJobNoHooks','imageBinding','imageBindingSha256','captured262BaselineIdentity')
        actual=PROFILE.CAPTURE.decoded(cls.scope_raw); derived_scope=cls.derived['scope']
        comparison={'kind':'i5-captured262-comparison-v1','bindingEqual':derived_scope.get('imageBinding') == cls.image_binding,'bindingHashEqual':derived_scope.get('imageBindingSha256') == (PROFILE.CAPTURE.canonical_sha(cls.image_binding) if cls.image_binding is not None else None),'baselineEqual':cls.derived['baseline'] == cls.baseline,'scopeEqual':derived_scope == actual,'differentFields':[k for k in allowed if derived_scope.get(k)!=actual.get(k)],'unknownFieldDifference':{k:v for k,v in derived_scope.items() if k not in allowed} != {k:v for k,v in actual.items() if k not in allowed}}
        with open('/workspace/results/complete262-comparison.json','x',encoding='utf-8') as out: json.dump(comparison,out)

    def pinned(self, name):
        return CONTROL.fresh_bytes(self.records[name])

    def valid(self):
        binding = PROFILE.validate_fixture(
            self.folder / 'members', self.pinned('sealed'), json.loads(self.pinned('objectMetadata')),
            json.loads(self.pinned('captureProvider')), self.pinned('captureRequest'),
            CONTROL.report_owner_summary_check_steps_sha256, self.baseline_raw, self.scope_raw,
            self.plan_raw, self.derived, self.original_raw, self.pinned('gatewayProvider'),
            self.pinned('gatewayProof'), self.pinned('gatewayImageProvider'), self.image_binding)
        CONTROL.validate_i5_original17_request(self.request,self.admission,ROOT)
        return binding

    def refused(self, request):
        with self.assertRaisesRegex(ValueError,'^I5_ORIGINAL17_REQUEST_BODY_CHANGED$'):
            CONTROL.validate_i5_original17_request(request,self.admission,ROOT)

    def actual_step2(self,mutation=None,reason=None,phase_fixture=None):
        request=self.request if phase_fixture is None else phase_fixture['request']
        variables={value.split('=',1)[0]:value.split('=',1)[1] for value in request['steps'][2]['env']}
        code=base64.b64decode(variables['SCRIPT_B64'],validate=True)
        self.assertEqual(code,(HERE/'original17-step2-ledger.mjs').read_bytes())
        build=os.environ['BUILD_ID'];self.assertRegex(build,r'^[a-f0-9-]{36}$')
        fixture=build+'-complete262-step2-'+uuid.uuid4().hex
        private=Path('/run/veyviz-private')
        script_root=Path('/workspace/u1-private')
        script_root.mkdir(parents=True,exist_ok=True)
        self.assertFalse(script_root.is_symlink())
        targets=[private/('capture-'+fixture),private/('capture-proof-'+fixture),private/('nativechart-'+fixture),private/('nativechart-baseline-'+fixture)]
        targets.append(script_root/fixture)
        owner=json.dumps({'kind':'i5-complete262-step2-private-fixture-v1','buildId':build,'fixture':fixture})
        try:
            for path in targets:
                self.assertFalse(path.exists());path.mkdir(mode=0o700)
                (path/'source-fixture-owner.json').write_text(owner)
            capture,proof,_,_,script_dir=targets
            raw=self.folder/'members'
            for source,name in [('stored-release.before.private.json','helm-release.decoded.json'),
                                ('values.before.json','live.values.json'),
                                ('manifest.before.yaml','live.manifest.yaml'),('hooks.before.yaml','live.hooks.yaml')]:
                (capture/name).write_bytes((raw/source).read_bytes())
            scope_for_step=json.loads(base64.b64decode(variables['LEDGER_SCOPE_B64'],validate=True))
            if 'imageBinding' in scope_for_step:
                self.assertIsNotNone(self.image_binding)
                self.assertEqual(Path('/workspace/results/successor-image-proof.status').read_text().strip(),'0')
                selected_dir=private/('i5-successor-image-'+build)
                self.assertTrue(selected_dir.is_dir());self.assertFalse(selected_dir.is_symlink())
                for source,name in [('request.json','i5-successor-request.json'),('provider.json','i5-successor-provider.json'),('proof.json','i5-successor-defaults.json')]:
                    (proof/name).write_bytes((selected_dir/source).read_bytes())
            if phase_fixture is not None:
                self.assertIs(phase_fixture['sourceFixtureOnly'],True)
                self.assertIs(phase_fixture['runtimeAcceptance'],False)
                (capture/'helm-release.decoded.json').write_text(json.dumps(phase_fixture['release']))
                (capture/'live.values.json').write_text(json.dumps(phase_fixture['values']))
            if mutation in ('phase-lineage-missing','phase-lineage-altered'):
                scope=json.loads(base64.b64decode(variables['LEDGER_SCOPE_B64'],validate=True))
                if mutation=='phase-lineage-missing':del scope['gatewayLineage']
                else:scope['gatewayLineage']['captured262BaselineIdentity']['captureSha256']='0'*64
                changed=json.dumps(scope,separators=(',',':')).encode()
                variables['LEDGER_SCOPE_B64']=base64.b64encode(changed).decode()
                variables['LEDGER_SCOPE_SHA256']=hashlib.sha256(changed).hexdigest()
            if mutation=='gateway':
                path=capture/'live.values.json';values=json.loads(path.read_bytes())
                values['images']['api-gateway']['digest']='sha256:b76e919bf1e4df91327f8b86576bff808a5650b9c58ebed799afc7bdf892698f'
                path.write_text(json.dumps(values))
            if mutation in ('identity-missing','identity-altered'):
                scope=json.loads(base64.b64decode(variables['LEDGER_SCOPE_B64'],validate=True))
                if mutation=='identity-missing':del scope['captured262BaselineIdentity']
                else:scope['captured262BaselineIdentity']['captureSha256']='0'*64
                changed=json.dumps(scope,separators=(',',':')).encode()
                variables['LEDGER_SCOPE_B64']=base64.b64encode(changed).decode()
                variables['LEDGER_SCOPE_SHA256']=hashlib.sha256(changed).hexdigest()
            substitutions={**request['substitutions'],'BUILD_ID':fixture}
            env=dict(os.environ)
            for key,value in variables.items():
                env[key]=re.sub(r'\$\{([A-Z0-9_]+)\}',lambda m:substitutions[m[1]],value)
            env['BUILD_ID']=fixture
            # Same /workspace package ancestry as the real Step2 ESM wrapper.
            script=script_dir/'actual-step2.mjs';script.write_bytes(code)
            stdout=proof/'stdout.private';stderr=proof/'stderr.private'
            with stdout.open('wb') as out,stderr.open('wb') as err:
                result=subprocess.run(['node',str(script)],cwd=ROOT,env=env,stdout=out,stderr=err,timeout=90)
            if reason is None:
                self.assertEqual(result.returncode,0,'I5_ACTUAL262_STEP2_POSITIVE_FAILED')
                status=json.loads((proof/'ledger-native-chart.actual.json').read_bytes())
                self.assertIs(status['nativeChartReconstructed'],True)
                self.assertIs(status['existingIndexTemplateUnchanged'],True)
                self.assertFalse(status['runtimeAcceptance'])
            else:
                self.assertNotEqual(result.returncode,0,'I5_ACTUAL262_STEP2_NEGATIVE_ACCEPTED')
                self.assertIn(reason,stderr.read_text(errors='replace'),'I5_ACTUAL262_STEP2_NEGATIVE_REASON_CHANGED')
            return hashlib.sha256(code).hexdigest()
        finally:
            for index,path in enumerate(targets):
                if path.exists():
                    self.assertFalse(path.is_symlink())
                    self.assertEqual((path/'source-fixture-owner.json').read_text(),owner)
                    self.assertEqual(path.resolve().parent,(private if index<4 else script_root).resolve())
                    shutil.rmtree(path)
                self.assertFalse(path.exists(),'I5_ACTUAL262_STEP2_PRIVATE_CLEANUP_FAILED')

    def test_actual_step2_accepts_current_gateway_and_refuses_wrong_gateway(self):
        self.valid()
        digest=self.actual_step2()
        self.actual_step2('gateway','I5_STEP2_GATEWAY_BASELINE_CHANGED')
        Path('/workspace/results/complete262-step2-validation.json').write_text(json.dumps({
            'kind':'i5-complete262-actual-step2-validation-v1','scriptSha256':digest,
            'genuineBaselinePositive':True,'wrongGatewaySpecificallyRefused':True,
            'fullChartScopeAndIndexChecksExecuted':True,'privateFixturesRemoved':True,
            'runtimeWrites':0,'sourceFixtureOnly':True})+'\n')

    def test_actual_step2_refuses_missing_or_altered_closed_identity(self):
        for mutation in ('identity-missing','identity-altered'):
            self.valid()
            digest=self.actual_step2()
            self.actual_step2(mutation,'I5_CAPTURED262_BASELINE_IDENTITY_REQUIRED')
        Path('/workspace/results/complete262-step2-identity-validation.json').write_text(json.dumps({
            'kind':'i5-complete262-step2-identity-validation-v1','scriptSha256':digest,
            'variants':2,'validBaselineBeforeEach':True,'missingAndAlteredIdentityRefused':True,
            'expectedRefusal':'I5_CAPTURED262_BASELINE_IDENTITY_REQUIRED','privateFixturesRemoved':True,
            'runtimeWrites':0,'sourceFixtureOnly':True})+'\n')

    @classmethod
    def phase_fixtures(cls):
        if hasattr(cls,'structural_phase_fixtures'):
            return cls.structural_phase_fixtures
        if getattr(cls,'phase_fixture_attempted',False):raise ValueError('I5_STRUCTURAL_PHASE_SETUP_PREVIOUSLY_FAILED')
        cls.phase_fixture_attempted=True
        folder=cls.folder/'phase-structural'
        folder.mkdir(mode=0o700)
        meta={'derived':str(cls.derived_path),'members':str(cls.folder/'members'),
              'original':cls.admission['recipe']['originalRequest']['path'],'baseline':cls.baseline}
        (folder/'phase-inputs.private.json').write_text(json.dumps(meta))
        env=dict(os.environ)
        env.update({'I5_CURRENT262_STRUCTURAL_INPUTS':str(folder),
            'I5_ORIGINAL17_REQUEST':meta['original'],'I5_ORIGINAL_REQUEST_FIXTURE':meta['original'],
            'I5_ASSEMBLED_REQUEST':'/workspace/inputs/release-request.json',
            'I5_E176_SOURCE_ARCHIVE':'/workspace/i5-ledger-fixtures/source.tar.gz',
            'I5_NATIVE_HOOKS_FIXTURE':'/workspace/results/projected259/hooks.before.yaml',
            'I5_PROSPECTIVE_NONCE':cls.baseline['reservationNonce']})
        env['I5_PHASE_FIXTURE_OUTPUT']=str(folder/'controller-fixture.private.json')
        env['TMPDIR']=str(folder)
        safe=phase_node_failure_summary("not ok 7 - ignored title\n  code: 'ENOENT'\n    at f (/workspace/tools/deploy/i5-original17/ledger-phase-scope.test.cjs:12:3)",'private-input-must-not-escape',1)
        self_check={'kind':'i5-structural-phase-node-failure-v1','stage':'STRUCTURAL_PHASE_NODE','exitCode':1,
            'failedCaseOrdinals':[7],'errorCodes':['ENOENT'],'ownedFrames':[{'sourceFile':'tools/deploy/i5-original17/ledger-phase-scope.test.cjs','line':12,'column':3}]}
        unsafe=phase_node_failure_summary('not ok 0 - hidden\n  code: \"UNREVIEWED_RAW\"','/private/secret.js:1:1',1)
        empty={**self_check,'failedCaseOrdinals':[],'errorCodes':[],'ownedFrames':[]}
        if safe!=self_check or unsafe!=empty:
            raise ValueError('I5_STRUCTURAL_PHASE_DIAGNOSTIC_SCHEMA_REFUSED')
        with (folder/'node.private.tap').open('wb') as out,(folder/'node.private.stderr').open('wb') as err:
            result=subprocess.run(['node','--test',str(HERE/'ledger-phase-scope.test.cjs')],cwd=ROOT,env=env,stdout=out,stderr=err,timeout=180)
        if result.returncode!=0:
            # Parse only bounded private bytes; retain closed metadata before finally cleanup.
            with (folder/'node.private.tap').open('rb') as stream:tap_failure=stream.read(2<<20).decode(errors='replace')
            with (folder/'node.private.stderr').open('rb') as stream:stderr_failure=stream.read(2<<20).decode(errors='replace')
            diagnostic=phase_node_failure_summary(tap_failure,stderr_failure,result.returncode)
            Path('/workspace/results/complete262-phase-node-failure.json').write_text(json.dumps(diagnostic)+'\n')
            raise ValueError('I5_STRUCTURAL_PHASE_NODE_FAILED')
        tap=(folder/'node.private.tap').read_text()
        if not all(re.search(r'# '+key+r' 0(?:\r?\n|$)',tap) for key in ['fail','skipped','todo']):
            raise ValueError('I5_STRUCTURAL_PHASE_NODE_FAILED')
        required=['structural captured262 '+phase+' derives aa4 only from verified FLOOR request lineage' for phase in ['drain','active']]
        required+=['structural captured262 '+phase+' refuses '+variant+' FLOOR identity after valid baseline' for phase in ['drain','active'] for variant in ['missing','altered']]
        required+=['structural captured262 ACTIVE refuses changed DRAIN lineage after valid baseline',
                   'structural captured262 successor requests use the real derive and assembler with full private chart fixtures']
        if any(title not in tap for title in required):raise ValueError('I5_STRUCTURAL_PHASE_NODE_TITLE_MISSING')
        # The module has no __main__ runner; load exactly its five pre-existing source cases.
        driver="import ast,importlib.util,json,pathlib,re,sys,traceback,unittest\np=pathlib.Path(sys.argv[1]);root=p.resolve().parents[3]\nowned={'tools/deploy/mobile-csa-bridge-control.py','tools/deploy/i5-original17/phase-controller.test.py','tools/deploy/i5-original17/qualification.py','tools/deploy/i5-original17/phase-custody.py','tools/deploy/i5-original17/build-vertical-config.py','tools/deploy/i5-original17/assemble-original17-ledger.py','tools/deploy/i5-original17/captured262.py'}\ncodes=set()\nfor name in owned:\n for item in ast.walk(ast.parse((root/name).read_bytes())):\n  if isinstance(item,ast.Constant) and isinstance(item.value,str) and re.fullmatch(r'(?:I5|BRIDGE)_[A-Z0-9_]{1,100}',item.value):codes.add(item.value)\ncases={'test_complete_synthetic_drain_submits_once_after_custody','test_complete_synthetic_active_submits_once_after_two_producer_checks','test_changed_producer_request_refuses_before_post','test_expired_reserve_refuses_before_provider_call','test_floor_member_cannot_be_relabelled_as_drain_producer'}\nclasses={'AssertionError','ValueError','KeyError','TypeError','FileNotFoundError','PermissionError','TimeoutExpired','CalledProcessError'}\ndef safe(test,err):\n cls,value,tb=err;code=value.args[0] if len(value.args)==1 and isinstance(value.args[0],str) and value.args[0] in codes else 'UNCLASSIFIED_CONTROLLER_FAILURE';frames=[]\n for frame in traceback.extract_tb(tb):\n  try:name=pathlib.Path(frame.filename).resolve().relative_to(root).as_posix()\n  except ValueError:continue\n  if name in owned and 0<frame.lineno<100000:frames.append({'sourceFile':name,'line':frame.lineno})\n method=getattr(test,'_testMethodName','');return {'caseId':method if method in cases else 'UNREVIEWED_CASE','exceptionClass':cls.__name__ if cls.__name__ in classes else 'OTHER','sourceCode':code,'ownedFrames':frames[-8:]}\nexample=type('Example',(),{'_testMethodName':'test_complete_synthetic_drain_submits_once_after_custody'})()\nsample=safe(example,(ValueError,ValueError(sorted(codes)[0]),None));assert sample['sourceCode'] in codes and sample['ownedFrames']==[]\nunsafe=safe(example,(ValueError,ValueError('raw-private-input-must-not-escape'),None));assert unsafe['sourceCode']=='UNCLASSIFIED_CONTROLLER_FAILURE' and 'raw-private' not in json.dumps(unsafe)\nclass Result(unittest.TextTestResult):\n def __init__(self,*args,**kwargs):super().__init__(*args,**kwargs);self.safeFailures=[]\n def addError(self,test,err):self.safeFailures.append(safe(test,err));super().addError(test,err)\n def addFailure(self,test,err):self.safeFailures.append(safe(test,err));super().addFailure(test,err)\ns=importlib.util.spec_from_file_location('phase_controller_source',p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)\nr=unittest.TextTestRunner(verbosity=2,resultclass=Result).run(unittest.defaultTestLoader.loadTestsFromModule(m))\npathlib.Path('/workspace/results/complete262-phase-controller-diagnostic.json').write_text(json.dumps({'kind':'i5-structural-phase-controller-safe-diagnostic-v1','stage':'STRUCTURAL_PHASE_CONTROLLER','testsRun':r.testsRun,'skipped':len(r.skipped),'diagnosticSelfChecks':2,'passed':r.wasSuccessful(),'failures':r.safeFailures})+'\\n')\nassert r.wasSuccessful() and r.testsRun==5 and not r.skipped\n"
        with (folder/'controller.private.log').open('ab') as out:
            result=subprocess.run(['python3','-c',driver,str(HERE/'phase-controller.test.py')],cwd=ROOT,env=env,stdout=out,stderr=out,timeout=180)
        if result.returncode!=0:raise ValueError('I5_STRUCTURAL_PHASE_CONTROLLER_FAILED')
        Path('/workspace/results/complete262-phase-source-summary.json').write_text(json.dumps({
            'kind':'i5-successor-gateway-source-summary-v1','nodeCases':int(re.search(r'# tests (\d+)',tap)[1]),
            'controllerCases':5,'passed':True,'skipped':0,'sourceFixtureOnly':True,'runtimeAcceptance':False})+'\n')
        cls.structural_phase_fixtures=json.loads((folder/'phase-fixtures.private.json').read_bytes())
        return cls.structural_phase_fixtures

    def phase_case(self,phase):
        self.valid()
        fixture=self.phase_fixtures()[phase]
        # The real assembler receives the same exact bytes that were hashed by deriveScope.
        phase_raw=(self.folder/'phase-structural'/(phase+'-phase.json')).read_bytes()
        scope=(self.folder/'phase-structural'/(phase+'-scope.json')).read_bytes()
        self.assertEqual(ASSEMBLER.assemble(fixture['baseline'],scope,self.original_raw,phase_raw),fixture['request'])
        digest=self.actual_step2(phase_fixture=fixture)
        for mutation,reason in [('gateway','I5_STEP2_GATEWAY_BASELINE_CHANGED'),
                                ('phase-lineage-missing','I5_STEP2_GATEWAY_BASELINE_CHANGED'),
                                ('phase-lineage-altered','I5_STEP2_GATEWAY_LINEAGE_CHANGED')]:
            self.assertEqual(ASSEMBLER.assemble(fixture['baseline'],scope,self.original_raw,phase_raw),fixture['request'])
            self.actual_step2(phase_fixture=fixture)
            self.actual_step2(mutation,reason,fixture)
        changed=json.loads(scope);changed['gatewayLineage']['floorRequestSha256']='0'*64
        self.assertEqual(ASSEMBLER.assemble(fixture['baseline'],scope,self.original_raw,phase_raw),fixture['request'])
        with self.assertRaisesRegex(AssertionError,'^I5_PHASE_GATEWAY_LINEAGE_CHANGED$'):
            ASSEMBLER.assemble(fixture['baseline'],json.dumps(changed).encode(),self.original_raw,phase_raw)
        Path('/workspace/results/complete262-'+phase+'-gateway-validation.json').write_text(json.dumps({
            'kind':'i5-successor-gateway-structural-validation-v1','phase':phase,'passed':True,
            'scriptSha256':digest,'assemblerSha256':hashlib.sha256((HERE/'assemble-original17-ledger.py').read_bytes()).hexdigest(),
            'specificNegatives':4,'validBaselineBeforeEach':True,'fullStep2Executed':True,
            'privateFixturesRemoved':True,'sourceFixtureOnly':True,'runtimeAcceptance':False,'runtimeWrites':0})+'\n')

    def test_structural_drain_uses_real_assembler_and_step2_gateway_lineage(self):
        self.phase_case('drain')

    def test_structural_active_uses_real_assembler_and_step2_gateway_lineage(self):
        self.phase_case('active')

    def test_authentic_complete262_and_native_yaml_use_real_assembler_and_validator(self):
        binding = self.valid()
        if self.image_binding is not None:
            original=self.derived
            self.derived=copy.deepcopy(original)
            try:
                self.derived['scope']['pairOverlaySha256']='0'*64
                with self.assertRaisesRegex(ValueError,'I5_CAPTURED262_DERIVED_INPUT_CHANGED'):
                    self.valid()
            finally:
                self.derived=original
        Path('/workspace/results/complete262-binding.json').write_text(json.dumps(binding)+'\n')

    def test_independently_assembled259_refuses_same_complete262_recipe(self):
        self.valid()
        baseline=json.loads(Path('/workspace/results/baseline-fixture.json').read_bytes())
        self.assertEqual(baseline['baselineRevision'],259)
        request=ASSEMBLER.assemble(baseline,Path('/workspace/results/scope.json').read_bytes(),self.original_raw)
        self.refused(request)

    def test_changed_nonce_is_specifically_refused(self):
        self.valid()
        request=copy.deepcopy(self.request)
        nonce=request['substitutions']['_I1_RESERVATION_NONCE']
        request['substitutions']['_I1_RESERVATION_NONCE']=('a' if nonce[0]!='a' else 'b')+nonce[1:]
        self.refused(request)

    def test_changed_hooks_hash_is_specifically_refused(self):
        self.valid()
        request=copy.deepcopy(self.request)
        entries=request['steps'][0]['env']
        found=[i for i,value in enumerate(entries) if value.startswith('BASELINE_HOOKS_SHA256=')]
        self.assertEqual(len(found),1)
        entries[found[0]]='BASELINE_HOOKS_SHA256='+'0'*64
        self.refused(request)

    def test_changed_carrier_source_is_specifically_refused(self):
        self.valid()
        request=copy.deepcopy(self.request)
        request['source']['connectedRepository']['revision']='0'*40
        self.refused(request)

    def test_protected_twelve_cannot_replace_native_eight(self):
        self.valid()
        if self.image_binding is not None:
            PROFILE.validate_plan_shape(self.plan,self.image_binding)
            with self.assertRaisesRegex(ValueError,'^I5_CAPTURED262_FLOOR_IMAGE_CHANGED$'):
                PROFILE.validate_plan_shape(self.plan)
            changed=copy.deepcopy(self.image_binding);changed['floorDigest']='sha256:'+'0'*64
            with self.assertRaisesRegex(ValueError,'^I5_CAPTURED262_FLOOR_IMAGE_CHANGED$'):
                PROFILE.validate_plan_shape(self.plan,changed)
            self.valid()
        plan=copy.deepcopy(self.plan)
        plan['baselineHashes']['workloads']=plan['provenance']['capture']['protectedWorkloadsSha256']
        with self.assertRaisesRegex(ValueError,'^I5_CAPTURED262_NATIVE_EIGHT_REQUIRED$'):
            PROFILE.validate_plan_shape(plan,self.image_binding)

    def test_capture_generation_change_is_specifically_refused(self):
        self.valid()
        plan=copy.deepcopy(self.plan)
        plan['provenance']['capture']['generation']='1'
        with self.assertRaisesRegex(ValueError,'^I5_CAPTURED262_CAPTURE_PROVENANCE_CHANGED$'):
            PROFILE.validate_plan_shape(plan,self.image_binding)


if __name__=='__main__':
    result=unittest.TextTestRunner(verbosity=2,resultclass=SafeResult).run(unittest.defaultTestLoader.loadTestsFromTestCase(Complete262Tests))
    passed=result.wasSuccessful() and result.testsRun==11 and not result.skipped
    Path('/workspace/results/complete262-summary.json').write_text(json.dumps({
        'kind':'i5-complete262-source-fixture-summary-v1','passed':passed,'testsRun':result.testsRun,
        'expectedTests':11,'skipped':len(result.skipped),
        'failedCaseIds':[test.id().split('.')[-1] for test,_ in result.failures+result.errors],
        'sourceFixtureOnly':True,'runtimeAcceptance':False})+'\n')
    if not passed:
        Path('/workspace/results/complete262-failure-diagnostic.json').write_text(json.dumps({
            'kind':'i5-complete262-safe-case-failure-v1','stage':'COMPLETE_CAPTURE_AND_REAL_REQUEST_VALIDATOR',
            'failures':result.safe_failures[:8]})+'\n')
        raise SystemExit(1)
