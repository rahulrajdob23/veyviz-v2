"""Cloud-only structural tests of the actual central image admission consumer.

Provider records here are explicit fixtures, never provider or installation evidence.
"""
import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('central_image_admission', HERE / 'central-connected-admission.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class CentralImageContractTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.folder = Path(self.directory.name)
        self.contract = json.loads((HERE / 'central-prerequisite-runners.json').read_bytes())
        self.executor = 'a' * 40

    def valid(self, service='api-gateway'):
        role = copy.deepcopy(self.contract['roles']['image:' + service])
        revision = role['sourceRevision']
        inspection = next(step for step in role['steps'] if step['id'] == 'inspect-image')
        provider_id = next(value.removeprefix('BUILD_ID=') for value in inspection['env'] if value.startswith('BUILD_ID='))
        provider = {
            'id': provider_id,
            'projectId': 'veyviz-staging', 'status': 'SUCCESS', 'serviceAccount': m.BUILD_ACCOUNT,
            'source': {'connectedRepository': {
                'repository': 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2',
                'revision': revision}},
            'steps': [dict(copy.deepcopy(step), status='SUCCESS', exitCode=0) for step in role['steps']],
            'options': {'requestedVerifyOption': 'VERIFIED'},
            'results': {'images': [{'name': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service + ':fixture',
                                    'digest': 'sha256:' + '2' * 64}]},
        }
        image = {'fromDigest': 'sha256:' + '1' * 64, 'toDigest': 'sha256:' + '2' * 64,
                 'imageSourceRevision': revision, 'qualifiedBuildId': provider['id'],
                 'qualifiedBuildSha256': '', 'qualifiedStepIds': list(m.IMAGE_STEP_IDS),
                 'qualifiedImageServices': [service]}
        self.write(service, image, provider)
        self.check(service, image, role, provider)
        return service, image, role, provider

    def write(self, service, image, provider):
        raw = m.canonical(provider)
        image['qualifiedBuildSha256'] = m.sha(raw)
        (self.folder / ('qualified-build.' + service + '.original.json')).write_bytes(raw)

    def check(self, service, image, role, provider):
        calls = []
        def run(args):
            calls.append(args)
            return m.canonical(provider)
        result = m.verify_image(service, image, role, self.executor, self.executor, run, 'gcloud', self.folder)
        self.assertEqual(result, provider)
        self.assertEqual(calls, [['gcloud', 'builds', 'describe', image['qualifiedBuildId'],
                                 '--project=veyviz-staging', '--region=' + role['region'], '--format=json']])

    def test_all_ten_literal_recipes_accept_their_declared_source_without_executor_substitution(self):
        roles = self.contract['roles']
        self.assertEqual(len(roles), 15)
        for name in roles:
            if name.startswith('image:'):
                with self.subTest(service=name):
                    _, image, _, _ = self.valid(name.removeprefix('image:'))
                    self.assertNotEqual(image['imageSourceRevision'], self.executor)

    def test_changed_recipe_argument_rejects_even_with_coherently_rehashed_provider_bytes(self):
        service, image, role, provider = self.valid()
        provider['steps'][1]['args'].append('changed')
        self.write(service, image, provider)
        with self.assertRaisesRegex(ValueError, '^CENTRAL_RUNNER_SCRIPT_CHANGED$'):
            self.check(service, image, role, provider)

    def test_changed_source_rejects_even_when_the_image_pin_and_official_record_agree(self):
        service, image, role, provider = self.valid()
        image['imageSourceRevision'] = 'b' * 40
        provider['source']['connectedRepository']['revision'] = image['imageSourceRevision']
        self.write(service, image, provider)
        with self.assertRaisesRegex(ValueError, '^CENTRAL_RUNNER_BINDING_CHANGED$'):
            self.check(service, image, role, provider)
        service, image, role, provider = self.valid()
        image['qualifiedBuildId'] = provider['id'] = '11111111-1111-4111-8111-111111111111'
        self.write(service, image, provider)
        with self.assertRaisesRegex(ValueError, '^CENTRAL_IMAGE_PROVIDER_CHANGED$'):
            self.check(service, image, role, provider)

    def test_foreign_account_rejects_from_a_valid_example(self):
        service, image, role, provider = self.valid()
        provider['serviceAccount'] = m.BUILD_ACCOUNT.replace('staging-admin-55', 'foreign')
        self.write(service, image, provider)
        with self.assertRaisesRegex(ValueError, '^CENTRAL_PROVIDER_ACCOUNT_CHANGED$'):
            self.check(service, image, role, provider)

    def test_changed_official_bytes_reject_before_parsing_or_recipe_acceptance(self):
        service, image, role, provider = self.valid()
        image['qualifiedBuildSha256'] = '0' * 64
        with self.assertRaisesRegex(ValueError, '^CENTRAL_PROVIDER_BYTES_CHANGED$'):
            self.check(service, image, role, provider)

    def test_changed_digest_or_extra_image_rejects_from_separate_valid_examples(self):
        for mutation in ('digest', 'extra'):
            service, image, role, provider = self.valid()
            if mutation == 'digest':
                image['toDigest'] = 'sha256:' + '3' * 64
            else:
                provider['results']['images'].append(copy.deepcopy(provider['results']['images'][0]))
                self.write(service, image, provider)
            with self.subTest(mutation=mutation), self.assertRaisesRegex(ValueError, '^CENTRAL_IMAGE_RESULT_CHANGED$'):
                self.check(service, image, role, provider)

    def test_qualification_and_release_recipes_bind_every_step_field_and_volume(self):
        provider_id = '11111111-1111-4111-8111-111111111111'
        self.assertEqual(self.contract['roles']['release']['region'], 'global')
        for name in ('qualification', 'release'):
            role = self.contract['roles'][name]
            original = m.resolve_template(role, self.executor, self.executor, provider_id=provider_id)['steps']
            self.assertEqual(m.verify_recipe(name, role, original, self.executor, role['region'], self.executor,
                                            self.executor, provider_id=provider_id), m.sha(m.canonical(original)))
            for field in ('args', 'env', 'name', 'timeout', 'waitFor', 'volumes'):
                changed = copy.deepcopy(original)
                changed[0][field] = ['changed'] if field in ('args', 'env', 'waitFor') else [{'name': 'foreign', 'path': '/private'}] if field == 'volumes' else 'changed'
                with self.subTest(role=name, field=field), self.assertRaisesRegex(ValueError, '^CENTRAL_RUNNER_SCRIPT_CHANGED$'):
                    m.verify_recipe(name, role, changed, self.executor, role['region'], self.executor,
                                    self.executor, provider_id=provider_id)

    def test_only_optional_literal_background_true_is_removed_from_index_metadata(self):
        original = {'name': 'fixture', 'key': {'tenantId': 1}, 'v': 2, 'ns': 'fixture.rows'}
        expected = {'name': 'fixture', 'key': {'tenantId': 1}}
        self.assertEqual(m.normalize_index(original), expected)
        self.assertEqual(m.normalize_index(dict(original, background=True)), expected)
        for value in (False, 1, 'true'):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, '^CENTRAL_INDEX_BACKGROUND_REFUSED$'):
                m.normalize_index(dict(original, background=value))


if __name__ == '__main__':
    unittest.main()
