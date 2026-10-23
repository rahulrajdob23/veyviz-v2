"""Cloud Build source/admission and synthetic fixture preparation; never launches a browser."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import uuid

IMAGE = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:8021d3b1523349eddb78e1637ce5f4a7465564984a857351cc45c6b88f7d2c67'
ROOT = Path('/workspace')
OUT = ROOT / '.reports-native-proof'
FILES = ['reports-native-render-observer.mjs', 'reports-native-cloud-consumer.py', 'reports-native-cloud-consumer.sh', 'reports-native-cloudbuild.yaml']

def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()

def validate(admission, expected_hash, build_id, project, execution=True):
    assert re.fullmatch(r'[a-f0-9]{64}', expected_hash)
    assert re.fullmatch(r'[a-f0-9-]{36}', build_id)
    assert admission['rootAdmitted'] is True and admission['purpose'] == 'reports-corrected-image-cloud-native-consumer'
    assert project == admission['project'] == 'veyviz-staging' and admission['region'] == 'asia-south1'
    assert admission['image'] == IMAGE and admission['releaseCommit'] == '00997ec8ec4ae5d639bd1a8bab2ee27e5dbb6df9'
    assert admission['serviceAccount'] == 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com'
    for key, value in {'browserLimit': 1, 'pdfLimit': 1, 'listenerLimit': 1, 'maxRunMilliseconds': 60000, 'cleanupBudgetMilliseconds': 20000, 'requiredHostFreeMiB': 3072, 'uid': 10001, 'gid': 10001, 'realSecretBytesRead': 0}.items():
        assert type(admission[key]) is int and admission[key] == value
    for key in ['exclusiveHostHeavy', 'imageAlreadyQualifiedByRoot', 'noRealCredentialsMounted', 'loopbackOnly', 'pdfAuthoringMarked', 'remoteImagePullAdmitted']:
        assert admission[key] is True
    assert admission['automaticRetry'] is False
    assert isinstance(admission['leaseId'], str) and admission['leaseId']
    expiry = datetime.datetime.fromisoformat(admission['expiresAt'].replace('Z', '+00:00'))
    if execution:
        assert expiry > datetime.datetime.now(datetime.timezone.utc)
    assert re.fullmatch(r'[a-f0-9]{64}', admission['compiledRendererSHA256'])
    assert re.fullmatch(r'gs://[a-z0-9._-]+/[a-zA-Z0-9/_-]+/', admission['artifactPrefix'])
    assert admission['artifactPrefixIsolatedFromCustomerReports'] is True
    assert set(admission['sourceFiles']) == set(FILES)
    for name in FILES:
        assert digest(ROOT / 'tools/quality' / name) == admission['sourceFiles'][name]
    assert admission['runnerSHA256'] == admission['sourceFiles'][FILES[0]]
    assert admission['wrapperSHA256'] == admission['sourceFiles'][FILES[2]]
    assert admission['cloudBuildConfigSHA256'] == admission['sourceFiles'][FILES[3]]

def publish(admission, build_id):
    """Retain bounded failure evidence before returning its non-success verdict."""
    output = OUT / 'output'
    output.mkdir(parents=True, exist_ok=True)
    names = ['render-observer.attempt.json', 'render-observer.actual.json', 'remote-wrapper.actual.json',
             'remote-cleanup.actual.json', 'native.stdout.log', 'native.stderr.log',
             'container-removal.stdout.log', 'container-removal.stderr.log', 'container-presence.actual.txt']
    files = []
    issues = []
    total = 0
    for file in [OUT / 'root-admission.actual.json', OUT / 'host-admission.actual.json'] + [output / name for name in names]:
        if not file.exists():
            continue
        if file.is_symlink() or not file.is_file() or file.stat().st_size > 2 * 1024 * 1024:
            issues.append('Unsafe or oversized receipt: ' + file.name)
            continue
        total += file.stat().st_size
        if total > 8 * 1024 * 1024:
            issues.append('Receipt upload exceeds its eight MiB bound')
            break
        files.append(file)
    def receipt(name):
        file = output / name
        if file not in files:
            issues.append('Missing required receipt: ' + name)
            return {}
        try:
            value = json.loads(file.read_text())
            if not isinstance(value, dict):
                raise ValueError('Receipt must be an object')
            return value
        except (ValueError, OSError):
            issues.append('Invalid required receipt: ' + name)
            return {}
    observer = receipt('render-observer.actual.json')
    wrapper = receipt('remote-wrapper.actual.json')
    cleanup = receipt('remote-cleanup.actual.json')
    receipt('render-observer.attempt.json')
    assessment = observer.get('assessment', {})
    if not isinstance(assessment, dict):
        issues.append('Invalid native observer assessment')
        assessment = {}
    if observer.get('image') != IMAGE or observer.get('status') == 'failed' or assessment.get('status') == 'failed' or wrapper.get('nativeExitCode') not in [0, 2]:
        issues.append('Actual native observer failed or its exact-image result is missing')
    if cleanup.get('ownedContainerAbsent') is not True or cleanup.get('nativeFinallyCleanupQualified') is not True:
        issues.append('Owned-container absence or native finally cleanup remains unqualified')
    accepted = all(assessment.get(key) is True for key in ['nativeContainmentAccepted', 'nativeEnvironmentIsolationVerified', 'nativeCredentialIsolationVerified', 'effectiveNativeEgressVerified', 'stagingEquivalenceVerified'])
    exit_code = 1 if issues else 0 if accepted and assessment.get('status') == 'passed' else 2
    result = {'status': 'failed' if exit_code == 1 else 'passed' if exit_code == 0 else 'blocked',
              'exitCode': exit_code, 'issues': issues, 'image': IMAGE, 'buildId': build_id,
              'observerStatus': assessment.get('status'), 'nativeContainmentAccepted': accepted,
              'uploadScope': 'Bounded actual/attempt/cleanup receipts only; native test verdict follows publication',
              'automaticRetry': False}
    publisher = output / 'publisher.actual.json'
    publisher.write_text(json.dumps(result) + '\n')
    subprocess.run(['gcloud', 'storage', 'cp', '--if-generation-match=0', *map(str, files), str(publisher), admission['artifactPrefix'] + build_id + '/'], check=True, timeout=60)
    return result

def prepare(admission, admission_hash, build_id):
    OUT.mkdir(mode=0o755)
    output = OUT / 'output'; output.mkdir(mode=0o777); output.chmod(0o777)
    marker = 'synthetic-report-canary-' + uuid.uuid4().hex
    paths = ['/run/secrets/veyviz/_REPORT_NATIVE_CANARY.txt', '/run/internal-http-pki/_REPORT_NATIVE_CANARY.txt']
    permissions = []
    for name, target in zip(['secrets', 'pki'], paths):
        directory = OUT / name; directory.mkdir(mode=0o755)
        canary = directory / '_REPORT_NATIVE_CANARY.txt'; canary.write_text(marker + '\n', encoding='utf8')
        os.chown(canary, 10001, 10001); canary.chmod(0o400)
        permissions.append({'path': target, 'uid': 10001, 'gid': 10001, 'mode': 256})
    manifest = OUT / 'canary-manifest.json'
    manifest.write_text(json.dumps({'syntheticOnly': True, 'realCredentialFiles': 0, 'paths': paths, 'permissions': permissions, 'marker': marker}) + '\n')
    available = next(int(line.split()[1]) / 1024 for line in Path('/proc/meminfo').read_text().splitlines() if line.startswith('MemAvailable:'))
    assert available >= 3072, 'Fresh Cloud Build worker RAM gate failed'
    host = OUT / 'host-admission.actual.json'
    host.write_text(json.dumps({'rootAdmitted': True, 'rootAdmissionSHA256': admission_hash, 'executionEnvironment': 'cloud-build', 'buildId': build_id, 'leaseId': admission['leaseId'], 'containerImage': IMAGE, 'exclusiveHostHeavy': True, 'freeMiB': available, 'observedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'outerWatchdogMilliseconds': 60000, 'pdfAuthoringMarked': True}) + '\n')
    native = dict(admission, purpose='reports-corrected-image-controlled-native-observation', hostAdmissionSHA256=digest(host), canaryManifestSHA256=digest(manifest), remoteRootAdmissionSHA256=admission_hash)
    native_path = OUT / 'admission.json'; native_path.write_text(json.dumps(native) + '\n')
    (OUT / 'native-admission.sha256').write_text(digest(native_path) + '\n')
    (OUT / 'root-admission.actual.json').write_text(json.dumps({'rootAdmissionSHA256': admission_hash, 'buildId': build_id, 'image': IMAGE, 'sourceFiles': admission['sourceFiles'], 'artifactPrefix': admission['artifactPrefix'], 'nativeExecutions': 0}) + '\n')

if __name__ == '__main__':
    try:
        phase, admission_path, expected_hash, build_id, project, artifact_prefix = sys.argv[1:]
        assert phase in ['validate', 'prepare', 'upload']
        assert digest(admission_path) == expected_hash
        admission = json.loads(Path(admission_path).read_text())
        # Receipt publication remains authorized after the native execution expiry.
        # It still binds the original root admission, source, target and isolated sink.
        validate(admission, expected_hash, build_id, project, execution=phase != 'upload')
        assert artifact_prefix == admission['artifactPrefix']
        if phase == 'prepare': prepare(admission, expected_hash, build_id)
        if phase == 'upload':
            result = publish(admission, build_id)
            print(json.dumps(result))
            sys.exit(result['exitCode'])
        else:
            print(json.dumps({'status': 'source_admission_checked', 'phase': phase, 'nativeExecutions': 0}))
    except Exception as error:
        print(json.dumps({'status': 'blocked', 'errorCode': type(error).__name__}), file=sys.stderr)
        sys.exit(2)
