"""Verify retained phase members against official provider and immutable objects.

The controller must also supply its exact reviewed-request verifier. Object custody
does not establish that a runtime request was qualified or that its assertions pass.
"""
import datetime
import hashlib
import json
import re


MEMBERS = {
    'ledger-floor-closure.json': ('capture-proof', True),
    'ledger-drain-closure.json': ('capture-proof', True),
    'i5-predecessor-inventory.json': ('capture', False),
    'i5-ledger-drain-before.json': ('capture', False),
}


def require(value, reason):
    if not value:
        raise ValueError(reason)


def decoded(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, 'I5_PHASE_CUSTODY_DUPLICATE_JSON_KEY')
            result[key] = value
        return result
    try:
        return json.loads(raw, object_pairs_hook=unique,
                          parse_constant=lambda _: require(False, 'I5_PHASE_CUSTODY_NONFINITE_JSON'))
    except (UnicodeError, json.JSONDecodeError) as error:
        raise ValueError('I5_PHASE_CUSTODY_JSON_REFUSED') from error


def wrapped(value):
    require(type(value) is dict and set(value) == {'raw', 'sha256'} and
            isinstance(value['raw'], str) and
            isinstance(value['sha256'], str) and re.fullmatch('[a-f0-9]{64}', value['sha256']),
            'I5_PHASE_CUSTODY_RAW_PIN_REQUIRED')
    raw = value['raw'].encode('utf-8')
    require(len(raw) <= 64 << 20 and hashlib.sha256(raw).hexdigest() == value['sha256'],
            'I5_PHASE_CUSTODY_RAW_BYTES_CHANGED')
    return raw, decoded(raw)


def stamp(value):
    require(isinstance(value, str), 'I5_PHASE_CUSTODY_TIME_REQUIRED')
    try:
        result = datetime.datetime.fromisoformat(value.replace('Z', '+00:00'))
    except ValueError as error:
        raise ValueError('I5_PHASE_CUSTODY_TIME_REQUIRED') from error
    require(result.tzinfo is not None, 'I5_PHASE_CUSTODY_TIME_REQUIRED')
    return result


def verify_retained_member(binding, member, filename, run, validate_request, gcloud='gcloud'):
    """Return verified data only after remote custody and exact recipe checks.

    Private members are authenticated by the real sealed inventory. They must not
    be copied into the public retention prefix merely to obtain a second object.
    """
    require(filename in MEMBERS, 'I5_PHASE_CUSTODY_MEMBER_NAME_REFUSED')
    root_kind, public = MEMBERS[filename]
    fields = {'provider', 'officialProvider', 'request', 'envelope', 'envelopeMetadata', 'envelopeGeneration'}
    if public:
        fields |= {'memberMetadata', 'memberGeneration'}
    require(type(binding) is dict and set(binding) == fields, 'I5_PHASE_CUSTODY_BINDING_FIELDS_CHANGED')
    require(callable(validate_request), 'I5_PHASE_CUSTODY_REVIEWED_RECIPE_REQUIRED')
    _, provider = wrapped(binding['provider'])
    _, supplied_official = wrapped(binding['officialProvider'])
    _, request = wrapped(binding['request'])
    member_raw, value = wrapped(member)
    build_id = provider.get('id', '') if type(provider) is dict else ''
    require(re.fullmatch('[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', build_id),
            'I5_PHASE_CUSTODY_PROVIDER_ID_REFUSED')
    actual = decoded(run([gcloud, 'builds', 'describe', build_id, '--project=veyviz-staging',
                          '--region=asia-south1', '--format=json']))
    require(type(actual) is dict and actual == provider == supplied_official, 'I5_PHASE_CUSTODY_OFFICIAL_PROVIDER_CHANGED')
    require(actual.get('projectId') == 'veyviz-staging' and actual.get('status') == 'SUCCESS',
            'I5_PHASE_CUSTODY_PROVIDER_NOT_SUCCESSFUL')
    steps = actual.get('steps')
    require(type(steps) is list and len(steps) == 17 and
            all(type(step) is dict and step.get('status') == 'SUCCESS' and
                step.get('exitCode', 0) == 0 for step in steps),
            'I5_PHASE_CUSTODY_PROVIDER_STEPS_FAILED')
    started, finished = stamp(actual.get('startTime')), stamp(actual.get('finishTime'))
    require(started <= finished, 'I5_PHASE_CUSTODY_PROVIDER_TIME_ORDER_CHANGED')
    # The supplied verifier reconstructs the whole reviewed request, not just its sealer.
    require(validate_request(request, actual) is True, 'I5_PHASE_CUSTODY_REVIEWED_RECIPE_REFUSED')
    prefix = ('gs://veyviz-staging-release-evidence/readiness/I1-compatible-sources/compatible-pair/' +
              build_id + '/u1-proof-public/')

    def retained_object(name, generation, expected, supplied_metadata):
        require(isinstance(generation, str) and re.fullmatch('[1-9][0-9]*', generation),
                'I5_PHASE_CUSTODY_OBJECT_GENERATION_REQUIRED')
        uri = prefix + name
        versioned = uri + '#' + generation
        metadata = decoded(run([gcloud, 'storage', 'objects', 'describe', versioned,
                                '--project=veyviz-staging', '--format=json']))
        _, supplied = wrapped(supplied_metadata)
        require(type(metadata) is dict and metadata == supplied, 'I5_PHASE_CUSTODY_OFFICIAL_METADATA_CHANGED')
        require(str(metadata.get('generation')) == generation and
                metadata.get('storage_url') in [uri, versioned],
                'I5_PHASE_CUSTODY_OBJECT_IDENTITY_CHANGED')
        created = stamp(metadata.get('creation_time'))
        require(int(started.timestamp()) <= int(created.timestamp()) <= int(finished.timestamp()),
                'I5_PHASE_CUSTODY_OBJECT_OUTSIDE_BUILD')
        expected_raw, result = wrapped(expected)
        require(str(metadata.get('size')) == str(len(expected_raw)),
                'I5_PHASE_CUSTODY_OBJECT_SIZE_CHANGED')
        raw = run([gcloud, 'storage', 'cat', versioned, '--project=veyviz-staging'])
        require(isinstance(raw, bytes) and len(raw) <= 64 << 20 and raw == expected_raw,
                'I5_PHASE_CUSTODY_RETAINED_OBJECT_CHANGED')
        return result

    envelope = retained_object('originals.sealed.json', binding['envelopeGeneration'],
                               binding['envelope'], binding['envelopeMetadata'])
    require(type(envelope) is dict and envelope.get('kind') == 'canonical-cloud-runtime-sealed-originals-v1' and
            envelope.get('buildId') == build_id and type(envelope.get('inventory')) is list,
            'I5_PHASE_CUSTODY_SEALED_ENVELOPE_CHANGED')
    rows = [row for row in envelope['inventory'] if type(row) is dict and
            row.get('root') == '/run/veyviz-private/' + root_kind + '-' + build_id and
            row.get('relative') == filename]
    wanted = {'root': '/run/veyviz-private/' + root_kind + '-' + build_id,
              'relative': filename, 'sha256': member['sha256'], 'bytes': len(member_raw)}
    require(rows == [wanted], 'I5_PHASE_CUSTODY_SEALED_MEMBER_CHANGED')
    if public:
        retained_object(filename, binding['memberGeneration'], member, binding['memberMetadata'])
    return {'provider': actual, 'request': request, 'value': value, 'memberRaw': member_raw,
            'memberSha256': member['sha256'], 'envelopeSha256': binding['envelope']['sha256'],
            'providerSha256': binding['provider']['sha256'],
            'requestSha256': binding['request']['sha256'],
            'envelopeMetadataSha256': binding['envelopeMetadata']['sha256'],
            'envelopeGeneration': binding['envelopeGeneration'],
            'memberGeneration': binding.get('memberGeneration'), 'publicMember': public}


def verify_phase_members(manifest, run, validate_request, gcloud='gcloud'):
    """Resolve a small immutable manifest; cache large envelopes only in this call.

    Consumers still validate the phase, revision, baseline and observed assertions.
    The return value is not a reusable or independently authoritative receipt.
    """
    require(type(manifest) is dict and set(manifest) == {'kind', 'objects', 'producers', 'members'} and
            manifest['kind'] == 'i5-original17-phase-member-manifest-v1',
            'I5_PHASE_CUSTODY_MANIFEST_FIELDS_CHANGED')
    objects, producers, members = (manifest[key] for key in ['objects', 'producers', 'members'])
    require(type(objects) is dict and 1 <= len(objects) <= 16 and
            type(producers) is dict and 1 <= len(producers) <= 3 and
            set(producers) <= {'floor', 'drain', 'postDrain'} and
            type(members) is dict and 1 <= len(members) <= 3 and
            set(members) <= {'floorClosure', 'drainClosure', 'postDrainFloor'},
            'I5_PHASE_CUSTODY_MANIFEST_SCOPE_REFUSED')
    for sha, item in objects.items():
        require(isinstance(sha, str) and re.fullmatch('[a-f0-9]{64}', sha) and type(item) is dict and
                set(item) == {'uri', 'generation', 'sha256', 'bytes'} and item['sha256'] == sha and
                isinstance(item['uri'], str) and re.fullmatch(
                    'gs://veyviz-staging-release-evidence/[A-Za-z0-9._/-]+', item['uri']) and
                isinstance(item['generation'], str) and re.fullmatch('[1-9][0-9]*', item['generation']) and
                type(item['bytes']) is int and 0 < item['bytes'] <= 64 << 20,
                'I5_PHASE_CUSTODY_MANIFEST_OBJECT_PIN_REFUSED')
    used = set()
    for name, producer in producers.items():
        require(type(producer) is dict and set(producer) == {'buildId', 'request', 'envelope'} and
                isinstance(producer['buildId'], str) and re.fullmatch(
                    '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', producer['buildId']) and
                isinstance(producer['request'], str) and isinstance(producer['envelope'], str) and
                producer['request'] in objects and producer['envelope'] in objects,
                'I5_PHASE_CUSTODY_MANIFEST_PRODUCER_REFUSED')
        used.update([producer['request'], producer['envelope']])
    used_producers = set()
    for name, member in members.items():
        require(type(member) is dict and set(member) == {'producer', 'filename', 'object'} and
                isinstance(member['producer'], str) and isinstance(member['object'], str) and
                member['producer'] in producers and member['object'] in objects and
                member['filename'] == ('ledger-drain-closure.json' if name == 'drainClosure'
                                       else 'ledger-floor-closure.json'),
                'I5_PHASE_CUSTODY_MANIFEST_MEMBER_REFUSED')
        used.add(member['object'])
        used_producers.add(member['producer'])
    require(used == set(objects) and used_producers == set(producers),
            'I5_PHASE_CUSTODY_UNUSED_MANIFEST_INPUT_REFUSED')
    require(callable(validate_request), 'I5_PHASE_CUSTODY_REVIEWED_RECIPE_REQUIRED')
    cache = {}
    def read(args):
        key = tuple(args)
        require(key[:3] in [(gcloud, 'builds', 'describe'), (gcloud, 'storage', 'cat')] or
                key[:4] == (gcloud, 'storage', 'objects', 'describe'),
                'I5_PHASE_CUSTODY_OPERATION_REFUSED')
        if key not in cache:
            cache[key] = run(args)
        return cache[key]
    def wrap(value):
        data = json.dumps(value, separators=(',', ':'), ensure_ascii=False)
        return {'raw': data, 'sha256': hashlib.sha256(data.encode('utf-8')).hexdigest()}
    resolved = {}
    def object_read(sha):
        if sha not in resolved:
            item = objects[sha]
            versioned = item['uri'] + '#' + item['generation']
            metadata = decoded(read([gcloud, 'storage', 'objects', 'describe', versioned,
                                     '--project=veyviz-staging', '--format=json']))
            require(type(metadata) is dict and str(metadata.get('generation')) == item['generation'] and
                    metadata.get('storage_url') in [item['uri'], versioned] and
                    str(metadata.get('size')) == str(item['bytes']),
                    'I5_PHASE_CUSTODY_MANIFEST_OBJECT_METADATA_CHANGED')
            data = read([gcloud, 'storage', 'cat', versioned, '--project=veyviz-staging'])
            require(isinstance(data, bytes) and len(data) == item['bytes'] and
                    hashlib.sha256(data).hexdigest() == sha,
                    'I5_PHASE_CUSTODY_MANIFEST_OBJECT_BYTES_CHANGED')
            decoded(data)
            resolved[sha] = ({'raw': data.decode('utf-8'), 'sha256': sha}, wrap(metadata))
        return resolved[sha]
    result = {}
    for name, member in members.items():
        producer_name = member['producer']
        producer = producers[producer_name]
        build_id = producer['buildId']
        prefix = ('gs://veyviz-staging-release-evidence/readiness/I1-compatible-sources/compatible-pair/' +
                  build_id + '/u1-proof-public/')
        require(objects[producer['envelope']]['uri'] == prefix+'originals.sealed.json' and
                objects[member['object']]['uri'] == prefix+member['filename'],
                'I5_PHASE_CUSTODY_MANIFEST_PRODUCER_PATH_CHANGED')
        provider = decoded(read([gcloud, 'builds', 'describe', build_id, '--project=veyviz-staging',
                                 '--region=asia-south1', '--format=json']))
        request, _ = object_read(producer['request'])
        envelope, envelope_metadata = object_read(producer['envelope'])
        value, value_metadata = object_read(member['object'])
        binding = {'provider': wrap(provider), 'officialProvider': wrap(provider), 'request': request,
                   'envelope': envelope, 'envelopeMetadata': envelope_metadata,
                   'envelopeGeneration': objects[producer['envelope']]['generation'],
                   'memberMetadata': value_metadata,
                   'memberGeneration': objects[member['object']]['generation']}
        result[name] = verify_retained_member(binding, value, member['filename'], read,
            lambda request, actual: validate_request(producer_name, request, actual), gcloud)
    return result
