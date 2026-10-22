"""Metadata assembly only; Root submits immutable bytes through the staging wrapper."""
import argparse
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


def main(config, output):
    peer = config.get('peerPolicy', False)
    bundle = config.get('bundleOnly', False)
    iam = config.get('iamOnly', False)
    gateway = config.get('gatewayOnly', False)
    web = config.get('webOnly', False)
    alerts = config.get('alertsOnly', False)
    topology = config.get('topologyOnly', False)
    assert all(type(mode) is bool for mode in [peer, bundle, gateway, web, alerts, topology, iam]) and sum([peer, bundle, gateway, web, alerts, topology, iam]) <= 1
    if peer or bundle or alerts or topology or iam:
        assert all(config.get(key, False) is False for key in ['providerEffectsAuthorized', 'phoneEffectsAuthorized', 'sendAuthorized'])
    if bundle:
        assert type(config.get('imageInputs')) is dict and set(config['imageInputs']) == {'topology-service', 'api-gateway', 'web'}
        assert 'providerPath' not in config and 'checksPath' not in config
        assert all(type(inputs) is dict and set(inputs) == {'providerPath', 'providerSha256', 'checksPath', 'checksSha256'} for inputs in config['imageInputs'].values())
    services = ['web', 'api-gateway', 'analytics-service', 'signaling', 'mqtt-bridge', 'runtime-config-controller'] if peer else ['topology-service', 'api-gateway', 'web'] if bundle else ['iam-service'] if iam else ['api-gateway'] if gateway else ['web'] if web else ['alerts-service'] if alerts else ['topology-service'] if topology else SERVICES
    steps = ['verify-release-provenance', 'buildx', *services] if peer else ['verify-release-provenance', 'buildx', 'iam-service'] if iam else ['verify-release-provenance', 'buildx', 'api-gateway'] if gateway else ['verify-release-provenance', 'buildx', 'web'] if web else ['verify-release-provenance', 'buildx', 'alerts-service'] if alerts else ['verify-release-provenance', 'buildx', 'topology-service'] if topology else STEPS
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
    assert sha(prior_manifest_raw) == PRIOR_MANIFEST_SHA and sha(prior_request_raw) == PRIOR_REQUEST_SHA
    prior_members = {m['path']: m for m in json.loads(prior_manifest_raw)['files']}

    def reuse(name):
        raw = (previous / 'source' / name).read_bytes()
        assert sha(raw) == prior_members[name]['sha256'] and len(raw) == prior_members[name]['bytes']
        return raw

    provider_raws, check_raws = {}, {}
    if bundle:
        assert type(config.get('imageInputs')) is dict and set(config['imageInputs']) == set(services)
        assert 'providerPath' not in config and 'checksPath' not in config
        for service, inputs in config['imageInputs'].items():
            assert type(inputs) is dict and set(inputs) == {'providerPath', 'providerSha256', 'checksPath', 'checksSha256'}
            provider_raws[service] = Path(inputs['providerPath']).read_bytes()
            check_raws[service] = Path(inputs['checksPath']).read_bytes()
            assert sha(provider_raws[service]) == inputs['providerSha256'] and sha(check_raws[service]) == inputs['checksSha256']
        provider_raw, checks_raw = provider_raws['topology-service'], check_raws['topology-service']
    else:
        provider_raw = Path(config['providerPath']).read_bytes()
        checks_raw = Path(config['checksPath']).read_bytes()
    provider, checks = json.loads(provider_raw), json.loads(checks_raw)
    baseline_directory = Path(config['baselineDirectory'])
    baseline = read(baseline_directory / 'baseline-read.actual.json')
    assert set(baseline) == {'kind', 'revision', 'files', 'chartSha256'}
    assert type(baseline['files']) is dict and all(type(v) is dict and set(v) == {'sha256'} and re.fullmatch('[a-f0-9]{64}', v['sha256']) for v in baseline['files'].values())
    baseline_file_hashes = {name: value['sha256'] for name, value in baseline['files'].items()}
    values = read(baseline_directory / 'values.before.json')
    slots_path = Path(config.get('slotInventoryPath', str(baseline_directory / 'image-slots.actual.json')))
    snapshot_path = Path(config.get('runtimeSnapshotPath', str(baseline_directory / 'runtime.before.private.json')))
    slots_raw, snapshot_raw = slots_path.read_bytes(), snapshot_path.read_bytes()
    slots = [s for s in json.loads(slots_raw) if s['service'] in services] if peer or bundle else [s for s in json.loads(slots_raw) if s['service'] == services[0]] if gateway or web or alerts or topology or iam else json.loads(slots_raw)
    uid_rows = [(o['kind'] + '/' + o['metadata']['name'], o['metadata']['uid']) for o in json.loads(snapshot_raw)['items'] if o['kind'] in ['Deployment', 'StatefulSet', 'DaemonSet']]
    if config.get('runtimeInputPath'):
        runtime = read(config['runtimeInputPath'])
    else:
        native_images = provider['results']['images']
        runtime_images = {}
        for service in services:
            service_raw = provider_raws[service] if bundle else provider_raw
            service_provider = json.loads(service_raw) if bundle else provider
            native_images = service_provider['results']['images']
            matches = [i for i in native_images if i['name'].split('@')[0].split(':')[0] == 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service]
            assert len(matches) == 1
            runtime_images[service] = {'fromDigest': values['images'][service]['digest'], 'toDigest': matches[0]['digest'], 'imageSourceRevision': service_provider['source']['connectedRepository']['revision'], 'qualifiedBuildId': service_provider['id'], 'qualifiedBuildSha256': sha(service_raw), 'qualifiedStepIds': ['verify-release-provenance', 'buildx', service] if bundle else steps.copy(), 'qualifiedImageServices': [service] if bundle else services.copy()}
        baseline_hashes = {k + 'Sha256': baseline_file_hashes[name] for k, name in [('values', 'values.before.json'), ('manifest', 'manifest.before.yaml'), ('hooks', 'hooks.before.yaml')]} | {'chartSha256': baseline['chartSha256']}
        runtime = {'kind': 'peer-policy-update-v1' if peer else 'setup-bundle-image-update-v1' if bundle else 'iam-image-update-v1' if iam else 'gateway-image-update-v1' if gateway else 'web-image-update-v1' if web else 'alerts-image-update-v1' if alerts else 'topology-image-update-v1' if topology else 'operator-label-image-update-v1', 'baselineRevision': config['baselineRevision'], 'images': runtime_images, 'slots': slots, 'controllerUids': dict(uid_rows), 'baseline': baseline_hashes, 'lease': {'owner': 'Root', 'leaseId': config.get('leaseId', 'operator-label-root-' + provider['id']), 'exclusive': True, 'issuedAt': config['issuedAt'], 'expiresAt': config['completeNotAfter']}, 'expiresAt': config['completeNotAfter'], 'providerEffectsAuthorized': False, 'sendAuthorized': False}
    assert runtime['kind'] == ('peer-policy-update-v1' if peer else 'setup-bundle-image-update-v1' if bundle else 'iam-image-update-v1' if iam else 'gateway-image-update-v1' if gateway else 'web-image-update-v1' if web else 'alerts-image-update-v1' if alerts else 'topology-image-update-v1' if topology else 'operator-label-image-update-v1') and set(runtime['images']) == set(services)
    if peer:
        control.validate_peer_policy_descriptor(config['policyUpdate'])
        runtime['policyUpdate'] = config['policyUpdate']
    revision = runtime['baselineRevision']
    assert type(revision) is int and revision == config['baselineRevision'] and revision > 0
    source_revision = runtime['images'][services[0]]['imageSourceRevision']

    def native(native, step_ids, product_checks=False, focused_web=False, focused_alerts=False, focused_topology=False, priority=False, expected_revision=None):
        expected_revision = expected_revision or source_revision
        assert re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', native['id'])
        assert native['projectId'] == 'veyviz-staging' and native['status'] == 'SUCCESS'
        assert native['source']['connectedRepository']['repository'] == REPOSITORY and native['source']['connectedRepository']['revision'] == expected_revision
        substitutions = native.get('substitutions') or {}
        assert substitutions.get('_SOURCE_REVISION') == expected_revision or (focused_web and '_SOURCE_REVISION' not in substitutions)
        assert not any(k in native for k in ['synthetic', 'syntheticMerged', 'merged', 'mergedFrom', 'mergedFromBuilds', 'reconstructed', 'reconstructedReceipt'])
        assert [s['id'] for s in native['steps']] == step_ids
        assert all(s.get('status') == 'SUCCESS' and (s.get('allowFailure', False) is False or ((priority and s.get('id') == native['steps'][0]['id'] or product_checks and s.get('id') in control.OPERATOR_PRODUCT_CHECKS or focused_web and s.get('id') == 'focused-web-checks' or focused_alerts and s.get('id') == 'focused-alerts-checks' or focused_topology and s.get('id') == 'focused-topology-checks') and s.get('allowFailure') is True)) and not s.get('allowExitCodes') and ('exitCode' not in s or s['exitCode'] == 0) for s in native['steps'])

    if peer:
        assert config['checksStepIds'] == control.PEER_CHECK_STEPS
        control.validate_peer_recipe(provider, repo, 'images')
        control.validate_peer_recipe(checks, repo, 'checks')
        assert set(runtime['images']) == set(control.PEER_POLICY_SERVICES)
        assert all(i['qualifiedStepIds'] == control.PEER_POLICY_STEPS and i['qualifiedImageServices'] == control.PEER_POLICY_SERVICES for i in runtime['images'].values())
        results = provider['results']['images']
        assert len(results) == 6 and sorted(i['name'].split('@')[0].split(':')[0] for i in results) == sorted('asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + s for s in services)
        for service, image in runtime['images'].items():
            assert image['imageSourceRevision'] == source_revision and image['qualifiedBuildId'] == provider['id'] and image['qualifiedBuildSha256'] == sha(provider_raw)
            assert re.fullmatch('sha256:[a-f0-9]{64}', image['fromDigest']) and image['fromDigest'] != image['toDigest']
            assert len([i for i in results if i['name'].split('@')[0].split(':')[0].endswith('/' + service) and i['digest'] == image['toDigest']]) == 1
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
        assert config['checksStepIds'] == control.operator_check_steps(gateway, web, alerts, topology, iam, checks)
        native(checks, config['checksStepIds'], product_checks=not (gateway or web or alerts or topology or iam), focused_web=web, focused_alerts=alerts, focused_topology=topology, priority=control.priority_checks_selected(checks))
        if iam or gateway and control.priority_checks_selected(checks):
            control.validate_priority_checks(checks, 'gateway-iam')
        elif topology:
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
    assert issued < start < complete and start - issued <= datetime.timedelta(minutes=29) and complete - issued <= datetime.timedelta(minutes=90 if peer or bundle or gateway or web or alerts or topology or iam else 180) and complete - issued >= datetime.timedelta(minutes=65 if peer or bundle or gateway or web or alerts or topology or iam else 160)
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
    if peer:
        assert sorted(slots, key=lambda row: json.dumps(row, sort_keys=True)) == sorted(control.PEER_POLICY_SLOTS, key=lambda row: json.dumps(row, sort_keys=True)) and len(uid_rows) == 35
        for key, setting in runtime['policyUpdate']['settings'].items():
            assert values['runtime'].get(key) == setting['before']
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
    if peer:
        guard = guard.replace("os.environ['OPERATOR_LABEL_IMAGE_ONLY']='1'", "os.environ['PEER_POLICY_UPDATE']='1'").replace('operator-label-image-control-private', 'peer-policy-control-private').replace('qualified-operator-label-image-control-outcome-v1', 'qualified-peer-policy-control-outcome-v1').replace('FINITE_OPERATOR_LABEL_IMAGE_EFFECT', 'FINITE_PEER_POLICY_EFFECT').replace('/private/operator-label-image-control/', '/private/peer-policy-control/')
    guard = guard.encode()
    files = {**helpers, **baseline_files, 'operator-label-image-update.REQUIRED.json': encoded(runtime), 'operator-checks.original.json': checks_raw, 'guard-operator-label-image-only.py': guard, 'verify-source.py': reuse('verify-source.py'), 'source/tools/deploy/cloud-runtime/install-toolchain.sh': reuse('source/tools/deploy/cloud-runtime/install-toolchain.sh')}
    if peer:
        for name, relative in control.PEER_RECIPE_PATHS.items():
            files['peer-policy-recipes/' + Path(relative).name] = (repo / relative).read_bytes()
            files[relative] = (repo / relative).read_bytes()
        chart_directory = Path(config['candidateChartDirectory'])
        with tarfile.open(baseline_directory / 'chart.before.tar') as chart_archive:
            for member in runtime['policyUpdate']['chartMembers']:
                originals = [m for m in chart_archive.getmembers() if m.isfile() and (m.name == member['path'] or m.name.endswith('/' + member['path']))]
                assert len(originals) == 1
                original = chart_archive.extractfile(originals[0]).read()
                candidate = (chart_directory / member['path']).read_bytes()
                assert sha(original) == member['beforeSha256'] and sha(candidate) == member['afterSha256']
                map_line = '  LIVE_VIEWER_DELIVERY_POLICY: {{ .Values.runtime.viewerDeliveryPolicy | default "" | quote }}\n'
                env_line = '            - name: LIVE_VIEWER_DELIVERY_POLICY\n              value: {{ .Values.runtime.viewerDeliveryPolicy | default "" | quote }}\n'
                checksum_line = '        checksum.veyviz.com/viewer-delivery-policy: \'{{ .Values.runtime.viewerDeliveryPolicy | default "" | sha256sum }}\'\n'
                text = candidate.decode()
                assert text.count(map_line) == 5 and text.count(env_line) == 1 and text.count(checksum_line) == 5
                assert text.replace(map_line, '').replace(env_line, '').replace(checksum_line, '') == original.decode()
                files[member['candidatePath']] = candidate
    # The complete legacy gate tests consume this existing, hash-bound private fixture closure.
    policy_names = [name for name in prior_members if name == 'prospective-gate-policy.actual.json' or name.startswith(('prospective-policy-evidence/', 'prospective-source/'))]
    assert len(policy_names) == 23
    for name in policy_names:
        files[name] = reuse(name)
    for service in services:
        files['qualified-build.' + service + '.original.json'] = provider_raws[service] if bundle else provider_raw
        if bundle:
            files['operator-checks.' + service + '.original.json'] = check_raws[service]
    for name in ['read-runtime.py', 'owner-read.cjs']:
        files['reports-image-update-runtime/' + name] = reuse('reports-image-update-runtime/' + name)
    files['reports-image-update-runtime/drawing-capability.cjs'] = helpers['tools/deploy/operator-label-image-update/drawing-capability.cjs']
    for name in ['reports-image-update.cjs', 'reports-image-update.test.cjs']:
        files['reports-image-update-runtime/' + name] = helpers['tools/deploy/' + name]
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
    source = {'storageSource': {'bucket': 'veyviz-staging_cloudbuild', 'object': 'source/' + ('peer-policy-' if peer else 'setup-bundle-image-only-' if bundle else 'iam-image-only-' if iam else 'gateway-image-only-' if gateway else 'web-image-only-' if web else 'alerts-image-only-' if alerts else 'topology-image-only-' if topology else 'operator-label-image-only-') + archive_sha + '.tar.gz', 'generation': source_generation}}
    request = json.loads(prior_request_raw)
    request.update(source=source, timeout='4800s' if peer or bundle or gateway or web or alerts or topology or iam else '9000s', tags=['peer-policy-update' if peer else 'setup-bundle-image-only' if bundle else 'iam-image-only' if iam else 'gateway-image-only' if gateway else 'web-image-only' if web else 'alerts-image-only' if alerts else 'topology-image-only' if topology else 'operator-label-image-only'])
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
    if peer:
        update['policyUpdate'] = runtime['policyUpdate']
    source_manifest = {'kind': 'qualified-peer-policy-live-source-v1' if peer else 'qualified-setup-bundle-image-only-live-source-v1' if bundle else 'qualified-iam-image-only-live-source-v1' if iam else 'qualified-gateway-image-only-live-source-v1' if gateway else 'qualified-web-image-only-live-source-v1' if web else 'qualified-alerts-image-only-live-source-v1' if alerts else 'qualified-topology-image-only-live-source-v1' if topology else 'qualified-operator-label-image-only-live-source-v1', 'liveSource': source, 'liveSourceArchiveSha256': archive_sha, 'imageUpdate': copy.deepcopy(update), 'runtimeGuard': {'path': 'guard-operator-label-image-only.py', 'sha256': sha(guard)}, 'controlFiles': members + [{'path': 'capsule-manifest.json', 'sha256': sha(capsule_raw), 'bytes': len(capsule_raw)}], 'requestStepSha256': [sha(json.dumps(s, sort_keys=True, separators=(',', ':')).encode()) for s in request['steps']], 'mandatoryImageOnlyFullRenderGuard': True, 'providerEffectsAuthorized': False, 'sendAuthorized': False}
    manifest_raw = encoded(source_manifest)
    manifest_path = output / ('source-manifest' + suffix)
    immutable(manifest_path, manifest_raw)

    def binding(name):
        return {'path': str((output / 'source' / name).resolve()), 'sha256': sha(files[name])}

    update['images'] = {s: {**copy.deepcopy(i), 'providerNative': binding('qualified-build.' + s + '.original.json')} for s, i in runtime['images'].items()}
    update.update(checksStepIds=config['checksStepIds'], runtimeInput=binding('operator-label-image-update.REQUIRED.json'), runtimeGuard=binding('guard-operator-label-image-only.py'), sourceManifest={'path': str(manifest_path.resolve()), 'sha256': sha(manifest_raw)})
    if peer:
        update['recipes'] = {name: binding('peer-policy-recipes/' + Path(relative).name) for name, relative in control.PEER_RECIPE_PATHS.items()}
    if bundle:
        update['checksNative'] = {service: binding('operator-checks.' + service + '.original.json') for service in services}
    request_uri = 'gs://veyviz-staging-release-evidence/release-evidence/operator-label-fixes-20261020/private/image-update-requests/' + request_sha + '.json'
    admission = {'kind': 'qualified-operator-label-image-only-cloud-submission-v1', 'effectType': 'operator-label-image-only', 'qualificationMethod': None, 'project': 'veyviz-staging', 'region': 'global', 'canonicalEntryPoint': WRAPPER, 'cloudRequest': {'uri': request_uri, 'generation': request_generation, 'sha256': request_sha}, 'executorSourceRevision': head, 'expectedOperatorAccount': config['operatorAccount'], 'rootReviewed': True, 'runtimeEffectsAuthorized': True, 'issuedAt': config['issuedAt'], 'startNotAfter': config['startNotAfter'], 'completeNotAfter': config['completeNotAfter'], 'qualification': {'buildId': checks['id'], 'proofPath': str((output / 'source/operator-checks.original.json').resolve()), 'proofSha256': sha(checks_raw)}, 'source': source, 'sourceArchiveSha256': archive_sha, 'buildServiceAccount': request['serviceAccount'], 'wrapperSha256': sha(helpers[WRAPPER]), 'dispatcherSha256': sha(helpers[DISPATCHER]), 'controlSha256': sha(helpers[CONTROL]), 'soleHelmEffectOwner': True, 'noParallelBootstrapOrManualWriter': True, 'noAutomaticRetry': True, 'providerEffectsAuthorized': False, 'phoneEffectsAuthorized': False, 'sendAuthorized': False, 'imageUpdate': update}
    if peer:
        admission.update(kind=control.PEER_POLICY_KIND, effectType=control.PEER_POLICY_EFFECT)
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
    if bundle:
        admission.update(kind=control.SETUP_BUNDLE_KIND, effectType=control.SETUP_BUNDLE_EFFECT)
    ready = source_generation != 'ROOT_REQUIRED' and request_generation != 'ROOT_REQUIRED'
    phase = '.actual.json' if ready else ('.source-generation-ROOT_REQUIRED.json' if source_generation == 'ROOT_REQUIRED' else '.request-generation-ROOT_REQUIRED.json')
    immutable(output / ('admission' + phase), encoded(admission))
    receipt = {'kind': 'operator-label-image-only-preparation-v1', 'executorRevision': head, 'sourceArchiveSha256': archive_sha, 'sourceManifestSha256': sha(manifest_raw), 'cloudRequestSha256': request_sha, 'source': source, 'requestUri': request_uri, 'rootReviewedMetadataBindingComplete': ready, 'cloudCalls': 0, 'runtimeEffects': 0, 'testsRunLocally': False, 'imageBuilds': 0, 'cloudBudgetSeconds': 9000, 'effectReserveMinutes': 130, 'ownerEffectReserveMinutes': 100, 'consumerEffectReserveMinutes': 65, 'topologyRevision': revision + 1, 'ownerRevision': revision + 2, 'consumerRevision': revision + 3, 'phaseHelmTimeoutMinutes': {'topology': 30, 'owners': 30, 'consumers': 30}}
    if peer or bundle or gateway or web or alerts or topology or iam:
        for key in ['topologyRevision', 'ownerEffectReserveMinutes', 'consumerEffectReserveMinutes', 'ownerRevision', 'consumerRevision']:
            receipt.pop(key)
        receipt.update(kind='peer-policy-preparation-v1' if peer else 'setup-bundle-image-only-preparation-v1' if bundle else 'iam-image-only-preparation-v1' if iam else 'gateway-image-only-preparation-v1' if gateway else 'alerts-image-only-preparation-v1' if alerts else 'topology-image-only-preparation-v1' if topology else 'web-image-only-preparation-v1', cloudBudgetSeconds=4800, effectReserveMinutes=65, targetRevision=revision + 1, phaseHelmTimeoutMinutes={'peer' if peer else 'bundle' if bundle else 'iam' if iam else 'gateway' if gateway else 'alerts' if alerts else 'topology' if topology else 'web': 30})
    immutable(output / ('preparation' + phase), encoded(receipt))
    print(json.dumps(receipt))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument('--input', required=True)
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    main(read(args.input), Path(args.output).resolve())
