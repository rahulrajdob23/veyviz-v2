"""Future Cloud-only source fixtures. No live provider, credentials or mutations."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('phase_custody', Path(__file__).with_name('phase-custody.py'))
custody = importlib.util.module_from_spec(spec)
spec.loader.exec_module(custody)


def raw(value):
    return json.dumps(value, separators=(',', ':')).encode('utf-8')


def wrap(value):
    data = raw(value)
    return {'raw': data.decode('utf-8'), 'sha256': hashlib.sha256(data).hexdigest()}


class PhaseCustodyTests(unittest.TestCase):
    def fixture(self, private=False):
        filename = 'i5-ledger-drain-before.json' if private else 'ledger-floor-closure.json'
        root = 'capture' if private else 'capture-proof'
        build_id = '11111111-1111-1111-1111-111111111111'
        request = {'source': {'connectedRepository': {'revision': 'reviewed-fixture'}},
                   'steps': [{'id': str(index), 'args': ['exact-reviewed-fixture']} for index in range(17)]}
        provider = {'id': build_id, 'projectId': 'veyviz-staging', 'status': 'SUCCESS',
                    'startTime': '2026-11-04T00:00:00Z', 'finishTime': '2026-11-04T00:30:00Z',
                    'source': request['source'],
                    'steps': [dict(step, status='SUCCESS', exitCode=0) for step in request['steps']]}
        member = wrap({'fixtureOnly': True, 'runtimeAcceptance': False, 'value': 1})
        envelope = wrap({'kind': 'canonical-cloud-runtime-sealed-originals-v1', 'buildId': build_id,
                         'ciphertext': 'synthetic-fixture', 'inventory': [{
                             'root': '/run/veyviz-private/'+root+'-'+build_id,
                             'relative': filename, 'sha256': member['sha256'],
                             'bytes': len(member['raw'].encode('utf-8'))}]})
        prefix = ('gs://veyviz-staging-release-evidence/readiness/I1-compatible-sources/compatible-pair/' +
                  build_id + '/u1-proof-public/')
        def metadata(name, item, generation):
            return {'generation': generation, 'storage_url': prefix+name,
                    'size': len(item['raw'].encode('utf-8')), 'creation_time': '2026-11-04T00:20:00Z'}
        envelope_metadata = metadata('originals.sealed.json', envelope, '11')
        member_metadata = metadata(filename, member, '12')
        binding = {'provider': wrap(provider), 'officialProvider': wrap(provider), 'request': wrap(request),
                   'envelope': envelope, 'envelopeMetadata': wrap(envelope_metadata), 'envelopeGeneration': '11'}
        if not private:
            binding.update(memberMetadata=wrap(member_metadata), memberGeneration='12')
        objects = {
            prefix+'originals.sealed.json#11': (envelope['raw'].encode('utf-8'), envelope_metadata),
            prefix+filename+'#12': (member['raw'].encode('utf-8'), member_metadata),
        }
        calls = []
        official_provider = copy.deepcopy(provider)
        def run(args):
            calls.append(args)
            if args[:3] == ['gcloud', 'builds', 'describe']:
                return raw(official_provider)
            if args[:4] == ['gcloud', 'storage', 'objects', 'describe']:
                return raw(objects[args[4]][1])
            if args[:3] == ['gcloud', 'storage', 'cat']:
                return objects[args[3]][0]
            raise AssertionError('Unexpected provider operation')
        def recipe(actual_request, actual_provider):
            return actual_request == request and actual_provider['steps'] == provider['steps']
        return dict(binding=binding, member=member, filename=filename, run=run,
                    validate_request=recipe), official_provider, objects, calls, request

    def test_public_member_joins_official_records_and_separate_object_bytes(self):
        packet, _, _, calls, _ = self.fixture()
        result = custody.verify_retained_member(**packet)
        self.assertTrue(result['publicMember'])
        self.assertEqual(result['memberRaw'], packet['member']['raw'].encode('utf-8'))
        self.assertEqual(hashlib.sha256(result['memberRaw']).hexdigest(), result['memberSha256'])
        for field, binding in [('providerSha256', 'provider'), ('requestSha256', 'request'),
                               ('envelopeMetadataSha256', 'envelopeMetadata')]:
            self.assertEqual(result[field], packet['binding'][binding]['sha256'])
        self.assertEqual(result['memberGeneration'], '12')
        self.assertNotEqual(result['memberSha256'], result['envelopeSha256'])
        self.assertEqual(len(calls), 5)
        self.assertTrue(all('--project=veyviz-staging' in call for call in calls))

    def test_private_member_joins_sealed_inventory_without_public_plaintext_fetch(self):
        packet, _, _, calls, _ = self.fixture(private=True)
        result = custody.verify_retained_member(**packet)
        self.assertFalse(result['publicMember'])
        self.assertEqual(len(calls), 3)
        self.assertFalse(any(packet['filename'] in argument for call in calls for argument in call))

    def test_locally_repinned_provider_cannot_replace_official_record(self):
        packet, _, _, _, _ = self.fixture()
        self.assertTrue(custody.verify_retained_member(**packet)['publicMember'])
        changed = json.loads(packet['binding']['provider']['raw'])
        changed['steps'][0]['args'] = ['different']
        packet['binding']['provider'] = packet['binding']['officialProvider'] = wrap(changed)
        with self.assertRaisesRegex(ValueError, '^I5_PHASE_CUSTODY_OFFICIAL_PROVIDER_CHANGED$'):
            custody.verify_retained_member(**packet)

    def test_locally_repinned_member_cannot_replace_retained_object(self):
        packet, _, _, _, _ = self.fixture()
        custody.verify_retained_member(**packet)
        packet['member'] = wrap({'fixtureOnly': True, 'runtimeAcceptance': False, 'value': 2})
        with self.assertRaisesRegex(ValueError, '^I5_PHASE_CUSTODY_SEALED_MEMBER_CHANGED$'):
            custody.verify_retained_member(**packet)

    def test_locally_repinned_envelope_metadata_cannot_replace_official_metadata(self):
        packet, _, _, _, _ = self.fixture()
        custody.verify_retained_member(**packet)
        metadata = json.loads(packet['binding']['envelopeMetadata']['raw'])
        metadata['size'] += 1
        packet['binding']['envelopeMetadata'] = wrap(metadata)
        with self.assertRaisesRegex(ValueError, '^I5_PHASE_CUSTODY_OFFICIAL_METADATA_CHANGED$'):
            custody.verify_retained_member(**packet)

    def test_recipe_changes_rejected_even_when_official_provider_matches_changed_body(self):
        packet, provider, _, _, _ = self.fixture()
        custody.verify_retained_member(**packet)
        request = json.loads(packet['binding']['request']['raw'])
        request['steps'][0]['args'] = ['not-reviewed']
        provider['steps'][0]['args'] = ['not-reviewed']
        packet['binding']['request'] = wrap(request)
        packet['binding']['provider'] = packet['binding']['officialProvider'] = wrap(provider)
        with self.assertRaisesRegex(ValueError, '^I5_PHASE_CUSTODY_REVIEWED_RECIPE_REFUSED$'):
            custody.verify_retained_member(**packet)

    def test_duplicate_json_and_missing_recipe_are_specific_refusals(self):
        packet, _, _, _, _ = self.fixture()
        custody.verify_retained_member(**packet)
        duplicate = '{"value":1,"value":2}'
        packet['member'] = {'raw': duplicate, 'sha256': hashlib.sha256(duplicate.encode()).hexdigest()}
        with self.assertRaisesRegex(ValueError, '^I5_PHASE_CUSTODY_DUPLICATE_JSON_KEY$'):
            custody.verify_retained_member(**packet)
        packet, _, _, _, _ = self.fixture()
        custody.verify_retained_member(**packet)
        packet['validate_request'] = None
        with self.assertRaisesRegex(ValueError, '^I5_PHASE_CUSTODY_REVIEWED_RECIPE_REQUIRED$'):
            custody.verify_retained_member(**packet)

    def manifest_fixture(self):
        packet, provider, objects, calls, request = self.fixture()
        prefix = next(iter(objects)).split('originals.sealed.json')[0]
        member = packet['member']
        drain = wrap({'kind': 'synthetic-drain', 'runtimeAcceptance': False})
        envelope_value = json.loads(packet['binding']['envelope']['raw'])
        envelope_value['inventory'].append(dict(envelope_value['inventory'][0],
            relative='ledger-drain-closure.json', sha256=drain['sha256'], bytes=len(drain['raw'].encode())))
        envelope = wrap(envelope_value)
        envelope_metadata = copy.deepcopy(objects[prefix+'originals.sealed.json#11'][1])
        envelope_metadata['size'] = len(envelope['raw'].encode())
        objects[prefix+'originals.sealed.json#11'] = (envelope['raw'].encode(), envelope_metadata)
        drain_metadata = dict(objects[prefix+'ledger-floor-closure.json#12'][1],
            storage_url=prefix+'ledger-drain-closure.json', generation='13', size=len(drain['raw'].encode()))
        objects[prefix+'ledger-drain-closure.json#13'] = (drain['raw'].encode(), drain_metadata)
        request_raw = wrap(request)
        request_uri = 'gs://veyviz-staging-release-evidence/release-evidence/phase-fixture/request.json'
        objects[request_uri+'#14'] = (request_raw['raw'].encode(), {
            'generation':'14', 'storage_url':request_uri, 'size':len(request_raw['raw'].encode()),
            'creation_time':'2026-11-04T00:00:00Z'})
        def pin(item, uri, generation):
            return {'sha256':item['sha256'], 'uri':uri, 'generation':generation,
                    'bytes':len(item['raw'].encode())}
        manifest = {'kind':'i5-original17-phase-member-manifest-v1', 'objects':{
            request_raw['sha256']:pin(request_raw, request_uri, '14'),
            envelope['sha256']:pin(envelope,prefix+'originals.sealed.json','11'),
            member['sha256']:pin(member,prefix+'ledger-floor-closure.json','12'),
            drain['sha256']:pin(drain,prefix+'ledger-drain-closure.json','13')},
            'producers':{'drain':{'buildId':provider['id'], 'request':request_raw['sha256'],
                                  'envelope':envelope['sha256']}},
            'members':{'postDrainFloor':{'producer':'drain', 'filename':'ledger-floor-closure.json',
                                        'object':member['sha256']},
                       'drainClosure':{'producer':'drain', 'filename':'ledger-drain-closure.json',
                                       'object':drain['sha256']}}}
        return manifest, packet['run'], lambda name, req, actual: name == 'drain' and req == request and actual == provider, calls

    def test_small_manifest_loads_shared_envelope_once_without_raw_embedding(self):
        manifest, run, recipe, calls = self.manifest_fixture()
        self.assertNotIn('ciphertext', json.dumps(manifest))
        result = custody.verify_phase_members(manifest, run, recipe)
        self.assertEqual(set(result), {'postDrainFloor','drainClosure'})
        self.assertEqual(len([call for call in calls if call[:3] == ['gcloud','storage','cat'] and
                             'originals.sealed.json#11' in call[3]]), 1)
        self.assertEqual(len([call for call in calls if call[:3] == ['gcloud','builds','describe']]), 1)

    def test_manifest_refuses_unused_and_wrong_producer_objects_from_valid_example(self):
        manifest, run, recipe, _ = self.manifest_fixture()
        custody.verify_phase_members(manifest, run, recipe)
        changed = copy.deepcopy(manifest)
        first = next(iter(changed['objects'].values()))
        changed['objects']['a'*64] = dict(first, sha256='a'*64)
        with self.assertRaisesRegex(ValueError, '^I5_PHASE_CUSTODY_UNUSED_MANIFEST_INPUT_REFUSED$'):
            custody.verify_phase_members(changed, run, recipe)
        changed = copy.deepcopy(manifest)
        envelope = changed['producers']['drain']['envelope']
        changed['objects'][envelope]['uri'] = changed['objects'][envelope]['uri'].replace('/compatible-pair/', '/other/')
        with self.assertRaisesRegex(ValueError, '^I5_PHASE_CUSTODY_MANIFEST_PRODUCER_PATH_CHANGED$'):
            custody.verify_phase_members(changed, run, recipe)


if __name__ == '__main__':
    unittest.main()
