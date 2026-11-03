"""Metadata assembly only; Root submits immutable bytes through the staging wrapper."""
import argparse
import base64
import copy
import datetime
import gzip
import hashlib
import io
import importlib.util
import json
from pathlib import Path
import re
import subprocess
import tarfile

SERVICES = ['web', 'api-gateway', 'alerts-service', 'mobile-experience-service', 'reports-service', 'topology-service']
STEPS = ['verify-release-provenance', 'buildx'] + SERVICES
CONTROL = 'tools/deploy/mobile-csa-bridge-control.py'
TEST = 'tools/deploy/mobile-csa-bridge-control.test.py'
WRAPPER = 'tools/deploy/invoke-veyviz-staging-deploy.ps1'
DISPATCHER = 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'
PRIOR_MANIFEST_SHA = '2ad81770e96f9550e920d68fb0012a981fcf1ce5cd492cc92722265bf53ee209'
PRIOR_REQUEST_SHA = '8d18b1ded2b0bf8b9004b815b78c068da083a9d404eda577d5c72b32f05de078'
REPORT_OWNER_SUMMARY_PRIOR_MANIFEST_SHA = '250ad53f4de2f61a6bdbb74fc93a25db1dab5662ab4ab5e9597258c3917bf158'
REPORT_OWNER_SUMMARY_PRIOR_REQUEST_SHA = '56785ebfc7215c84f0da31ef71e837c23252d5bdf7dbcdaf114f6f973b3cc44e'
HELD_FIVE_PRIOR_MANIFEST_SHA = '68ea484c2c3fdfbbe1b3bef7a2b6ef02c512d0d8db88605842f8c42cb211d165'
HELD_FIVE_PRIOR_REQUEST_SHA = '579779fe926460c611a40a5c205ffdca6962e34556933556ade8f3ffbba9fe45'
SCOPED_PRIOR_MANIFEST_SHA = '59b02e9ed08c38a6a975bfd2933df9656d23a627610c28211d9b971249d17213'
SCOPED_PRIOR_REQUEST_SHA = 'f5ede5fecf40df4827fa058cb447bc8d9151a8c189b421861d55a56ec3264f2c'
REPOSITORY = 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2'


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def encoded(value):
    return (json.dumps(value, indent=2, sort_keys=True) + '\n').encode()


def read(path):
    return json.loads(Path(path).read_bytes())


def immutable(path, raw):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        assert path.is_file() and not path.is_symlink() and path.read_bytes() == raw, 'Use a new output directory for changed bytes.'
    else:
        with path.open('xb') as stream:
            stream.write(raw)


def stamp(value):
    assert isinstance(value, str) and value.endswith('Z')
    return datetime.datetime.fromisoformat(value.replace('Z', '+00:00'))


TOPOLOGY_RECORDINGS_TEMPLATE = '  RECORDINGS_SERVICE_HOST: recordings-service\n  RECORDINGS_SERVICE_PORT: \'7001\'\n  RECORDINGS_SERVICE_TLS_ENABLED: {{ include "veyviz-hub.runtimeValue" (dict "root" . "name" "recordings-service-tls-enabled") | quote }}\n'
TOPOLOGY_RECORDINGS_CHECKSUM_TEMPLATE = '        checksum.veyviz.com/recordings-owner: \'{{ printf "sha256:%s" (toJson (dict "RECORDINGS_SERVICE_HOST" "recordings-service" "RECORDINGS_SERVICE_PORT" "7001" "RECORDINGS_SERVICE_TLS_ENABLED" (include "veyviz-hub.runtimeValue" (dict "root" . "name" "recordings-service-tls-enabled"))) | sha256sum) }}\''


def patch_topology_recordings_chart(original, repair):
    chart = copy.deepcopy(original)
    for template in repair['templates']:
        matches = [t for t in chart['templates'] if t['name'] == template['name']]
        assert len(matches) == 1
        member = matches[0]
        raw = base64.b64decode(member['data'], validate=True)
        assert sha(raw) == template['beforeSha256']
        source = raw.decode()
        docs = source.split('\n---\n')
        indexes = [i for i, body in enumerate(docs) if re.search(r'^  name: topology-service-config$', body, re.M)]
        assert len(indexes) == 1
        body = docs[indexes[0]]
        assert not any(re.search(r'^  ' + key + ':', body, re.M) for key in ['RECORDINGS_SERVICE_HOST', 'RECORDINGS_SERVICE_PORT', 'RECORDINGS_SERVICE_TLS_ENABLED'])
        marker = "  REDIS_DURABLE_AUTHORITY: 'false'\n"
        assert body.count(marker) == 1 and '\nkind: ConfigMap\n' in body
        docs[indexes[0]] = body.replace(marker, TOPOLOGY_RECORDINGS_TEMPLATE + marker)
        lines = '\n---\n'.join(docs).split('\n')
        indexes = [i for i, line in enumerate(lines) if line.startswith('        checksum.veyviz.com/configmap-topology-service-config:')]
        assert len(indexes) == 1 and 'checksum.veyviz.com/recordings-owner:' not in source
        lines.insert(indexes[0] + 1, TOPOLOGY_RECORDINGS_CHECKSUM_TEMPLATE)
        changed = '\n'.join(lines).encode()
        assert sha(changed) == template['afterSha256']
        member['data'] = base64.b64encode(changed).decode()
    return chart


def prepare_scoped_runtime(config, output):
    dashboard, current5, analytics = config.get('dashboardRuntimeOnly', False), config.get('currentApplicationFiveOnly', False), config.get('analyticsOnly', False)
    assert all(type(flag) is bool for flag in [dashboard, current5, analytics]) and sum([dashboard, current5, analytics]) == 1
    assert not any(config.get(key, False) for key in ['alertsWorkspace', 'heldFiveOnly', 'reportsOwnerSummaryOnly', 'archiveOwnerClosure', 'bundleOnly', 'jpegPreviewRepair', 'iamOnly', 'gatewayOnly', 'webOnly', 'alertsOnly', 'topologyOnly'])
    assert config['rootReviewed'] is True and config['runtimeEffectsAuthorized'] is True and all(config.get(key, False) is False for key in ['providerEffectsAuthorized', 'phoneEffectsAuthorized', 'sendAuthorized'])
    repo = Path(config['repo']).resolve()
    spec = importlib.util.spec_from_file_location('scoped_mobile_control', repo / CONTROL)
    control = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(control)
    reports_model = type(config.get('providerPath')) is dict
    if reports_model:
        assert current5 and set(config['providerPath']) == set(control.REPORT_MODEL_SERVICES), 'Exact Reports model image owners required.'
    ai_intake = current5 and not reports_model and {
        image.get('name', '').split('@')[0].split(':')[0]
        for image in read(config['providerPath']).get('results', {}).get('images', [])
    } == {'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service for service in control.AI_INTAKE_SERVICES}
    kind = control.DASHBOARD_RUNTIME_KIND if dashboard else control.ANALYTICS_ONLY_KIND if analytics else control.CURRENT_APPLICATION_FIVE_KIND
    runtime_kind, effect, profile, flag = control.SCOPED_RUNTIME_PROFILES[kind]
    head = subprocess.check_output(['git', '-C', str(repo), 'rev-parse', 'HEAD']).decode().strip()
    assert head == config['expectedExecutorRevision'] and re.fullmatch('[a-f0-9]{40}', head)
    helper_names = [CONTROL, TEST, WRAPPER, DISPATCHER, 'tools/deploy/reports-image-update.cjs', 'tools/deploy/reports-image-update.test.cjs', 'tools/deploy/operator-label-image-update/prepare.py', 'tools/deploy/operator-label-image-update/drawing-capability.cjs', 'tools/deploy/cloud-runtime/seal-runtime-originals.mjs']
    helpers = {name: (repo / name).read_bytes() for name in helper_names}
    for name, raw in helpers.items():
        committed = subprocess.check_output(['git', '-C', str(repo), 'show', head + ':' + name])
        assert committed == raw or name in [WRAPPER, DISPATCHER] and committed.replace(b'\r\n', b'\n') == raw.replace(b'\r\n', b'\n'), 'Executor controls must be committed.'
    previous = Path(config['previousPreparedDirectory'])
    prior_members_raw, prior_request_raw = (previous / 'source/capsule-manifest.json').read_bytes(), (previous / 'cloud-request.actual.json').read_bytes()
    assert sha(prior_members_raw) == SCOPED_PRIOR_MANIFEST_SHA and sha(prior_request_raw) == SCOPED_PRIOR_REQUEST_SHA, 'Exact already-qualified225 recipe required.'
    prior_members = {m['path']: m for m in json.loads(prior_members_raw)['files']}
    def reuse(name):
        raw = (previous / 'source' / name).read_bytes()
        assert len(raw) == prior_members[name]['bytes'] and sha(raw) == prior_members[name]['sha256']
        return raw
    checks_raw = Path(config['checksPath']).read_bytes()
    checks = json.loads(checks_raw)
    check_steps = [s['id'] for s in checks['steps']]
    assert config['checksStepIds'] == check_steps
    control.validate_scoped_native(checks, checks['id'], check_steps, head)
    baseline_directory = Path(config['baselineDirectory'])
    baseline = read(baseline_directory / 'baseline-read.actual.json')
    assert baseline['kind'] == 'actual-private-helm-baseline-read-v1' and baseline['revision'] == config['baselineRevision']
    required = {'values.before.json', 'manifest.before.yaml', 'hooks.before.yaml', 'release-metadata.before.json', 'chart.before.tar'}
    assert required <= set(baseline['files'])
    for name, binding in baseline['files'].items():
        assert not Path(name).is_absolute() and ':' not in name and '\\' not in name and '..' not in name.split('/')
        assert sha((baseline_directory / name).read_bytes()) == binding['sha256']
    values = read(baseline_directory / 'values.before.json')
    release = read(config.get('storedReleasePath', str(baseline_directory / 'stored-release.before.private.json')))
    assert release['version'] == config['baselineRevision'] and release['name'] == release['namespace'] == 'veyviz-staging'
    templates = {t['name']: t for t in release['chart']['templates']}
    snapshot = read(config.get('runtimeSnapshotPath', str(baseline_directory / 'runtime.before.private.json')))
    uid_rows = [(o['kind'] + '/' + o['metadata']['name'], o['metadata']['uid']) for o in snapshot['items'] if o['kind'] in ['Deployment', 'StatefulSet', 'DaemonSet']]
    assert uid_rows and len(dict(uid_rows)) == len(uid_rows)
    public_key = Path(config['retentionPublicKeyPath']).read_bytes()
    assert public_key.startswith(b'-----BEGIN PUBLIC KEY-----') and b'PRIVATE KEY' not in public_key
    images, provider_raw, provider_raws = {}, None, {}
    services = control.AI_INTAKE_SERVICES if ai_intake else control.REPORT_MODEL_SERVICES if reports_model else control.ANALYTICS_ONLY_SERVICES if analytics else control.CURRENT_APPLICATION_FIVE_SERVICES
    if reports_model:
        for service in services:
            provider_path = config['providerPath'][service]
            assert isinstance(provider_path, str) and provider_path, 'Original provider SDK path required.'
            provider_raws[service] = Path(provider_path).read_bytes()
            provider = json.loads(provider_raws[service])
            pin = control.REPORT_MODEL_IMAGE_PINS[service]
            assert sha(provider_raws[service]) == pin['nativeSha256'] and provider['id'] == pin['buildId'], 'Exact original Reports image SDK bytes required.'
            assert provider['source']['connectedRepository']['revision'] == pin['sourceRevision'] and [step['id'] for step in provider['steps']] == pin['stepIds'], 'Reports image source or recipe changed.'
            matches = [image for image in provider['results']['images'] if image['name'].split('@')[0].split(':')[0] == 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service]
            assert len(matches) == 1 and matches[0]['digest'] == pin['digest'], 'Exact Reports image digest required.'
            images[service] = {'fromDigest': values['images'][service]['digest'], 'toDigest': matches[0]['digest'], 'imageSourceRevision': pin['sourceRevision'], 'qualifiedBuildId': provider['id'], 'qualifiedBuildSha256': sha(provider_raws[service]), 'qualifiedStepIds': pin['stepIds'].copy(), 'qualifiedImageServices': [service]}
            control.reports_model_image_provenance(service, images[service])
            control.validate_scoped_native(provider, pin['buildId'], pin['stepIds'], pin['sourceRevision'], {service: images[service]})
    elif current5 or analytics:
        provider_raw = Path(config['providerPath']).read_bytes()
        provider = json.loads(provider_raw)
        anchor = control.AI_INTAKE_SOURCE if ai_intake else (control.ANALYTICS_ROLLBACK_SOURCE if provider['id'] == control.ANALYTICS_ROLLBACK_BUILD_ID else control.ANALYTICS_ONLY_SOURCE) if analytics else re.search(r"RELEASE_APPLICATION_SOURCE = '([a-f0-9]{40})'", (repo / 'tools/deploy/release-source-inventory.mjs').read_text()).group(1)
        if ai_intake:
            assert sha(provider_raw) == control.AI_INTAKE_NATIVE_SHA256, 'Exact successful AI intake native SDK bytes required.'
        image_steps = [s['id'] for s in provider['steps']]
        for service in services:
            matches = [i for i in provider['results']['images'] if i['name'].split('@')[0].split(':')[0] == 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service]
            assert len(matches) == 1
            images[service] = {'fromDigest': values['images'][service]['digest'], 'toDigest': matches[0]['digest'], 'imageSourceRevision': anchor, 'qualifiedBuildId': provider['id'], 'qualifiedBuildSha256': sha(provider_raw), 'qualifiedStepIds': image_steps, 'qualifiedImageServices': services.copy()}
        control.validate_scoped_native(provider, provider['id'], image_steps, anchor, images, analytics_only=analytics, ai_intake=ai_intake)
    runtime = {'kind': runtime_kind, 'baselineRevision': config['baselineRevision'], 'images': images, 'slots': [] if dashboard else copy.deepcopy(control.AI_INTAKE_SLOTS if ai_intake else control.REPORT_MODEL_SLOTS if reports_model else control.ANALYTICS_ONLY_SLOTS if analytics else control.CURRENT_APPLICATION_FIVE_SLOTS), 'controllerUids': dict(uid_rows), 'baseline': {k + 'Sha256': baseline['files'][name]['sha256'] for k, name in [('values', 'values.before.json'), ('manifest', 'manifest.before.yaml'), ('hooks', 'hooks.before.yaml')]} | {'chartSha256': baseline['chartSha256']}, 'lease': {'owner': 'Root', 'leaseId': config['leaseId'], 'exclusive': True, 'issuedAt': config['issuedAt'], 'expiresAt': config['completeNotAfter']}, 'expiresAt': config['completeNotAfter'], 'providerEffectsAuthorized': False, 'sendAuthorized': False, 'qualification': {'buildId': checks['id'], 'sha256': sha(checks_raw), 'sourceRevision': head, 'stepIds': check_steps}, 'retention': {'publicKeySha256': sha(public_key)}}
    if dashboard:
        rows = []
        for name in control.SCOPED_TEMPLATE_NAMES:
            before = base64.b64decode(templates[name]['data'], validate=True)
            committed = (repo / 'deploy/helm/veyviz-hub' / name).read_bytes()
            after = committed
            if name in ['templates/runtime-bundle-cost-cell.yaml', 'templates/runtime-bundle.yaml']:
                after = control.scoped_forensics_hook(committed, control.scoped_forensics_hook(before))
            if name == 'templates/mongodb-index-migrations.yaml':
                text = before.decode()
                assert text.count(control.SCOPED_INDEX_EXPRESSION) == 1 and control.SCOPED_INDEX_RETAINED_EXPRESSION not in text
                after = text.replace(control.SCOPED_INDEX_EXPRESSION, control.SCOPED_INDEX_RETAINED_EXPRESSION, 1).encode()
            rows.append({'name': name, 'beforeSha256': sha(before), 'afterSha256': sha(after), 'sourceSha256': sha(committed), 'data': base64.b64encode(after).decode()})
        runtime['configuration'] = {'kind': 'closed-dashboard-runtime-configuration-v1', 'tenantId': 'gated-community', 'siteId': 'aluva-ekm', 'settings': {'streamEnabled': '1', 'trialScope': 'gated-community:aluva-ekm', 'exactCrossingEnabled': 'true'}, 'config': read(config['exactConfigPath']), 'templates': rows}
    elif current5:
        name = 'templates/keycloak-prod-bootstrap.yaml'
        before = base64.b64decode(templates[name]['data'], validate=True)
        text = before.decode()
        if (reports_model or ai_intake) and all(expression not in text for expression in control.SCOPED_GATEWAY_IMAGE_EXPRESSIONS):
            retained_image = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway@sha256:059050ec472b2bfc4f818702277aae1a54c62a76a0105ce5b30cadac67107e97'
            assert re.findall(r'^\s*image: (\S+)\s*$', text, re.M) == [retained_image, retained_image], 'Exact already-retained Reports hook images required.'
            assert text.count('asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway') == 2
        else:
            for expression in control.SCOPED_GATEWAY_IMAGE_EXPRESSIONS:
                assert text.count(expression) == 1
                text = text.replace(expression, 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway@' + images['api-gateway']['fromDigest'], 1)
        after = text.encode()
        runtime['hookImageRetention'] = {'kind': 'retain-current-five-hook-images-v1', 'template': {'name': name, 'beforeSha256': sha(before), 'afterSha256': sha(after), 'data': base64.b64encode(after).decode()}}
    if reports_model:
        assert control.reports_model_runtime(runtime), 'Exact Reports model runtime required.'
    control.validate_scoped_runtime(runtime, profile, repo)
    issued, start, complete = [stamp(config[k]) for k in ['issuedAt', 'startNotAfter', 'completeNotAfter']]
    assert issued < start < complete and start - issued <= datetime.timedelta(minutes=29) and datetime.timedelta(seconds=control.ANALYTICS_ONLY_RESERVE_SECONDS if analytics else control.SCOPED_MINIMUM_RESERVE_SECONDS) <= complete - issued <= datetime.timedelta(minutes=90) and complete <= (control.REPORT_MODEL_COMPLETE_NOT_AFTER if reports_model else control.ANALYTICS_ONLY_COMPLETE_NOT_AFTER if analytics else control.AI_INTAKE_COMPLETE_NOT_AFTER if ai_intake else control.SCOPED_COMPLETE_NOT_AFTER)
    guard = control.scoped_runtime_guard(profile)
    files = {name: reuse(name) for name in prior_members if name.startswith(('prospective-policy-evidence/', 'prospective-source/', 'source/tools/')) or name == 'prospective-gate-policy.actual.json'}
    files['verify-source.py'] = reuse('verify-source.py').replace(b'qualified-reports-image-source-members-verified-v1', b'qualified-scoped-runtime-source-members-verified-v1')
    files['guard-scoped-runtime.py'] = guard
    files['operator-label-image-update.REQUIRED.json'] = encoded(runtime)
    files['operator-checks.original.json'] = checks_raw
    files['retention-public.pem'] = public_key
    for name in [CONTROL, TEST, WRAPPER, DISPATCHER, 'tools/deploy/operator-label-image-update/prepare.py', 'tools/deploy/cloud-runtime/seal-runtime-originals.mjs', 'tools/deploy/reports-image-update.cjs', 'tools/deploy/reports-image-update.test.cjs']:
        files[name] = helpers[name]
    for name in ['read-runtime.py', 'owner-read.cjs']:
        files['reports-image-update-runtime/' + name] = reuse('reports-image-update-runtime/' + name)
    for name in ['reports-image-update.cjs', 'reports-image-update.test.cjs']:
        files['reports-image-update-runtime/' + name] = helpers['tools/deploy/' + name]
    files['reports-image-update-runtime/drawing-capability.cjs'] = helpers['tools/deploy/operator-label-image-update/drawing-capability.cjs']
    if current5 or analytics:
        for service in services:
            files['qualified-build.' + service + '.original.json'] = provider_raws[service] if reports_model else provider_raw
    members = [{'path': name, 'sha256': sha(raw), 'bytes': len(raw)} for name, raw in sorted(files.items())]
    capsule = encoded({'kind': 'qualified-scoped-runtime-capsule-members-v1', 'executorRevision': head, 'files': members})
    files['capsule-manifest.json'] = capsule
    stream = io.BytesIO()
    with gzip.GzipFile(fileobj=stream, filename='', mode='wb', mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode='w', format=tarfile.USTAR_FORMAT) as archive:
            for name, raw in sorted(files.items()):
                info = tarfile.TarInfo(name)
                info.size, info.mode, info.mtime = len(raw), 0o600, 0
                archive.addfile(info, io.BytesIO(raw))
    archive_raw = stream.getvalue()
    archive_sha = sha(archive_raw)
    immutable(output / 'source.tar.gz', archive_raw)
    for name, raw in files.items():
        immutable(output / 'source' / name, raw)
    source_generation, request_generation = config.get('sourceGeneration', 'ROOT_REQUIRED'), config.get('requestGeneration', 'ROOT_REQUIRED')
    assert all(g == 'ROOT_REQUIRED' or re.fullmatch('[0-9]+', g) for g in [source_generation, request_generation])
    source = {'storageSource': {'bucket': 'veyviz-staging_cloudbuild', 'object': 'source/' + profile + '-' + archive_sha + '.tar.gz', 'generation': source_generation}}
    request = json.loads(prior_request_raw)
    assert request['serviceAccount'] == control.SCOPED_STAGING_ACCOUNT
    request.update(source=source, timeout='1080s' if analytics else '4800s', tags=[profile])
    if analytics:
        assert not request.setdefault('options', {}).get('pool'), 'Default runtime worker pool required'
        request['options'].pop('machineType', None)
    request['steps'][0].update(id='verify-scoped-runtime-source', args=['/workspace/verify-source.py', sha(capsule), archive_sha])
    environment = [e for e in request['steps'][2].get('env', []) if not e.startswith('EXPECTED_CAPSULE_MANIFEST_SHA256=')] + ['EXPECTED_CAPSULE_MANIFEST_SHA256=' + sha(capsule)]
    request['steps'][3].update(id='guard-and-update-' + profile, args=['/workspace/guard-scoped-runtime.py'], env=environment)
    assert request['steps'][3]['entrypoint'] == 'python3' and not request['steps'][3].get('allowFailure') and not request['steps'][3].get('allowExitCodes')
    request_raw = encoded(request)
    suffix = '.actual.json' if source_generation != 'ROOT_REQUIRED' else '.ROOT_REQUIRED.json'
    immutable(output / ('cloud-request' + suffix), request_raw)
    plain_update = {'profile': profile, 'baselineRevision': runtime['baselineRevision'], 'images': runtime['images'], **({'configuration': runtime['configuration']} if dashboard else {} if analytics else {'hookImageRetention': runtime['hookImageRetention']})}
    manifest = {'kind': 'qualified-' + profile + '-live-source-v1', 'liveSource': source, 'liveSourceArchiveSha256': archive_sha, 'imageUpdate': plain_update, 'runtimeGuard': {'path': 'guard-scoped-runtime.py', 'sha256': sha(guard)}, 'controlFiles': members, 'requestStepSha256': [sha(json.dumps(step, sort_keys=True, separators=(',', ':')).encode()) for step in request['steps']], 'mandatoryImageOnlyFullRenderGuard': True, 'providerEffectsAuthorized': False, 'sendAuthorized': False}
    manifest_raw = encoded(manifest)
    manifest_path = output / ('source-manifest' + suffix)
    immutable(manifest_path, manifest_raw)
    def binding(name):
        return {'path': str((output / 'source' / name).resolve()), 'sha256': sha(files[name])}
    update = copy.deepcopy(plain_update)
    update['images'] = {service: {**image, 'providerNative': binding('qualified-build.' + service + '.original.json')} for service, image in runtime['images'].items()}
    update.update(checksStepIds=check_steps, runtimeInput=binding('operator-label-image-update.REQUIRED.json'), runtimeGuard=binding('guard-scoped-runtime.py'), sourceManifest={'path': str(manifest_path.resolve()), 'sha256': sha(manifest_raw)})
    request_uri = 'gs://veyviz-staging-release-evidence/release-evidence/operator-label-fixes-20261020/private/scoped-runtime-requests/' + sha(request_raw) + '.json'
    admission = {'kind': kind, 'effectType': effect, 'qualificationMethod': None, 'project': 'veyviz-staging', 'region': 'global', 'canonicalEntryPoint': WRAPPER, 'cloudRequest': {'uri': request_uri, 'generation': request_generation, 'sha256': sha(request_raw)}, 'executorSourceRevision': head, 'expectedOperatorAccount': config['operatorAccount'], 'rootReviewed': True, 'runtimeEffectsAuthorized': True, 'wrapperSha256': sha(helpers[WRAPPER]), 'dispatcherSha256': sha(helpers[DISPATCHER]), 'controlSha256': sha(helpers[CONTROL]), 'issuedAt': config['issuedAt'], 'startNotAfter': config['startNotAfter'], 'completeNotAfter': config['completeNotAfter'], 'qualification': {'buildId': checks['id'], 'proofPath': str((output / 'source/operator-checks.original.json').resolve()), 'proofSha256': sha(checks_raw)}, 'source': source, 'sourceArchiveSha256': archive_sha, 'buildServiceAccount': control.SCOPED_STAGING_ACCOUNT, 'soleHelmEffectOwner': True, 'noParallelBootstrapOrManualWriter': True, 'noAutomaticRetry': True, 'providerEffectsAuthorized': False, 'phoneEffectsAuthorized': False, 'sendAuthorized': False, 'imageUpdate': update}
    ready = source_generation != 'ROOT_REQUIRED' and request_generation != 'ROOT_REQUIRED'
    phase = '.actual.json' if ready else '.ROOT_REQUIRED.json'
    immutable(output / ('admission' + phase), encoded(admission))
    receipt = {'kind': profile + '-preparation-v1', 'executorRevision': head, 'baselineRevision': runtime['baselineRevision'], 'source': source, 'sourceArchiveSha256': archive_sha, 'sourceManifestSha256': sha(manifest_raw), 'cloudRequestSha256': sha(request_raw), 'requestUri': request_uri, 'sourceGenerationBound': source_generation != 'ROOT_REQUIRED', 'requestGenerationBound': request_generation != 'ROOT_REQUIRED', 'ready': ready, 'images': sorted(images), 'capturedPrivateBaselineBodiesPackaged': 0, 'sealedRetentionRequired': True, 'runtimeEffectsExecutedLocally': 0, 'accepted': False}
    immutable(output / ('preparation' + phase), encoded(receipt))
    print(json.dumps(receipt))


def staff_gateway_runtime_module(original, custody, provider):
    expected = {'buildId': provider['id'], 'sourceRevision': custody['sourceRevision'], 'storageSource': provider['source']['storageSource'], 'archiveSha256': control_source_sha(custody), 'steps': [{k: v for k, v in step.items() if k not in ['status', 'timing', 'pullTiming', 'exitCode']} for step in provider['steps']]}
    text = original.decode()
    old = "assert.equal(b.source?.connectedRepository?.repository,'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2','OPERATOR_QUALIFIED_REPOSITORY_CHANGED');assert.equal(b.source.connectedRepository.revision,i.imageSourceRevision,'OPERATOR_QUALIFIED_REVISION_CHANGED');"
    proof = "assert.equal(b.id,STAFF_GATEWAY_CUSTODY.buildId,'STAFF_GATEWAY_BUILD_ID_CHANGED');assert.equal(b.substitutions?._SOURCE_REVISION,STAFF_GATEWAY_CUSTODY.sourceRevision,'STAFF_GATEWAY_SUBSTITUTION_CHANGED');assert.equal(i.imageSourceRevision,STAFF_GATEWAY_CUSTODY.sourceRevision,'STAFF_GATEWAY_SOURCE_CHANGED');same(b.source?.storageSource,STAFF_GATEWAY_CUSTODY.storageSource,'STAFF_GATEWAY_STORAGE_CHANGED');same(b.sourceProvenance?.resolvedStorageSource,STAFF_GATEWAY_CUSTODY.storageSource,'STAFF_GATEWAY_RESOLVED_CHANGED');const p=STAFF_GATEWAY_CUSTODY.storageSource,k='gs://'+p.bucket+'/'+p.object+'#'+p.generation;assert(b.sourceProvenance?.fileHashes?.[k]?.fileHash?.some(h=>h.type==='SHA256'&&Buffer.from(h.value,'base64').toString('hex')===STAFF_GATEWAY_CUSTODY.archiveSha256),'STAFF_GATEWAY_OFFICIAL_SHA_REQUIRED');same(b.steps.map(s=>Object.fromEntries(Object.entries(s).filter(([k])=>!['status','timing','pullTiming','exitCode'].includes(k)))),STAFF_GATEWAY_CUSTODY.steps,'STAFF_GATEWAY_RECIPE_CHANGED');"
    assert text.count(old) == 1
    text = text.replace(old, 'if(gatewayMode(a)&&i.imageSourceRevision===STAFF_GATEWAY_CUSTODY.sourceRevision){' + proof + '}else{' + old + '}', 1)
    old = "else assert.equal(b.substitutions?._SOURCE_REVISION,i.imageSourceRevision,'OPERATOR_QUALIFIED_SOURCE_CHANGED');"
    assert text.count(old) == 1
    text = text.replace(old, "else if(gatewayMode(a)&&i.imageSourceRevision===STAFF_GATEWAY_CUSTODY.sourceRevision)assert.equal(i.imageSourceRevision,STAFF_GATEWAY_CUSTODY.sourceRevision,'STAFF_GATEWAY_SOURCE_CHANGED');" + old, 1)
    old = "gatewayMode(a)?['verify-release-provenance','buildx','api-gateway']"
    assert text.count(old) == 1
    text = text.replace(old, "gatewayMode(a)?(a.images['api-gateway'].imageSourceRevision===STAFF_GATEWAY_CUSTODY.sourceRevision?STAFF_GATEWAY_CUSTODY.steps.map(s=>s.id):['verify-release-provenance','buildx','api-gateway'])", 1)
    old = "assert.equal(v.image,imageRepo(service)+'@'+operatorDigest(a,service,phase),'OPERATOR_SLOT_DIGEST_CHANGED');"
    assert text.count(old) == 1
    text = text.replace(old, "assert.equal(v.image,imageRepo(service)+'@'+(gatewayMode(a)&&a.images['api-gateway'].imageSourceRevision===STAFF_GATEWAY_CUSTODY.sourceRevision&&part==='hooks'?'sha256:059050ec472b2bfc4f818702277aae1a54c62a76a0105ce5b30cadac67107e97':operatorDigest(a,service,phase)),'OPERATOR_SLOT_DIGEST_CHANGED');", 1)
    prefix = 'const STAFF_GATEWAY_CUSTODY=' + json.dumps(expected, separators=(',', ':')) + ';\n'
    return (text.replace("'use strict';", "'use strict';\n" + prefix, 1) if text.startswith("'use strict';") else prefix + text).encode()


def control_source_sha(custody):
    return sha(Path(custody['archive']['path']).read_bytes())


def main(config, output):
    if config.get('dashboardRuntimeOnly', False) or config.get('currentApplicationFiveOnly', False) or config.get('analyticsOnly', False):
        return prepare_scoped_runtime(config, output)
    workspace = config.get('alertsWorkspace')
    workspace_mode = workspace is not None
    held_five = config.get('heldFiveOnly', False)
    old_owner_summary = config.get('reportsOwnerSummaryOnly', False)
    assert type(held_five) is bool and type(old_owner_summary) is bool and not (held_five and old_owner_summary)
    archive_owner = config.get('archiveOwnerClosure', False)
    assert type(archive_owner) is bool and (not archive_owner or old_owner_summary and not held_five)
    if workspace_mode:
        repo = Path(config['repo']).resolve()
        control_spec = importlib.util.spec_from_file_location('operator_release_control', repo / CONTROL)
        control = importlib.util.module_from_spec(control_spec)
        control_spec.loader.exec_module(control)
        control.workspace_services(workspace)
        assert not any(config.get(k, False) for k in ['heldFiveOnly','reportsOwnerSummaryOnly','archiveOwnerClosure','bundleOnly','jpegPreviewRepair','iamOnly','gatewayOnly','webOnly','alertsOnly','topologyOnly'])
    archive_services = ['reports-service', 'lpr-service', 'watchlist-service', 'recordings-service', 'runtime-config-controller']
    owner_summary = workspace_mode or held_five or old_owner_summary
    jpeg = config.get('jpegPreviewRepair', False)
    bundle = config.get('bundleOnly', False)
    iam = config.get('iamOnly', False)
    gateway = config.get('gatewayOnly', False)
    storage_custody = config.get('gatewayStorageCustody')
    assert storage_custody is None or gateway and type(storage_custody) is dict
    web = config.get('webOnly', False)
    alerts = config.get('alertsOnly', False)
    topology = config.get('topologyOnly', False)
    topology_recordings = 'topologyRecordingsRepairPath' in config
    assert all(type(mode) is bool for mode in [owner_summary, bundle, gateway, web, alerts, topology, iam, jpeg]) and sum([owner_summary, bundle, gateway, web, alerts, topology, iam, jpeg]) <= 1
    assert not topology_recordings or topology and isinstance(config['topologyRecordingsRepairPath'], str) and config['topologyRecordingsRepairPath']
    if owner_summary or bundle or jpeg or alerts or topology or iam:
        assert all(config.get(key, False) is False for key in ['providerEffectsAuthorized', 'phoneEffectsAuthorized', 'sendAuthorized'])
    if owner_summary or bundle or jpeg:
        assert type(config.get('imageInputs')) is dict and set(config['imageInputs']) == (set(control.workspace_services(workspace)) if workspace_mode else {'web', 'reports-service', 'api-gateway', 'watchlist-service', 'recordings-service', 'topology-service'} if held_five else set(archive_services) if archive_owner else {'web', 'reports-service', 'lpr-service', 'watchlist-service', 'recordings-service'} if owner_summary else {'runtime-config-controller', 'api-gateway', 'cloud-processor'} if jpeg else {'topology-service', 'api-gateway', 'web'})
        assert 'providerPath' not in config and 'checksPath' not in config
        assert all(type(inputs) is dict and set(inputs) == {'providerPath', 'providerSha256', 'checksPath', 'checksSha256'} for inputs in config['imageInputs'].values())
    services = control.workspace_services(workspace) if workspace_mode else ['web', 'reports-service', 'api-gateway', 'watchlist-service', 'recordings-service', 'topology-service'] if held_five else archive_services if archive_owner else ['web', 'reports-service', 'lpr-service', 'watchlist-service', 'recordings-service'] if owner_summary else ['runtime-config-controller', 'api-gateway', 'cloud-processor'] if jpeg else ['topology-service', 'api-gateway', 'web'] if bundle else ['iam-service'] if iam else ['api-gateway'] if gateway else ['web'] if web else ['alerts-service'] if alerts else ['topology-service'] if topology else SERVICES
    steps = ['verify-release-provenance', 'buildx', 'iam-service'] if iam else ['verify-release-provenance', 'buildx', 'api-gateway'] if gateway else ['verify-release-provenance', 'buildx', 'web'] if web else ['verify-release-provenance', 'buildx', 'alerts-service'] if alerts else ['verify-release-provenance', 'buildx', 'topology-service'] if topology else STEPS
    repo = Path(config['repo']).resolve()
    control_spec = importlib.util.spec_from_file_location('operator_release_control', repo / CONTROL)
    control = importlib.util.module_from_spec(control_spec)
    control_spec.loader.exec_module(control)
    assert config['rootReviewed'] is True and config['runtimeEffectsAuthorized'] is True
    head = subprocess.check_output(['git', '-C', str(repo), 'rev-parse', 'HEAD']).decode().strip()
    assert re.fullmatch('[a-f0-9]{40}', head) and config['expectedExecutorRevision'] == head
    helpers = {name: (repo / name).read_bytes() for name in [CONTROL, TEST, WRAPPER, DISPATCHER, 'tools/deploy/reports-image-update.cjs', 'tools/deploy/reports-image-update.test.cjs', 'tools/deploy/operator-label-image-update/prepare.py', 'tools/deploy/operator-label-image-update/drawing-capability.cjs']}
    for name, raw in helpers.items():
        committed = subprocess.check_output(['git', '-C', str(repo), 'show', head + ':' + name])
        assert committed == raw or (name in [WRAPPER, DISPATCHER] and committed.replace(b'\r\n', b'\n') == raw.replace(b'\r\n', b'\n')), 'Executor controls must be committed.'
    previous = Path(config['previousPreparedDirectory'])
    prior_manifest_raw = (previous / 'source/capsule-manifest.json').read_bytes()
    prior_request_raw = (previous / 'cloud-request.actual.json').read_bytes()
    assert sha(prior_manifest_raw) == ('c89f077c311b956f2b895d7b8f7404b2377fd54d1684c5cedadb08443b8a6842' if workspace_mode else HELD_FIVE_PRIOR_MANIFEST_SHA if held_five else REPORT_OWNER_SUMMARY_PRIOR_MANIFEST_SHA if owner_summary else PRIOR_MANIFEST_SHA) and sha(prior_request_raw) == ('163ea757725496535373031d64d1fe3c9a3bb453929c4209ffe08fa51905c7be' if workspace_mode else HELD_FIVE_PRIOR_REQUEST_SHA if held_five else REPORT_OWNER_SUMMARY_PRIOR_REQUEST_SHA if owner_summary else PRIOR_REQUEST_SHA)
    prior_members = {m['path']: m for m in json.loads(prior_manifest_raw)['files']}

    def reuse(name):
        raw = (previous / 'source' / name).read_bytes()
        assert sha(raw) == prior_members[name]['sha256'] and len(raw) == prior_members[name]['bytes']
        return raw

    provider_raws, check_raws = {}, {}
    if owner_summary or bundle or jpeg:
        assert type(config.get('imageInputs')) is dict and set(config['imageInputs']) == set(services)
        assert 'providerPath' not in config and 'checksPath' not in config
        for service, inputs in config['imageInputs'].items():
            assert type(inputs) is dict and set(inputs) == {'providerPath', 'providerSha256', 'checksPath', 'checksSha256'}
            provider_raws[service] = Path(inputs['providerPath']).read_bytes()
            check_raws[service] = Path(inputs['checksPath']).read_bytes()
            assert sha(provider_raws[service]) == inputs['providerSha256'] and sha(check_raws[service]) == inputs['checksSha256']
        provider_raw, checks_raw = provider_raws[services[0]], check_raws[services[0]]
    else:
        provider_raw = Path(config['providerPath']).read_bytes()
        checks_raw = Path(config['checksPath']).read_bytes()
    provider, checks = json.loads(provider_raw), json.loads(checks_raw)
    if storage_custody:
        steps = control.validate_staff_gateway_storage(provider, storage_custody, repo, lambda args: subprocess.check_output(args))
        assert control.validate_staff_gateway_storage(checks, storage_custody, repo, lambda args: subprocess.check_output(args)) == steps
    baseline_directory = Path(config['baselineDirectory'])
    baseline = read(baseline_directory / 'baseline-read.actual.json')
    assert set(baseline) == {'kind', 'revision', 'files', 'chartSha256'}
    assert type(baseline['files']) is dict and all(type(v) is dict and set(v) == {'sha256'} and re.fullmatch('[a-f0-9]{64}', v['sha256']) for v in baseline['files'].values())
    baseline_file_hashes = {name: value['sha256'] for name, value in baseline['files'].items()}
    values = read(baseline_directory / 'values.before.json')
    slots_path = Path(config.get('slotInventoryPath', str(baseline_directory / 'image-slots.actual.json')))
    snapshot_path = Path(config.get('runtimeSnapshotPath', str(baseline_directory / 'runtime.before.private.json')))
    slots_raw, snapshot_raw = slots_path.read_bytes(), snapshot_path.read_bytes()
    if workspace_mode:
        control.workspace_verify_executor_inputs(repo, head, services)
    slots = control.workspace_slots(workspace) if workspace_mode else [s for s in json.loads(slots_raw) if s['service'] in services] if owner_summary or bundle or jpeg else [s for s in json.loads(slots_raw) if s['service'] == services[0]] if gateway or web or alerts or topology or iam else json.loads(slots_raw)
    if jpeg and not any(s['service'] == 'cloud-processor' for s in slots):
        slots.append(control.JPEG_PREVIEW_SLOTS[-1].copy())
    uid_rows = [(o['kind'] + '/' + o['metadata']['name'], o['metadata']['uid']) for o in json.loads(snapshot_raw)['items'] if o['kind'] in ['Deployment', 'StatefulSet', 'DaemonSet']]
    if config.get('runtimeInputPath'):
        runtime = read(config['runtimeInputPath'])
    else:
        native_images = provider['results']['images']
        runtime_images = {}
        for service in services:
            service_raw = provider_raws[service] if owner_summary or bundle or jpeg else provider_raw
            service_provider = json.loads(service_raw) if owner_summary or bundle or jpeg else provider
            native_images = service_provider['results']['images']
            matches = [i for i in native_images if i['name'].split('@')[0].split(':')[0] == 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service]
            assert len(matches) == 1
            runtime_images[service] = {'fromDigest': values['images'][service]['digest'], 'toDigest': matches[0]['digest'], 'imageSourceRevision': storage_custody['sourceRevision'] if storage_custody else service_provider['source']['connectedRepository']['revision'], 'qualifiedBuildId': service_provider['id'], 'qualifiedBuildSha256': sha(service_raw), 'qualifiedStepIds': ({s: ['verify-release-provenance', 'buildx', s] for s in services} if workspace_mode else control.HELD_FIVE_BUILD_STEPS if held_five else control.ARCHIVE_OWNER_BUILD_STEPS if archive_owner else control.REPORT_OWNER_SUMMARY_BUILD_STEPS)[service].copy() if owner_summary else ['verify-release-provenance', 'buildx', service] if bundle or jpeg else steps.copy(), 'qualifiedImageServices': [service] if owner_summary or bundle or jpeg else services.copy()}
        baseline_hashes = {k + 'Sha256': baseline_file_hashes[name] for k, name in [('values', 'values.before.json'), ('manifest', 'manifest.before.yaml'), ('hooks', 'hooks.before.yaml')]} | {'chartSha256': baseline['chartSha256']}
        runtime = {'kind': 'alerts-workspace-image-update-v1' if workspace_mode else 'held-five-image-update-v1' if held_five else 'reports-owner-summary-image-update-v1' if owner_summary else 'jpeg-preview-repair-v1' if jpeg else 'setup-bundle-image-update-v1' if bundle else 'iam-image-update-v1' if iam else 'gateway-image-update-v1' if gateway else 'web-image-update-v1' if web else 'alerts-image-update-v1' if alerts else 'topology-image-update-v1' if topology else 'operator-label-image-update-v1', 'baselineRevision': config['baselineRevision'], 'images': runtime_images, 'slots': slots, 'controllerUids': dict(uid_rows), 'baseline': baseline_hashes, 'lease': {'owner': 'Root', 'leaseId': config.get('leaseId', 'operator-label-root-' + provider['id']), 'exclusive': True, 'issuedAt': config['issuedAt'], 'expiresAt': config['completeNotAfter']}, 'expiresAt': config['completeNotAfter'], 'providerEffectsAuthorized': False, 'sendAuthorized': False}
    if workspace_mode:
        runtime['workspace'] = workspace.copy()
    if jpeg:
        runtime['repair'] = read(config['repairPath'])
    if archive_owner:
        runtime['archiveOwnerClosure'] = True
    if held_five:
        policy = read(config['networkPolicyPath'])
        control.validate_held_five_network_policy(policy)
        assert 'networkPolicy' not in runtime or runtime['networkPolicy'] == policy
        runtime['networkPolicy'] = policy
    if topology_recordings:
        repair = read(config['topologyRecordingsRepairPath'])
        control.validate_topology_recordings_repair(repair)
        assert 'recordingsRepair' not in runtime or runtime['recordingsRepair'] == repair
        runtime['recordingsRepair'] = repair
        assert len(uid_rows) == 36 and values['runtimePlaceholders']['recordings-service-tls-enabled'] == repair['tlsEnabled']
        maps = [d for d in json.loads(snapshot_raw)['items'] if d['kind'] == 'ConfigMap' and d['metadata']['name'] == 'topology-service-config']
        assert len(maps) == 1
        data = copy.deepcopy(maps[0]['data'])
        assert sha(json.dumps(data, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()) == repair['dataBeforeSha256']
        additions = {'RECORDINGS_SERVICE_HOST': 'recordings-service', 'RECORDINGS_SERVICE_PORT': '7001', 'RECORDINGS_SERVICE_TLS_ENABLED': repair['tlsEnabled']}
        assert not set(data) & set(additions)
        data.update(additions)
        assert sha(json.dumps(data, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()) == repair['dataAfterSha256']
        deployments = [d for d in json.loads(snapshot_raw)['items'] if d['kind'] == 'Deployment' and d['metadata']['name'] == 'topology-service']
        assert len(deployments) == 1 and 'checksum.veyviz.com/recordings-owner' not in deployments[0]['spec']['template']['metadata']['annotations']
        patched_chart = patch_topology_recordings_chart(read(baseline_directory / 'stored-release.before.private.json')['chart'], repair)
        immutable(output / 'topology-recordings-chart.candidate.metadata.json', encoded(patched_chart))
    assert runtime['kind'] == ('alerts-workspace-image-update-v1' if workspace_mode else 'held-five-image-update-v1' if held_five else 'reports-owner-summary-image-update-v1' if owner_summary else 'jpeg-preview-repair-v1' if jpeg else 'setup-bundle-image-update-v1' if bundle else 'iam-image-update-v1' if iam else 'gateway-image-update-v1' if gateway else 'web-image-update-v1' if web else 'alerts-image-update-v1' if alerts else 'topology-image-update-v1' if topology else 'operator-label-image-update-v1') and set(runtime['images']) == set(services)
    revision = runtime['baselineRevision']
    assert type(revision) is int and revision == config['baselineRevision'] and revision > 0
    source_revision = control.WORKSPACE_SOURCE if workspace_mode else runtime['repair']['checkSourceRevision'] if jpeg else runtime['images'][services[0]]['imageSourceRevision']
    topology_retry = topology and not topology_recordings and source_revision == control.TOPOLOGY_ARCHIVE_RETRY_SOURCE
    if topology_retry:
        assert provider['id'] == control.TOPOLOGY_ARCHIVE_RETRY_IMAGE_BUILD

    def native(native, step_ids, product_checks=False, focused_web=False, focused_alerts=False, focused_topology=False, priority=False, expected_revision=None, jpeg_checks=False):
        expected_revision = expected_revision or source_revision
        assert re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', native['id'])
        assert native['projectId'] == 'veyviz-staging' and native['status'] == 'SUCCESS'
        if storage_custody:
            assert expected_revision == storage_custody['sourceRevision'] and control.validate_staff_gateway_storage(native, storage_custody, repo, lambda args: subprocess.check_output(args)) == step_ids
        else:
            assert native['source']['connectedRepository']['repository'] == REPOSITORY and native['source']['connectedRepository']['revision'] == expected_revision
            substitutions = native.get('substitutions') or {}
            assert substitutions.get('_SOURCE_REVISION') == expected_revision or (focused_web and '_SOURCE_REVISION' not in substitutions)
        assert not any(k in native for k in ['synthetic', 'syntheticMerged', 'merged', 'mergedFrom', 'mergedFromBuilds', 'reconstructed', 'reconstructedReceipt'])
        assert [s['id'] for s in native['steps']] == step_ids
        assert all(s.get('status') == 'SUCCESS' and (s.get('allowFailure', False) is False or ((priority and s.get('id') == native['steps'][0]['id'] or product_checks and s.get('id') in control.OPERATOR_PRODUCT_CHECKS or focused_web and s.get('id') == 'focused-web-checks' or focused_alerts and s.get('id') == 'focused-alerts-checks' or focused_topology and s.get('id') == 'focused-topology-checks' or jpeg_checks and s.get('id') in ['jpeg-node-checks','jpeg-python-checks']) and s.get('allowFailure') is True)) and not s.get('allowExitCodes') and ('exitCode' not in s or s['exitCode'] == 0) for s in native['steps'])

    if owner_summary:
        assert config['checksStepIds'] == [step['id'] for step in checks['steps']]
        for service in services:
            build, check = json.loads(provider_raws[service]), json.loads(check_raws[service])
            image = runtime['images'][service]
            expected_steps = ({s: ['verify-release-provenance', 'buildx', s] for s in services} if workspace_mode else control.HELD_FIVE_BUILD_STEPS if held_five else control.ARCHIVE_OWNER_BUILD_STEPS if archive_owner else control.REPORT_OWNER_SUMMARY_BUILD_STEPS)[service]
            native(build, expected_steps, expected_revision=image['imageSourceRevision'])
            if workspace_mode:
                assert image['imageSourceRevision'] == control.workspace_image_source(service)
                control.validate_workspace_checks(check, control.WORKSPACE_SOURCE)
            else:
                control.validate_report_owner_summary_checks(check, service, image['imageSourceRevision'], held_five, archive_owner)
            assert set(image) == set('fromDigest toDigest imageSourceRevision qualifiedBuildId qualifiedBuildSha256 qualifiedStepIds qualifiedImageServices'.split())
            assert image['qualifiedStepIds'] == expected_steps and image['qualifiedImageServices'] == [service]
            assert image['qualifiedBuildId'] == build['id'] and image['qualifiedBuildSha256'] == sha(provider_raws[service])
            assert re.fullmatch('sha256:[a-f0-9]{64}', image['fromDigest']) and image['fromDigest'] != image['toDigest']
            results = build['results']['images']
            assert len(results) == 1 and results[0]['name'].split('@')[0].split(':')[0] == 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service and results[0]['digest'] == image['toDigest']
            assert '@' not in results[0]['name'] or results[0]['name'].endswith('@' + image['toDigest'])
    elif jpeg:
        expected_check = None
        for service in services:
            build, check = json.loads(provider_raws[service]), json.loads(check_raws[service])
            image = runtime['images'][service]
            native(build, ['verify-release-provenance', 'buildx', service], expected_revision=image['imageSourceRevision'])
            assert image['qualifiedStepIds'] == ['verify-release-provenance', 'buildx', service] and image['qualifiedImageServices'] == [service]
            assert image['qualifiedBuildId'] == build['id'] and image['qualifiedBuildSha256'] == sha(provider_raws[service])
            assert image['imageSourceRevision'] == control.JPEG_IMAGE_SOURCE and image['fromDigest'] != image['toDigest']
            results = build['results']['images']
            assert len(results) == 1 and results[0]['name'].split('@')[0].split(':')[0] == 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service and results[0]['digest'] == image['toDigest']
            native(check, config['checksStepIds'], expected_revision=source_revision, jpeg_checks=True)
            control.validate_jpeg_checks(check, source_revision)
            if expected_check is None:
                expected_check = check_raws[service]
            assert check_raws[service] == expected_check
        assert config['checksStepIds'] == [s['id'] for s in control.jpeg_check_recipe(source_revision)]
    elif bundle:
        assert config['checksStepIds'] == control.priority_check_steps('topology')
        for service, fixed in control.SETUP_BUNDLE_IMAGES.items():
            build, check = json.loads(provider_raws[service]), json.loads(check_raws[service])
            image = runtime['images'][service]
            assert build['id'] == fixed['buildId'] and check['id'] == fixed['checkId']
            native(build, ['verify-release-provenance', 'buildx', service], expected_revision=fixed['source'])
            native(check, control.priority_check_steps(fixed['recipe']), priority=True, expected_revision=fixed['source'])
            control.validate_priority_checks(check, fixed['recipe'])
            assert set(image) == set('fromDigest toDigest imageSourceRevision qualifiedBuildId qualifiedBuildSha256 qualifiedStepIds qualifiedImageServices'.split())
            assert re.fullmatch('sha256:[a-f0-9]{64}', image['fromDigest']) and image['fromDigest'] != image['toDigest']
            assert image['toDigest'] == fixed['digest'] and image['imageSourceRevision'] == fixed['source'] and image['qualifiedBuildId'] == fixed['buildId'] and image['qualifiedBuildSha256'] == sha(provider_raws[service])
            assert image['qualifiedStepIds'] == ['verify-release-provenance', 'buildx', service] and image['qualifiedImageServices'] == [service]
            results = build['results']['images']
            assert len(results) == 1 and results[0]['name'].split('@')[0].split(':')[0] == 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service and results[0]['digest'] == image['toDigest']
            assert '@' not in results[0]['name'] or results[0]['name'].endswith('@' + image['toDigest'])
    else:
        native(provider, steps)
        if topology_recordings or topology_retry:
            assert config['checksStepIds'] == [s['id'] for s in checks['steps']]
            control.validate_topology_recordings_checks(checks, source_revision)
        else:
            assert config['checksStepIds'] == (steps if storage_custody else control.operator_check_steps(gateway, web, alerts, topology, iam, checks))
            native(checks, config['checksStepIds'], product_checks=not (gateway or web or alerts or topology or iam), focused_web=web, focused_alerts=alerts, focused_topology=topology, priority=control.priority_checks_selected(checks), expected_revision=control.TOPOLOGY_CHECK_SOURCE if topology else None)
        if iam or gateway and control.priority_checks_selected(checks):
            control.validate_priority_checks(checks, 'gateway-iam')
        elif topology:
            if not topology_recordings and not topology_retry:
                control.validate_topology_checks(checks)
        elif alerts:
            control.validate_alerts_checks(checks)
        elif web:
            control.validate_web_checks(checks)
        elif not gateway:
            control.validate_operator_checks(checks)
        assert config['checksStepIds'] and len(set(config['checksStepIds'])) == len(config['checksStepIds'])
        results = provider['results']['images']
        assert sorted(i['name'].split('@')[0].split(':')[0] for i in results) == sorted('asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + s for s in services)
        for service, image in runtime['images'].items():
            assert set(image) == set('fromDigest toDigest imageSourceRevision qualifiedBuildId qualifiedBuildSha256 qualifiedStepIds qualifiedImageServices'.split())
            assert all(re.fullmatch('sha256:[a-f0-9]{64}', image[k]) for k in ['fromDigest', 'toDigest']) and image['fromDigest'] != image['toDigest']
            assert image['imageSourceRevision'] == source_revision and image['qualifiedBuildId'] == provider['id'] and image['qualifiedBuildSha256'] == sha(provider_raw)
            assert image['qualifiedStepIds'] == steps and sorted(image['qualifiedImageServices']) == sorted(services)
            match = [i for i in results if i['name'].split('@')[0].split(':')[0].endswith('/' + service)]
            assert len(match) == 1 and match[0]['digest'] == image['toDigest']
            if '@' in match[0]['name']:
                assert match[0]['name'].endswith('@' + image['toDigest'])
    issued, start, complete = [stamp(config[k]) for k in ['issuedAt', 'startNotAfter', 'completeNotAfter']]
    analytics_web = web and control.analytics_web_images(runtime['images'])
    assert not analytics_web or complete <= control.ANALYTICS_WEB_COMPLETE_NOT_AFTER
    assert issued < start < complete and start - issued <= datetime.timedelta(minutes=29) and complete - issued <= datetime.timedelta(minutes=120 if workspace_mode else 90 if owner_summary or bundle or jpeg or gateway or web or alerts or topology or iam else 180) and complete - issued >= datetime.timedelta(minutes=100 if workspace_mode and workspace['phase'] == 'owners' else 12 if analytics_web else 65 if owner_summary or bundle or jpeg or gateway or web or alerts or topology or iam else 160)
    assert runtime['lease']['owner'] == 'Root' and runtime['lease']['exclusive'] is True and stamp(runtime['lease']['issuedAt']) == issued and stamp(runtime['lease']['expiresAt']) == stamp(runtime['expiresAt']) == complete
    assert runtime['providerEffectsAuthorized'] is False and runtime['sendAuthorized'] is False
    assert baseline['kind'] == 'actual-private-helm-baseline-read-v1' and baseline['revision'] == revision
    required_baseline = {'values.before.json', 'manifest.before.yaml', 'hooks.before.yaml', 'release-metadata.before.json', 'chart.before.tar'}
    assert required_baseline <= set(baseline['files'])
    baseline_files = {}
    for name, expected_sha in baseline_file_hashes.items():
        assert not Path(name).is_absolute() and '\\' not in name and ':' not in name and '..' not in name.split('/')
        raw = (baseline_directory / name).read_bytes()
        assert sha(raw) == expected_sha
        baseline_files['baseline' + str(revision) + '/' + name] = raw
    for service in services:
        assert values['images'][service]['digest'] == runtime['images'][service]['fromDigest']
    assert runtime['baseline'] == {k + 'Sha256': baseline_file_hashes[name] for k, name in [('values', 'values.before.json'), ('manifest', 'manifest.before.yaml'), ('hooks', 'hooks.before.yaml')]} | {'chartSha256': baseline['chartSha256']}
    assert runtime['slots'] == slots
    if jpeg:
        assert sorted(slots, key=lambda row: json.dumps(row, sort_keys=True)) == sorted(control.JPEG_PREVIEW_SLOTS, key=lambda row: json.dumps(row, sort_keys=True)) and len(uid_rows) == 35 and runtime['repair']['enabled'] is True and 'Deployment/cloud-processor' not in dict(uid_rows)
    if owner_summary:
        assert sorted(slots, key=lambda row: json.dumps(row, sort_keys=True)) == sorted(control.workspace_slots(workspace) if workspace_mode else control.HELD_FIVE_SLOTS if held_five else control.ARCHIVE_OWNER_SLOTS if archive_owner else control.REPORT_OWNER_SUMMARY_SLOTS, key=lambda row: json.dumps(row, sort_keys=True)) and len(uid_rows) == 36
    if bundle:
        assert sorted(slots, key=lambda row: json.dumps(row, sort_keys=True)) == sorted(control.SETUP_BUNDLE_SLOTS, key=lambda row: json.dumps(row, sort_keys=True)) and len(uid_rows) == 35
    if gateway:
        assert len(slots) == 6 and sum(s['part'] == 'manifest' and s['kind'] == 'Deployment' for s in slots) == 2 and sum(s['part'] == 'hooks' and s['kind'] == 'Job' for s in slots) == 4
    if web:
        assert slots == [{'part': 'manifest', 'kind': 'Deployment', 'name': 'web', 'container': 'web', 'service': 'web'}]
    if iam:
        assert slots == [
            {'part': 'manifest', 'kind': 'Deployment', 'name': 'iam-service', 'container': 'iam-service', 'service': 'iam-service'},
            {'part': 'hooks', 'kind': 'Job', 'name': 'tenant-client-reconcile', 'container': 'reconcile', 'service': 'iam-service'},
        ]
    if topology:
        assert slots == [{'part': 'manifest', 'kind': 'Deployment', 'name': 'topology-service', 'container': 'topology-service', 'service': 'topology-service'}]
    if alerts:
        assert slots == [{'part': 'manifest', 'kind': 'Deployment', 'name': 'alerts-service', 'container': 'alerts-service', 'service': 'alerts-service'}]
    assert len(dict(uid_rows)) == len(uid_rows) and runtime['controllerUids'] == dict(uid_rows) and uid_rows
    baseline_files.update({'baseline' + str(revision) + '/baseline-read.actual.json': (baseline_directory / 'baseline-read.actual.json').read_bytes(), 'baseline' + str(revision) + '/image-slots.actual.json': slots_raw, 'baseline' + str(revision) + '/runtime.before.private.json': snapshot_raw})
    if workspace_mode:
        guard = reuse('guard-operator-label-image-only.py').decode()
        assert "os.environ['REPORTS_OWNER_SUMMARY_IMAGE_ONLY']='1'" in guard
        guard = guard.replace('reports-owner-summary', 'alerts-workspace').replace('REPORTS_OWNER_SUMMARY', 'ALERTS_WORKSPACE')
    elif held_five:
        guard = reuse('guard-operator-label-image-only.py').decode()
        assert "os.environ['REPORTS_OWNER_SUMMARY_IMAGE_ONLY']='1'" in guard
        guard = guard.replace('reports-owner-summary', 'held-five').replace('REPORTS_OWNER_SUMMARY', 'HELD_FIVE')
    else:
        guard = reuse('guard-reports-image-only.py').decode()
        for old, new in [('reports-image-control-private', 'operator-label-image-control-private'), ('qualified-reports-image-control-outcome-v1', 'qualified-operator-label-image-control-outcome-v1'), ('FINITE_REPORTS_RUNTIME_EFFECT', 'FINITE_OPERATOR_LABEL_IMAGE_EFFECT'), ('/reports-acceptance-20261020/private/reports-image-control/', '/operator-label-fixes-20261020/private/operator-label-image-control/')]:
            assert old in guard
            guard = guard.replace(old, new)
        needle = " stage='FINITE_OPERATOR_LABEL_IMAGE_EFFECT';"
        assert needle in guard
        guard = guard.replace(needle, " os.environ['OPERATOR_LABEL_IMAGE_ONLY']='1'\n" + needle)
        if gateway:
            guard = guard.replace("os.environ['OPERATOR_LABEL_IMAGE_ONLY']='1'", "os.environ['GATEWAY_IMAGE_ONLY']='1'").replace('operator-label-image-control-private', 'gateway-image-control-private').replace('qualified-operator-label-image-control-outcome-v1', 'qualified-gateway-image-control-outcome-v1')
        if web:
            guard = guard.replace("os.environ['OPERATOR_LABEL_IMAGE_ONLY']='1'", "os.environ['WEB_IMAGE_ONLY']='1'").replace('operator-label-image-control-private', 'web-image-control-private').replace('qualified-operator-label-image-control-outcome-v1', 'qualified-web-image-control-outcome-v1')
        if alerts:
            guard = guard.replace("os.environ['OPERATOR_LABEL_IMAGE_ONLY']='1'", "os.environ['ALERTS_IMAGE_ONLY']='1'").replace('operator-label-image-control-private', 'alerts-image-control-private').replace('qualified-operator-label-image-control-outcome-v1', 'qualified-alerts-image-control-outcome-v1').replace('FINITE_OPERATOR_LABEL_IMAGE_EFFECT', 'FINITE_ALERTS_IMAGE_EFFECT').replace('/private/operator-label-image-control/', '/private/alerts-image-control/')
        if topology:
            guard = guard.replace("os.environ['OPERATOR_LABEL_IMAGE_ONLY']='1'", "os.environ['TOPOLOGY_IMAGE_ONLY']='1'").replace('operator-label-image-control-private', 'topology-image-control-private').replace('qualified-operator-label-image-control-outcome-v1', 'qualified-topology-image-control-outcome-v1').replace('FINITE_OPERATOR_LABEL_IMAGE_EFFECT', 'FINITE_TOPOLOGY_IMAGE_EFFECT').replace('/private/operator-label-image-control/', '/private/topology-image-control/')
        if iam:
            guard = guard.replace("os.environ['OPERATOR_LABEL_IMAGE_ONLY']='1'", "os.environ['IAM_IMAGE_ONLY']='1'").replace('operator-label-image-control-private', 'iam-image-control-private').replace('qualified-operator-label-image-control-outcome-v1', 'qualified-iam-image-control-outcome-v1').replace('FINITE_OPERATOR_LABEL_IMAGE_EFFECT', 'FINITE_IAM_IMAGE_EFFECT').replace('/private/operator-label-image-control/', '/private/iam-image-control/')
        if bundle:
            guard = guard.replace("os.environ['OPERATOR_LABEL_IMAGE_ONLY']='1'", "os.environ['SETUP_BUNDLE_IMAGE_ONLY']='1'").replace('operator-label-image-control-private', 'setup-bundle-image-control-private').replace('qualified-operator-label-image-control-outcome-v1', 'qualified-setup-bundle-image-control-outcome-v1').replace('FINITE_OPERATOR_LABEL_IMAGE_EFFECT', 'FINITE_SETUP_BUNDLE_IMAGE_EFFECT').replace('/private/operator-label-image-control/', '/private/setup-bundle-image-control/')
        if jpeg:
            guard = guard.replace("os.environ['OPERATOR_LABEL_IMAGE_ONLY']='1'", "os.environ['JPEG_PREVIEW_REPAIR']='1'").replace('operator-label-image-control-private', 'jpeg-preview-repair-control-private').replace('qualified-operator-label-image-control-outcome-v1', 'qualified-jpeg-preview-repair-control-outcome-v1').replace('FINITE_OPERATOR_LABEL_IMAGE_EFFECT', 'FINITE_JPEG_PREVIEW_REPAIR_EFFECT')
        if owner_summary:
            guard = guard.replace("os.environ['OPERATOR_LABEL_IMAGE_ONLY']='1'", "os.environ['REPORTS_OWNER_SUMMARY_IMAGE_ONLY']='1'").replace('operator-label-image-control-private', 'reports-owner-summary-image-control-private').replace('qualified-operator-label-image-control-outcome-v1', 'qualified-reports-owner-summary-image-control-outcome-v1').replace('FINITE_OPERATOR_LABEL_IMAGE_EFFECT', 'FINITE_REPORTS_OWNER_SUMMARY_IMAGE_EFFECT').replace('/private/operator-label-image-control/', '/private/reports-owner-summary-image-control/')
    guard = guard.encode()
    files = {**helpers, **baseline_files, 'operator-label-image-update.REQUIRED.json': encoded(runtime), 'operator-checks.original.json': checks_raw, 'guard-operator-label-image-only.py': guard, 'verify-source.py': reuse('verify-source.py'), 'source/tools/deploy/cloud-runtime/install-toolchain.sh': reuse('source/tools/deploy/cloud-runtime/install-toolchain.sh')}
    if workspace_mode:
        feature_values = subprocess.check_output(['git', '-C', str(repo), 'show', control.WORKSPACE_SOURCE + ':deploy/helm/veyviz-hub/values.yaml']).decode().replace('\r\n', '\n')
        start = feature_values.index('    - name: alerts-workspace\n')
        migrations = feature_values[start:feature_values.index('    - name: reports\n', start)].encode()
        assert sha(migrations) == control.WORKSPACE_MIGRATIONS_SHA
        files['workspace-migrations.authorities.yaml'] = migrations
        if workspace['phase'] == 'driver':
            raw = Path(config['ownerProofPath']).read_bytes()
            assert sha(raw) == workspace['ownerProofSha256']
            files['workspace-owner-proof.original.json'] = raw
            owner_proof = json.loads(raw)
            assert set(config['ownerBuildInputs']) == set(control.WORKSPACE_OWNERS)
            control.workspace_verify_executor_inputs(repo, head, control.WORKSPACE_OWNERS)
            for service, binding in config['ownerBuildInputs'].items():
                assert set(binding) == {'path', 'sha256'}
                original = Path(binding['path']).read_bytes()
                assert sha(original) == binding['sha256'] == owner_proof['images'][service]['qualifiedBuildSha256']
                image = owner_proof['images'][service]
                assert image['imageSourceRevision'] == control.workspace_image_source(service)
                owner_native = json.loads(original)
                native(owner_native, ['verify-release-provenance', 'buildx', service], expected_revision=control.workspace_image_source(service))
                result = owner_native['results']['images']
                assert len(result) == 1 and result[0]['name'].split('@')[0].split(':')[0] == 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service and result[0]['digest'] == image['toDigest']
                files['workspace-owner-build.' + service + '.original.json'] = original
    # The complete legacy gate tests consume this existing, hash-bound private fixture closure.
    policy_names = [name for name in prior_members if name == 'prospective-gate-policy.actual.json' or name.startswith(('prospective-policy-evidence/', 'prospective-source/'))]
    assert len(policy_names) == 23
    for name in policy_names:
        files[name] = reuse(name)
    for service in services:
        files['qualified-build.' + service + '.original.json'] = provider_raws[service] if owner_summary or bundle or jpeg else provider_raw
        if owner_summary or bundle:
            files['operator-checks.' + service + '.original.json'] = check_raws[service]
    for name in ['read-runtime.py', 'owner-read.cjs']:
        files['reports-image-update-runtime/' + name] = reuse('reports-image-update-runtime/' + name)
    files['reports-image-update-runtime/drawing-capability.cjs'] = helpers['tools/deploy/operator-label-image-update/drawing-capability.cjs']
    for name in ['reports-image-update.cjs', 'reports-image-update.test.cjs']:
        files['reports-image-update-runtime/' + name] = helpers['tools/deploy/' + name]
    if storage_custody:
        files['reports-image-update-runtime/reports-image-update.cjs'] = staff_gateway_runtime_module(helpers['tools/deploy/reports-image-update.cjs'], storage_custody, provider)
        assert sha(files['reports-image-update-runtime/reports-image-update.cjs']) == '8398d3761e04abd4a09a0f6ce73ee4ece9144807f1ad78b485317a97ffeadd1d', 'Qualified staff Gateway runtime helper bytes changed.'
    members = [{'path': name, 'sha256': sha(raw), 'bytes': len(raw)} for name, raw in sorted(files.items())]
    capsule_raw = encoded({'kind': 'qualified-operator-label-image-only-capsule-members-v1', 'executorRevision': head, 'files': members})
    files['capsule-manifest.json'] = capsule_raw
    stream = io.BytesIO()
    with gzip.GzipFile(fileobj=stream, filename='', mode='wb', mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode='w', format=tarfile.USTAR_FORMAT) as archive:
            for name, raw in sorted(files.items()):
                info = tarfile.TarInfo(name)
                info.size, info.mode, info.mtime = len(raw), 0o600, 0
                archive.addfile(info, io.BytesIO(raw))
    archive_raw = stream.getvalue()
    archive_sha = sha(archive_raw)
    immutable(output / 'source.tar.gz', archive_raw)
    for name, raw in files.items():
        immutable(output / 'source' / name, raw)
    source_generation, request_generation = config.get('sourceGeneration', 'ROOT_REQUIRED'), config.get('requestGeneration', 'ROOT_REQUIRED')
    for generation in [source_generation, request_generation]:
        assert generation == 'ROOT_REQUIRED' or re.fullmatch('[0-9]+', generation)
    source = {'storageSource': {'bucket': 'veyviz-staging_cloudbuild', 'object': 'source/' + ('alerts-workspace-' + workspace['phase'] + '-' if workspace_mode else 'held-five-image-only-' if held_five else 'reports-owner-summary-image-only-' if owner_summary else 'jpeg-preview-repair-' if jpeg else 'setup-bundle-image-only-' if bundle else 'iam-image-only-' if iam else 'gateway-image-only-' if gateway else 'web-image-only-' if web else 'alerts-image-only-' if alerts else 'topology-image-only-' if topology else 'operator-label-image-only-') + archive_sha + '.tar.gz', 'generation': source_generation}}
    request = json.loads(prior_request_raw)
    request.update(source=source, timeout=control.workspace_cloud_timeout(workspace) if workspace_mode else '1080s' if analytics_web else '4800s' if owner_summary or bundle or jpeg or gateway or web or alerts or topology or iam else '9000s', tags=['alerts-workspace-' + workspace['phase'] if workspace_mode else 'held-five-image-only' if held_five else 'reports-owner-summary-image-only' if owner_summary else 'jpeg-preview-repair' if jpeg else 'setup-bundle-image-only' if bundle else 'iam-image-only' if iam else 'gateway-image-only' if gateway else 'web-image-only' if web else 'alerts-image-only' if alerts else 'topology-image-only' if topology else 'operator-label-image-only'])
    if analytics_web:
        assert not request.setdefault('options', {}).get('pool'), 'Default runtime worker pool required'
        request['options'].pop('machineType', None)
    request['steps'][0]['id'] = 'verify-operator-label-image-source'
    request['steps'][0]['args'] = ['/workspace/verify-source.py', sha(capsule_raw), archive_sha]
    setup = request['steps'][2]
    setup['env'] = [e for e in setup['env'] if not e.startswith('EXPECTED_CAPSULE_MANIFEST_SHA256=')]
    environment = setup['env'] + ['EXPECTED_CAPSULE_MANIFEST_SHA256=' + sha(capsule_raw)]
    request['steps'][3].update(id='guard-and-update-operator-label-images-only', args=['/workspace/guard-operator-label-image-only.py'], env=environment)
    assert request['steps'][3]['entrypoint'] == 'python3' and not request['steps'][3].get('allowFailure') and not request['steps'][3].get('allowExitCodes')
    assert all(isinstance(arg, str) and len(arg) < 10000 and len(arg.encode('utf-8')) < 10000 for step in request['steps'] for arg in step.get('args', []))
    request_raw = encoded(request)
    request_sha = sha(request_raw)
    suffix = '.ROOT_REQUIRED.json' if source_generation == 'ROOT_REQUIRED' else '.actual.json'
    immutable(output / ('cloud-request' + suffix), request_raw)
    update = {'baselineRevision': revision, 'images': runtime['images']}
    if workspace_mode:
        update['workspace'] = workspace.copy()
    if jpeg:
        update['repair'] = copy.deepcopy(runtime['repair'])
    if archive_owner:
        update['archiveOwnerClosure'] = True
    if held_five:
        update['networkPolicy'] = copy.deepcopy(runtime['networkPolicy'])
    if topology_recordings:
        update['recordingsRepair'] = copy.deepcopy(runtime['recordingsRepair'])
    source_manifest = {'kind': 'qualified-alerts-workspace-live-source-v1' if workspace_mode else 'qualified-held-five-image-only-live-source-v1' if held_five else 'qualified-reports-owner-summary-image-only-live-source-v1' if owner_summary else 'qualified-jpeg-preview-repair-live-source-v1' if jpeg else 'qualified-setup-bundle-image-only-live-source-v1' if bundle else 'qualified-iam-image-only-live-source-v1' if iam else 'qualified-gateway-image-only-live-source-v1' if gateway else 'qualified-web-image-only-live-source-v1' if web else 'qualified-alerts-image-only-live-source-v1' if alerts else 'qualified-topology-image-only-live-source-v1' if topology else 'qualified-operator-label-image-only-live-source-v1', 'liveSource': source, 'liveSourceArchiveSha256': archive_sha, 'imageUpdate': copy.deepcopy(update), 'runtimeGuard': {'path': 'guard-operator-label-image-only.py', 'sha256': sha(guard)}, 'controlFiles': members + [{'path': 'capsule-manifest.json', 'sha256': sha(capsule_raw), 'bytes': len(capsule_raw)}], 'requestStepSha256': [sha(json.dumps(s, sort_keys=True, separators=(',', ':')).encode()) for s in request['steps']], 'mandatoryImageOnlyFullRenderGuard': True, 'providerEffectsAuthorized': False, 'sendAuthorized': False}
    manifest_raw = encoded(source_manifest)
    manifest_path = output / ('source-manifest' + suffix)
    immutable(manifest_path, manifest_raw)

    def binding(name):
        return {'path': str((output / 'source' / name).resolve()), 'sha256': sha(files[name])}

    update['images'] = {s: {**copy.deepcopy(i), 'providerNative': binding('qualified-build.' + s + '.original.json')} for s, i in runtime['images'].items()}
    update.update(checksStepIds=config['checksStepIds'], runtimeInput=binding('operator-label-image-update.REQUIRED.json'), runtimeGuard=binding('guard-operator-label-image-only.py'), sourceManifest={'path': str(manifest_path.resolve()), 'sha256': sha(manifest_raw)})
    if storage_custody:
        update['gatewayStorageCustody'] = storage_custody
    if owner_summary or bundle:
        update['checksNative'] = {service: binding('operator-checks.' + service + '.original.json') for service in services}
    request_uri = 'gs://veyviz-staging-release-evidence/release-evidence/operator-label-fixes-20261020/private/image-update-requests/' + request_sha + '.json'
    admission = {'kind': 'qualified-operator-label-image-only-cloud-submission-v1', 'effectType': 'operator-label-image-only', 'qualificationMethod': None, 'project': 'veyviz-staging', 'region': 'global', 'canonicalEntryPoint': WRAPPER, 'cloudRequest': {'uri': request_uri, 'generation': request_generation, 'sha256': request_sha}, 'executorSourceRevision': head, 'expectedOperatorAccount': config['operatorAccount'], 'rootReviewed': True, 'runtimeEffectsAuthorized': True, 'issuedAt': config['issuedAt'], 'startNotAfter': config['startNotAfter'], 'completeNotAfter': config['completeNotAfter'], 'qualification': {'buildId': checks['id'], 'proofPath': str((output / 'source/operator-checks.original.json').resolve()), 'proofSha256': sha(checks_raw)}, 'source': source, 'sourceArchiveSha256': archive_sha, 'buildServiceAccount': request['serviceAccount'], 'wrapperSha256': sha(helpers[WRAPPER]), 'dispatcherSha256': sha(helpers[DISPATCHER]), 'controlSha256': sha(helpers[CONTROL]), 'soleHelmEffectOwner': True, 'noParallelBootstrapOrManualWriter': True, 'noAutomaticRetry': True, 'providerEffectsAuthorized': False, 'phoneEffectsAuthorized': False, 'sendAuthorized': False, 'imageUpdate': update}
    if gateway:
        admission.update(kind=control.GATEWAY_IMAGE_KIND, effectType=control.GATEWAY_IMAGE_EFFECT)
    if web:
        admission.update(kind=control.WEB_IMAGE_KIND, effectType=control.WEB_IMAGE_EFFECT)
    if alerts:
        admission.update(kind=control.ALERTS_IMAGE_KIND, effectType=control.ALERTS_IMAGE_EFFECT)
    if topology:
        admission.update(kind=control.TOPOLOGY_IMAGE_KIND, effectType=control.TOPOLOGY_IMAGE_EFFECT)
    if iam:
        admission.update(kind=control.IAM_IMAGE_KIND, effectType=control.IAM_IMAGE_EFFECT)
    if jpeg:
        admission.update(kind=control.JPEG_PREVIEW_KIND, effectType=control.JPEG_PREVIEW_EFFECT)
    if bundle:
        admission.update(kind=control.SETUP_BUNDLE_KIND, effectType=control.SETUP_BUNDLE_EFFECT)
    if owner_summary:
        admission.update(kind=control.REPORT_OWNER_SUMMARY_KIND, effectType=control.REPORT_OWNER_SUMMARY_EFFECT)
    if workspace_mode:
        admission.update(kind=control.WORKSPACE_KIND, effectType=control.WORKSPACE_EFFECT)
    if held_five:
        admission.update(kind=control.HELD_FIVE_KIND, effectType=control.HELD_FIVE_EFFECT)
    ready = source_generation != 'ROOT_REQUIRED' and request_generation != 'ROOT_REQUIRED'
    phase = '.actual.json' if ready else ('.source-generation-ROOT_REQUIRED.json' if source_generation == 'ROOT_REQUIRED' else '.request-generation-ROOT_REQUIRED.json')
    immutable(output / ('admission' + phase), encoded(admission))
    receipt = {'kind': 'operator-label-image-only-preparation-v1', 'executorRevision': head, 'sourceArchiveSha256': archive_sha, 'sourceManifestSha256': sha(manifest_raw), 'cloudRequestSha256': request_sha, 'source': source, 'requestUri': request_uri, 'rootReviewedMetadataBindingComplete': ready, 'cloudCalls': 0, 'runtimeEffects': 0, 'testsRunLocally': False, 'imageBuilds': 0, 'cloudBudgetSeconds': 9000, 'effectReserveMinutes': 130, 'ownerEffectReserveMinutes': 100, 'consumerEffectReserveMinutes': 65, 'topologyRevision': revision + 1, 'ownerRevision': revision + 2, 'consumerRevision': revision + 3, 'phaseHelmTimeoutMinutes': {'topology': 30, 'owners': 30, 'consumers': 30}}
    if owner_summary or bundle or jpeg or gateway or web or alerts or topology or iam:
        for key in ['topologyRevision', 'ownerEffectReserveMinutes', 'consumerEffectReserveMinutes', 'ownerRevision', 'consumerRevision']:
            receipt.pop(key)
        receipt.update(kind='held-five-image-only-preparation-v1' if held_five else 'reports-owner-summary-image-only-preparation-v1' if owner_summary else 'jpeg-preview-repair-preparation-v1' if jpeg else 'setup-bundle-image-only-preparation-v1' if bundle else 'iam-image-only-preparation-v1' if iam else 'gateway-image-only-preparation-v1' if gateway else 'alerts-image-only-preparation-v1' if alerts else 'topology-image-only-preparation-v1' if topology else 'web-image-only-preparation-v1', cloudBudgetSeconds=1080 if analytics_web else 4800, effectReserveMinutes=12 if analytics_web else 65, targetRevision=revision + 1, phaseHelmTimeoutMinutes={'held-five' if held_five else 'reports-owner-summary' if owner_summary else 'jpeg' if jpeg else 'bundle' if bundle else 'iam' if iam else 'gateway' if gateway else 'alerts' if alerts else 'topology' if topology else 'web': 5 if analytics_web else 30})
    if workspace_mode:
        receipt.update(kind='alerts-workspace-' + workspace['phase'] + '-preparation-v1', cloudBudgetSeconds=int(control.workspace_cloud_timeout(workspace)[:-1]), effectReserveMinutes=100 if workspace['phase'] == 'owners' else 65, phaseHelmTimeoutMinutes={'indexes': 30, 'owners': 30} if workspace['phase'] == 'owners' else {'driver': 30})
    immutable(output / ('preparation' + phase), encoded(receipt))
    print(json.dumps(receipt))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument('--input', required=True)
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    main(read(args.input), Path(args.output).resolve())
