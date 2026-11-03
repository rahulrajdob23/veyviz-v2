"""Cloud-only unit checks; provider and object responses below are explicit fixtures."""
import copy
import hashlib
import importlib.util
import json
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
        self.proof = {'buildId': self.build_id, 'requestSha256': '2' * 64, 'planSha256': '3' * 64}
        self.remote = json.dumps(self.proof).encode()
        self.output = {'uri': 'gs://veyviz-staging-release-evidence/release-evidence/i5-original17-source-qualification/' + self.build_id + '/results/proof.json', 'generation': '123456', 'sha256': hashlib.sha256(self.remote).hexdigest()}
        self.metadata = {'storage_url': self.output['uri'] + '#' + self.output['generation'], 'generation': '123456', 'creation_time': '2026-11-03T10:04:00+0000', 'size': len(self.remote)}
        self.admission = {'buildServiceAccount': CONTROL.SCOPED_STAGING_ACCOUNT, 'capsulePlan': {'sha256': '3' * 64}, 'recipe': {'qualificationOutput': self.output, 'executorTree': '5' * 40}, 'qualification': {}}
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

    def test_valid_actual_sdk_shape_joins_exact_recipe_and_output(self):
        self.assertTrue(self.valid()['executedRecipeMatched'])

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


if __name__ == '__main__':
    unittest.main()
