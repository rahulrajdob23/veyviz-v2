"""Metadata/source assembly only. Root uploads and submits through the staging wrapper."""
import argparse
import ast
import copy
import datetime
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile

D = Path('E:/vw/veyviz-mobile-app-v2/artifacts/mobile-final-release-20261013/orchestration/lanes/hub-prerelease-finish-20261016')
REPO = Path('E:/vw/veyviz-mobile-app-v2')
SDK = 'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae'
TOOLBOX_SHA = '3d5ded4a93c2418de1b8eef6a636e0b4eb30115f094a1f916a40fd5ef51133ad'
CONTROL = 'tools/deploy/mobile-csa-bridge-control.py'
TEST = 'tools/deploy/mobile-csa-bridge-control.test.py'
WRAPPER = 'tools/deploy/invoke-veyviz-staging-deploy.ps1'
DISPATCHER = 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'
RUNTIME_FILES = ['read-runtime.py', 'owner-read.cjs', 'capture-current-baseline.py', 'INPUT-CONTRACT.md']

VERIFY = b'''import hashlib,json,pathlib,re,sys
verified=False
try:
 p=pathlib.Path('/workspace');raw=(p/'capsule-manifest.json').read_bytes()
 assert hashlib.sha256(raw).hexdigest()==sys.argv[1]
 assert re.fullmatch('[a-f0-9]{64}',sys.argv[2])
 rows=json.loads(raw)['files'];expected={'capsule-manifest.json'}
 for row in rows:
  name=row['path'];assert not pathlib.PurePosixPath(name).is_absolute() and '..'not in name.split('/') and name not in expected
  expected.add(name);f=p/name;assert f.is_file() and not f.is_symlink();data=f.read_bytes()
  assert len(data)==row['bytes'] and hashlib.sha256(data).hexdigest()==row['sha256']
 assert {str(f.relative_to(p)).replace(chr(92),'/') for f in p.rglob('*') if f.is_file()}==expected
 (p/'source-members-verified').write_text(sys.argv[1])
 print(json.dumps({'kind':'qualified-reports-image-source-members-verified-v1','files':len(rows),'expectedSourceArchiveSha256':sys.argv[2],'runtimeEffects':0}))
 verified=True
finally:
 pathlib.Path('/workspace/source-verification.actual.json').write_text(json.dumps({'kind':'exact-capsule-source-verification-v1','complete':verified,'exitCode':0 if verified else 1,'manifestSha256':sys.argv[1]}))
'''

GUARD = b'''import hashlib,json,os,pathlib,re,subprocess,sys,traceback
root=pathlib.Path('/workspace');out=root/'reports-image-control-private';out.mkdir(mode=0o700,exist_ok=True)
receipt={'kind':'qualified-reports-image-control-outcome-v1','complete':False,'runtimeStarted':False,'providerRequests':0,'sendRequests':0,'productAcceptance':False};stage='CLOUD_ONLY';code=2
def run(args,name):
 with (out/(name+'.stdout.private.txt')).open('wb') as stdout,(out/(name+'.stderr.private.txt')).open('wb') as stderr:
  result=subprocess.run(args,stdout=stdout,stderr=stderr,check=False)
 if result.returncode:raise RuntimeError(name+'_FAILED')
try:
 assert os.environ.get('PROJECT_ID')=='veyviz-staging' and re.fullmatch('[a-f0-9-]{36}',os.environ.get('BUILD_ID',''))
 stage='SOURCE_MEMBERS';raw=(root/'capsule-manifest.json').read_bytes();assert hashlib.sha256(raw).hexdigest()==os.environ['EXPECTED_CAPSULE_MANIFEST_SHA256']
 for row in json.loads(raw)['files']:
  p=root/row['path'];assert p.is_file() and not p.is_symlink();b=p.read_bytes();assert len(b)==row['bytes'] and hashlib.sha256(b).hexdigest()==row['sha256']
 stage='EXACT_SOURCE_CLOSURE';assert (root/'source-members-verified').read_text()==os.environ['EXPECTED_CAPSULE_MANIFEST_SHA256']
 stage='TOOLCHAIN';assert (root/'toolchain-ready').read_text().strip()=='complete'
 for p in ['/tools/bin/node','/tools/bin/helm','/tools/bin/kubectl','/tools/bin/gke-gcloud-auth-plugin','/tools/cloud-sdk/bin/gcloud']:assert pathlib.Path(p).is_file()
 stage='FULL_CANONICAL_HELPER_TESTS';run(['python3',str(root/'tools/deploy/mobile-csa-bridge-control.test.py')],'helper-tests')
 stage='FINITE_REPORTS_RUNTIME_EFFECT';receipt['runtimeStarted']=True;run(['/tools/bin/node',str(root/'reports-image-update-runtime/reports-image-update.cjs')],'runtime')
 receipt['complete']=True;code=0;stage='RUNTIME_POSTPROOF_AND_PRIVATE_CAPTURE_COMPLETE'
except Exception:
 (out/'failure.private.txt').write_text(traceback.format_exc())
finally:
 for name in ['toolchain.private.log','source-members-verified','source-verification.actual.json','toolchain-ready','verification.stdout.private.log','verification.stderr.private.log','setup.stdout.private.log','setup.stderr.private.log']:
  try:
   p=root/name
   if p.is_file() and not p.is_symlink(): (out/name).write_bytes(p.read_bytes())
  except Exception: pass
 receipt.update(stage=stage,exitCode=code);(out/'outcome.json').write_text(json.dumps(receipt)+'\\n')
 try:
  build=os.environ.get('BUILD_ID','');assert re.fullmatch('[a-f0-9-]{36}',build)
  run(['gcloud','storage','cp','--recursive',str(out),'gs://veyviz-staging-release-evidence/release-evidence/reports-acceptance-20261020/private/reports-image-control/'+build+'/','--project=veyviz-staging','--quiet'],'retention')
 except Exception:
  code=2;receipt.update(complete=False,exitCode=2,retentionFailed=True);(out/'retention-failure.private.txt').write_text(traceback.format_exc());(out/'outcome.json').write_text(json.dumps(receipt)+'\\n')
 print(json.dumps(receipt));sys.exit(code)
'''


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def encoded(value):
    return (json.dumps(value, indent=2, sort_keys=True) + '\n').encode()


def read(path):
    return json.loads(Path(path).read_bytes())


def immutable(path, raw):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        assert path.is_file() and path.read_bytes() == raw, 'Prepared bytes changed; use a new output directory.'
    else:
        with path.open('xb') as stream:
            stream.write(raw)


def stamp(value):
    assert isinstance(value, str) and value.endswith('Z')
    return datetime.datetime.fromisoformat(value.replace('Z', '+00:00'))


def main(config, output):
    repo = Path(config.get('repo', str(REPO))).resolve()
    OLD = config['fromDigest']
    IMAGE_SOURCE = config['imageSourceRevision']
    revision = config['baselineRevision']
    assert config['service'] == 'reports-service' and type(revision) is int and revision > 0
    assert re.fullmatch('sha256:[a-f0-9]{64}', OLD) and re.fullmatch('[a-f0-9]{40}', IMAGE_SOURCE)
    head = subprocess.check_output(['git', '-C', str(repo), 'rev-parse', 'HEAD']).decode().strip()
    assert re.fullmatch('[a-f0-9]{40}', head)
    assert config.get('expectedExecutorRevision', head) == head
    assert config.get('rootReviewed') is True and config.get('runtimeEffectsAuthorized') is True
    helper = {name: (repo / name).read_bytes() for name in [CONTROL, TEST, WRAPPER, DISPATCHER, 'tools/deploy/operator-label-image-update/prepare.py', 'tools/deploy/operator-label-image-update/drawing-capability.cjs', 'tools/deploy/reports-image-update.cjs', 'tools/deploy/reports-image-update.test.cjs']}
    for name, raw in helper.items():
        committed = subprocess.check_output(['git', '-C', str(repo), 'show', head + ':' + name])
        assert committed == raw or (name in [WRAPPER, DISPATCHER] and committed.replace(b'\r\n', b'\n') == raw.replace(b'\r\n', b'\n')), 'Executor controls must be committed.'
    tree = ast.parse(helper[TEST])
    test_count = sum(isinstance(n, ast.FunctionDef) and n.name.startswith('test_') for n in ast.walk(tree))
    assert test_count >= 65
    provider_raw = Path(config['providerPath']).read_bytes()
    provider = json.loads(provider_raw)
    runtime_raw = Path(config['runtimeInputPath']).read_bytes()
    runtime = json.loads(runtime_raw)
    runtime_raw = encoded(runtime)
    assert provider['status'] == 'SUCCESS' and provider['id'] == config['qualifiedBuildId'] and provider['projectId'] == 'veyviz-staging'
    assert provider['substitutions']['_SOURCE_REVISION'] == IMAGE_SOURCE
    assert runtime['kind'] == 'reports-image-update-v1' and runtime['service'] == 'reports-service' and runtime['baselineRevision'] == revision
    assert runtime['fromDigest'] == OLD and runtime['imageSourceRevision'] == IMAGE_SOURCE
    assert runtime['qualifiedBuildId'] == provider['id'] and runtime['qualifiedBuildSha256'] == sha(provider_raw)
    assert runtime['providerEffectsAuthorized'] is False and runtime['sendAuthorized'] is False
    assert re.fullmatch('sha256:[a-f0-9]{64}', runtime['toDigest']) and runtime['toDigest'] != OLD and runtime['toDigest'] == config['toDigest']
    images = provider['results']['images']
    assert len(images) == 1 and images[0]['digest'] == runtime['toDigest'] and re.fullmatch('asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service:[A-Za-z0-9._-]+', images[0]['name'])
    checks_raw = Path(config['checksPath']).read_bytes()
    checks = json.loads(checks_raw)
    assert checks['id'] == config['checksBuildId'] and checks['status'] == 'SUCCESS' and checks['projectId'] == 'veyviz-staging' and checks['substitutions']['_SOURCE_REVISION'] == IMAGE_SOURCE
    assert [s['id'] for s in checks['steps']] == config['checksStepIds']
    assert all(s.get('status') == 'SUCCESS' and not s.get('allowFailure') and not s.get('allowExitCodes') for s in checks['steps'])
    issued, start, complete = [stamp(config[k]) for k in ['issuedAt', 'startNotAfter', 'completeNotAfter']]
    assert issued < start < complete and start - issued <= datetime.timedelta(minutes=29) and complete - issued <= datetime.timedelta(minutes=90)
    assert stamp(runtime['expiresAt']) == complete
    assert runtime['lease']['owner'] == 'Root' and runtime['lease']['exclusive'] is True and stamp(runtime['lease']['issuedAt']) == issued and stamp(runtime['lease']['expiresAt']) == complete
    baseline_dir = Path(config['baselineDirectory'])
    baseline = read(baseline_dir / 'baseline-read.actual.json')
    assert baseline['kind'] == 'actual-private-helm-baseline-read-v1' and baseline['revision'] == revision and baseline['runtimeMutations'] == 0
    assert set(baseline['files']) == {'values.before.json', 'manifest.before.yaml', 'hooks.before.yaml', 'release-metadata.before.json', 'chart.before.tar'}
    files = {CONTROL: helper[CONTROL], TEST: helper[TEST], 'qualified-build.original.json': provider_raw, 'reports-image-update.REQUIRED.json': runtime_raw, 'reports-checks.original.json': Path(config['checksPath']).read_bytes(), 'verify-source.py': VERIFY, 'guard-reports-image-only.py': GUARD}
    files.update(helper)
    for name, expected in baseline['files'].items():
        raw = (baseline_dir / name).read_bytes()
        assert sha(raw) == expected
        files['baseline' + str(revision) + '/' + name] = raw
    files['baseline' + str(revision) + '/baseline-read.actual.json'] = (baseline_dir / 'baseline-read.actual.json').read_bytes()
    assert runtime['baseline'] == {k + 'Sha256': baseline['files'][name] for k, name in [('values', 'values.before.json'), ('manifest', 'manifest.before.yaml'), ('hooks', 'hooks.before.yaml')]} | {'chartSha256': baseline['chartSha256']}
    runtime_dir = Path(config.get('runtimeDirectory', str(D / 'me-image-update-runtime')))
    for name in RUNTIME_FILES:
        files['reports-image-update-runtime/' + name] = (runtime_dir / name).read_bytes()
    for name in ['reports-image-update.cjs', 'reports-image-update.test.cjs']:
        files['reports-image-update-runtime/' + name] = helper['tools/deploy/' + name]
    files['reports-image-update-runtime/drawing-capability.cjs'] = helper['tools/deploy/operator-label-image-update/drawing-capability.cjs']
    toolbox = D / 'current181-cleanup-postproof/source.tar.gz'
    assert sha(toolbox.read_bytes()) == TOOLBOX_SHA
    with tarfile.open(toolbox, 'r:gz') as archive:
        for name in ['source/tools/deploy/cloud-runtime/install-toolchain.sh', 'expected.original179.json', 'prospective-gate-policy.actual.json']:
            files[name] = archive.extractfile(name).read()
        for item in archive.getmembers():
            if item.isfile() and item.name.startswith(('prospective-policy-evidence/', 'prospective-source/')):
                assert '..' not in item.name.split('/') and not item.name.startswith('/')
                files[item.name] = archive.extractfile(item).read()
    def policy_members(value):
        if isinstance(value, dict):
            if isinstance(value.get('path'), str) and value['path'].startswith('/workspace/') and 'sha256' in value:
                name = value['path'].removeprefix('/workspace/')
                assert name in files and sha(files[name]) == value['sha256'], 'Complete original policy fixture closure required.'
            for child in value.values():
                policy_members(child)
        elif isinstance(value, list):
            for child in value:
                policy_members(child)
    policy_members(json.loads(files['prospective-gate-policy.actual.json']))
    members = [{'path': name, 'sha256': sha(raw), 'bytes': len(raw)} for name, raw in sorted(files.items())]
    capsule_raw = encoded({'kind': 'qualified-reports-image-only-capsule-members-v1', 'executorRevision': head, 'files': members})
    files['capsule-manifest.json'] = capsule_raw
    stream = io.BytesIO()
    with gzip.GzipFile(fileobj=stream, filename='', mode='wb', mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode='w', format=tarfile.USTAR_FORMAT) as archive:
            for name, raw in sorted(files.items()):
                info = tarfile.TarInfo(name); info.size = len(raw); info.mode = 0o600; info.mtime = 0
                archive.addfile(info, io.BytesIO(raw))
    archive_raw = stream.getvalue(); archive_sha = sha(archive_raw)
    immutable(output / 'source.tar.gz', archive_raw)
    for name, raw in files.items():
        immutable(output / 'source' / name, raw)
    generation = config.get('sourceGeneration', 'ROOT_REQUIRED')
    assert generation == 'ROOT_REQUIRED' or re.fullmatch('[0-9]+', generation)
    source = {'storageSource': {'bucket': 'veyviz-staging_cloudbuild', 'object': 'source/reports-qualified-image-only-' + archive_sha + '.tar.gz', 'generation': generation}}
    old_request = read(D / 'current181-cleanup-postproof/cloud-request.READ_ONLY.json')
    copy_tools = copy.deepcopy(old_request['steps'][1])
    copy_tools['allowFailure'] = True
    setup = copy.deepcopy(old_request['steps'][2])
    setup.update(id='prepare-existing-pinned-toolchain', args=['-ceu', "umask 077\nexport PATH=/tools/bin:/tools/cloud-sdk/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin NODE_PATH=/tools/deps/node_modules\nsed 's/terraform\\/1.9.8/terraform\\/1.15.2/g; s/terraform_1.9.8/terraform_1.15.2/g' /workspace/source/tools/deploy/cloud-runtime/install-toolchain.sh | bash > /workspace/toolchain.private.log 2>&1\nprintf 'complete\\n' > /workspace/toolchain-ready\n"], allowFailure=True)
    setup['env'] = [value for value in setup['env'] if not value.startswith('EXPECTED_HELM_REVISION=')]
    environment = setup['env'] + ['EXPECTED_CAPSULE_MANIFEST_SHA256=' + sha(capsule_raw)]
    guard = {'id': 'guard-and-update-reports-image-only', 'name': SDK, 'entrypoint': 'python3', 'args': ['/workspace/guard-reports-image-only.py'], 'env': environment, 'volumes': [{'name': 'toolchain', 'path': '/tools'}]}
    request = {'serviceAccount': old_request['serviceAccount'], 'options': copy.deepcopy(old_request['options']), 'timeout': '4800s', 'source': source, 'tags': ['qualified-reports-image-only'], 'steps': [{'id': 'verify-qualified-reports-image-source', 'name': SDK, 'entrypoint': 'python3', 'args': ['/workspace/verify-source.py', sha(capsule_raw), archive_sha], 'allowFailure': True}, copy_tools, setup, guard]}
    request_raw = encoded(request); request_sha = sha(request_raw)
    suffix = '.ROOT_REQUIRED.json' if generation == 'ROOT_REQUIRED' else '.actual.json'
    immutable(output / ('cloud-request' + suffix), request_raw)
    update = {'baselineRevision': revision, 'service': 'reports-service', 'fromDigest': OLD, 'toDigest': runtime['toDigest'], 'imageSourceRevision': IMAGE_SOURCE}
    source_manifest = {'kind': 'qualified-reports-image-only-live-source-v1', 'liveSource': source, 'liveSourceArchiveSha256': archive_sha, 'imageUpdate': update.copy(), 'runtimeGuard': {'path': 'guard-reports-image-only.py', 'sha256': sha(GUARD)}, 'controlFiles': members + [{'path': 'capsule-manifest.json', 'sha256': sha(capsule_raw), 'bytes': len(capsule_raw)}], 'requestStepSha256': [sha(json.dumps(step, sort_keys=True, separators=(',', ':')).encode()) for step in request['steps']], 'mandatoryImageOnlyFullRenderGuard': True, 'providerEffectsAuthorized': False, 'sendAuthorized': False}
    source_manifest_raw = encoded(source_manifest)
    manifest_path = output / ('source-manifest' + suffix)
    immutable(manifest_path, source_manifest_raw)
    def binding(name, raw):
        return {'path': str((output / 'source' / name).resolve()), 'sha256': sha(raw)}
    update.update(runtimeInput=binding('reports-image-update.REQUIRED.json', runtime_raw), checksNative=binding('reports-checks.original.json', files['reports-checks.original.json']), runtimeGuard=binding('guard-reports-image-only.py', GUARD), sourceManifest={'path': str(manifest_path.resolve()), 'sha256': sha(source_manifest_raw)})
    request_generation = config.get('requestGeneration', 'ROOT_REQUIRED')
    assert request_generation == 'ROOT_REQUIRED' or re.fullmatch('[0-9]+', request_generation)
    request_uri = 'gs://veyviz-staging-release-evidence/release-evidence/reports-acceptance-20261020/private/reports-image-update-requests/' + request_sha + '.json'
    admission = {'kind': 'qualified-reports-image-only-cloud-submission-v1', 'effectType': 'qualified-reports-image-only', 'qualificationMethod': None, 'project': 'veyviz-staging', 'region': 'global', 'canonicalEntryPoint': WRAPPER, 'cloudRequest': {'uri': request_uri, 'generation': request_generation, 'sha256': request_sha}, 'executorSourceRevision': head, 'expectedOperatorAccount': config['operatorAccount'], 'rootReviewed': True, 'runtimeEffectsAuthorized': True, 'issuedAt': config['issuedAt'], 'startNotAfter': config['startNotAfter'], 'completeNotAfter': config['completeNotAfter'], 'qualification': {'buildId': provider['id'], 'proofPath': str((output / 'source/qualified-build.original.json').resolve()), 'proofSha256': sha(provider_raw)}, 'source': source, 'sourceArchiveSha256': archive_sha, 'buildServiceAccount': request['serviceAccount'], 'wrapperSha256': sha(helper[WRAPPER]), 'dispatcherSha256': sha(helper[DISPATCHER]), 'controlSha256': sha(helper[CONTROL]), 'soleHelmEffectOwner': True, 'noParallelBootstrapOrManualWriter': True, 'noAutomaticRetry': True, 'providerEffectsAuthorized': False, 'phoneEffectsAuthorized': False, 'sendAuthorized': False, 'imageUpdate': update}
    ready = generation != 'ROOT_REQUIRED' and request_generation != 'ROOT_REQUIRED'
    phase_suffix = '.actual.json' if ready else ('.source-generation-ROOT_REQUIRED.json' if generation == 'ROOT_REQUIRED' else '.request-generation-ROOT_REQUIRED.json')
    immutable(output / ('admission' + phase_suffix), encoded(admission))
    receipt = {'kind': 'qualified-reports-image-only-preparation-v1', 'executorRevision': head, 'helperTestMethodsToRunInCloud': test_count, 'sourceArchiveSha256': archive_sha, 'sourceManifestSha256': sha(source_manifest_raw), 'cloudRequestSha256': request_sha, 'source': source, 'requestUri': request_uri, 'rootReviewedMetadataBindingComplete': ready, 'cloudCalls': 0, 'runtimeEffects': 0, 'testsRunLocally': False, 'imageOrApkBuilds': 0, 'timingLimit': 'Root-approved Reports-only timeout4800s and lease up to90m; existing Helm30m/child3700s unchanged.'}
    immutable(output / ('preparation' + phase_suffix), encoded(receipt))
    print(json.dumps(receipt))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument('--input', required=True)
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    main(read(args.input), Path(args.output).resolve())
