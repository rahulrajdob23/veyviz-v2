"""Cloud-only unit checks; provider and object responses below are explicit fixtures."""
import copy
import hashlib
import importlib.util
import json
import subprocess
from pathlib import Path
import tempfile
import unittest


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ROOT = Path(__file__).resolve().parents[3]
CHECK = load('qualification_guard', Path(__file__).with_name('qualification.py'))
CONTROL = load('qualification_control', ROOT / 'tools/deploy/mobile-csa-bridge-control.py')


class QualificationJoinTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.repo = Path(self.tmp.name)
        folder = self.repo / 'tools/deploy/i5-original17'
        folder.mkdir(parents=True)
        (folder / 'qualification.py').write_bytes(Path(CHECK.__file__).read_bytes())
        (folder / 'representative259.py').write_bytes(Path(CHECK.__file__).with_name('representative259.py').read_bytes())
        (folder / 'actual261.py').write_bytes(Path(CHECK.__file__).with_name('actual261.py').read_bytes())
        self.revision = '1' * 40
        self.build_id = '11111111-2222-3333-4444-555555555555'
        source = {'connectedRepository': {'repository': 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2', 'revision': self.revision}}
        self.config = {'source': source, 'serviceAccount': CONTROL.SCOPED_STAGING_ACCOUNT, 'timeout': '1800s', 'options': {'logging': 'CLOUD_LOGGING_ONLY'}, 'steps': [{'id': 'verify-connected-git-source', 'name': 'fixture-only', 'entrypoint': 'bash', 'args': ['-c', 'test "$$(git rev-parse HEAD)" = ' + self.revision], 'env': ['EXPECTED_REVISION=' + self.revision, 'EXPECTED_TREE=' + '5' * 40]}, {'id': 'retain-proof', 'name': 'fixture-only', 'env': ['BUILD_ID=${BUILD_ID}'], 'args': ['retain', '$BUILD_ID']}]}
        (folder / 'build-vertical-config.py').write_text('def build_qualification_request(admission, inputs):\n    return ' + repr(self.config) + '\n')
        self.git = {str(p.relative_to(self.repo)).replace('\\', '/'): p.read_bytes() for p in folder.iterdir()}
        self.provider = {**copy.deepcopy(self.config), 'id': self.build_id, 'projectId': 'veyviz-staging', 'status': 'SUCCESS', 'sourceProvenance': {}, 'startTime': '2026-11-03T10:00:00.123Z', 'finishTime': '2026-11-03T10:05:00.456Z', 'queueTtl': '3600s'}
        self.provider['options'].update(pool={}, workerRelease='legacy', requestedVerifyOption='NOT_VERIFIED')
        for step in self.provider['steps']:
            step['status'] = 'SUCCESS'
            if step['id'] == 'verify-connected-git-source':
                step['args'][1] = step['args'][1].replace('$$', '$')
            else:
                step['env'] = ['BUILD_ID=' + self.build_id]
                step['args'][1] = self.build_id
        self.plan = dict(kind='i5-257-two-phase-plan-v1', phase='floor', baselineRevision=259, baselineHashes={}, gatewayBaselineDigest='fixture', images={}, indexes=[], guards={}, operationBudget={'reserveSeconds':4470, 'maximumPreEffectAgeSeconds':930, 'helmTimeoutSeconds':1800, 'rollbackTimeoutSeconds':1800, 'hardDeadlineUtc':'2026-11-03T12:00:00Z'}, requestSha256='2'*64, source={}, floorClosure=None)
        plan_raw = json.dumps(self.plan).encode()
        self.source_plan = self.repo / 'qualification-plan.json'
        self.actual_plan = self.repo / 'runtime-plan.json'
        self.source_plan.write_bytes(plan_raw)
        self.actual_plan.write_bytes(plan_raw)
        source_pin = {'path':str(self.source_plan), 'sha256':hashlib.sha256(plan_raw).hexdigest()}
        actual_pin = {'path':str(self.actual_plan), 'sha256':hashlib.sha256(plan_raw).hexdigest()}
        baseline_raw = json.dumps({'baselineRevision': self.plan['baselineRevision']}).encode()
        baseline_path = self.repo / 'baseline.json'
        baseline_path.write_bytes(baseline_raw)
        baseline_pin = {'path': str(baseline_path), 'sha256': hashlib.sha256(baseline_raw).hexdigest()}
        self.proof = {'kind':'i5-original17-source-qualification-v2', 'buildId': self.build_id, 'requestSha256': '2' * 64, 'stableQualificationPlanSha256':CHECK.stable_qualification_plan_sha256(plan_raw)}
        self.remote = json.dumps(self.proof).encode()
        self.output = {'uri': 'gs://veyviz-staging-release-evidence/release-evidence/i5-original17-source-qualification/' + self.build_id + '/results/proof.json', 'generation': '123456', 'sha256': hashlib.sha256(self.remote).hexdigest()}
        self.metadata = {'storage_url': self.output['uri'] + '#' + self.output['generation'], 'generation': '123456', 'creation_time': '2026-11-03T10:04:00+0000', 'size': len(self.remote)}
        self.admission = {'buildServiceAccount': CONTROL.SCOPED_STAGING_ACCOUNT, 'capsulePlan': actual_pin, 'recipe': {'baseline': baseline_pin, 'qualificationOutput': self.output, 'executorTree': '5' * 40, 'qualificationPlan':source_pin}, 'qualification': {}}
        self.inputs = {'sourceRevision': self.revision, 'sha256': '2' * 64}
        self.seal()

    def seal(self):
        for name, raw in [('providerNative', json.dumps(self.provider).encode()), ('proof', json.dumps(self.proof).encode())]:
            path = self.repo / (name + '.json')
            path.write_bytes(raw)
            self.admission['qualification'][name] = {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest()}

    def run_command(self, args):
        if args[0] == 'git':
            return self.git[args[-1].split(':', 1)[1]]
        if args[1:3] == ['builds', 'describe']:
            return json.dumps(self.provider).encode()
        if args[1:4] == ['storage', 'objects', 'describe']:
            return json.dumps(self.metadata).encode()
        if args[1:3] == ['storage', 'cat']:
            return self.remote
        raise AssertionError('Unexpected control command')

    def valid(self):
        return CHECK.validate_i5_original17_qualification(self.admission, self.inputs, self.repo, self.run_command, CONTROL.report_owner_summary_check_steps_sha256)

    def test_successor_descriptor_requires_exact_scope_and_request(self):
        from unittest.mock import patch
        binding={'kind':'i5-ledger-image-binding-v1','variant':'qualified_successor','requestSha256':'f'*64};raw=json.dumps(binding,sort_keys=True,separators=(',',':')).encode();request=b'fixture-official-request';request_hash=hashlib.sha256(request).hexdigest();binding['requestSha256']=request_hash;raw=json.dumps(binding,sort_keys=True,separators=(',',':')).encode();body_hash=hashlib.sha256(raw).hexdigest();native={'uri':'gs://fixture/request','generation':'1','sha256':request_hash};descriptor={'binding':{'fixture':'binding'},'request':{'fixture':'request'},'requestNative':native};scope={'imageBinding':binding,'imageBindingSha256':body_hash}
        def read(value):return raw if value==descriptor['binding'] else request
        with patch.object(CHECK,'pinned',side_effect=read),patch.object(CHECK,'I5_SELECTED_IMAGE_BINDING_FILE_SHA256',body_hash),patch.object(CHECK,'I5_SELECTED_IMAGE_BINDING_SHA256',body_hash),patch.object(CHECK,'I5_SELECTED_IMAGE_REQUEST_SHA256',request_hash),patch.object(CHECK,'I5_SELECTED_IMAGE_REQUEST',native):
            self.assertEqual(CHECK.selected_image_descriptor(descriptor,scope),native)
            for bad in ({'imageBinding':binding,'imageBindingSha256':'0'*64},{'imageBinding':{},'imageBindingSha256':body_hash}):
                self.assertEqual(CHECK.selected_image_descriptor(descriptor,scope),native)
                with self.assertRaisesRegex(ValueError,'^I5_SUCCESSOR_SCOPE_IMAGE_BINDING_CHANGED$'):CHECK.selected_image_descriptor(descriptor,bad)
            changed=copy.deepcopy(descriptor);changed['requestNative']['generation']='2'
            with self.assertRaisesRegex(ValueError,'^I5_SUCCESSOR_REVIEWED_REQUEST_CHANGED$'):CHECK.selected_image_descriptor(changed,scope)

    def test_complete262_requires_exact_eleven_case_summary(self):
        good={'kind':'i5-complete262-source-fixture-summary-v1','passed':True,'testsRun':11,'expectedTests':11,'skipped':0,'failedCaseIds':[],'sourceFixtureOnly':True,'runtimeAcceptance':False}
        CHECK.require_complete262_summary(good)
        for edit in (lambda x:x.update(testsRun=9),lambda x:x.update(skipped=1),lambda x:x.pop('expectedTests')):
            CHECK.require_complete262_summary(good);bad=copy.deepcopy(good);edit(bad)
            with self.assertRaisesRegex(ValueError,'^I5_CAPTURED262_ELEVEN_CASES_REQUIRED$'):CHECK.require_complete262_summary(bad)

    def test_valid_actual_sdk_shape_joins_exact_recipe_and_output(self):
        self.assertTrue(self.valid()['executedRecipeMatched'])

    def test_only_deadline_can_refresh_without_requalification(self):
        self.valid()
        plan = copy.deepcopy(self.plan)
        plan['operationBudget']['hardDeadlineUtc'] = '2026-11-03T15:00:00Z'
        raw = json.dumps(plan).encode()
        self.actual_plan.write_bytes(raw)
        self.admission['capsulePlan']['sha256'] = hashlib.sha256(raw).hexdigest()
        self.assertTrue(self.valid()['executedRecipeMatched'])
        plan['source']['nonce'] = 'changed'
        raw = json.dumps(plan).encode()
        self.actual_plan.write_bytes(raw)
        self.admission['capsulePlan']['sha256'] = hashlib.sha256(raw).hexdigest()
        with self.assertRaisesRegex(ValueError, '^I5_QUALIFICATION_NONCLOCK_PLAN_CHANGED$'):
            self.valid()

    def test_node_and_python_share_exact_stable_plan_representation(self):
        plan = copy.deepcopy(self.plan)
        plan['source'] = {'unicode': '\u007f\u00e9\U0001f642'}
        raw = json.dumps(plan).encode()
        self.source_plan.write_bytes(raw)
        script = 'const fs=require("node:fs"),m=require(process.argv[1]);console.log(m.stableQualificationPlanSha256(JSON.parse(fs.readFileSync(process.argv[2]))))'
        actual = subprocess.check_output(['node','-e',script,str(ROOT/'tools/deploy/i5-original17/qualification-proof.cjs'),str(self.source_plan)], text=True).strip()
        self.assertEqual(actual, CHECK.stable_qualification_plan_sha256(raw))

    def test_changed_executed_command_is_specifically_rejected(self):
        self.valid()
        self.provider['steps'][0]['args'][1] += '\nextra-command'
        self.seal()
        with self.assertRaisesRegex(ValueError, '^I5_QUALIFICATION_EXECUTED_RECIPE_CHANGED$'):
            self.valid()

    def test_local_provider_must_match_fresh_official_record(self):
        self.valid()
        original = self.run_command
        def changed(args):
            if args[1:3] == ['builds', 'describe']:
                other = copy.deepcopy(self.provider)
                other['tags'] = ['changed']
                return json.dumps(other).encode()
            return original(args)
        with self.assertRaisesRegex(ValueError, '^I5_QUALIFICATION_OFFICIAL_PROVIDER_CHANGED$'):
            CHECK.validate_i5_original17_qualification(self.admission, self.inputs, self.repo, changed, CONTROL.report_owner_summary_check_steps_sha256)

    def test_changed_source_is_specifically_rejected(self):
        self.valid()
        self.provider['source']['connectedRepository']['revision'] = '4' * 40
        self.seal()
        with self.assertRaisesRegex(ValueError, '^I5_QUALIFICATION_SOURCE_CHANGED$'):
            self.valid()

    def test_changed_generation_is_specifically_rejected(self):
        self.valid()
        self.metadata['generation'] = '654321'
        with self.assertRaisesRegex(ValueError, '^I5_QUALIFICATION_OUTPUT_GENERATION_CHANGED$'):
            self.valid()

    def test_generation_suffix_cannot_name_another_object_version(self):
        self.valid()
        self.metadata['storage_url'] = self.output['uri'] + '#654321'
        with self.assertRaisesRegex(ValueError, '^I5_QUALIFICATION_OUTPUT_GENERATION_CHANGED$'):
            self.valid()

    def test_changed_retained_output_is_specifically_rejected(self):
        self.valid()
        self.remote += b' '
        with self.assertRaisesRegex(ValueError, '^I5_QUALIFICATION_RETAINED_OUTPUT_CHANGED$'):
            self.valid()

    def test_output_after_provider_finished_is_specifically_rejected(self):
        self.valid()
        self.metadata['creation_time'] = '2026-11-03T10:06:00+0000'
        with self.assertRaisesRegex(ValueError, '^I5_QUALIFICATION_OUTPUT_OUTSIDE_BUILD$'):
            self.valid()

    def test_dirty_reviewed_factory_is_specifically_rejected(self):
        self.valid()
        path = self.repo / 'tools/deploy/i5-original17/build-vertical-config.py'
        path.write_bytes(path.read_bytes() + b'\n# changed\n')
        with self.assertRaisesRegex(ValueError, '^I5_QUALIFICATION_RECIPE_SOURCE_CHANGED$'):
            self.valid()

    def actual_profile_fixture(self):
        """Explicit protocol fixture only, not evidence of a genuine261 plan."""
        def pin(name, value):
            raw = json.dumps(value).encode(); path = self.repo / name; path.write_bytes(raw)
            return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest()}
        representative_plan = copy.deepcopy(self.plan)
        representative_plan['requestSha256'] = '3' * 64
        representative = {'baseline': pin('representative-baseline.json', {'baselineRevision':259}),
                          'scope': pin('representative-scope.json', {}),
                          'qualificationPlan': pin('representative-plan.json', representative_plan),
                          'requestSha256': '3' * 64}
        self.plan['baselineRevision'] = 261
        for path, field in [(self.source_plan, 'qualificationPlan'), (self.actual_plan, None)]:
            raw = json.dumps(self.plan).encode(); path.write_bytes(raw)
            target = self.admission['recipe'][field] if field else self.admission['capsulePlan']
            target['sha256'] = hashlib.sha256(raw).hexdigest()
        self.admission['recipe']['baseline'] = pin('actual-baseline.json', {'baselineRevision':261})
        self.admission['recipe']['scope'] = pin('actual-scope.json', {})
        self.admission['recipe']['representative259'] = representative
        old = {'kind':'i5-original17-source-qualification-v2','buildId':self.build_id,
               'requestSha256':representative['requestSha256'],
               'stableQualificationPlanSha256':CHECK.stable_qualification_plan_sha256(Path(representative['qualificationPlan']['path']).read_bytes()),
               'allOriginalGuardsQualified':True,'runtimeWrites':0}
        self.proof = dict(old)
        self.proof['requestSha256'] = self.inputs['sha256']
        self.proof['stableQualificationPlanSha256'] = CHECK.stable_qualification_plan_sha256(self.source_plan.read_bytes())
        self.remote = json.dumps(self.proof).encode()
        self.output['sha256'] = hashlib.sha256(self.remote).hexdigest()
        self.metadata['size'] = len(self.remote)
        self.seal()
        source = load('representative_protocol_fixture', Path(CHECK.__file__).with_name('representative259.py'))
        binding = {'kind':'i5-retained-representative259-binding-v1','producerBuildId':source.BUILD_ID,
                   'producerSourceRevision':source.SOURCE_REVISION,'sourceFixtureOnly':True,'byteOriginal':False,
                   'runtimeComparison':False,'representationSha256':source.MEMBERS['projection-representation.json'][2],
                   'members':{n:{'uri':source.PREFIX+n,'generation':g,'bytes':s,'sha256':h} for n,(g,s,h) in source.MEMBERS.items()}}
        original_raw = json.dumps(old).encode(); binding_raw = json.dumps(binding).encode()
        profile = {'kind':'i5-original17-actual-floor-profile-v1','buildId':self.build_id,'phase':'floor','baselineRevision':261,
                   'runtimeWrites':0,'requestSha256':self.inputs['sha256'],
                   'stableQualificationPlanSha256':self.proof['stableQualificationPlanSha256'],
                   'representative259ProofSha256':hashlib.sha256(original_raw).hexdigest(),
                   'representative259BindingSha256':hashlib.sha256(binding_raw).hexdigest(),
                   'representative259PlanSha256':representative['qualificationPlan']['sha256'],
                   'representative259RequestSha256':representative['requestSha256'],'actualRequestValidatorCases':5,
                   'allOriginalGuardsQualified':True,'qualifiedProofSha256':hashlib.sha256(self.remote).hexdigest(),
                   'carrierSource':self.plan['source'],'executorSourceRevision':self.revision,'executorTree':'5'*40,
                   'actualInputSha256':{k:self.admission['recipe'][k]['sha256'] for k in ['baseline','scope','qualificationPlan']},
                   'sourceFixtureOnly':True,'runtimeAcceptance':False}
        actual261 = load('actual261_protocol_fixture', Path(CHECK.__file__).with_name('actual261.py'))
        profile['actual261Capture'] = {'uri':actual261.CAPTURE_URI,'generation':actual261.CAPTURE_GENERATION,
                    'sha256':actual261.CAPTURE_SHA256,'producerBuildId':actual261.BUILD_ID,
                    'sourceFixtureOnly':True,'runtimeAcceptance':False}
        self.member_bytes = {'representative259-proof.json':original_raw,'representative259-binding.json':binding_raw,
                             'actual-floor-profile.json':json.dumps(profile).encode()}
        self.member_created = '2026-11-03T10:04:00+0000'
        original_command = self.run_command
        def command(args):
            if args[1:4] == ['storage','objects','describe']:
                uri = args[4]; name = uri.rsplit('/',1)[-1].split('#')[0]
                if name in self.member_bytes:
                    return json.dumps({'generation':'234567','storage_url':uri+'#234567',
                                       'creation_time':self.member_created,'size':len(self.member_bytes[name])}).encode()
            if args[1:3] == ['storage','cat']:
                name = args[3].rsplit('/',1)[-1].split('#')[0]
                if name in self.member_bytes:return self.member_bytes[name]
            return original_command(args)
        self.run_command = command

    def test_actual_profile_joins_separate_generation_bound_representative_members(self):
        self.actual_profile_fixture()
        self.assertTrue(self.valid()['executedRecipeMatched'])

    def test_changed_representative_proof_is_specifically_refused(self):
        self.actual_profile_fixture()
        self.valid()
        value = json.loads(self.member_bytes['representative259-proof.json'])
        value['requestSha256'] = '4' * 64
        self.member_bytes['representative259-proof.json'] = json.dumps(value).encode()
        with self.assertRaisesRegex(ValueError, '^I5_ACTUAL_FLOOR_REPRESENTATIVE_PROOF_CHANGED$'):
            self.valid()

    def test_actual_profile_member_after_provider_finish_is_specifically_refused(self):
        self.actual_profile_fixture()
        self.valid()
        self.member_created = '2026-11-03T10:06:00+0000'
        with self.assertRaisesRegex(ValueError, '^I5_ACTUAL_FLOOR_MEMBER_OUTSIDE_BUILD$'):
            self.valid()


class Original17ProducerStepsTests(unittest.TestCase):
    """Authentic retained carrier input; no fixture is runtime/provider authority."""
    def setUp(self):
        raw = Path('/workspace/inputs/original.json').read_bytes()
        self.assertEqual(hashlib.sha256(raw).hexdigest(), '233f080e38e18686550a85cd420a299cfdba7d22773d3af4905eceef50a83aa3')
        self.request = json.loads(raw)
        provider_raw = (ROOT/'docs/veyviz-packs/reconciliation-20261103/provider.latest.original.json').read_bytes()
        self.assertEqual(hashlib.sha256(provider_raw).hexdigest(), '3612f6967cf3335d0c32a638f794195cc52d02b8727d970d1b3462c2888b01ff')
        self.provider = json.loads(provider_raw)
        self.assertTrue(self.valid())

    def valid(self):
        return CHECK.verify_original17_executed_steps(self.request, self.provider)

    def test_authentic_resolved_and_raw_provider_forms(self):
        self.assertTrue(self.valid())
        self.provider['steps'] = [dict(copy.deepcopy(step), status='SUCCESS', exitCode=0) for step in self.request['steps']]
        self.assertTrue(self.valid())

    def test_provider_declaration_mismatch_is_specific(self):
        self.provider['substitutions']['_SOURCE_TREE'] = '0'*40
        with self.assertRaisesRegex(ValueError, '^I5_PROVIDER_SUBSTITUTIONS_CHANGED$'): self.valid()

    def test_extra_declaration_is_specific(self):
        self.request['substitutions']['_UNKNOWN'] = 'hidden'
        self.provider['substitutions']['_UNKNOWN'] = 'hidden'
        with self.assertRaisesRegex(ValueError, '^I5_SUBSTITUTION_KEYS_CHANGED$'): self.valid()

    def test_altered_carrier_tree_is_specific(self):
        self.request['substitutions']['_SOURCE_TREE'] = self.provider['substitutions']['_SOURCE_TREE'] = '0'*40
        with self.assertRaisesRegex(ValueError, '^I5_PROVIDER_SOURCE_TREE_CHANGED$'): self.valid()

    def test_unknown_token_is_refused_even_on_raw_equal_path(self):
        self.request['steps'][0]['env'].append('UNBOUND=$I5_UNKNOWN')
        self.provider['steps'] = [dict(copy.deepcopy(step), status='SUCCESS', exitCode=0) for step in self.request['steps']]
        with self.assertRaisesRegex(ValueError, '^I5_UNKNOWN_SUBSTITUTION$'): self.valid()

    def test_changed_executed_body_is_specific(self):
        self.provider['steps'][0]['args'].append('unreviewed-command')
        with self.assertRaisesRegex(ValueError, '^I5_PHASE_PRODUCER_EXECUTED_STEPS_CHANGED$'): self.valid()

    def test_escaped_unknown_literal_is_one_pass(self):
        self.request['steps'][0]['env'].append('ESCAPED=$$I5_UNKNOWN')
        self.provider['steps'][0]['env'].append('ESCAPED=$I5_UNKNOWN')
        self.assertTrue(self.valid())
        self.provider['steps'][0]['env'][-1] = 'ESCAPED=$I5_OTHER'
        with self.assertRaisesRegex(ValueError, '^I5_PHASE_PRODUCER_EXECUTED_STEPS_CHANGED$'): self.valid()


if __name__ == '__main__':
    unittest.main()
