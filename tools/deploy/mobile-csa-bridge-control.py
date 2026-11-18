"""Canonical control-plane submission only; never execute the Cloud capsule here."""
import argparse
import base64
import copy
import datetime
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import time
from types import MappingProxyType
import urllib.error
import urllib.request

WRAPPER = 'tools/deploy/invoke-veyviz-staging-deploy.ps1'
DISPATCHER = 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'
CONTROL = 'tools/deploy/mobile-csa-bridge-control.py'
D4_SELECTED_KIND = 'qualified-d4-reader-successor-v1'
I5_TWO_PHASE_KIND = 'qualified-i5-257-two-phase-capsule-v1'
I5_CURRENT_PRODUCER_KIND = 'qualified-i5-current-prerequisite-producer-v1'
I5_ORIGINAL17_KIND = 'qualified-i5-original17-ledger-floor-v2'
I5_ORIGINAL17_PHASE_KIND = 'qualified-i5-original17-ledger-phase-v1'
I5_TWO_PHASE_EFFECT = 'i5-compatible-floor-then-active'
I5_TWO_PHASE_STEPS = ['i1-original-capture250', 'original-root-dependencies', 'original-native-chart-fixed-I1-input', 'same-slot-server-dryrun-and-object-collision', 'fixed-I1-one-hook-full-multiset-check', 'same-slot-proper-Backup-namespace-collision', 'original-runtime-pre-capture-I1', 'original-runtime-precheck-fixed-backup', 'original-Helm-backup-only-effect-and-capture', 'retain-native-backup-object-generation-and-proof', 'fixed-native-backup-checkpoint-receipt-check', 'runtime-postcheck', 'original-conditional-recovery-and-capture', 'runtime-recovery-check', 'original-private-originals-sealer', 'retain-encrypted-preview', 'strict-backup-effect-final-gate']
I5_TWO_PHASE_INDEXES = [
    {'collection': 'operations_ledger_outbox_events', 'name': 'operations_ledger_fact_reservation_lookup', 'key': {'tenantId': 1, 'ledgerFactDelivery.body.cameraId': 1, 'ledgerFactDelivery.body.sourceEventIds': 1}, 'partialFilterExpression': {'ledgerFactDelivery.body.cameraId': {'$exists': True}}},
    {'collection': 'operations_ledger_outbox_events', 'name': 'operations_ledger_fact_reservation_state', 'key': {'tenantId': 1, 'ledgerFactDelivery.state': 1}, 'partialFilterExpression': {'ledgerFactDelivery.state': {'$exists': True}}},
]
I5_TWO_PHASE_GUARDS = ['fullValuesManifestHooksMultiset', 'unselectedImagesAndPoliciesUnchanged', 'secretsUnchanged', 'sameJobOwnerRead', 'nonceProviderSourceHashBinding', 'consumedMetadataReplay', 'retainedI1AndCheckpointIdentity', 'twoIndexesViaOwnerHelmMigration', 'sealedOriginalsAndRecovery', 'noUnapprovedProviderSend', 'preEffectAge930Seconds', 'firstEffectReserve4470Seconds']
I5_ACTIVE_GUARDS = ['allOld257PodsGone', 'zeroAttemptedUnreservedFactsAllTenants', 'oldRpcDrainIndependentlyProved', 'noObservableOldInflight', 'rollbackOnlyToCompatibleFloor']
I5_LEDGER_FIXTURE_HASHES = {'provider.json': '5dbee77f8a3c9dffa65ac61706ef6a3c7d229477635a8c20d0683ad4d427795e', 'source.tar.gz': '938f0c6e838cff5e29f76bda89265670bd6ed2d262d1b5be0702fafa3aa5e4d5', 'cloudbuild.frozen.json': 'd0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5'}
STAFF_GATEWAY_ARCHIVE_SHA256 = 'c14aee17f005f01aeaeac3eda354126a0dccfc468ef844875281429862353c5f'
STAFF_GATEWAY_CONFIG_SHA256 = '3c6e8e804228a97a181719eb330a1b6c5a27fe9bb7907d2d045266aac1150f42'
STAFF_GATEWAY_GIT_COMMIT = 'd2572af36b3cc7ae96636e60e19b46c696f44de4'
STAFF_GATEWAY_OVERLAY_SHA256 = {'services/api-gateway/src/auth/permissions.guard.ts': 'efec643080288ef0bb17eff698a106ca9f6211c82a479ccbb35534369a8238a3', 'services/api-gateway/src/auth/permissions.guard.spec.ts': 'df2452390af4f6e93279c6aca444f141261154784fc1546d5a41cbbc8cf2c029'}


def resolved_staff_gateway_steps(steps, native):
    # Resolve only the four provider substitutions observed in this SHA-pinned recipe.
    require([s.get('id') for s in steps] == ['admit-source', 'qualify-scoped-alerts', 'retain-test-originals', 'require-all-tests', 'build-only-qualified-gateway'], 'STAFF_GATEWAY_FIVE_STEP_RECIPE_REQUIRED')
    result = copy.deepcopy(steps)
    require(result[0].get('env') == ['SOURCE_REVISION=${_SOURCE_REVISION}'], 'STAFF_GATEWAY_SOURCE_ENV_CHANGED')
    require(re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', native.get('id', '')), 'STAFF_GATEWAY_BUILD_ID_REQUIRED')
    result[0]['env'] = ['SOURCE_REVISION=' + STAFF_GATEWAY_GIT_COMMIT]
    for index, count in [(1, 2), (3, 1)]:
        require(len(result[index].get('args', [])) == 2 and result[index]['args'][1].count('$$') == count, 'STAFF_GATEWAY_DOLLAR_ESCAPE_RECIPE_CHANGED')
        result[index]['args'][1] = result[index]['args'][1].replace('$$', '$')
    require(len(result[2].get('args', [])) == 2 and result[2]['args'][1].count('$BUILD_ID') == 1, 'STAFF_GATEWAY_RETENTION_BUILD_ID_CHANGED')
    result[2]['args'][1] = result[2]['args'][1].replace('$BUILD_ID', native['id'])
    return result


def validate_staff_gateway_storage(native, custody, repo, run):
    require(set(custody) == {'kind', 'sourceRevision', 'archive', 'config'} and custody['kind'] == 'staff-gateway-git-storage-equivalence-v1' and custody['sourceRevision'] == STAFF_GATEWAY_GIT_COMMIT, 'STAFF_GATEWAY_CLOSED_CUSTODY_REQUIRED')
    archive, config_raw = fresh_bytes(custody['archive']), fresh_bytes(custody['config'])
    require(digest(archive) == STAFF_GATEWAY_ARCHIVE_SHA256 and digest(config_raw) == STAFF_GATEWAY_CONFIG_SHA256, 'STAFF_GATEWAY_FROZEN_INPUT_CHANGED')
    tree = {}
    for row in run(['git', '-C', str(repo), 'ls-tree', '-rz', custody['sourceRevision']]).split(b'\0'):
        if row:
            meta, name = row.split(b'\t', 1)
            mode, kind, object_id = meta.split()
            require(kind == b'blob', 'STAFF_GATEWAY_GIT_BLOB_REQUIRED')
            tree[name.decode()] = (mode, object_id.decode())
    with tarfile.open(fileobj=io.BytesIO(archive), mode='r:gz') as package:
        effective, counts = {}, {}
        for member in package.getmembers():
            if member.isdir():
                continue
            name = member.name.removeprefix('./')
            require(member.isfile() and name in tree and tree[name][0] in [b'100644', b'100755'], 'STAFF_GATEWAY_ARCHIVE_MEMBER_REFUSED')
            counts[name] = counts.get(name, 0) + 1
            effective[name] = member
        overlays = {'services/api-gateway/src/auth/permissions.guard.ts', 'services/api-gateway/src/auth/permissions.guard.spec.ts'}
        require({n: c for n, c in counts.items() if c > 1} == dict.fromkeys(overlays, 2), 'STAFF_GATEWAY_ONLY_TWO_FINAL_OVERLAYS_REQUIRED')
        for name, member in effective.items():
            raw = package.extractfile(member).read()
            if name in STAFF_GATEWAY_OVERLAY_SHA256:
                require(digest(raw) == STAFF_GATEWAY_OVERLAY_SHA256[name], 'STAFF_GATEWAY_OVERLAY_HASH_CHANGED')
            require(hashlib.sha1(b'blob ' + str(len(raw)).encode() + b'\0' + raw).hexdigest() == tree[name][1], 'STAFF_GATEWAY_ARCHIVE_GIT_MISMATCH')
        require(len(effective) == 4704 and overlays <= effective.keys(), 'STAFF_GATEWAY_GUARD_MEMBERS_REQUIRED')
    source = native.get('source', {}).get('storageSource', {})
    require(set(source) == {'bucket', 'object', 'generation'} and source['bucket'] == 'veyviz-staging_cloudbuild' and source['object'].startswith('source/') and re.fullmatch('[0-9]+', str(source['generation'])), 'STAFF_GATEWAY_IMMUTABLE_STORAGE_REQUIRED')
    provenance = native.get('sourceProvenance', {})
    require(provenance.get('resolvedStorageSource') == source, 'STAFF_GATEWAY_RESOLVED_STORAGE_CHANGED')
    key = 'gs://' + source['bucket'] + '/' + source['object'] + '#' + str(source['generation'])
    hashes = provenance.get('fileHashes', {}).get(key, {}).get('fileHash', [])
    require(any(h.get('type') == 'SHA256' and base64.b64decode(h.get('value', ''), altchars=b'-_', validate=True).hex() == STAFF_GATEWAY_ARCHIVE_SHA256 for h in hashes), 'STAFF_GATEWAY_OFFICIAL_ARCHIVE_HASH_REQUIRED')
    config = fresh_json(config_raw)
    require(native.get('substitutions', {}).get('_SOURCE_REVISION') == STAFF_GATEWAY_GIT_COMMIT, 'STAFF_GATEWAY_GIT_SUBSTITUTION_CHANGED')
    steps = [{k: v for k, v in s.items() if k not in ['status', 'timing', 'pullTiming', 'exitCode']} for s in native.get('steps', [])]
    require(steps == resolved_staff_gateway_steps(config.get('steps', []), native) and native.get('projectId') == 'veyviz-staging' and native.get('status') == 'SUCCESS' and steps and all(s.get('status') == 'SUCCESS' and not s.get('allowFailure') and not s.get('allowExitCodes') and s.get('exitCode', 0) == 0 for s in native['steps']), 'STAFF_GATEWAY_QUALIFIED_RECIPE_REQUIRED')
    return [s['id'] for s in steps]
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


GATEWAY_NATIVE_SOURCE = 'bad6295399254811a12ca16dd05593d8c3a9faea'
GATEWAY_NATIVE_FROM = 'sha256:b76e919bf1e4df91327f8b86576bff808a5650b9c58ebed799afc7bdf892698f'
GATEWAY_NATIVE_TO = 'sha256:aa4d3ed8660026c619a5170ac6b51541b1fbbaa812e86d491e647c14bc76a31a'
GATEWAY_RETAINED_HOOK = 'sha256:059050ec472b2bfc4f818702277aae1a54c62a76a0105ce5b30cadac67107e97'


def gateway_native_runtime_module(original):
    # Keep the exact six-slot inventory; only the two serving images normalize.
    text = original.decode()
    old = "assert.equal(v.image,imageRepo(service)+'@'+operatorDigest(a,service,phase),'OPERATOR_SLOT_DIGEST_CHANGED');found.push(slot);v.image=imageRepo(service)+'@IMAGE_ONLY';"
    require(text.count(old) == 1, 'GATEWAY_NATIVE_DERIVATION_SOURCE_CHANGED')
    profile = {'source': GATEWAY_NATIVE_SOURCE, 'fromDigest': GATEWAY_NATIVE_FROM, 'toDigest': GATEWAY_NATIVE_TO, 'hookDigest': GATEWAY_RETAINED_HOOK}
    replacement = "if(gatewayMode(a)&&a.images['api-gateway'].imageSourceRevision===GATEWAY_NATIVE_DEPLOYMENTS.source){assert.equal(a.images['api-gateway'].fromDigest,GATEWAY_NATIVE_DEPLOYMENTS.fromDigest,'GATEWAY_NATIVE_FROM_CHANGED');assert.equal(a.images['api-gateway'].toDigest,GATEWAY_NATIVE_DEPLOYMENTS.toDigest,'GATEWAY_NATIVE_TO_CHANGED');assert(['fromDigest','toDigest'].includes(phase),'GATEWAY_NATIVE_PHASE_REFUSED');if(part==='hooks'){assert.equal(v.image,imageRepo(service)+'@'+GATEWAY_NATIVE_DEPLOYMENTS.hookDigest,'GATEWAY_NATIVE_RETAINED_HOOK_IMAGE_CHANGED');found.push(slot);}else{assert.equal(v.image,imageRepo(service)+'@'+operatorDigest(a,service,phase),'GATEWAY_NATIVE_SELECTED_IMAGE_CHANGED');found.push(slot);v.image=imageRepo(service)+'@IMAGE_ONLY';}}else{" + old + "}"
    text = text.replace(old, replacement, 1)
    prefix = 'const GATEWAY_NATIVE_DEPLOYMENTS=Object.freeze(' + json.dumps(profile, separators=(',', ':')) + ');\n'
    require(text.startswith("'use strict';"), 'GATEWAY_NATIVE_MODULE_HEADER_CHANGED')
    return text.replace("'use strict';", "'use strict';\n" + prefix, 1).encode()


def operator_runtime_module(original, gateway, image_source, storage_custody=None, provider=None):
    if storage_custody is not None:
        require(gateway and image_source == STAFF_GATEWAY_GIT_COMMIT, 'STAFF_GATEWAY_RUNTIME_SOURCE_CHANGED')
        return staff_gateway_runtime_module(original, storage_custody, provider)
    return gateway_native_runtime_module(original) if gateway and image_source == GATEWAY_NATIVE_SOURCE else original


def control_source_sha(custody):
    return digest(fresh_bytes(custody['archive']))



ENDPOINT = 'https://cloudbuild.googleapis.com/v1/projects/veyviz-staging/locations/global/builds'
GCLOUD = 'gcloud.cmd' if os.name == 'nt' else 'gcloud'
FRESH_CORRECTION = 'complete-ordered-drift-fresh177-v1'
INTEGRATED_SCOPE = 'integrated-corrective-functional-v1'
GATE_SCOPE = 'gate-functional-v1'
METADATA_REPAIR_KIND = 'mobile-current-hub-metadata-repair-submission-v1'
METADATA_REPAIR_EFFECT = 'current-hub-three-configmap-metadata-repair'
METADATA_REPAIR_METHOD = 'same-run-current178-metadata-guard-v1'
METADATA_REPAIR_PREDECESSOR = '02481fae-4d9b-4fa7-b926-dc533b0f0256'
METADATA_REPAIR_CONFIGMAPS = [
    {'name': 'runtime-config-mqtt-acl', 'uid': 'e6cafa4c-bff4-476d-88a5-efbcb5bcc44c'},
    {'name': 'runtime-config-processor-cameras', 'uid': '8282252f-9fd2-4182-971d-8d1778cad109'},
    {'name': 'runtime-config-live-transcoder-cameras', 'uid': '7d310d90-cbf2-4796-96ad-f3107e587ca9'},
]
METADATA_REPAIR_FLAGS = ['preEffectGuardRequired', 'postEffectProofRequired', 'noHooks', 'clientSideApply', 'noForce', 'preserveData', 'preserveWorkloads']
GATE_UNCHANGED_FLAGS = ['mobileExperienceChangeAuthorized', 'hpaChangeAuthorized', 'mqttChangeAuthorized']
GATE_IMAGES = {
    'controller': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/runtime-config-controller@sha256:1cd3a905ccfc287d5d0c14056f46c8397e2196eb06b5debd99f519420db9bb8f',
    'gateway': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway@sha256:c749e5a3310f538a25c348ebf4f5521d73ec6a3b5f2444273d30834939a72f1d',
    'alerts': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/alerts-service@sha256:03cd14d268b5b6824e0c4dd780ec619886b95bebb2fc3618e792aab43d148a20',
    'analytics': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/analytics-service@sha256:340e30ff652075a209f775f533e0df557c8a90c9c21f23c04ae3feed8b31a9de',
}
DIAGNOSTIC_CORRECTION = 'complete-ordered-diagnostic-gated177-v1'
FCM_PHASE_METHOD = 'fcm-phase-gated-successor-v1'
FCM_CONDITIONAL_METHOD = 'fcm-phase-conditional-successor-v1'
FCM_CURRENT179_METHOD = 'current179-read-v1'
FCM_CURRENT_CLEANUP_METHOD = 'current-qualified-first-use-v1'
FCM_CURRENT_RECOVERY_METHOD = 'current180-recovery-v1'
FCM_CURRENT180_READ_SOURCE_SHA = 'df6b56dfb51a0514d1c92a57509fba43135eec57647c704f00fbfe5de1936bd6'
FCM_CURRENT180_READ_STEPS = ['verify-current180-read-source', 'copy-pinned-cloud-tooling-only', 'reconcile-current180-no-effects', 'retain-current180-read-proof']
FCM_FAILED_FIRST_USE = '9db8aaf3-73e9-4936-a5c0-a765648cfe62'
FCM_FAILED_FIRST_USE_PINS = {'first-use-provider.json': '2af1a91e2636bb8d9713128156ae588176b92a6eb0201efd503fb955a08b490b', 'first-use-outcome.json': 'f06f4539609f11575c6a6bfec19a8dd068fc2fc1f8429dd758e974dc422da21b'}
FCM_CURRENT179_BASIS = 'current-deployed179-read-completion-v1'
FCM_CURRENT179_READ = 'ed2a7ec6-e5b7-493b-9e9c-fab9e22f8e34'
FCM_CURRENT179_SOURCE_SHA = 'd3d5e19d617fe6d53c056a04adece8339185eaffccc485b57c6f59a25c1d1c49'
FCM_NEW_ME_SOURCE = 'f84f9f3db3c20b23565abe9837475a3b251ce0d3'
FCM_SEARCH_COMPOSITION_SHA = 'ea47f32786be309c19b87f7ef2bbb76955c3829fc9eff233e9841d57dfa463a2'
FCM_CURRENT179_ARTIFACTS = {'current-read-provider.json', 'current179-verification.safe.json', 'current178-readiness.actual.json', 'authentic-r6-ownership-baseline.safe.json', 'runtime-slo.actual.json', 'current-read-retention.actual.json', 'failed-r6-provider.json', 'failed-repair-provider.json'}
FCM_KINDS = {'mobile-fcm-first-use-cloud-submission-v1': ('first-use', 'fcm-first-use-empty-only-bootstrap'), 'mobile-fcm-bootstrap-cleanup-cloud-submission-v1': ('cleanup', 'fcm-first-use-cleanup-and-runtime-restore')}
FCM_SAME_RUN_CONTROLS = ['dispatch.sh', 'stage-predecessor.sh', 'first-use-release.sh', 'cleanup-release.sh', 'first-use-guard.cjs', 'cleanup-guard.cjs', 'effect-admission.cjs', 'successor-binding.cjs', 'fcm-successor-ordered-gate.go', 'fcm-successor-ordered-gate_test.go', 'phase-qualification.cjs', 'phase-qualification.test.cjs', 'run-ordered-phase-gate.sh', 'ssa-strategy-control.cjs', 'cleanup-strategy-control.cjs', 'probe-cleanup-strategy.sh']
FCM_PHASE_ORACLES = {
    'first-use': dict.fromkeys(['markerAbsentBeforeEffectRequired', 'emptyOnlyRequired', 'singletonRequired', 'noOverlapRequired', 'noSendRequired', 'numericSecretVersionsOnlyRequired', 'sourceRetainedUntilCleanupRequired'], True),
    'cleanup': dict.fromkeys(['durableMarkerRetentionRequired', 'temporaryFlagsFalseRequired', 'sourceEnvAndCsiRemovalRequired', 'normalStrategyAndHpaRestoreRequired', 'allImagesRetainedRequired', 'noSendRequired', 'gatewayNonceOnlyRequired', 'registrationCapabilityOnlyRequired'], True),
}
FCM_ME_DIGEST = 'sha256:29a0ad8fadee390277de7b9bb0cbe5083433b7d12761e3e4c9066e819df515ef'
FCM_ME_SOURCE_PINS = {'original-168.json': '534b57593641345fac8137d7fcee3ef9a847e2b8c9c2107dc634c22e2741ab99', 'original-qualification.json': '572e07f9adff1f2cc64df3fc4af951f2b54985fc8f53a97a364ddedc73d40d16', 'current-manifest.json': 'ac95524e58741f1d22f8fdf5d79a169a0764d167a92415964fd1b0f53bca7503', 'current-provider.json': '901a1d205baf34f8075ebeaee0142bc3ab2150a7b66988f4df48c474d9f09d4d', 'current-qualification.json': 'f5433175f310b35b59c18e50a14010544fc07cfe81a3a537b651cd4368e95621', 'current-me-jest.json': '4b7a86635047f0a9acd0bf867554fcfe02578a6491b6886d13996f0a1cbe4e34'}
FCM_STEPS = ['verify-actual-composed-source', 'copy-pinned-cloud-tooling-only', 'restore-exact-fcm-successor-controls', 'focused-fixtures-and-canonical-fcm-phase', 'retain-originals-before-final-gate', 'mandatory-fcm-phase-gate']
ME_IMAGE_KIND = 'qualified-me-image-only-cloud-submission-v1'
ME_IMAGE_EFFECT = 'qualified-me-image-only'
REPORTS_IMAGE_KIND = 'qualified-reports-image-only-cloud-submission-v1'
REPORTS_IMAGE_EFFECT = 'qualified-reports-image-only'
OPERATOR_IMAGE_KIND = 'qualified-operator-label-image-only-cloud-submission-v1'
OPERATOR_IMAGE_EFFECT = 'operator-label-image-only'
DASHBOARD_RUNTIME_KIND = 'qualified-dashboard-runtime-configuration-cloud-submission-v1'
DASHBOARD_RUNTIME_EFFECT = 'dashboard-runtime-configuration'
CURRENT_APPLICATION_FIVE_KIND = 'qualified-current-application-five-image-only-cloud-submission-v1'
CURRENT_APPLICATION_FIVE_EFFECT = 'current-application-five-image-only'
ANALYTICS_ONLY_KIND = 'qualified-analytics-only-image-cloud-submission-v1'
ANALYTICS_ONLY_EFFECT = 'analytics-only-image'
ANALYTICS_ONLY_SOURCE = 'd4453708dd9eac60724f739e3ce06522753f2219'
ANALYTICS_ONLY_PROVENANCE_SHA256 = '7dc4523607cf353c0f595758ce7a008be01988defd773faba2046c83b9937791'
ANALYTICS_ONLY_BUILD_ID = '3e16f798-1943-443c-8580-d884d8c7f560'
ANALYTICS_ONLY_DIGEST = 'sha256:f844facdc1d31f5db60290a10126eb235cac1a6afb74ee90a3cdf96fbc1c2cf0'
ANALYTICS_ROLLBACK_SOURCE = '162024d8723727e7d5c604877a4e3a7e95cd206c'
ANALYTICS_ROLLBACK_PROVENANCE_SHA256 = 'c305e73b2c5221595ca6c17bf6333705f2225d2ec35cdc0ef49f65de251b407e'
ANALYTICS_ROLLBACK_BUILD_ID = 'c4d4a5bd-17ce-4df7-b61d-aa16ebac5c4e'
ANALYTICS_ROLLBACK_DIGEST = 'sha256:088d19a22ff945142ce5ac506efea69931a00a779c6bb94b16e6c22ddfb3d5df'
ANALYTICS_ONLY_SERVICES = ['analytics-service']
ANALYTICS_ONLY_SLOTS = [{'part': 'manifest', 'kind': 'Deployment', 'name': 'analytics-service', 'container': 'analytics-service', 'service': 'analytics-service'}]
SCOPED_RUNTIME_PROFILES = {
    DASHBOARD_RUNTIME_KIND: ('dashboard-runtime-configuration-update-v1', DASHBOARD_RUNTIME_EFFECT, 'dashboard-runtime', 'DASHBOARD_RUNTIME_CONFIG_ONLY'),
    CURRENT_APPLICATION_FIVE_KIND: ('current-application-five-image-update-v1', CURRENT_APPLICATION_FIVE_EFFECT, 'current-application-five', 'CURRENT_APPLICATION_FIVE_IMAGE_ONLY'),
    ANALYTICS_ONLY_KIND: ('analytics-only-image-update-v1', ANALYTICS_ONLY_EFFECT, 'analytics-only', 'ANALYTICS_IMAGE_ONLY'),
}
CURRENT_APPLICATION_FIVE_SERVICES = ['topology-service', 'analytics-service', 'api-gateway', 'web', 'reports-service']
CURRENT_APPLICATION_FIVE_SLOTS = [
    {'part': 'manifest', 'kind': 'Deployment', 'name': key, 'container': key, 'service': key}
    for key in ['topology-service', 'analytics-service', 'web', 'reports-service']
] + [
    {'part': 'manifest', 'kind': 'Deployment', 'name': name, 'container': name, 'service': 'api-gateway'}
    for name in ['api-gateway-core', 'api-gateway-alerts']
] + [{'part': 'manifest', 'kind': 'Deployment', 'name': 'reports-service', 'container': 'reports-printer', 'service': 'reports-service'}]
SCOPED_STAGING_ACCOUNT = 'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com'
SCOPED_MINIMUM_RESERVE_SECONDS = 4290
ANALYTICS_ONLY_RESERVE_SECONDS = 720
ANALYTICS_WEB_SOURCE = '7e999e2b97b8776e5433d1ba2fd23dfa13f3ba9b'
ANALYTICS_WEB_COMPLETE_NOT_AFTER = datetime.datetime(2026, 10, 31, 15, 20, 46, tzinfo=datetime.timezone.utc)
SCOPED_COMPLETE_NOT_AFTER = datetime.datetime(2026, 10, 30, 3, 44, 0, tzinfo=datetime.timezone.utc)
ANALYTICS_ONLY_COMPLETE_NOT_AFTER = datetime.datetime(2026, 10, 31, 15, 20, 46, tzinfo=datetime.timezone.utc)
REPORT_MODEL_COMPLETE_NOT_AFTER = datetime.datetime(2026, 10, 30, 9, 0, 0, tzinfo=datetime.timezone.utc)
REPORT_MODEL_SERVICES = ['web', 'api-gateway', 'reports-service']
AI_INTAKE_COMPLETE_NOT_AFTER = datetime.datetime(2026, 10, 30, 10, 45, 0, tzinfo=datetime.timezone.utc)
AI_INTAKE_SERVICES = ['analytics-service', 'topology-service', 'api-gateway']
AI_INTAKE_SLOTS = [
    {'part': 'manifest', 'kind': 'Deployment', 'name': name, 'container': name, 'service': service}
    for name, service in [('analytics-service', 'analytics-service'), ('topology-service', 'topology-service'),
                          ('api-gateway-core', 'api-gateway'), ('api-gateway-alerts', 'api-gateway')]
]
AI_INTAKE_SOURCE = ''
AI_INTAKE_BUILD_ID = ''
AI_INTAKE_PROVENANCE_SHA256 = ''
AI_INTAKE_STEP_IDS = ['verify-release-provenance', 'buildx-init', *AI_INTAKE_SERVICES]
# Closed until Root freezes the successful aggregate native receipt and its three real image digests.
AI_INTAKE_NATIVE_SHA256 = ''
AI_INTAKE_DIGESTS = {}
AI_INTAKE_FROM_DIGESTS = {
    'analytics-service': 'sha256:c3f4e336a4489efc35deee4c0870f27b22f94991fcf84b26b0c5869fb2a4225c',
    'topology-service': 'sha256:e473eef7fe29ad6653ddbe47a3cb4d277dc76db2e2014b0628a0bd6879597433',
    'api-gateway': 'sha256:3e71a8b826b8f1e00a1554fa62a0b875288c2915887f363e4d7998734253fe4c',
}
REPORT_MODEL_SLOTS = [
    {'part': 'manifest', 'kind': 'Deployment', 'name': name, 'container': container, 'service': service}
    for name, container, service in [
        ('web', 'web', 'web'), ('api-gateway-core', 'api-gateway-core', 'api-gateway'),
        ('api-gateway-alerts', 'api-gateway-alerts', 'api-gateway'),
        ('reports-service', 'reports-service', 'reports-service'),
        ('reports-service', 'reports-printer', 'reports-service'),
    ]
]
# Finite human-approved Reports execution; historical five-service and Analytics lanes stay unchanged.
REPORT_MODEL_IMAGE_PINS = {
    'web': {'sourceRevision': 'f3766bcae5b45228138b6f1dec91494b10385a1e', 'buildId': '03b612dd-0fb7-4e94-889b-0d317871fd89',
            'nativeSha256': '0bcf2b341ba7fabf5572d7eb56f82888dd0f9dfa9196888f860354cca7f54c6c',
            'digest': 'sha256:7cff0469c47cbbc9fd505c0fc78631d6ee897fe894ca2ae3a69d576ceca0d52c',
            'stepIds': ['verify-release-provenance', 'buildx', 'web']},
    'api-gateway': {'sourceRevision': 'f3766bcae5b45228138b6f1dec91494b10385a1e', 'buildId': 'ac6bf035-ee73-4d8a-a881-268f8870102b',
                    'nativeSha256': '83c73cf46e79bcb80d766dcd699b21a2df42a706cb95b236ee5b348d2cd1501c',
                    'digest': 'sha256:3e71a8b826b8f1e00a1554fa62a0b875288c2915887f363e4d7998734253fe4c',
                    'stepIds': ['verify-release-provenance', 'buildx', 'api-gateway']},
    'reports-service': {'sourceRevision': 'e2151d3703ae41522888d00ab20ef1ce8f16613c', 'buildId': 'f344ff55-7473-46ed-86ac-9feb1bc77712',
                        'nativeSha256': '2e0e9bbf09603b259acea634c8ad004a6a3b48dc340ee78d38eab5447514689f',
                        'digest': 'sha256:85413edeaa2f496c490cafec9d22fd2a05b48933ed445fd8ad7e7cd50e0b287c',
                        'stepIds': ['verify-release-provenance', 'reports-buildx', 'reports-service']},
}


def analytics_web_images(images):
    return type(images) is dict and set(images) == {'web'} and type(images['web']) is dict and images['web'].get('imageSourceRevision') == ANALYTICS_WEB_SOURCE


def reports_model_images(images):
    return type(images) is dict and set(images) == set(REPORT_MODEL_SERVICES)


def ai_intake_images(images):
    return type(images) is dict and set(images) == set(AI_INTAKE_SERVICES)


def ai_intake_runtime(runtime):
    return type(runtime) is dict and runtime.get('kind') == 'current-application-five-image-update-v1' and ai_intake_images(runtime.get('images'))


def ai_intake_image_provenance(service, image):
    require(is_hash(AI_INTAKE_NATIVE_SHA256) and is_hash(AI_INTAKE_SOURCE, 40) and is_hash(AI_INTAKE_PROVENANCE_SHA256)
            and re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', AI_INTAKE_BUILD_ID)
            and set(AI_INTAKE_DIGESTS) == set(AI_INTAKE_SERVICES)
            and all(re.fullmatch('sha256:[a-f0-9]{64}', value) for value in AI_INTAKE_DIGESTS.values()), 'AI_INTAKE_NATIVE_TARGETS_NOT_FROZEN')
    require(service in AI_INTAKE_SERVICES and type(image) is dict, 'AI_INTAKE_CLOSED_SERVICE_REQUIRED')
    require([image.get(k) for k in ['imageSourceRevision', 'qualifiedBuildId', 'qualifiedBuildSha256', 'fromDigest', 'toDigest', 'qualifiedStepIds', 'qualifiedImageServices']] ==
            [AI_INTAKE_SOURCE, AI_INTAKE_BUILD_ID, AI_INTAKE_NATIVE_SHA256, AI_INTAKE_FROM_DIGESTS[service], AI_INTAKE_DIGESTS[service], AI_INTAKE_STEP_IDS, AI_INTAKE_SERVICES], 'AI_INTAKE_EXACT_NATIVE_TUPLE_REQUIRED')


def reports_model_runtime(runtime):
    return type(runtime) is dict and runtime.get('kind') == 'current-application-five-image-update-v1' and reports_model_images(runtime.get('images'))


def reports_model_image_provenance(service, image):
    require(service in REPORT_MODEL_IMAGE_PINS and type(image) is dict, 'REPORT_MODEL_CLOSED_IMAGE_REQUIRED')
    pin = REPORT_MODEL_IMAGE_PINS[service]
    require([image.get(k) for k in ['imageSourceRevision', 'qualifiedBuildId', 'qualifiedBuildSha256', 'toDigest', 'qualifiedStepIds', 'qualifiedImageServices']] ==
            [pin['sourceRevision'], pin['buildId'], pin['nativeSha256'], pin['digest'], pin['stepIds'], [service]], 'REPORT_MODEL_EXACT_NATIVE_TUPLE_REQUIRED')
    return pin

SCOPED_TEMPLATE_NAMES = ['templates/_helpers.tpl', 'templates/runtime-bundle-cost-cell.yaml', 'templates/runtime-bundle.yaml', 'templates/mongodb-index-migrations.yaml']
SCOPED_INDEX_EXPRESSION = '(include "veyviz-hub.runtimeValue" (dict "root" . "name" "analytics-exact-crossing-enabled"))'
SCOPED_INDEX_RETAINED_EXPRESSION = '(index (.Values.runtimePlaceholders | default dict) "analytics-exact-crossing-enabled")'
SCOPED_GATEWAY_IMAGE_EXPRESSIONS = ['{{ include "veyviz-hub.image" (dict "root" ' + root + ' "name" "api-gateway" "default" "api-gateway:phase-1-scaffold") }}' for root in ['.', '$']]
GATEWAY_IMAGE_KIND = 'qualified-gateway-image-only-cloud-submission-v1'
GATEWAY_IMAGE_EFFECT = 'gateway-image-only'
IAM_IMAGE_KIND = 'qualified-iam-image-only-cloud-submission-v1'
IAM_IMAGE_EFFECT = 'iam-image-only'
SETUP_BUNDLE_KIND = 'qualified-setup-bundle-image-only-cloud-submission-v1'
SETUP_BUNDLE_EFFECT = 'setup-bundle-image-only'
JPEG_PREVIEW_KIND = 'qualified-jpeg-preview-repair-cloud-submission-v1'
JPEG_PREVIEW_EFFECT = 'jpeg-preview-repair'
JPEG_PREVIEW_SERVICES = ['runtime-config-controller', 'api-gateway', 'cloud-processor']
JPEG_IMAGE_SOURCE = '4585582394485b2ec0800df0f26c89cb20f26fd6'
JPEG_IMAGE_TREE = '77eca196f68c719bcfe7af1f78fdc8cbbc396539'
JPEG_CONTROL_BASE_BLOBS = {
    'tools/deploy/mobile-csa-bridge-control.py': 'ebbaa1d4126a070411de6d38ab9aebd41fb6370f',
    'tools/deploy/mobile-csa-bridge-control.test.py': '7eebe6483da4f9205bb8c2fa8e069300c241da15',
    'tools/deploy/operator-label-image-update/prepare.py': '99841eddd232cb9a3d85d26b26e6693bbeacbda9',
    'tools/deploy/reports-image-update.cjs': '44466e12bf890505b15c20c386224e8743f2ded7',
    'tools/deploy/reports-image-update.test.cjs': '6abedb4debb8384da546aeb083d01e3cc060956f',
}
JPEG_PREVIEW_SLOTS = [
    {'part': 'manifest', 'kind': 'Deployment', 'name': 'runtime-config-controller', 'container': 'runtime-config-controller', 'service': 'runtime-config-controller'},
    *[{'part': 'manifest', 'kind': 'Deployment', 'name': n, 'container': n, 'service': 'api-gateway'} for n in ['api-gateway-alerts', 'api-gateway-core']],
    *[{'part': 'hooks', 'kind': 'Job', 'name': n, 'container': 'keycloak-prod-bootstrap', 'service': 'api-gateway'} for n in ['keycloak-prod-bootstrap', 'keycloak-prod-bootstrap-bhive-workspace', 'keycloak-prod-bootstrap-pukalakkatt-builders', 'keycloak-prod-bootstrap-sparemate']],
    {'part': 'manifest', 'kind': 'Deployment', 'name': 'cloud-processor', 'container': 'cloud-processor', 'service': 'cloud-processor'},
]
SETUP_BUNDLE_IMAGES = {
    'topology-service': {'source': '740536f5a66ea037b800c2683d56697033ba894a', 'buildId': 'b65c7fc7-ca2d-4411-bd89-bbe92cb9ed0f', 'digest': 'sha256:8cccd496e11a28bb82b55a41d42039b6566363ff36caadd8d708bc1e6bc694d1', 'checkId': '7b4b58b7-52aa-4d1e-bb5e-400976f04e8a', 'recipe': 'topology'},
    'api-gateway': {'source': '4bafc5ee2e9571a9fb33e83b9648b53437b80e42', 'buildId': '548c8efa-982a-49a4-8d4e-97ab2ad1c789', 'digest': 'sha256:fb066a5f68c75173d50d12427affb1725c93110ae3af60f8d588965da675fee5', 'checkId': '47bdf2ad-9b2c-4dff-b66f-ba7c072c335e', 'recipe': 'gateway-iam'},
    'web': {'source': '4bafc5ee2e9571a9fb33e83b9648b53437b80e42', 'buildId': '3952e27f-eb0b-4f77-90b2-0014073368d6', 'digest': 'sha256:bbf884952d0d5aa39af4861c39f38172abf8b4b7c837489369f3c54b577c3f77', 'checkId': '9566061a-fc37-49d9-8a77-2b91e7c92cb5', 'recipe': 'web-inventory-consumer'},
}
SETUP_BUNDLE_SERVICES = list(SETUP_BUNDLE_IMAGES)
SETUP_BUNDLE_SLOTS = [
    {'part': 'manifest', 'kind': 'Deployment', 'name': 'topology-service', 'container': 'topology-service', 'service': 'topology-service'},
    *[{'part': 'manifest', 'kind': 'Deployment', 'name': n, 'container': n, 'service': 'api-gateway'} for n in ['api-gateway-alerts', 'api-gateway-core']],
    *[{'part': 'hooks', 'kind': 'Job', 'name': n, 'container': 'keycloak-prod-bootstrap', 'service': 'api-gateway'} for n in ['keycloak-prod-bootstrap', 'keycloak-prod-bootstrap-bhive-workspace', 'keycloak-prod-bootstrap-pukalakkatt-builders', 'keycloak-prod-bootstrap-sparemate']],
    {'part': 'manifest', 'kind': 'Deployment', 'name': 'web', 'container': 'web', 'service': 'web'},
]
TOPOLOGY_IMAGE_KIND = 'qualified-topology-image-only-cloud-submission-v1'
TOPOLOGY_IMAGE_EFFECT = 'topology-image-only'
TOPOLOGY_IMAGE_SOURCE = '27fab2b7da8f9476ec64094f9cf52438f869b1ec'
TOPOLOGY_IMAGE_BUILD_ID = '3239fd39-36ce-42e1-8cea-66981b6d61d9'
TOPOLOGY_IMAGE_TREE = '507b2f6599952432e60b01e9ad9c1a6f13a15a86'
TOPOLOGY_CHECK_SOURCE = '99dcac38cbe3e40fb9c034781f103f15ce3448f0'
TOPOLOGY_RECORDINGS_IMAGE_SOURCE = 'c372bc0bee639e6c302da2860683837aa07fdbd6'
# Freeze only this new repair recipe after Root prepares its exact Cloud request.
TOPOLOGY_RECORDINGS_CHECK_STEP_SHA256 = 'a3e4e5412c61fcbdc7352af0897c2de1c5dd18d36bc34bd52a482135d6829e1a'
TOPOLOGY_ARCHIVE_RETRY_SOURCE = '25af5a9074240c3cc72afc4be0d0e2d08e4b9acc'
TOPOLOGY_ARCHIVE_RETRY_IMAGE_BUILD = 'f1d1e160-92dc-4fb2-be20-aa48a0c6d6fe'
TOPOLOGY_ARCHIVE_RETRY_CHECK_STEP_SHA256 = '7cfc7955f5a4cb50be3d4e68fd1501a3242f6ddb5d899a938dcdb6bb33ff269b'
TOPOLOGY_CHECK_FIXTURE = 'services/iam/src/domain/iam.authorization.hierarchy.spec.ts'
TOPOLOGY_CHECK_OLD_BLOB = '83deaafc8c148125f1a965d3e223ba9994e2eafe'
TOPOLOGY_CHECK_REVIEWED_BLOB = '6641259c3516dedbc264cf68ce50fc549209dc23'
TOPOLOGY_CHECK_STEPS = ['focused-topology-checks', 'retain-focused-proof', 'require-focused-proof']
TOPOLOGY_CHECK_ARGS = [['-cu', 'node - <<\'SOURCE\'\nconst fs = require(\'node:fs\');\nconst expected = \'__SOURCE_REVISION__\';\nlet observed = fs.readFileSync(\'.git/HEAD\', \'utf8\').trim();\nif (observed.startsWith(\'ref: \')) {\n  const ref = observed.slice(5);\n  if (!/^refs\\/[A-Za-z0-9_./-]+$/.test(ref) || ref.includes(\'..\')) throw Error(\'Invalid Git HEAD reference\');\n  const file = \'.git/\' + ref;\n  observed = fs.existsSync(file) ? fs.readFileSync(file, \'utf8\').trim()\n    : fs.readFileSync(\'.git/packed-refs\', \'utf8\').split(\'\\n\').find(line => line.endsWith(\' \' + ref))?.split(\' \')[0];\n}\nif (observed !== expected || !/^[a-f0-9]{40}$/.test(observed)) throw Error(\'Exact Cloud source revision required\');\nfs.mkdirSync(\'/workspace/results\', {recursive: true});\nfs.writeFileSync(\'/workspace/results/source-binding.actual.json\', JSON.stringify({expected, observed, exactMatch: true}));\nSOURCE\nif test "$?" != 0; then exit 1; fi\n( set -e\ncorepack enable pnpm\npnpm install --frozen-lockfile --filter veyviz-hub --filter @veyviz/topology... --filter @veyviz/iam...\npnpm --filter @veyviz/contracts build\npnpm --filter @veyviz/shared build\npnpm --filter @veyviz/topology build\npnpm --filter @veyviz/iam build\npnpm --filter @veyviz/topology exec jest --runInBand --runTestsByPath src/domains/topology/topology.service.spec.ts src/services/sites.service.spec.ts src/services/iam-authorization.client.spec.ts src/services/topology-reference-validation.service.spec.ts --json --outputFile=/workspace/results/topology.json\npnpm --filter @veyviz/iam exec jest --runInBand --runTestsByPath src/domain/iam.authorization.hierarchy.spec.ts --json --outputFile=/workspace/results/iam.json\nnode - <<\'ASSERTIONS\'\nconst fs = require(\'node:fs\');\nconst summary = {};\nfor (const [name, suites] of [[\'topology\',4],[\'iam\',1]]) {\n const r=JSON.parse(fs.readFileSync(\'/workspace/results/\'+name+\'.json\'));\n if (!r.success || r.numTotalTestSuites!==suites || r.numPassedTestSuites!==suites || !r.numTotalTests || r.numPassedTests!==r.numTotalTests || r.numFailedTests || r.numPendingTests || r.numTodoTests || !r.testResults.every(s=>s.assertionResults.length && s.assertionResults.every(a=>a.status===\'passed\'))) throw Error(name+\' requires every discovered native assertion, zero skips\');\n summary[name]={suites:r.numTotalTestSuites, cases:r.numTotalTests, passed:r.numPassedTests, skipped:r.numPendingTests};\n}\nfs.writeFileSync(\'/workspace/results/assertion-counts.actual.json\',JSON.stringify(summary,null,2));\nASSERTIONS\n)\nrc=$?\nprintf \'%s\' "$rc" > /workspace/results/topology-status\nexit "$rc"'], ['-ceu', 'gcloud storage cp --recursive /workspace/results gs://veyviz-staging-release-evidence/site-create-20261022/topology-checks/__BUILD_ID__/ --project=veyviz-staging --quiet'], ['-ceu', 'test "$(cat /workspace/results/topology-status)" = 0']]
TOPOLOGY_CHECK_BUILDERS = ['node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8', 'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae', 'node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8']
TOPOLOGY_CHECK_ENV = [['CI=1', 'HUSKY=0', 'PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1', 'NODE_OPTIONS=--max-old-space-size=4096'], [], []]

# The check-only child repairs one Mongo fixture; every other source entry must equal the built image.
TOPOLOGY_CHECK_EQUIVALENCE = r"""const cp=require('node:child_process'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const parent=__IMAGE_SOURCE__,rootTree=__IMAGE_TREE__,imageBuildId=__IMAGE_BUILD__,fixture=__FIXTURE__,oldBlob=__OLD_BLOB__,reviewedBlob=__REVIEWED_BLOB__;
const git=(args,env=process.env)=>cp.execFileSync('git',args,{encoding:'utf8',env}).trim();
if(git(['rev-parse','HEAD'])!==expected)throw Error('Exact check-source HEAD required');
const parents=[...git(['cat-file','-p','HEAD']).matchAll(/^parent ([a-f0-9]{40})$/gm)].map(m=>m[1]);
if(parents.length!==1||parents[0]!==parent)throw Error('Check source must be direct child of fixed image source');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'topology-git-index-')),env={...process.env,GIT_INDEX_FILE:path.join(tmp,'index')};
try{
 git(['read-tree','HEAD'],env);
 if(git(['ls-files','--stage','--',fixture],env)!=='100644 '+reviewedBlob+' 0\t'+fixture)throw Error('Reviewed fixture blob or mode changed');
 const raw=fs.readFileSync(fixture),actual=crypto.createHash('sha1').update(Buffer.from('blob '+raw.length+'\0')).update(raw).digest('hex');
 if(actual!==reviewedBlob)throw Error('Checked fixture bytes changed');
 git(['update-index','--cacheinfo','100644,'+oldBlob+','+fixture],env);
 if(git(['write-tree','--missing-ok'],env)!==rootTree)throw Error('Source outside the reviewed fixture differs from fixed image source');
 fs.writeFileSync('/workspace/results/source-equivalence.actual.json',JSON.stringify({complete:true,checkSource:expected,imageSource:parent,imageBuildId,normalizedTree:rootTree,reviewedFixture:{[fixture]:reviewedBlob}}));
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
"""
for placeholder, value in [('__IMAGE_SOURCE__', TOPOLOGY_IMAGE_SOURCE), ('__IMAGE_TREE__', TOPOLOGY_IMAGE_TREE), ('__IMAGE_BUILD__', TOPOLOGY_IMAGE_BUILD_ID), ('__FIXTURE__', TOPOLOGY_CHECK_FIXTURE), ('__OLD_BLOB__', TOPOLOGY_CHECK_OLD_BLOB), ('__REVIEWED_BLOB__', TOPOLOGY_CHECK_REVIEWED_BLOB)]:
    TOPOLOGY_CHECK_EQUIVALENCE = TOPOLOGY_CHECK_EQUIVALENCE.replace(placeholder, json.dumps(value))
TOPOLOGY_CHECK_ARGS[0][1] = 'command -v git >/dev/null || exit 1\n' + TOPOLOGY_CHECK_ARGS[0][1].replace("fs.writeFileSync('/workspace/results/source-binding.actual.json'", TOPOLOGY_CHECK_EQUIVALENCE + "\nfs.writeFileSync('/workspace/results/source-binding.actual.json'")
TOPOLOGY_CHECK_ARGS[2][1] += "\nnode - <<'EQUIVALENCE'\nconst fs=require('node:fs'),actual=JSON.parse(fs.readFileSync('/workspace/results/source-equivalence.actual.json'));\nconst expected=" + json.dumps({'complete': True, 'checkSource': TOPOLOGY_CHECK_SOURCE, 'imageSource': TOPOLOGY_IMAGE_SOURCE, 'imageBuildId': TOPOLOGY_IMAGE_BUILD_ID, 'normalizedTree': TOPOLOGY_IMAGE_TREE, 'reviewedFixture': {TOPOLOGY_CHECK_FIXTURE: TOPOLOGY_CHECK_REVIEWED_BLOB}}, separators=(',', ':')) + ";\nif(JSON.stringify(actual)!==JSON.stringify(expected))throw Error('Whole-source equivalence missing');\nEQUIVALENCE"


def validate_topology_checks(native):
    if native.get('source', {}).get('connectedRepository', {}).get('revision') == PRIORITY_CHECK_RECIPES['topology']['source']:
        return validate_priority_checks(native, 'topology')
    require(native.get('source', {}).get('connectedRepository', {}).get('revision') == TOPOLOGY_CHECK_SOURCE and native.get('substitutions', {}).get('_SOURCE_REVISION') == TOPOLOGY_CHECK_SOURCE, 'TOPOLOGY_FOCUSED_SOURCE_CHANGED')
    steps = native.get('steps')
    require(type(steps) is list and [step.get('id') for step in steps] == TOPOLOGY_CHECK_STEPS, 'TOPOLOGY_EXACT_FOCUSED_CHECKS_REQUIRED')
    for index, step in enumerate(steps):
        require(step.get('status') == 'SUCCESS' and step.get('allowFailure', False) is (index == 0) and not step.get('allowExitCodes') and ('exitCode' not in step or step['exitCode'] == 0), 'TOPOLOGY_CHECKS_ACTUAL_SUCCESS_REQUIRED')
        expected = [arg.replace('__SOURCE_REVISION__', TOPOLOGY_CHECK_SOURCE).replace('__BUILD_ID__', native['id']) for arg in TOPOLOGY_CHECK_ARGS[index]]
        require(step.get('entrypoint') == 'bash' and step.get('args') == expected, 'TOPOLOGY_FOCUSED_RECIPE_OR_FINAL_GATE_CHANGED')
        require(step.get('name') == TOPOLOGY_CHECK_BUILDERS[index] and step.get('env', []) == TOPOLOGY_CHECK_ENV[index], 'TOPOLOGY_FOCUSED_BUILDERS_OR_ENV_CHANGED')
        require(step.get('waitFor', []) == [] and step.get('dir', '') == '' and not step.get('secretEnv'), 'TOPOLOGY_FOCUSED_PROOF_RETENTION_OR_ORDER_CHANGED')


ALERTS_IMAGE_KIND = 'qualified-alerts-image-only-cloud-submission-v1'
ALERTS_IMAGE_EFFECT = 'alerts-image-only'
ALERTS_CHECK_STEPS = ['focused-alerts-checks', 'retain-focused-proof', 'require-focused-proof']
ALERTS_CHECK_ARGS = ['-cu', 'node - <<\'SOURCE\'\nconst fs = require(\'node:fs\');\nconst expected = \'__SOURCE_REVISION__\';\nlet observed = fs.readFileSync(\'.git/HEAD\', \'utf8\').trim();\nif (observed.startsWith(\'ref: \')) {\n  const ref = observed.slice(5);\n  if (!/^refs\\/[A-Za-z0-9_./-]+$/.test(ref) || ref.includes(\'..\')) throw Error(\'Invalid Git HEAD reference\');\n  const file = \'.git/\' + ref;\n  observed = fs.existsSync(file) ? fs.readFileSync(file, \'utf8\').trim()\n    : fs.readFileSync(\'.git/packed-refs\', \'utf8\').split(\'\\n\').find(line => line.endsWith(\' \' + ref))?.split(\' \')[0];\n}\nif (observed !== expected || !/^[a-f0-9]{40}$/.test(observed)) throw Error(\'Exact Cloud source revision required\');\nfs.mkdirSync(\'/workspace/results\', {recursive: true});\nfs.writeFileSync(\'/workspace/results/source-binding.actual.json\', JSON.stringify({expected, observed, exactMatch: true}));\nSOURCE\nif test "$?" != 0; then exit 1; fi\nmkdir -p /workspace/results\n( set -e\ncorepack enable pnpm\npnpm install --frozen-lockfile --filter veyviz-hub --filter @veyviz/alerts...\npnpm --filter @veyviz/contracts build\npnpm --filter @veyviz/shared build\npnpm --filter @veyviz/alerts build\npnpm --filter @veyviz/alerts exec jest --runInBand --runTestsByPath src/incident-grouping.spec.ts src/incident-list-projection.spec.ts --json --outputFile=/workspace/results/alerts.json\nnode -e \'const fs=require("fs"),r=JSON.parse(fs.readFileSync("/workspace/results/alerts.json"));if(r.numTotalTestSuites!==2||r.numPassedTestSuites!==2||r.numFailedTestSuites||r.numFailedTests||r.numPendingTests||r.numTodoTests||!r.success||r.numPassedTests!==11||!r.testResults.every(s=>s.assertionResults.every(a=>a.status==="passed")))process.exit(1)\'\n)\nrc=$?\nprintf \'%s\' "$rc" > /workspace/results/alerts-status\nexit "$rc"']
ALERTS_CHECK_GATE_ARGS = ['-ceu', 'test "$(cat /workspace/results/alerts-status)" = 0']


def validate_alerts_checks(native):
    steps = native.get('steps')
    require(type(steps) is list and [s.get('id') for s in steps] == ALERTS_CHECK_STEPS, 'ALERTS_EXACT_FOCUSED_CHECKS_REQUIRED')
    for step in steps:
        allowance = step.get('allowFailure', False)
        require(step.get('status') == 'SUCCESS' and not step.get('allowExitCodes') and ('exitCode' not in step or step['exitCode'] == 0) and (allowance is False or (step['id'] == 'focused-alerts-checks' and allowance is True)), 'ALERTS_CHECKS_ACTUAL_SUCCESS_REQUIRED')
    expected = [ALERTS_CHECK_ARGS[0], ALERTS_CHECK_ARGS[1].replace('__SOURCE_REVISION__', native['source']['connectedRepository']['revision'])]
    require(steps[0].get('entrypoint') == 'bash' and steps[0].get('args') == expected and steps[-1].get('entrypoint') == 'bash' and steps[-1].get('args') == ALERTS_CHECK_GATE_ARGS, 'ALERTS_FOCUSED_CHECKS_OR_FINAL_GATE_CHANGED')
    retention = 'gcloud storage cp --recursive /workspace/results gs://veyviz-staging-release-evidence/operator-label-fixes-20261020/resume-20261022/final980/alerts-checks/' + native['id'] + '/ --project=veyviz-staging --quiet'
    require(steps[1].get('entrypoint') == 'bash' and steps[1].get('args') == ['-ceu', retention] and all(step.get('waitFor', []) == [] for step in steps), 'ALERTS_FOCUSED_PROOF_RETENTION_OR_ORDER_CHANGED')
    require([step.get('name') for step in steps] == ['node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8', 'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae', 'node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8'], 'ALERTS_FOCUSED_BUILDERS_CHANGED')


WEB_IMAGE_KIND = 'qualified-web-image-only-cloud-submission-v1'
WEB_IMAGE_EFFECT = 'web-image-only'
WEB_CHECK_STEPS = ['focused-web-checks', 'retain-focused-proof', 'require-focused-proof']
WEB_CHECK_ARGS = ['-cu', '''mkdir -p /workspace/results
( set -e
corepack enable pnpm
pnpm install --frozen-lockfile --filter veyviz-hub --filter @veyviz/web... --filter @veyviz/internal-rpc... --filter @veyviz/data-authority...
pnpm --filter @veyviz/contracts build
pnpm --filter @veyviz/internal-rpc build
pnpm --filter @veyviz/shared build
pnpm --filter @veyviz/data-authority build
pnpm --filter @veyviz/web exec tsc --noEmit
pnpm --filter @veyviz/web exec jest --runInBand --runTestsByPath components/sd-preview-ticket-access.spec.ts components/live/sd-playback-surface.spec.ts components/webrtc/WebRTCPlayer.spec.ts --json --outputFile=/workspace/results/web.json
node -e 'const fs=require("fs");const r=JSON.parse(fs.readFileSync("/workspace/results/web.json"));if(r.numTotalTestSuites!==3||r.numFailedTestSuites||r.numFailedTests||r.numPendingTests||r.numTodoTests||!r.success||r.numPassedTests<20)process.exit(1)'
)
rc=$?
printf '%s' "$rc" > /workspace/results/web-status
exit "$rc"''']
WEB_CHECK_GATE_ARGS = ['-ceu', 'test "$(cat /workspace/results/web-status)" = 0']
ANALYTICS_WEB_CHECK_SPECS = [
    'components/analytics/operator-facts-panel.spec.ts',
    'lib/operator-facts.spec.ts', 'hooks/use-operator-facts.spec.ts',
    'lib/dashboard-stats-adapter.spec.ts', 'components/dashboard/hub-dashboard.spec.ts',
    'app/[locale]/analytics/camera-registry-access.spec.ts',
    'app/web-api/analytics/operator-facts/route.spec.ts',
    'lib/analytics-entry-flow.spec.ts', 'lib/recorded-crossing-activity.spec.ts',
    'hooks/use-analytics-trends.spec.tsx', 'lib/operator-reading-cache.spec.ts',
    'components/providers/authenticated-lifetime.spec.tsx',
    'components/providers/authenticated-lifetime-locale.spec.tsx',
    'components/providers/effective-access-provider.spec.ts',
    'components/providers/effective-access-cache.spec.ts',
]
ANALYTICS_WEB_CHECK_ARGS = [WEB_CHECK_ARGS[0], WEB_CHECK_ARGS[1]
    .replace(' --json --outputFile=', ' ' + ' '.join("'" + spec + "'" for spec in ANALYTICS_WEB_CHECK_SPECS) + ' --json --outputFile=')
    .replace('r.numTotalTestSuites!==3', 'r.numTotalTestSuites!==18||r.numPassedTestSuites!==18||r.testResults.length!==18')
    .replace('r.numPassedTests<20', 'r.numPassedTests<20||r.numPassedTests!==r.numTotalTests||!r.testResults.every(s=>s.assertionResults.length&&s.assertionResults.every(a=>a.status==="passed"))')]


ANALYTICS_WEB_STRENGTHENED_SOURCE_GUARD = '( set -euo pipefail\ntest "7e999e2b97b8776e5433d1ba2fd23dfa13f3ba9b" != "REQUIRED_COMMITTED_SOURCE_REVISION"\ntest "704841d71b7282f218b26ef230c8dd84d58edf8b" != "REQUIRED_COMMITTED_SOURCE_TREE"\ngit rev-parse HEAD | grep --fixed-strings --line-regexp \'7e999e2b97b8776e5433d1ba2fd23dfa13f3ba9b\'\ngit rev-parse \'HEAD^{tree}\' | grep --fixed-strings --line-regexp \'704841d71b7282f218b26ef230c8dd84d58edf8b\'\n) || exit 2\n'

def validate_web_checks(native):
    if [s.get('id') for s in native.get('steps', [])] == priority_check_steps('web-inventory-consumer'):
        return validate_priority_checks(native, 'web-inventory-consumer')
    steps = native.get('steps')
    require(type(steps) is list and [s.get('id') for s in steps] == WEB_CHECK_STEPS, 'WEB_EXACT_FOCUSED_CHECKS_REQUIRED')
    for step in steps:
        allowance = step.get('allowFailure', False)
        require(step.get('status') == 'SUCCESS' and not step.get('allowExitCodes') and ('exitCode' not in step or step['exitCode'] == 0) and (allowance is False or (step['id'] == 'focused-web-checks' and allowance is True)), 'WEB_CHECKS_ACTUAL_SUCCESS_REQUIRED')
    expected_args = ANALYTICS_WEB_CHECK_ARGS if native.get('source', {}).get('connectedRepository', {}).get('revision') == ANALYTICS_WEB_SOURCE else WEB_CHECK_ARGS
    strengthened_args = [expected_args[0], ANALYTICS_WEB_STRENGTHENED_SOURCE_GUARD + expected_args[1]] if native.get('source', {}).get('connectedRepository', {}).get('revision') == ANALYTICS_WEB_SOURCE else None
    require(steps[0].get('entrypoint') == 'bash' and (steps[0].get('args') == expected_args or strengthened_args is not None and steps[0].get('args') == strengthened_args) and steps[-1].get('entrypoint') == 'bash' and steps[-1].get('args') == WEB_CHECK_GATE_ARGS, 'WEB_FOCUSED_CHECKS_OR_FINAL_GATE_CHANGED')
    retention = 'gcloud storage cp --recursive /workspace/results gs://veyviz-staging-release-evidence/release-evidence/web-scoped-live-20261020/checks/' + native['id'] + '/ --project=veyviz-staging --quiet'
    task_retention = 'gcloud storage cp --recursive /workspace/results gs://veyviz-staging-release-evidence/release-evidence/analytics-last-reading-repair-20261031/web/checks/' + native['id'] + '/ --project=veyviz-staging --quiet'
    retention_args = [['-ceu', retention]] + ([['-ceu', task_retention]] if native.get('source', {}).get('connectedRepository', {}).get('revision') == ANALYTICS_WEB_SOURCE else [])
    require(steps[1].get('entrypoint') == 'bash' and steps[1].get('args') in retention_args and all(s.get('waitFor', []) == [] for s in steps), 'WEB_FOCUSED_PROOF_RETENTION_OR_ORDER_CHANGED')
# Exact immutable backend-priority qualification alternatives; no file reads at admission.
PRIORITY_CHECK_RECIPES = {'gateway-iam': {'source': '4bafc5ee2e9571a9fb33e83b9648b53437b80e42', 'steps': [{'id': 'focused-gateway-iam-checks', 'name': 'node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8', 'entrypoint': 'bash', 'env': ['CI=1', 'HUSKY=0', 'PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1', 'NODE_OPTIONS=--max-old-space-size=4096'], 'args': ['-cu', 'printf \'%s\' "$@" > /workspace/priority-gateway-iam-checks.sh\nexec bash -cu "$(cat /workspace/priority-gateway-iam-checks.sh)"', 'priority-gateway-iam-exact-payload', 'node - <<\'SOURCE\'\nconst fs = require(\'node:fs\');\nconst expected = \'4bafc5ee2e9571a9fb33e83b9648b53437b80e42\';\nlet observed = fs.readFileSync(\'.git/HEAD\', \'utf8\').trim();\nif (observed.startsWith(\'ref: \')) {\n  const ref = observed.slice(5);\n  if (!/^refs\\/[A-Za-z0-9_./-]+$/.test(ref) || ref.includes(\'..\')) throw Error(\'Invalid Git HEAD reference\');\n  const file = \'.git/\' + ref;\n  observed = fs.existsSync(file) ? fs.readFileSync(file, \'utf8\').trim()\n    : fs.readFileSync(\'.git/packed-refs\', \'utf8\').split(\'\\n\').find(line => line.endsWith(\' \' + ref))?.split(\' \')[0];\n}\nif (observed !== expected || !/^[a-f0-9]{40}$/.test(observed)) throw Error(\'Exact Cloud source revision required\');\nfs.mkdirSync(\'/workspace/results\', {recursive: true});\nfs.writeFileSync(\'/workspace/results/source-binding.actual.json\', JSON.stringify({expected, observed, exactMatch: true}));\nSOURCE\nif test "$?" != 0; then exit 1; fi\n( set -e\nnode - <<\'SELECTION\'\nconst fs=require(\'node:fs\'),crypto=require(\'node:crypto\');\nconst selection={"sourceRevision":"4bafc5ee2e9571a9fb33e83b9648b53437b80e42","groups":[{"name":"gateway","package":"@veyviz/api-gateway","directory":"services/api-gateway","tests":["src/auth/permissions.guard.spec.ts","src/auth/permissions-resolver.service.spec.ts","src/api/zones/zones.service.spec.ts","src/api/forensics/forensics.service.spec.ts","src/api/recordings/recordings.service.spec.ts","src/api/media/media.service.spec.ts","src/services/reports.service.spec.ts","src/api/cameras/cameras.service.spec.ts","src/api/cameras/camera-policy-history.spec.ts","src/common/request-audit.spec.ts","src/dto/camera-register.dto.spec.ts","src/api/live/live-sd-transcode-lease.service.spec.ts","src/api/live/live-hd-lease.service.spec.ts","src/api/iam/iam.controller.spec.ts","src/api/sites/sites.controller.spec.ts"],"requiredSuiteCount":15,"mandatoryExactTitles":["binds zone creation to its floor and always requests current owner ancestry","forwards current principal and source IP outside caller-controlled zone body","does not turn omitted update values into new defaults"],"files":[{"path":"services/api-gateway/src/auth/permissions.guard.spec.ts","relativeTestPath":"src/auth/permissions.guard.spec.ts","sha256":"89de0a4f3bc77856c3cb0db587a72fd7f24a935f5183a4d3d0644149067e8f7d"},{"path":"services/api-gateway/src/auth/permissions-resolver.service.spec.ts","relativeTestPath":"src/auth/permissions-resolver.service.spec.ts","sha256":"d0c46c63a59969bd310827e5e55352dbd9b9a588d7df45821810c92b1b336919"},{"path":"services/api-gateway/src/api/zones/zones.service.spec.ts","relativeTestPath":"src/api/zones/zones.service.spec.ts","sha256":"e8fa1d7207d94cdf38df6286420d9060012315dd125564454a53e148aabaf7c2"},{"path":"services/api-gateway/src/api/forensics/forensics.service.spec.ts","relativeTestPath":"src/api/forensics/forensics.service.spec.ts","sha256":"1a5834671a376e023857978f36c1efaffbba9abb73204bfcb32ca24922dade7a"},{"path":"services/api-gateway/src/api/recordings/recordings.service.spec.ts","relativeTestPath":"src/api/recordings/recordings.service.spec.ts","sha256":"840b7a15766b135791cc23295119b349f49d2632bdd77866bdce3fdc63907204"},{"path":"services/api-gateway/src/api/media/media.service.spec.ts","relativeTestPath":"src/api/media/media.service.spec.ts","sha256":"188a9188bf3bc28f22ee49f33a799e26c2a5e4a82f826f39acff3a10243b9925"},{"path":"services/api-gateway/src/services/reports.service.spec.ts","relativeTestPath":"src/services/reports.service.spec.ts","sha256":"b24da213a02e1133c780a12b11d3e734fa22dc33ead07ac7031baeab8370c476"},{"path":"services/api-gateway/src/api/cameras/cameras.service.spec.ts","relativeTestPath":"src/api/cameras/cameras.service.spec.ts","sha256":"5f07e146cd4baa634da2b012be9ab750204d46d53cf6b5a4099e22976ff99e1a"},{"path":"services/api-gateway/src/api/cameras/camera-policy-history.spec.ts","relativeTestPath":"src/api/cameras/camera-policy-history.spec.ts","sha256":"dc2c979fba0676a4eaf72ddbb1806adb32c4ab991acaffce32cf9761412c6810"},{"path":"services/api-gateway/src/common/request-audit.spec.ts","relativeTestPath":"src/common/request-audit.spec.ts","sha256":"f636f1afc5af4e70e77fa36b2cd859ac0c550d5b11e9dc06e4c6eb0a2ecf3937"},{"path":"services/api-gateway/src/dto/camera-register.dto.spec.ts","relativeTestPath":"src/dto/camera-register.dto.spec.ts","sha256":"91a8b704c9a218bd583700f5073eea9dae43ce3327c6a2a5a7a468191d5d8c84"},{"path":"services/api-gateway/src/api/live/live-sd-transcode-lease.service.spec.ts","relativeTestPath":"src/api/live/live-sd-transcode-lease.service.spec.ts","sha256":"6c791bfccc6ca62e6fc220c47ad392e6cbabc5c6f39838877aca2f9377a625e8"},{"path":"services/api-gateway/src/api/live/live-hd-lease.service.spec.ts","relativeTestPath":"src/api/live/live-hd-lease.service.spec.ts","sha256":"e283452245106e83fb5295064c6eb6bccb331267bc27690037d4289f518b2b64"},{"path":"services/api-gateway/src/api/iam/iam.controller.spec.ts","relativeTestPath":"src/api/iam/iam.controller.spec.ts","sha256":"deb2c7e703183c101e24f831acd3575764100ed15c08fa4c9a3cd13b19c83734"},{"path":"services/api-gateway/src/api/sites/sites.controller.spec.ts","relativeTestPath":"src/api/sites/sites.controller.spec.ts","sha256":"3ea612c52d23a56f8b78ffeb1c090036ae67bb1e086f15e3033954f156f3e455"}],"packageJsonSha256":"ad6526d5a7802abb0597cbca9a0d473967ead8ae026d37fa339064c83a50c490","declaredBuildScript":"nest build","declaredTestScript":"jest"},{"name":"iam","package":"@veyviz/iam","directory":"services/iam","tests":["src/domain/iam.authorization.hierarchy.spec.ts","src/iam.controller.spec.ts","src/domain/authorization-snapshot-signer.spec.ts"],"requiredSuiteCount":3,"mandatoryExactTitles":["authorizes zone creation through the unique current floor site, preserving IP constraints and fresh reassignment"],"files":[{"path":"services/iam/src/domain/iam.authorization.hierarchy.spec.ts","relativeTestPath":"src/domain/iam.authorization.hierarchy.spec.ts","sha256":"1b0a9ac61efcead549bd29fdb8f148daa8d6f7911b20fde405497d1092090eec"},{"path":"services/iam/src/iam.controller.spec.ts","relativeTestPath":"src/iam.controller.spec.ts","sha256":"373b66acd6099f9318524fd272cbdc15f5ac6f3ed0819fa7494d210032dc5654"},{"path":"services/iam/src/domain/authorization-snapshot-signer.spec.ts","relativeTestPath":"src/domain/authorization-snapshot-signer.spec.ts","sha256":"9e1ff64e3efc01266c6750ba6aef6491d36ec7ba8673e672bf1a81ed14e7e063"}],"packageJsonSha256":"81744eefca63685e1798701ce0a0db6ca1ee6a16a7723d22501b9c75452648f0","declaredBuildScript":"nest build","declaredTestScript":"jest"}],"caseCountPolicy":"Every natively discovered assertion required; exact observed counts retained; zero skip/todo/pending/failure.","submitted":false};\nfor(const group of selection.groups)for(const file of group.files){if(!fs.existsSync(file.path)||crypto.createHash(\'sha256\').update(fs.readFileSync(file.path)).digest(\'hex\')!==file.sha256)throw Error(\'Missing or mismatched selected test \'+file.path);}\nfs.writeFileSync(\'/workspace/results/selection.actual.json\',JSON.stringify(selection,null,2));\nSELECTION\ncorepack enable pnpm\npnpm install --frozen-lockfile --filter veyviz-hub --filter @veyviz/api-gateway... --filter @veyviz/alerts... --filter @veyviz/iam... --filter @veyviz/recordings... --filter @veyviz/topology... --filter @veyviz/internal-rpc... --filter @veyviz/data-authority...\npnpm --filter @veyviz/contracts build\npnpm --filter @veyviz/internal-rpc build\npnpm --filter @veyviz/shared build\npnpm --filter @veyviz/data-authority build\npnpm --filter @veyviz/api-gateway build\npnpm --filter @veyviz/iam build\npnpm --filter @veyviz/api-gateway exec jest --runInBand --runTestsByPath src/auth/permissions.guard.spec.ts src/auth/permissions-resolver.service.spec.ts src/api/zones/zones.service.spec.ts src/api/forensics/forensics.service.spec.ts src/api/recordings/recordings.service.spec.ts src/api/media/media.service.spec.ts src/services/reports.service.spec.ts src/api/cameras/cameras.service.spec.ts src/api/cameras/camera-policy-history.spec.ts src/common/request-audit.spec.ts src/dto/c', 'amera-register.dto.spec.ts src/api/live/live-sd-transcode-lease.service.spec.ts src/api/live/live-hd-lease.service.spec.ts src/api/iam/iam.controller.spec.ts src/api/sites/sites.controller.spec.ts --json --outputFile=/workspace/results/gateway.json\npnpm --filter @veyviz/iam exec jest --runInBand --runTestsByPath src/domain/iam.authorization.hierarchy.spec.ts src/iam.controller.spec.ts src/domain/authorization-snapshot-signer.spec.ts --json --outputFile=/workspace/results/iam.json\nnode - <<\'ASSERTIONS\'\nconst fs=require(\'node:fs\'),path=require(\'node:path\');\nconst selection=JSON.parse(fs.readFileSync(\'/workspace/results/selection.actual.json\'));const summary={sourceRevision:selection.sourceRevision,groups:{}};\nfor(const group of selection.groups){const r=JSON.parse(fs.readFileSync(\'/workspace/results/\'+group.name+\'.json\'));\nif(!r.success||r.numTotalTestSuites!==group.requiredSuiteCount||r.numPassedTestSuites!==group.requiredSuiteCount||!r.numTotalTests||r.numTotalTests!==r.numPassedTests||r.numFailedTestSuites||r.numFailedTests||r.numPendingTests||r.numTodoTests||r.testResults.length!==group.requiredSuiteCount||!r.testResults.every(s=>s.assertionResults.length&&s.assertionResults.every(a=>a.status===\'passed\')))throw Error(group.name+\' exact suites/all discovered assertions/zero skips required\');\nconst observed=r.testResults.map(s=>path.relative(\'/workspace/\'+group.directory,s.name).replaceAll(\'\\\\\',\'/\')).sort();if(JSON.stringify(observed)!==JSON.stringify([...group.tests].sort()))throw Error(group.name+\' missing or unexpected test path\');\nfor(const title of group.mandatoryExactTitles){const found=r.testResults.flatMap(s=>s.assertionResults).filter(a=>a.title===title);if(found.length!==1||found[0].status!==\'passed\')throw Error(group.name+\' mandatory assertion absent or failed: \'+title);}\nsummary.groups[group.name]={suites:r.numTotalTestSuites,cases:r.numTotalTests,passed:r.numPassedTests,skipped:r.numPendingTests};}\nfs.writeFileSync(\'/workspace/results/assertion-counts.actual.json\',JSON.stringify(summary,null,2));\nASSERTIONS\n)\nrc=$?\nprintf \'%s\' "$rc" > /workspace/results/check-status\nexit "$rc"'], 'allowFailure': True}, {'id': 'retain-focused-proof', 'name': 'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae', 'entrypoint': 'bash', 'args': ['-ceu', 'gcloud storage cp --recursive /workspace/results gs://veyviz-staging-release-evidence/product-audit-fixes-20261022/qualification/backend-priority/gateway-iam/__BUILD_ID__/ --project=veyviz-staging --quiet']}, {'id': 'require-focused-proof', 'name': 'node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8', 'entrypoint': 'bash', 'args': ['-ceu', 'test "$(cat /workspace/results/check-status)" = 0']}]}, 'topology': {'source': '740536f5a66ea037b800c2683d56697033ba894a', 'steps': [{'id': 'focused-topology-checks', 'name': 'node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8', 'entrypoint': 'bash', 'env': ['CI=1', 'HUSKY=0', 'PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1', 'NODE_OPTIONS=--max-old-space-size=4096'], 'args': ['-cu', 'node - <<\'SOURCE\'\nconst fs = require(\'node:fs\');\nconst expected = \'740536f5a66ea037b800c2683d56697033ba894a\';\nlet observed = fs.readFileSync(\'.git/HEAD\', \'utf8\').trim();\nif (observed.startsWith(\'ref: \')) {\n  const ref = observed.slice(5);\n  if (!/^refs\\/[A-Za-z0-9_./-]+$/.test(ref) || ref.includes(\'..\')) throw Error(\'Invalid Git HEAD reference\');\n  const file = \'.git/\' + ref;\n  observed = fs.existsSync(file) ? fs.readFileSync(file, \'utf8\').trim()\n    : fs.readFileSync(\'.git/packed-refs\', \'utf8\').split(\'\\n\').find(line => line.endsWith(\' \' + ref))?.split(\' \')[0];\n}\nif (observed !== expected || !/^[a-f0-9]{40}$/.test(observed)) throw Error(\'Exact Cloud source revision required\');\nfs.mkdirSync(\'/workspace/results\', {recursive: true});\nfs.writeFileSync(\'/workspace/results/source-binding.actual.json\', JSON.stringify({expected, observed, exactMatch: true}));\nSOURCE\nif test "$?" != 0; then exit 1; fi\n( set -e\nnode - <<\'SELECTION\'\nconst fs=require(\'node:fs\'),crypto=require(\'node:crypto\');\nconst selection={"sourceRevision":"740536f5a66ea037b800c2683d56697033ba894a","groups":[{"name":"topology","package":"@veyviz/topology","directory":"services/topology","tests":["src/services/topology-reference-validation.service.spec.ts","src/services/zones.service.spec.ts","src/services/iam-authorization.client.spec.ts","src/domains/topology/topology.service.spec.ts","src/services/tenant-isolation-upserts.spec.ts","src/services/cameras.service.spec.ts","src/services/cameras.ai-rule-intents.spec.ts","src/services/cameras.registry.spec.ts","src/services/sites.service.spec.ts"],"requiredSuiteCount":9,"mandatoryExactTitles":["resolves zone creation from exactly one tenant floor and active site","preserves moves with grants on both sites and passes the owner snapshot outside the request body","preserves authorized new and same-parent edits","supports an unassigned camera being assigned and a new registration","preserves explicit new-site intent for the tenant-wide creation authorization"],"files":[{"path":"services/topology/src/services/topology-reference-validation.service.spec.ts","relativeTestPath":"src/services/topology-reference-validation.service.spec.ts","sha256":"f4248c4a8c6caacb89ee981a06ea80f6ab1ec4c5ea9bedd48af30ec92645436f"},{"path":"services/topology/src/services/zones.service.spec.ts","relativeTestPath":"src/services/zones.service.spec.ts","sha256":"e3fb73c831cab1b5afaa918b8b18b9673e1f91b44e415e4d02c9227764fb5e36"},{"path":"services/topology/src/services/iam-authorization.client.spec.ts","relativeTestPath":"src/services/iam-authorization.client.spec.ts","sha256":"05e93569c4146fd2b5a57c019b2a71a7710f9aa7358fcd3e656c75f010900ff9"},{"path":"services/topology/src/domains/topology/topology.service.spec.ts","relativeTestPath":"src/domains/topology/topology.service.spec.ts","sha256":"570d39ec51443ec31d1cfad4dc0cfeb0c0c03cb2430400db53647dc2fc580337"},{"path":"services/topology/src/services/tenant-isolation-upserts.spec.ts","relativeTestPath":"src/services/tenant-isolation-upserts.spec.ts","sha256":"c5b87757adc4166b7ea71643c8129b92eaf471430b85bc47b626c7d4864bd81a"},{"path":"services/topology/src/services/cameras.service.spec.ts","relativeTestPath":"src/services/cameras.service.spec.ts","sha256":"ca360303368e14fb2c15497dae51da491bf5223f52f30d54758a38b439cb4a11"},{"path":"services/topology/src/services/cameras.ai-rule-intents.spec.ts","relativeTestPath":"src/services/cameras.ai-rule-intents.spec.ts","sha256":"e3e2323c3adc702f4183f9d2543882603d02d0dcfeef43bda319b5f101971f29"},{"path":"services/topology/src/services/cameras.registry.spec.ts","relativeTestPath":"src/services/cameras.registry.spec.ts","sha256":"2ea803f688bc05092f1d3465976794baba9d6ed64a60c30b18e7c76216d857f5"},{"path":"services/topology/src/services/sites.service.spec.ts","relativeTestPath":"src/services/sites.service.spec.ts","sha256":"d00797a26ae0b9ad3fcffcf2f3ee6e6ccec73567a195ad128a69d56c3795d925"}],"packageJsonSha256":"553068da8ffb56775824e80333414af47b3011768ad875c44fb243311b4aa446","declaredBuildScript":"nest build","declaredTestScript":"pnpm --filter @veyviz/contracts run build && jest"}],"caseCountPolicy":"Every natively discovered assertion required; exact observed counts retained; zero skip/todo/pending/failure.","submitted":false};\nfor(const group of selection.groups)for(const file of group.files){if(!fs.existsSync(file.path)||crypto.createHash(\'sha256\').update(fs.readFileSync(file.path)).digest(\'hex\')!==file.sha256)throw Error(\'Missing or mismatched selected test \'+file.path);}\nfs.writeFileSync(\'/workspace/results/selection.actual.json\',JSON.stringify(selection,null,2));\nSELECTION\ncorepack enable pnpm\npnpm install --frozen-lockfile --filter veyviz-hub --filter @veyviz/topology... --filter @veyviz/iam... --filter @veyviz/internal-rpc... --filter @veyviz/data-authority...\npnpm --filter @veyviz/contracts build\npnpm --filter @veyviz/internal-rpc build\npnpm --filter @veyviz/shared build\npnpm --filter @veyviz/data-authority build\npnpm --filter @veyviz/topology build\npnpm --filter @veyviz/topology exec jest --runInBand --runTestsByPath src/services/topology-reference-validation.service.spec.ts src/services/zones.service.spec.ts src/services/iam-authorization.client.spec.ts src/domains/topology/topology.service.spec.ts src/services/tenant-isolation-upserts.spec.ts src/services/cameras.service.spec.ts src/services/cameras.ai-rule-intents.spec.ts src/services/cameras.registry.spec.ts src/services/sites.service.spec.ts --json --outputFile=/workspace/results/topology.json\nnode - <<\'ASSERTIONS\'\nconst fs=require(\'node:fs\'),path=require(\'node:path\');\nconst selection=JSON.parse(fs.readFileSync(\'/workspace/results/selection.actual.json\'));const summary={sourceRevision:selection.sourceRevision,groups:{}};\nfor(const group of selection.groups){const r=JSON.parse(fs.readFileSync(\'/workspace/results/\'+group.name+\'.json\'));\nif(!r.success||r.numTotalTestSuites!==group.requiredSuiteCount||r.numPassedTestSuites!==group.requiredSuiteCount||!r.numTotalTests||r.numTotalTests!==r.numPassedTests||r.numFailedTestSuites||r.numFailedTests||r.numPendingTests||r.numTodoTests||r.testResults.length!==group.requiredSuiteCount||!r.testResults.every(s=>s.assertionResults.length&&s.assertionResults.every(a=>a.status===\'passed\')))throw Error(group.name+\' exact suites/all discovered assertions/zero skips required\');\nconst observed=r.testResults.map(s=>path.relative(\'/workspace/\'+group.directory,s.name).replaceAll(\'\\\\\',\'/\')).sort();if(JSON.stringify(observed)!==JSON.stringify([...group.tests].sort()))throw Error(group.name+\' missing or unexpected test path\');\nfor(const title of group.mandatoryExactTitles){const found=r.testResults.flatMap(s=>s.assertionResults).filter(a=>a.title===title);if(found.length!==1||found[0].status!==\'passed\')throw Error(group.name+\' mandatory assertion absent or failed: \'+title);}\nsummary.groups[group.name]={suites:r.numTotalTestSuites,cases:r.numTotalTests,passed:r.numPassedTests,skipped:r.numPendingTests};}\nfs.writeFileSync(\'/workspace/results/assertion-counts.actual.json\',JSON.stringify(summary,null,2));\nASSERTIONS\n)\nrc=$?\nprintf \'%s\' "$rc" > /workspace/results/check-status\nexit "$rc"'], 'allowFailure': True}, {'id': 'retain-focused-proof', 'name': 'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae', 'entrypoint': 'bash', 'args': ['-ceu', 'gcloud storage cp --recursive /workspace/results gs://veyviz-staging-release-evidence/product-audit-fixes-20261022/qualification/backend-priority/topology/__BUILD_ID__/ --project=veyviz-staging --quiet']}, {'id': 'require-focused-proof', 'name': 'node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8', 'entrypoint': 'bash', 'args': ['-ceu', 'test "$(cat /workspace/results/check-status)" = 0']}]}, 'web-inventory-consumer': {'source': '4bafc5ee2e9571a9fb33e83b9648b53437b80e42', 'steps': [{'id': 'focused-web-inventory-consumer-checks', 'name': 'node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8', 'entrypoint': 'bash', 'env': ['CI=1', 'HUSKY=0', 'PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1', 'NODE_OPTIONS=--max-old-space-size=4096'], 'args': ['-cu', 'node - <<\'SOURCE\'\nconst fs = require(\'node:fs\');\nconst expected = \'4bafc5ee2e9571a9fb33e83b9648b53437b80e42\';\nlet observed = fs.readFileSync(\'.git/HEAD\', \'utf8\').trim();\nif (observed.startsWith(\'ref: \')) {\n  const ref = observed.slice(5);\n  if (!/^refs\\/[A-Za-z0-9_./-]+$/.test(ref) || ref.includes(\'..\')) throw Error(\'Invalid Git HEAD reference\');\n  const file = \'.git/\' + ref;\n  observed = fs.existsSync(file) ? fs.readFileSync(file, \'utf8\').trim()\n    : fs.readFileSync(\'.git/packed-refs\', \'utf8\').split(\'\\n\').find(line => line.endsWith(\' \' + ref))?.split(\' \')[0];\n}\nif (observed !== expected || !/^[a-f0-9]{40}$/.test(observed)) throw Error(\'Exact Cloud source revision required\');\nfs.mkdirSync(\'/workspace/results\', {recursive: true});\nfs.writeFileSync(\'/workspace/results/source-binding.actual.json\', JSON.stringify({expected, observed, exactMatch: true}));\nSOURCE\nif test "$?" != 0; then exit 1; fi\n( set -e\nnode - <<\'SELECTION\'\nconst fs=require(\'node:fs\'),crypto=require(\'node:crypto\');\nconst selection={"sourceRevision":"4bafc5ee2e9571a9fb33e83b9648b53437b80e42","groups":[{"name":"web-inventory","package":"@veyviz/web","directory":"apps/web","tests":["app/[locale]/inventory/inventory-presentation.spec.ts"],"requiredSuiteCount":1,"mandatoryExactTitles":["renders zero, singular and plural counts with the actual message translator"],"files":[{"path":"apps/web/app/[locale]/inventory/inventory-presentation.spec.ts","relativeTestPath":"app/[locale]/inventory/inventory-presentation.spec.ts","sha256":"edfbd93a29d88cfb2fd59a6c85345eb1229952a12ba8891619262e8219a9eeb9"}],"packageJsonSha256":"a958195a72a37244492d643baf753b51cf49f612f1f68da7f525a6b1267405d4","declaredBuildScript":"next build","declaredTestScript":"jest"},{"name":"web-live","package":"@veyviz/web","directory":"apps/web","tests":["components/sd-preview-ticket-access.spec.ts","components/live/sd-playback-surface.spec.ts","components/webrtc/WebRTCPlayer.spec.ts"],"requiredSuiteCount":3,"requiredCaseCount":42,"mandatoryExactTitles":[],"files":[{"path":"apps/web/components/sd-preview-ticket-access.spec.ts","relativeTestPath":"components/sd-preview-ticket-access.spec.ts","sha256":"f14404f6f833fc85133b740d55cdbd64c6557c9220762d89db0e84e548ca5dfa"},{"path":"apps/web/components/live/sd-playback-surface.spec.ts","relativeTestPath":"components/live/sd-playback-surface.spec.ts","sha256":"1210a1462a87fe5d1909155bc442cd354c6da8daa61381643de472523e144d9c"},{"path":"apps/web/components/webrtc/WebRTCPlayer.spec.ts","relativeTestPath":"components/webrtc/WebRTCPlayer.spec.ts","sha256":"73baccec2b22a711304566dd641cde8c7342ee423dde4d104e97da529c9b1361"}]}],"caseCountPolicy":"Every natively discovered assertion required; exact observed counts retained; zero skip/todo/pending/failure.","submitted":false};\nfor(const group of selection.groups)for(const file of group.files){if(!fs.existsSync(file.path)||crypto.createHash(\'sha256\').update(fs.readFileSync(file.path)).digest(\'hex\')!==file.sha256)throw Error(\'Missing or mismatched selected test \'+file.path);}\nfs.writeFileSync(\'/workspace/results/selection.actual.json\',JSON.stringify(selection,null,2));\nSELECTION\ncorepack enable pnpm\npnpm install --frozen-lockfile --filter veyviz-hub --filter @veyviz/web... --filter @veyviz/internal-rpc... --filter @veyviz/data-authority...\npnpm --filter @veyviz/contracts build\npnpm --filter @veyviz/internal-rpc build\npnpm --filter @veyviz/shared build\npnpm --filter @veyviz/data-authority build\npnpm --filter @veyviz/web exec tsc --noEmit\npnpm --filter @veyviz/web exec jest --runInBand --runTestsByPath \'app/[locale]/inventory/inventory-presentation.spec.ts\' --json --outputFile=/workspace/results/web-inventory.json\npnpm --filter @veyviz/web exec jest --runInBand --runTestsByPath components/sd-preview-ticket-access.spec.ts components/live/sd-playback-surface.spec.ts components/webrtc/WebRTCPlayer.spec.ts --json --outputFile=/workspace/results/web-live.json\nnode - <<\'ASSERTIONS\'\nconst fs=require(\'node:fs\'),path=require(\'node:path\');\nconst selection=JSON.parse(fs.readFileSync(\'/workspace/results/selection.actual.json\'));const summary={sourceRevision:selection.sourceRevision,groups:{}};\nfor(const group of selection.groups){const r=JSON.parse(fs.readFileSync(\'/workspace/results/\'+group.name+\'.json\'));\nif((group.requiredCaseCount&&r.numTotalTests!==group.requiredCaseCount)||!r.success||r.numTotalTestSuites!==group.requiredSuiteCount||r.numPassedTestSuites!==group.requiredSuiteCount||!r.numTotalTests||r.numTotalTests!==r.numPassedTests||r.numFailedTestSuites||r.numFailedTests||r.numPendingTests||r.numTodoTests||r.testResults.length!==group.requiredSuiteCount||!r.testResults.every(s=>s.assertionResults.length&&s.assertionResults.every(a=>a.status===\'passed\')))throw Error(group.name+\' exact suites/all discovered assertions/zero skips required\');\nconst observed=r.testResults.map(s=>path.relative(\'/workspace/\'+group.directory,s.name).replaceAll(\'\\\\\',\'/\')).sort();if(JSON.stringify(observed)!==JSON.stringify([...group.tests].sort()))throw Error(group.name+\' missing or unexpected test path\');\nfor(const title of group.mandatoryExactTitles){const found=r.testResults.flatMap(s=>s.assertionResults).filter(a=>a.title===title);if(found.length!==1||found[0].status!==\'passed\')throw Error(group.name+\' mandatory assertion absent or failed: \'+title);}\nsummary.groups[group.name]={suites:r.numTotalTestSuites,cases:r.numTotalTests,passed:r.numPassedTests,skipped:r.numPendingTests};}\nfs.writeFileSync(\'/workspace/results/assertion-counts.actual.json\',JSON.stringify(summary,null,2));\nASSERTIONS\n)\nrc=$?\nprintf \'%s\' "$rc" > /workspace/results/check-status\nexit "$rc"'], 'allowFailure': True}, {'id': 'retain-focused-proof', 'name': 'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae', 'entrypoint': 'bash', 'args': ['-ceu', 'gcloud storage cp --recursive /workspace/results gs://veyviz-staging-release-evidence/product-audit-fixes-20261022/qualification/backend-priority/web-inventory-consumer/__BUILD_ID__/ --project=veyviz-staging --quiet']}, {'id': 'require-focused-proof', 'name': 'node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8', 'entrypoint': 'bash', 'args': ['-ceu', 'test "$(cat /workspace/results/check-status)" = 0']}]}}


def priority_check_steps(name):
    return [s['id'] for s in PRIORITY_CHECK_RECIPES[name]['steps']]


def validate_priority_checks(native, name):
    recipe = PRIORITY_CHECK_RECIPES[name]
    require(native.get('source', {}).get('connectedRepository', {}).get('revision') == recipe['source'] and native.get('substitutions', {}).get('_SOURCE_REVISION') == recipe['source'], 'PRIORITY_FOCUSED_SOURCE_CHANGED')
    steps = native.get('steps')
    require(type(steps) is list and [s.get('id') for s in steps] == priority_check_steps(name), 'PRIORITY_EXACT_FOCUSED_CHECKS_REQUIRED')
    for index, (step, expected) in enumerate(zip(steps, recipe['steps'])):
        require(step.get('status') == 'SUCCESS' and step.get('allowFailure', False) is (index == 0) and not step.get('allowExitCodes') and ('exitCode' not in step or step['exitCode'] == 0), 'PRIORITY_ACTUAL_SUCCESS_REQUIRED')
        require(all(step.get(k, [] if k in ['env', 'waitFor'] else '') == expected.get(k, [] if k in ['env', 'waitFor'] else '') for k in ['name', 'entrypoint', 'env', 'waitFor', 'dir']) and not step.get('secretEnv'), 'PRIORITY_BUILDERS_ENV_OR_ORDER_CHANGED')
        require(step.get('args') == [a.replace('__BUILD_ID__', native['id']) for a in expected['args']], 'PRIORITY_RECIPE_RETENTION_OR_GATE_CHANGED')
        require(all(len(a.encode('utf-8')) <= 10000 for a in step['args']), 'PRIORITY_ARGUMENT_BYTE_LIMIT_EXCEEDED')


def operator_check_steps(gateway=False, web=False, alerts=False, topology=False, iam=False, checks=None):
    if iam or (gateway and checks and [s.get('id') for s in checks.get('steps', [])] == priority_check_steps('gateway-iam')):
        return priority_check_steps('gateway-iam')
    if web and checks and [s.get('id') for s in checks.get('steps', [])] == priority_check_steps('web-inventory-consumer'):
        return priority_check_steps('web-inventory-consumer')
    return ['dependencies', 'gateway'] if gateway else WEB_CHECK_STEPS if web else ALERTS_CHECK_STEPS if alerts else TOPOLOGY_CHECK_STEPS if topology else OPERATOR_CHECK_STEPS


def priority_checks_selected(checks):
    ids = [s.get('id') for s in checks.get('steps', [])]
    return ids in [priority_check_steps('gateway-iam'), priority_check_steps('web-inventory-consumer')] or (ids == TOPOLOGY_CHECK_STEPS and checks.get('source', {}).get('connectedRepository', {}).get('revision') == PRIORITY_CHECK_RECIPES['topology']['source'])


OPERATOR_IMAGE_SERVICES = ['web', 'api-gateway', 'alerts-service', 'mobile-experience-service', 'reports-service', 'topology-service']
OPERATOR_IMAGE_BUILD_STEPS = ['verify-release-provenance', 'buildx'] + OPERATOR_IMAGE_SERVICES
OPERATOR_PRODUCT_CHECKS = ['topology', 'alerts', 'gateway', 'mobile-experience', 'reports', 'web', 'mobile']
OPERATOR_CHECK_STEPS = ['stage-guard-fixtures', 'dependencies'] + OPERATOR_PRODUCT_CHECKS + ['release-guards', 'require-checks']
OPERATOR_FIXTURE_STAGE = {'id': 'stage-guard-fixtures', 'name': 'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae', 'entrypoint': 'bash', 'args': ['-ceu', "gcloud storage cp 'gs://veyviz-staging_cloudbuild/source/reports-qualified-image-only-4c81d8a11c28976ab18f3be2ce24f39b2e5997110f59b457fe21b9a5ea1204e7.tar.gz#1792477223291405' /workspace/legacy-guard-fixtures.tar.gz --quiet\necho '4c81d8a11c28976ab18f3be2ce24f39b2e5997110f59b457fe21b9a5ea1204e7  /workspace/legacy-guard-fixtures.tar.gz' | sha256sum --check --strict\ntar -xzf /workspace/legacy-guard-fixtures.tar.gz -C /workspace --wildcards 'prospective-gate-policy.actual.json' 'prospective-policy-evidence/*' 'prospective-source/*'"]}
OPERATOR_CHECK_GATE_ARGS = ['-e', '''const fs=require('fs');const ids=["topology","alerts","gateway","mobile-experience","reports","web","mobile"];const results=ids.map(id=>({id,exit:fs.existsSync('/workspace/label-checks/'+id+'.exit')?fs.readFileSync('/workspace/label-checks/'+id+'.exit','utf8').trim():'missing'}));console.log(JSON.stringify(results));if(results.some(x=>x.exit!=='0'))process.exit(1);''']


JPEG_FIXTURE_PATHS = ['prospective-gate-policy.actual.json', 'prospective-policy-evidence/collect-six.py', 'prospective-policy-evidence/controller.actual.json', 'prospective-policy-evidence/current-125.private.json', 'prospective-policy-evidence/current-126.private.json', 'prospective-policy-evidence/current-127.private.json', 'prospective-policy-evidence/current-128.private.json', 'prospective-policy-evidence/current-49.private.json', 'prospective-policy-evidence/current-53.private.json', 'prospective-policy-evidence/old-125.private.json', 'prospective-policy-evidence/old-126.private.json', 'prospective-policy-evidence/old-127.private.json', 'prospective-policy-evidence/old-128.private.json', 'prospective-policy-evidence/old-49.private.json', 'prospective-policy-evidence/old-53.private.json', 'prospective-policy-evidence/provider.actual.json', 'prospective-policy-evidence/six-current-drift.safe.json', 'prospective-policy-evidence/source-pins.actual.json', 'prospective-source/deploy/helm/veyviz-hub/templates/autoscaling-hpa.yaml', 'prospective-source/deploy/helm/veyviz-hub/templates/runtime-config-generated-skeletons.yaml', 'prospective-source/deploy/helm/veyviz-hub/templates/runtime-config-request.yaml', 'prospective-source/libs/runtime-config/src/configmaps.ts', 'prospective-source/services/runtime-config-controller/src/k8s/client.ts']


def jpeg_check_recipe(revision, build_id='$BUILD_ID'):
    require(is_hash(revision, 40), 'JPEG_CHECK_SOURCE_REQUIRED')
    stage = copy.deepcopy(OPERATOR_FIXTURE_STAGE)
    stage['args'][1] += "\npython3 - <<'FIXTURE_PERMISSIONS'\n" + """import hashlib, json, os
from pathlib import Path
root=Path('/workspace')
files=""" + json.dumps(JPEG_FIXTURE_PATHS) + """
parents=set()
for name in files:
    file=root/name
    assert file.is_file() and not file.is_symlink()
    digest=hashlib.sha256(file.read_bytes()).digest()
    os.chown(file,65532,-1);os.chmod(file,0o400)
    assert hashlib.sha256(file.read_bytes()).digest()==digest
    parent=file.parent
    while parent!=root:
        assert parent.is_dir() and not parent.is_symlink()
        parents.add(parent);parent=parent.parent
for parent in parents:
    os.chown(parent,65532,-1);os.chmod(parent,0o500)
print(json.dumps({'jobFixtureFiles':len(files),'readOwnerUid':65532,'bytesUnchanged':True}))
FIXTURE_PERMISSIONS
"""
    repo = Path(__file__).resolve().parents[2]
    replacements = {}
    for name in JPEG_CONTROL_BASE_BLOBS:
        raw = (repo / name).read_bytes()
        replacements[name] = hashlib.sha1(b'blob ' + str(len(raw)).encode() + b'\0' + raw).hexdigest()
    source = r"""const fs=require('node:fs'),cp=require('node:child_process'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const expected=__REVISION__,parent=__PARENT__,rootTree=__TREE__,oldBlobs=__OLD__,newBlobs=__NEW__;
const git=(args,env=process.env)=>cp.execFileSync('git',args,{encoding:'utf8',env}).trim();
if(git(['rev-parse','HEAD'])!==expected)throw Error('Exact check-source HEAD required');
const parents=[...git(['cat-file','-p','HEAD']).matchAll(/^parent ([a-f0-9]{40})$/gm)].map(m=>m[1]);
if(parents.length!==1||parents[0]!==parent)throw Error('Check source must be direct child of fixed image source');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'jpeg-git-index-')),env={...process.env,GIT_INDEX_FILE:path.join(tmp,'index')};
try{
 git(['read-tree','HEAD'],env);
 for(const [name,blob]of Object.entries(newBlobs)){
  const entry=git(['ls-files','--stage','--',name],env);
  if(entry!=='100644 '+blob+' 0\t'+name)throw Error('Reviewed control blob or mode changed: '+name);
  const raw=fs.readFileSync(name),actual=crypto.createHash('sha1').update(Buffer.from('blob '+raw.length+'\0')).update(raw).digest('hex');
  if(actual!==blob)throw Error('Checked control bytes changed: '+name);
  git(['update-index','--cacheinfo','100644,'+oldBlobs[name]+','+name],env);
 }
 if(git(['write-tree','--missing-ok'],env)!==rootTree)throw Error('Non-control source tree differs from fixed image source');
 fs.writeFileSync('/workspace/jpeg-checks/source-equivalence.actual.json',JSON.stringify({complete:true,checkSource:expected,imageSource:parent,normalizedTree:rootTree,reviewedControls:newBlobs}));
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
""".replace('__REVISION__', json.dumps(revision)).replace('__PARENT__', json.dumps(JPEG_IMAGE_SOURCE)).replace('__TREE__', json.dumps(JPEG_IMAGE_TREE)).replace('__OLD__', json.dumps(JPEG_CONTROL_BASE_BLOBS, sort_keys=True)).replace('__NEW__', json.dumps(replacements, sort_keys=True))
    node = """set -eu
node --check tools/deploy/reports-image-update.cjs
node --check tools/deploy/reports-image-update.test.cjs
node - <<'SOURCE'
""" + source + """
SOURCE
node - <<'INPUTS'
const fs=require('node:fs');const paths=['services/api-gateway/src/api/internal/live-preview.controller.spec.ts','services/api-gateway/src/api/live/live-control.client.spec.ts','services/api-gateway/src/services/rtsp-auth.reader-registration.spec.ts','services/api-gateway/src/auth/oidc.guard.spec.ts','services/api-gateway/src/auth/live-transcoder-internal.guard.spec.ts','services/api-gateway/src/api/internal/live-transcoder.controller.spec.ts','services/api-gateway/src/services/rtsp-auth.service.spec.ts','services/api-gateway/src/api-domain.module.spec.ts','services/api-gateway/src/api/internal/rtsp-auth.controller.spec.ts','tools/deploy/mobile-csa-bridge-control.test.py','tools/deploy/reports-image-update.test.cjs','services/cloud-processor/tests/test_main.py','services/runtime-config-refresher/src/renderers.test.mjs'];for(const path of paths)if(!fs.statSync(path).isFile())throw Error('Missing test input '+path);fs.writeFileSync('/workspace/jpeg-checks/omissions.actual.json',JSON.stringify([{suite:'services/runtime-config-controller/test/ai-sync.mock-e2e.test.mjs',reason:'Unchanged suite imports Topology; existing Topology source compile errors prevent this unrelated integration check. All changed ACL renderer tests retained.',passed:false}]));
INPUTS
corepack enable pnpm
pnpm install --frozen-lockfile --filter veyviz-hub --filter @veyviz/api-gateway... --filter @veyviz/runtime-config-controller... --filter @veyviz/runtime-config-refresher...
pnpm --filter @veyviz/contracts build
pnpm --filter @veyviz/internal-rpc build
pnpm --filter @veyviz/shared build
pnpm --filter @veyviz/runtime-config build
pnpm --filter @veyviz/runtime-config-controller build
pnpm --filter @veyviz/api-gateway build
pnpm --filter @veyviz/api-gateway exec jest --runInBand --runTestsByPath src/api/internal/live-preview.controller.spec.ts src/api/live/live-control.client.spec.ts src/services/rtsp-auth.reader-registration.spec.ts src/auth/oidc.guard.spec.ts src/auth/live-transcoder-internal.guard.spec.ts src/api/internal/live-transcoder.controller.spec.ts src/services/rtsp-auth.service.spec.ts src/api-domain.module.spec.ts src/api/internal/rtsp-auth.controller.spec.ts --json --outputFile=/workspace/jpeg-checks/gateway.json
node --test services/runtime-config-controller/test/authority-controller.test.mjs services/runtime-config-controller/test/authority-store.test.mjs services/runtime-config-controller/test/health-auth.test.mjs services/runtime-config-controller/test/k8s-apply.test.mjs services/runtime-config-controller/test/k8s-client-node-adapter.test.mjs services/runtime-config-controller/test/reconcile.test.mjs services/runtime-config-controller/test/sd-demand-controller.test.mjs services/runtime-config-controller/test/sd-demand-source.test.mjs services/runtime-config-controller/test/startup.test.mjs services/runtime-config-controller/test/stream-policy-owner.test.mjs services/runtime-config-controller/test/tenant-purge.test.mjs services/runtime-config-controller/test/topology-source.test.mjs libs/runtime-config/test/*.test.mjs services/runtime-config-refresher/src/renderers.test.mjs > /workspace/jpeg-checks/controller.tap
node tools/deploy/reports-image-update.test.cjs > /workspace/jpeg-checks/release-guards.json
node - <<'ASSERTIONS'
const fs=require('node:fs'),r=JSON.parse(fs.readFileSync('/workspace/jpeg-checks/gateway.json')),tap=fs.readFileSync('/workspace/jpeg-checks/controller.tap','utf8');if(!r.success||r.numTotalTestSuites!==9||r.numPassedTestSuites!==9||!r.numTotalTests||r.numPassedTests!==r.numTotalTests||r.numFailedTests||r.numPendingTests||r.numTodoTests||!r.testResults.every(s=>s.assertionResults.length&&s.assertionResults.every(a=>a.status==='passed')))throw Error('All Gateway assertions required');for(const key of ['fail','skipped','todo'])if(!new RegExp('^# '+key+' 0$','m').test(tap))throw Error('All controller assertions required');if(!/^# pass [1-9][0-9]*$/m.test(tap))throw Error('Controller assertions missing');fs.writeFileSync('/workspace/jpeg-checks/node.complete.json',JSON.stringify({gatewayCases:r.numTotalTests,controllerCases:Number(tap.match(/^# pass ([0-9]+)$/m)[1]),complete:true}));
ASSERTIONS
"""
    node = """set +e
mkdir -p /workspace/jpeg-checks
chmod 1777 /workspace/jpeg-checks
(
""" + node + """
) > >(tee /workspace/jpeg-checks/node.log) 2>&1
status=$?
printf '%s' "$status" > /workspace/jpeg-checks/node.exit
exit "$status"
"""
    python = """import contextlib, json, os, pathlib, subprocess, sys, tempfile, traceback, unittest
sys.dont_write_bytecode=True
proof=pathlib.Path('/workspace/jpeg-checks')
status=1
log_path=proof/'python.log'
with log_path.open('w') as log:
    try:
        with contextlib.redirect_stdout(log), contextlib.redirect_stderr(log), tempfile.TemporaryDirectory(prefix='jpeg-python-') as target:
            assert os.getuid()==65532, 'Pinned nonroot Python UID required'
            fixture_files=['prospective-gate-policy.actual.json', 'prospective-policy-evidence/collect-six.py', 'prospective-policy-evidence/controller.actual.json', 'prospective-policy-evidence/current-125.private.json', 'prospective-policy-evidence/current-126.private.json', 'prospective-policy-evidence/current-127.private.json', 'prospective-policy-evidence/current-128.private.json', 'prospective-policy-evidence/current-49.private.json', 'prospective-policy-evidence/current-53.private.json', 'prospective-policy-evidence/old-125.private.json', 'prospective-policy-evidence/old-126.private.json', 'prospective-policy-evidence/old-127.private.json', 'prospective-policy-evidence/old-128.private.json', 'prospective-policy-evidence/old-49.private.json', 'prospective-policy-evidence/old-53.private.json', 'prospective-policy-evidence/provider.actual.json', 'prospective-policy-evidence/six-current-drift.safe.json', 'prospective-policy-evidence/source-pins.actual.json', 'prospective-source/deploy/helm/veyviz-hub/templates/autoscaling-hpa.yaml', 'prospective-source/deploy/helm/veyviz-hub/templates/runtime-config-generated-skeletons.yaml', 'prospective-source/deploy/helm/veyviz-hub/templates/runtime-config-request.yaml', 'prospective-source/libs/runtime-config/src/configmaps.ts', 'prospective-source/services/runtime-config-controller/src/k8s/client.ts']
            for name in fixture_files:
                pathlib.Path('/workspace',name).read_bytes()
            (proof/'fixture-readability.actual.json').write_text(json.dumps({'uid':os.getuid(),'readable':len(fixture_files),'complete':len(fixture_files)==23}))
            subprocess.run([sys.executable,'-m','pip','install','--disable-pip-version-check','--no-cache-dir','--target='+target,'paho-mqtt==1.6.1','Pillow==12.2.0'],check=True,stdout=log,stderr=subprocess.STDOUT)
            sys.path.insert(0,target)
            suite=unittest.TestSuite()
            for filename in ['tools/deploy/mobile-csa-bridge-control.test.py','services/cloud-processor/tests/test_main.py']:
                import importlib.util
                spec=importlib.util.spec_from_file_location('jpeg_'+str(len(suite._tests)),filename)
                module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
                loaded=unittest.defaultTestLoader.loadTestsFromModule(module)
                if loaded.countTestCases()==0: raise AssertionError('Missing test cases')
                suite.addTests(loaded)
            result=unittest.TextTestRunner(verbosity=1,stream=log).run(suite)
            if not result.wasSuccessful() or result.skipped: raise AssertionError('All Python assertions required')
            (proof/'python.complete.json').write_text(json.dumps({'cases':result.testsRun,'complete':True,'skips':len(result.skipped)}))
            status=0
    except BaseException:
        traceback.print_exc(file=log)
    finally:
        (proof/'python.exit').write_text(str(status))
sys.stdout.write(log_path.read_text())
raise SystemExit(status)
"""
    return [stage,
            {'id': 'jpeg-node-checks', 'name': TOPOLOGY_CHECK_BUILDERS[0], 'entrypoint': 'bash', 'args': ['-ceu', node], 'env': ['CI=1', 'HUSKY=0', 'PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1', 'NODE_OPTIONS=--max-old-space-size=4096', 'PROJECT_ID=veyviz-staging', 'BUILD_ID=' + build_id], 'allowFailure': True},
            {'id': 'jpeg-python-checks', 'name': 'cgr.dev/chainguard/python@sha256:073219a510343c070f74fd1fd7100b9e599cf68eb1536be8ebd4c0b170ede589', 'entrypoint': 'python', 'args': ['-c', python], 'env': ['PROJECT_ID=veyviz-staging', 'BUILD_ID=' + build_id, 'PYTHONDONTWRITEBYTECODE=1'], 'allowFailure': True},
            {'id': 'retain-jpeg-checks', 'name': TOPOLOGY_CHECK_BUILDERS[1], 'entrypoint': 'bash', 'args': ['-ceu', 'gcloud storage cp --recursive /workspace/jpeg-checks gs://veyviz-staging-release-evidence/customer-handover-20261024/jpeg-checks/' + build_id + '/ --project=veyviz-staging --quiet']},
            {'id': 'require-jpeg-checks', 'name': TOPOLOGY_CHECK_BUILDERS[0], 'entrypoint': 'node', 'args': ['-e', "const fs=require('fs');const eq=JSON.parse(fs.readFileSync('/workspace/jpeg-checks/source-equivalence.actual.json'));if(eq.complete!==true||eq.imageSource!=='4585582394485b2ec0800df0f26c89cb20f26fd6'||eq.normalizedTree!=='77eca196f68c719bcfe7af1f78fdc8cbbc396539')throw Error('Whole-source equivalence missing');for(const file of ['node','python'])if(fs.readFileSync('/workspace/jpeg-checks/'+file+'.exit','utf8')!=='0'||JSON.parse(fs.readFileSync('/workspace/jpeg-checks/'+file+'.complete.json')).complete!==true)throw Error('Missing proof');"]}]


def validate_jpeg_checks(native, revision):
    require(native.get('projectId') == 'veyviz-staging' and native.get('status') == 'SUCCESS' and native.get('source', {}).get('connectedRepository', {}).get('revision') == revision and native.get('substitutions', {}).get('_SOURCE_REVISION') == revision, 'JPEG_NATIVE_CHECK_SOURCE_REQUIRED')
    expected = jpeg_check_recipe(revision, native['id'])
    steps = native.get('steps')
    require(type(steps) is list and len(steps) == len(expected), 'JPEG_CHECK_CLOSURE_REQUIRED')
    for actual, recipe in zip(steps, expected):
        require(actual.get('status') == 'SUCCESS' and actual.get('allowFailure', False) is recipe.get('allowFailure', False) and not actual.get('allowExitCodes') and actual.get('exitCode', 0) == 0, 'JPEG_CHECK_SUCCESS_REQUIRED')
        require(all(actual.get(k, [] if k == 'env' else None) == recipe.get(k, [] if k == 'env' else None) for k in ['id', 'name', 'entrypoint', 'args', 'env']), 'JPEG_CHECK_RECIPE_CHANGED')
        require(not actual.get('waitFor') and not actual.get('dir') and not actual.get('secretEnv'), 'JPEG_CHECK_ORDER_CHANGED')


def validate_operator_checks(native):
    steps = native.get('steps')
    require(type(steps) is list and [s.get('id') for s in steps] == OPERATOR_CHECK_STEPS, 'OPERATOR_CHECKS_EXACT_ELEVEN_REQUIRED')
    for step in steps:
        allowance = step.get('allowFailure', False)
        require(step.get('status') == 'SUCCESS' and not step.get('allowExitCodes') and ('exitCode' not in step or step['exitCode'] == 0) and (allowance is False or (step['id'] in OPERATOR_PRODUCT_CHECKS and allowance is True)), 'OPERATOR_CHECKS_ACTUAL_SUCCESS_REQUIRED')
    require({key: steps[0].get(key) for key in OPERATOR_FIXTURE_STAGE} == OPERATOR_FIXTURE_STAGE and steps[0].get('waitFor', []) == [] and steps[1].get('waitFor') == ['stage-guard-fixtures'], 'OPERATOR_CHECKS_PINNED_FIXTURE_STAGE_REQUIRED')
    gate = steps[-1]
    require(gate.get('entrypoint') == 'node' and gate.get('args') == OPERATOR_CHECK_GATE_ARGS and gate.get('waitFor') == OPERATOR_PRODUCT_CHECKS + ['release-guards'] and gate.get('allowFailure', False) is False, 'OPERATOR_CHECKS_SEVEN_EXIT_FILE_GATE_REQUIRED')
REPORTS_IMAGE_SOURCE = '09ec291c8c68ffe5c8ccf1eaa25f6dda3281fef6'
REPORTS_IMAGE_FROM = 'sha256:172f83027c4ec09950ec83e452b010a4c84e729e011f94ad7c8d11d0044c3aeb'
ME_IMAGE_SOURCE = 'f84f9f3db3c20b23565abe9837475a3b251ce0d3'
ME_IMAGE_STEPS = ['verify-fcm-source-' + str(i) for i in range(1, 14)] + ['fcm-full-mobile-experience-unit-and-build', 'fcm-helm-exact-prerequisites', 'fcm-full-original-helm-chart-tests', 'buildx-init-after-full-checks', 'mobile-experience-service']
ME_IMAGE_SUITES = ['contracts.spec.ts', 'dayWindow.spec.ts', 'internal-tcp-client.spec.ts', 'mobile-experience.r1a-count-meaning.spec.ts', 'mobile-experience.service.spec.ts', 'policy.service.spec.ts', 'projection.spec.ts', 'services/alert-fact-consumer.service.spec.ts', 'services/alert-fact-push.integration.spec.ts', 'services/iam-revocation.client.spec.ts', 'services/mobile-notification-inbox.service.spec.ts', 'services/mobile-preferences.service.spec.ts', 'services/mobile-push-delivery.service.spec.ts', 'services/mobile-push-device.service.spec.ts', 'services/mobile-push-registration-migration.service.spec.ts', 'services/tenant-purge.service.spec.ts']


FRESH_TRIAL_KIND = 'mobile-fcm-fresh-event-trial-cloud-submission-v1'
FRESH_TRIAL_EFFECT = 'fcm-fresh-event-restricted-trial'
FRESH_TRIAL_METHOD = 'finite-fcm-fresh-event-trial-v1'
ME_IMAGE_FROM = 'sha256:0ec6f545be9e9e19b993a59e9ff18507d625d3c314078b9b2915a24c7fba84dd'
FRESH_TRIAL_IMAGE = 'sha256:83dc19a6aa2d99b3453b7d866cee5bf5bc2572537efa6df861c8338a2c098100'
FRESH_TRIAL_INCOMPLETE_CLEANUP = '81f1a09e-72c4-4d2a-a0e4-27c5da11253f'
FRESH_TRIAL_CLEANUP_FAILURE_PINS = {'cleanup-provider.json': 'f5caa4a19db84abca32236a6d3d1cc8d1f7e988487e6e27babe51fdcfdbbf5d3', 'cleanup-outcome.json': 'eed16fe99cbbc72ab140ed613855eded5e0fbe359b3b58169fb18a615e848258'}
FRESH_TRIAL_POSTPROOF_SOURCE_SHA = '3d5ded4a93c2418de1b8eef6a636e0b4eb30115f094a1f916a40fd5ef51133ad'
FRESH_TRIAL_POSTPROOF_STEPS = ['verify-current181-read-source', 'copy-pinned-cloud-tooling-only', 'reconcile-current181-no-effects', 'retain-current181-read-proof']
FRESH_TRIAL_IMAGE_POSTPROOF_SOURCE_SHA = 'cc4eaba87411bed86b1526f865b7373b41acd64ad169483085dadad7fe253abb'
FRESH_TRIAL_IMAGE_POSTPROOF_STEPS = ['verify-current182-read-source', 'copy-pinned-cloud-tooling-only', 'reconcile-current182-no-effects', 'retain-current182-read-proof']
FRESH_TRIAL_IMAGE_FAILURE_PINS = {'originalImageUpdateProvider': 'bd1e1af5227cda6beb1b7346cbc9096f0a50ffa9b87a3696987869b894cc59e5', 'originalImageUpdateOutcome': '524c7214aa53a6f8930a696d945a676b5f1b9aac251e9318c0a694fef4b62622'}
FRESH_TRIAL_ARTIFACTS = set('cleanup-provider.json cleanup-outcome.json cleanup-runtime-proof.json registration-provider.json registration-request.json registration-metadata.json registration-executor.json registration-source.tar.gz registration-selector.json actor-evidence.json handset-evidence.json values.before.json manifest.before.yaml hooks.before.yaml release-metadata.before.json chart.before.tar fresh-event-policy.json'.split())
FRESH_TRIAL_CHANGES = [
    {'apiVersion': 'v1', 'kind': 'ConfigMap', 'namespace': 'veyviz-staging', 'name': 'mobile-experience-service-config', 'fields': ['data.MOBILE_PUSH_PROVIDER_MODE']},
    {'apiVersion': 'apps/v1', 'kind': 'Deployment', 'namespace': 'veyviz-staging', 'name': 'mobile-experience-service', 'fields': ['spec.template.metadata.annotations.checksum.veyviz.com/mobile-push-key', 'spec.template.spec.containers[name=mobile-experience-service].env[name=MOBILE_PUSH_DISPATCH_SCOPE]', 'spec.template.spec.containers[name=mobile-experience-service].env[name=MOBILE_PUSH_FRESH_EVENT_POLICY_FILE]']},
    {'apiVersion': 'secrets-store.csi.x-k8s.io/v1', 'kind': 'SecretProviderClass', 'namespace': 'veyviz-staging', 'name': 'mobile-experience-secret-manager-placeholder', 'fields': ['spec.parameters.secrets[path=MOBILE_PUSH_TRIAL_POLICY]']},
]


def fresh_bytes(binding):
    require(type(binding) is dict and set(binding) == {'path', 'sha256'} and isinstance(binding['path'], str) and is_hash(binding['sha256']), 'FRESH_TRIAL_ARTIFACT_PIN_REQUIRED')
    path = Path(binding['path'])
    require(path.is_file() and not path.is_symlink() and path.stat().st_size <= 64 << 20, 'FRESH_TRIAL_ARTIFACT_FILE_REFUSED')
    raw = path.read_bytes()
    require(digest(raw) == binding['sha256'], 'FRESH_TRIAL_ARTIFACT_BYTES_CHANGED')
    return raw


def i5_fixture_members(directory):
    root = Path(directory)
    require(root.is_dir() and not root.is_symlink(), 'I5_FIXTURE_DIRECTORY_REQUIRED')
    result = {}
    for name, expected in I5_LEDGER_FIXTURE_HASHES.items():
        path = root / name
        require(path.is_file() and not path.is_symlink() and path.stat().st_size <= 64 << 20, 'I5_FIXTURE_INPUT_MISSING')
        raw = path.read_bytes()
        require(digest(raw) == expected, 'I5_FIXTURE_INPUT_CHANGED')
        result['i5-ledger-fixtures/' + name] = raw
    return result


def require_i5_fixture_members(members, directory):
    expected = i5_fixture_members(Path(directory) / 'i5-ledger-fixtures')
    for name, raw in expected.items():
        matches = [row for row in members if row.get('path') == name]
        require(len(matches) == 1 and matches[0] == {'path': name, 'sha256': digest(raw), 'bytes': len(raw)}, 'I5_FIXTURE_MEMBER_BINDING_CHANGED')


def fresh_json(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, 'FRESH_TRIAL_DUPLICATE_JSON_KEY_REFUSED')
            result[key] = value
        return result
    return json.loads(raw, object_pairs_hook=unique)


def validate_fresh_trial(inputs, admission, repo, now, run):
    common = set('kind effectType qualificationMethod project region canonicalEntryPoint cloudRequest executorSourceRevision expectedOperatorAccount rootReviewed runtimeEffectsAuthorized wrapperSha256 dispatcherSha256 controlSha256 issuedAt startNotAfter completeNotAfter qualification source sourceArchiveSha256 buildServiceAccount soleHelmEffectOwner noParallelBootstrapOrManualWriter noAutomaticRetry providerEffectsAuthorized phoneEffectsAuthorized sendAuthorized freshTrial'.split())
    require(set(admission) == common and admission['effectType'] == FRESH_TRIAL_EFFECT and admission['qualificationMethod'] == FRESH_TRIAL_METHOD, 'FRESH_TRIAL_CLOSED_KIND_REQUIRED')
    trial = admission['freshTrial']
    require(type(trial) is dict and trial.get('phase') in ['enable', 'restore'], 'FRESH_TRIAL_PHASE_REQUIRED')
    enable = trial['phase'] == 'enable'
    groups = {'phase', 'runtimeAdmission', 'artifacts', 'meCompositionArtifacts', 'controlManifest', 'liveSourceProof', 'renderPolicy'} | (set() if enable else {'samsungProof', 'restoreProof'})
    require(set(trial) == groups, 'FRESH_TRIAL_CLOSED_BINDINGS_REQUIRED')
    require(all(admission.get(k) is True for k in ['rootReviewed', 'runtimeEffectsAuthorized', 'soleHelmEffectOwner', 'noParallelBootstrapOrManualWriter', 'noAutomaticRetry']) and admission['providerEffectsAuthorized'] is enable and admission['sendAuthorized'] is enable and admission['phoneEffectsAuthorized'] is False, 'FRESH_TRIAL_EXPLICIT_AUTOMATIC_AUTHORITY_REQUIRED')
    require(admission['project'] == 'veyviz-staging' and admission['region'] == 'global' and admission['canonicalEntryPoint'] == WRAPPER, 'FRESH_TRIAL_TARGET_REFUSED')
    require(admission['cloudRequest'] == {k: inputs[k] for k in ['uri', 'generation', 'sha256']} and is_hash(inputs['sha256']) and re.fullmatch(r'gs://veyviz-staging-release-evidence/[A-Za-z0-9._/-]+', inputs['uri']) and re.fullmatch(r'[0-9]+', inputs['generation']), 'FRESH_TRIAL_REQUEST_PIN_REQUIRED')
    require(is_hash(inputs['sourceRevision'], 40) and inputs['sourceRevision'] == admission['executorSourceRevision'] and inputs['caller'] == admission['expectedOperatorAccount'] and re.fullmatch(r'[A-Za-z0-9_.+@-]+', inputs['caller']), 'FRESH_TRIAL_CALLER_SOURCE_REFUSED')
    require(run(['git', '-C', str(repo), 'rev-parse', 'HEAD']).decode().strip() == inputs['sourceRevision'], 'FRESH_TRIAL_EXECUTOR_REVISION_CHANGED')
    for field, relative in [('wrapperSha256', WRAPPER), ('dispatcherSha256', DISPATCHER), ('controlSha256', CONTROL)]:
        require(is_hash(admission[field]) and digest((repo / relative).read_bytes()) == admission[field], 'FRESH_TRIAL_EXECUTOR_BYTES_CHANGED')
    times = []
    for key in ['issuedAt', 'startNotAfter', 'completeNotAfter']:
        require(isinstance(admission[key], str) and admission[key].endswith('Z'), 'FRESH_TRIAL_UTC_LEASE_REQUIRED')
        times.append(datetime.datetime.fromisoformat(admission[key].replace('Z', '+00:00')))
    issued, start, complete = times
    reserve = 900 if enable else 720
    require(issued <= now < start < complete <= issued + datetime.timedelta(minutes=30) and (complete - now).total_seconds() >= reserve, 'FRESH_TRIAL_FINITE_LEASE_REFUSED')
    source = admission['source'].get('storageSource', {})
    require(set(admission['source']) == {'storageSource'} and set(source) == {'bucket', 'object', 'generation'} and source['bucket'] == 'veyviz-staging_cloudbuild' and source['object'].startswith('source/') and re.fullmatch('[0-9]+', source['generation']) and is_hash(admission['sourceArchiveSha256']), 'FRESH_TRIAL_IMMUTABLE_SOURCE_REQUIRED')
    require(re.fullmatch(r'projects/veyviz-staging/serviceAccounts/[^/]+@veyviz-staging\.iam\.gserviceaccount\.com', admission['buildServiceAccount']), 'FRESH_TRIAL_BUILD_CALLER_REQUIRED')
    runtime = fcm_bound(trial['runtimeAdmission'])
    runtime_fields = set('kind phase rootReviewed runtimeEffectsAuthorized soleHelmEffectOwner noParallelBootstrapOrManualWriter noLegacyWriterRollback noAutomaticRetry noHooks clientSideApply noForce providerEffectsAuthorized sendAuthorized automaticProviderDispatchAuthorized directProviderRequestsAuthorized phoneEffectsAuthorized candidateQualificationReviewed phaseTargetQualified expiresAt helmTimeoutSeconds postproofReserveSeconds eventConfirmationReserveSeconds policySecretResource policy policySha256 eventWindow privateInputSHA256 cleanupBuildId cleanupRevision baseRevision chartSha256 manifestSha256 hooksSha256 valuesCanonicalSha256 meDigest meSourceRevision qualifiedMeBuildId meCompositionArtifactSHA256 renderPolicySha256'.split()) | (set() if enable else set('enableBuildId enableArtifactSHA256 actualSamsungProofSHA256 restoreBaselineRevision restoreChartSha256'.split()))
    require(set(runtime) == runtime_fields and all(runtime.get(k) is True for k in ['noLegacyWriterRollback', 'noHooks', 'clientSideApply', 'noForce']) and runtime.get('providerEffectsAuthorized') is enable and runtime.get('sendAuthorized') is enable and runtime.get('candidateQualificationReviewed') is False and runtime.get('phaseTargetQualified') is False, 'FRESH_TRIAL_CLOSED_RUNTIME_REQUIRED')
    require(runtime.get('kind') == 'fcm-fresh-event-trial-runtime-v1' and runtime.get('phase') == trial['phase'] and all(runtime.get(k) is True for k in ['rootReviewed', 'runtimeEffectsAuthorized', 'soleHelmEffectOwner', 'noParallelBootstrapOrManualWriter', 'noAutomaticRetry']) and runtime.get('automaticProviderDispatchAuthorized') is enable and runtime.get('directProviderRequestsAuthorized') is False and runtime.get('phoneEffectsAuthorized') is False, 'FRESH_TRIAL_RUNTIME_AUTHORITY_REFUSED')
    require(runtime['expiresAt'] == admission['completeNotAfter'] and runtime['helmTimeoutSeconds'] == 600 and runtime['postproofReserveSeconds'] == 120 and runtime['eventConfirmationReserveSeconds'] == (180 if enable else 0) and runtime['renderPolicySha256'] == trial['renderPolicy']['sha256'], 'FRESH_TRIAL_RUNTIME_LEASE_JOIN_REQUIRED')
    window = runtime['eventWindow']
    require(type(window) is dict and set(window) == {'notBefore', 'notAfter'} and all(isinstance(v, str) and v.endswith('Z') for v in window.values()), 'FRESH_TRIAL_EVENT_WINDOW_REQUIRED')
    event_start, event_end = [datetime.datetime.fromisoformat(window[k].replace('Z', '+00:00')) for k in ['notBefore', 'notAfter']]
    require(issued <= event_start < event_end <= complete and (not enable or now < event_end), 'FRESH_TRIAL_EVENT_WINDOW_REFUSED')
    require(runtime.get('meDigest') == FRESH_TRIAL_IMAGE and runtime.get('meSourceRevision') == FCM_NEW_ME_SOURCE, 'FRESH_TRIAL_EXACT_QUALIFIED_IMAGE_REQUIRED')
    validate_fcm_new_me(trial['meCompositionArtifacts'], runtime)
    artifacts = trial['artifacts']
    require(type(artifacts) is dict and set(artifacts) == FRESH_TRIAL_ARTIFACTS and runtime.get('privateInputSHA256') == {k: v.get('sha256') for k, v in artifacts.items()}, 'FRESH_TRIAL_PRIVATE_INPUT_JOINS_REQUIRED')
    raw = {k: fresh_bytes(v) for k, v in artifacts.items()}
    docs = {k: fresh_json(v) for k, v in raw.items() if k.endswith('.json')}
    cleanup, outcome, proof = [docs[k] for k in ['cleanup-provider.json', 'cleanup-outcome.json', 'cleanup-runtime-proof.json']]
    if proof.get('readOnlyPostproof') is True:
        require(cleanup.get('id') == runtime.get('cleanupBuildId') == proof.get('postproofBuildId') and cleanup.get('status') == 'SUCCESS' and cleanup.get('projectId') == 'veyviz-staging' and type(outcome.get('exitCode')) is int and outcome['exitCode'] == 0 and outcome.get('mutationStarted') is False and proof.get('mutationStarted') is False, 'FRESH_TRIAL_ACTUAL_READ_ONLY_POSTPROOF_REQUIRED')
        require(proof.get('originalImageUpdateSourceArchiveSha256') == '97a77d4d56057cbec3726c693173f79462f819471a46ce06d66915a33651049c', 'FRESH_TRIAL_ORIGINAL_IMAGE_UPDATE_BINDING_REQUIRED')
        originals = {}
        for key, pin in FRESH_TRIAL_IMAGE_FAILURE_PINS.items():
            binding = proof.get(key, {})
            require(type(binding) is dict and set(binding) == {'rawBase64', 'sha256'} and isinstance(binding.get('rawBase64'), str) and is_hash(pin) and binding.get('sha256') == pin, 'FRESH_TRIAL_ORIGINAL_IMAGE_UPDATE_PIN_REQUIRED')
            original_raw = base64.b64decode(binding['rawBase64'], validate=True)
            require(digest(original_raw) == pin, 'FRESH_TRIAL_ORIGINAL_IMAGE_UPDATE_BYTES_CHANGED')
            originals[key] = fresh_json(original_raw)
        failed, failed_outcome = originals['originalImageUpdateProvider'], originals['originalImageUpdateOutcome']
        require(failed.get('id') == proof.get('originalImageUpdateBuildId') == '7f6ea8b8-34c0-4117-91f2-4144d615266f' and failed.get('status') == 'FAILURE' and failed.get('projectId') == 'veyviz-staging' and failed_outcome.get('stage') == 'ACTUAL_POSTPROOF' and type(failed_outcome.get('exitCode')) is int and failed_outcome['exitCode'] == 2 and failed_outcome.get('mutationStarted') is True and proof.get('originalImageUpdateAccepted') is False and proof.get('historicalPostproofPassed') is False, 'FRESH_TRIAL_ORIGINAL_IMAGE_UPDATE_FAILURE_REQUIRED')
        require(type(proof.get('helmRevision')) is int and proof['helmRevision'] == 182 and proof.get('meImage') == 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mobile-experience-service@' + FRESH_TRIAL_IMAGE and proof.get('meSourceRevision') == FCM_NEW_ME_SOURCE and all(proof.get(k) is True for k in ['fullCurrentRenderBound', 'currentEightWorkloadsBound', 'protectedImagesAndHpaBound', 'chartContentExactIgnoringModtime', 'chartModtimeOnlyDifference']) and all(type(proof.get(k)) is int and proof[k] == 0 for k in ['runtimeMutations', 'providerRequests', 'sendRequests']), 'FRESH_TRIAL_COMPLETE_CURRENT182_POSTPROOF_REQUIRED')
        require(cleanup.get('source') == proof.get('postproofSource') and is_hash(FRESH_TRIAL_IMAGE_POSTPROOF_SOURCE_SHA) and proof.get('postproofSourceArchiveSha256') == FRESH_TRIAL_IMAGE_POSTPROOF_SOURCE_SHA, 'FRESH_TRIAL_CURRENT182_SOURCE_JOIN_REQUIRED')
        source = cleanup.get('source', {}).get('storageSource', {})
        require(source.get('bucket') == 'veyviz-staging_cloudbuild' and source.get('object') == 'source/mobile-current182-read-' + FRESH_TRIAL_IMAGE_POSTPROOF_SOURCE_SHA + '.tar.gz' and re.fullmatch('[1-9][0-9]*', str(source.get('generation', ''))), 'FRESH_TRIAL_CURRENT182_IMMUTABLE_SOURCE_REQUIRED')
        steps = cleanup.get('steps', [])
        require(type(steps) is list and [s.get('id') for s in steps] == FRESH_TRIAL_IMAGE_POSTPROOF_STEPS and all(s.get('status') == 'SUCCESS' and ('exitCode' not in s or type(s['exitCode']) is int and s['exitCode'] == 0) for s in steps), 'FRESH_TRIAL_CURRENT182_COMPLETE_READ_STEPS_REQUIRED')
    elif proof.get('independentPostproof') is True:
        require(type(outcome.get('exitCode')) is int and outcome['exitCode'] > 0 and outcome.get('mutationStarted') is True, 'FRESH_TRIAL_ORIGINAL_CLEANUP_OUTCOME_REQUIRED')
        require(cleanup.get('id') == runtime.get('cleanupBuildId') == proof.get('originalCleanupBuildId') == FRESH_TRIAL_INCOMPLETE_CLEANUP and cleanup.get('status') == 'FAILURE' and cleanup.get('projectId') == 'veyviz-staging' and proof.get('originalCleanupAccepted') is False and all(is_hash(pin) and artifacts[name]['sha256'] == pin for name, pin in FRESH_TRIAL_CLEANUP_FAILURE_PINS.items()), 'FRESH_TRIAL_ORIGINAL_CLEANUP_FAILURE_REQUIRED')
        require(type(proof.get('helmRevision')) is int and proof['helmRevision'] == 181 and all(proof.get(k) is True for k in ['fullCurrentRenderBound', 'currentEightWorkloadsBound', 'protectedImagesAndHpaBound', 'oldTargetPodUidsAbsent', 'actualRestoreBaselineStrategyAndHpaRestored', 'gatewayChangesNonceOnly', 'currentJobsInspected', 'noActiveBootstrapJobs']) and proof.get('historicalJobsContinuityProved') is False and all(type(proof.get(k)) is int and proof[k] == 0 for k in ['runtimeMutations', 'providerRequests', 'sendRequests']), 'FRESH_TRIAL_COMPLETE_CURRENT_POSTPROOF_REQUIRED')
        post = proof.get('postproofProvider', {})
        require(type(post) is dict and post.get('status') == 'SUCCESS' and post.get('projectId') == 'veyviz-staging' and post.get('id') != cleanup['id'] and re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', str(post.get('id'))) and post.get('source') == proof.get('postproofSource') and is_hash(FRESH_TRIAL_POSTPROOF_SOURCE_SHA) and proof.get('postproofSourceArchiveSha256') == FRESH_TRIAL_POSTPROOF_SOURCE_SHA, 'FRESH_TRIAL_ACTUAL_POSTPROOF_PROVIDER_REQUIRED')
        source = post.get('source', {}).get('storageSource', {})
        require(source.get('bucket') == 'veyviz-staging_cloudbuild' and isinstance(source.get('object'), str) and source['object'].startswith('source/') and re.fullmatch('[1-9][0-9]*', str(source.get('generation', ''))), 'FRESH_TRIAL_POSTPROOF_SOURCE_REQUIRED')
        steps = post.get('steps', [])
        require(type(steps) is list and [s.get('id') for s in steps] == FRESH_TRIAL_POSTPROOF_STEPS and all(s.get('status') == 'SUCCESS' and ('exitCode' not in s or type(s['exitCode']) is int and s['exitCode'] == 0) for s in steps) and any(FRESH_TRIAL_POSTPROOF_SOURCE_SHA in x for x in steps[0].get('args', []) if isinstance(x, str)), 'FRESH_TRIAL_COMPLETE_POSTPROOF_STEPS_REQUIRED')
    else:
        require(cleanup.get('status') == 'SUCCESS' and cleanup.get('projectId') == 'veyviz-staging' and cleanup.get('id') == runtime.get('cleanupBuildId') and cleanup.get('steps') and all(s.get('status') == 'SUCCESS' for s in cleanup['steps']) and outcome.get('exitCode') == 0 and outcome.get('mutationStarted') is True, 'FRESH_TRIAL_ACTUAL_CLEANUP_REQUIRED')
    require(proof.get('status') == 'cleanup-and-no-send-registration-capability-proved' and proof.get('helmRevision') == runtime.get('cleanupRevision') and proof.get('providerMode') == 'no-send' and proof.get('pushEnabled') is True and all(proof.get(k) is True for k in ['markerRetained', 'sourceFileAndCsiRemoved', 'keyFileVersionAndAllImagesRetained']), 'FRESH_TRIAL_CLEANUP_RUNTIME_REQUIRED')
    metadata = docs['release-metadata.before.json']
    revision = metadata.get('revision')
    require((type(revision) is int or isinstance(revision, str) and re.fullmatch('[1-9][0-9]*', revision)) and type(runtime.get('baseRevision')) is int and runtime['baseRevision'] > 0 and int(revision) == runtime['baseRevision'] and metadata.get('status') == 'deployed' and metadata.get('applyMethod', '') in ['', 'csa'], 'FRESH_TRIAL_CURRENT_BASELINE_REQUIRED')
    for field, name in [('manifestSha256', 'manifest.before.yaml'), ('hooksSha256', 'hooks.before.yaml')]:
        require(runtime.get(field) == artifacts[name]['sha256'], 'FRESH_TRIAL_BASELINE_HASH_REQUIRED')
    # The stored chart canonical JSON is fetched and checked by the pre-effect guard; the tar has its own raw pin.
    require(is_hash(runtime.get('chartSha256')), 'FRESH_TRIAL_STORED_CHART_HASH_REQUIRED')
    canonical = lambda value: digest(json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode())
    require(runtime.get('valuesCanonicalSha256') == canonical(docs['values.before.json']), 'FRESH_TRIAL_BASELINE_VALUES_REQUIRED')
    mobile = docs['values.before.json'].get('mobileApi', {})
    require(mobile.get('pushEnabled') is True and mobile.get('pushRegistrationAuthority') == 'mobile-experience' and mobile.get('pushRegistrationMigrationEnabled') is False and mobile.get('pushRegistrationMigrationEmptyOnly') is False, 'FRESH_TRIAL_BASELINE_REGISTRATION_REQUIRED')
    require(mobile.get('pushProviderMode') == ('no-send' if enable else 'expo') and mobile.get('pushDispatchScope', '') == ('' if enable else 'restricted-trial'), 'FRESH_TRIAL_BASELINE_PROVIDER_SCOPE_REQUIRED')
    require(len(raw['fresh-event-policy.json']) <= 4096, 'FRESH_TRIAL_POLICY_SIZE_REFUSED')
    policy = docs['fresh-event-policy.json']
    keys = set('tenantId registrationId eventId cameraId principalId sessionIdHash expiresAt'.split())
    require(type(policy) is dict and set(policy) == keys and all(isinstance(v, str) and 0 < len(v) <= 256 and v == v.strip() and '*' not in v for v in policy.values()) and re.fullmatch(r'sha256:[a-f0-9]{64}', policy['sessionIdHash']) and re.fullmatch(r'sha256:[a-f0-9]{64}', policy['registrationId']), 'FRESH_TRIAL_EXACT_SEVEN_FIELD_POLICY_REQUIRED')
    require(runtime.get('policy') == policy and runtime.get('policySha256') == artifacts['fresh-event-policy.json']['sha256'] and re.fullmatch(r'projects/veyviz-staging/secrets/[a-zA-Z0-9_-]+/versions/[1-9][0-9]*', str(runtime.get('policySecretResource'))), 'FRESH_TRIAL_PRIVATE_POLICY_VERSION_REQUIRED')
    expires = datetime.datetime.fromisoformat(policy['expiresAt'].replace('Z', '+00:00'))
    if enable:
        require(expires.tzinfo is not None and now + datetime.timedelta(seconds=reserve) <= event_end <= expires <= complete and runtime['baseRevision'] == runtime['cleanupRevision'], 'FRESH_TRIAL_POLICY_RESERVE_REFUSED')
    registration, collected, provider = [docs[k] for k in ['registration-metadata.json', 'registration-executor.json', 'registration-provider.json']]
    require(registration.get('schema') == 'samsung-fcm-canonical-metadata-v1' and registration.get('metadataOnly') is True and registration.get('registrationMatchCountBounded') == 1 and registration.get('authorityMarkerValid') is True and registration.get('uniqueDeliveryIndexPresent') is True, 'FRESH_TRIAL_CANONICAL_REGISTRATION_REQUIRED')
    require(registration.get('status') in ['CANDIDATES_ONLY', 'NO_ELIGIBLE_NOTIFICATION', 'SELECTED_METADATA_ONLY'] and registration.get('readyToSend') is False and all(type(registration.get(k)) is int and registration[k] == 0 for k in ['databaseWrites', 'runtimeMutations', 'providerRequests', 'sendRequests']), 'FRESH_TRIAL_READ_ONLY_REGISTRATION_REQUIRED')
    row = registration.get('registration', {})
    require(all(row.get(k) == policy[k] for k in ['tenantId', 'registrationId', 'principalId', 'sessionIdHash']) and row.get('platform') == 'android' and row.get('appVersion') == '0.1.0', 'FRESH_TRIAL_EXACT_ANDROID_ACTOR_REQUIRED')
    require(collected.get('schema') == 'samsung-fcm-metadata-executor-v1' and collected.get('exitCode') == 0 and collected.get('project') == 'veyviz-staging' and collected.get('image') == 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mobile-experience-service@' + FRESH_TRIAL_IMAGE and collected.get('imageID', '').endswith(FRESH_TRIAL_IMAGE) and collected.get('container') == 'mobile-experience-service' and collected.get('podBefore') == collected.get('podAfter') and collected.get('resultSHA256') == artifacts['registration-metadata.json']['sha256'], 'FRESH_TRIAL_REGISTRATION_EXECUTOR_REQUIRED')
    require(provider.get('id') == collected.get('cloudBuildId') and provider.get('projectId') == 'veyviz-staging' and provider.get('status') == 'SUCCESS' and provider.get('steps') and all(s.get('status') == 'SUCCESS' for s in provider['steps']), 'FRESH_TRIAL_ACTUAL_REGISTRATION_PROVIDER_REQUIRED')
    before = collected.get('podBefore', {})
    require(isinstance(collected.get('podUID'), str) and collected['podUID'] and before.get('podUIDSHA256') == digest(collected['podUID'].encode()) and before.get('imageID') == collected['imageID'] and is_hash(before.get('containerSpecSHA256')) and all(type(collected.get(k)) is int and collected[k] == 0 for k in ['databaseWrites', 'runtimeMutations', 'providerRequests', 'sendRequests']), 'FRESH_TRIAL_EXACT_READ_ONLY_POD_REQUIRED')
    storage = collected.get('storageSource', {})
    require(set(storage) == {'bucket', 'object', 'generation'} and storage['bucket'] == 'veyviz-staging-release-evidence' and str(storage['generation']).isdigit() and provider.get('source', {}).get('storageSource') == storage and provider.get('sourceProvenance', {}).get('resolvedStorageSource') == storage and collected.get('sourceArchiveSHA256') == artifacts['registration-source.tar.gz']['sha256'] and collected.get('selectorSHA256') == artifacts['registration-selector.json']['sha256'], 'FRESH_TRIAL_REGISTRATION_SOURCE_JOIN_REQUIRED')
    request = docs['registration-request.json']
    require(set(request) == {'source', 'serviceAccount', 'timeout', 'options', 'steps'} and request['source'] == {'storageSource': storage} and request['options'] == {'logging': 'CLOUD_LOGGING_ONLY'} and request['timeout'] == '300s' and request['serviceAccount'] == 'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com' and len(request['steps']) == len(provider['steps']) == 1, 'FRESH_TRIAL_REGISTRATION_REQUEST_REQUIRED')
    step = request['steps'][0]
    require(set(step) == {'name', 'entrypoint', 'args', 'env'} and step['name'] == 'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae' and step['entrypoint'] == 'python3' and step['args'] == ['metadata-read.sdk.py'] and len(step['env']) == 4 and {v.split('=', 1)[0] for v in step['env']} == {'BUILD_ID', 'METADATA_ADMISSION_URI', 'METADATA_ADMISSION_GENERATION', 'METADATA_ADMISSION_SHA256'}, 'FRESH_TRIAL_REGISTRATION_COMMAND_REFUSED')
    require(all(provider['steps'][0].get(k) == ([x.replace('$BUILD_ID', collected['cloudBuildId']) for x in v] if k == 'env' else v) for k, v in step.items()), 'FRESH_TRIAL_REGISTRATION_ACTUAL_STEPS_REQUIRED')
    with tarfile.open(fileobj=io.BytesIO(raw['registration-source.tar.gz']), mode='r:gz') as archive:
        members = archive.getmembers()
        names = {'read-samsung-metadata.cjs', 'metadata-read.sdk.py', 'sdk-exec-once.py'}
        require(len(members) == 3 and {m.name for m in members} == names and all(m.isfile() and m.size <= 1024 * 1024 for m in members), 'FRESH_TRIAL_REGISTRATION_SOURCE_MEMBERS_REFUSED')
        reader = archive.extractfile('read-samsung-metadata.cjs').read()
    require(digest(reader) == collected.get('readerSHA256'), 'FRESH_TRIAL_REGISTRATION_READER_JOIN_REQUIRED')
    selector = docs['registration-selector.json']
    require(selector.get('schema') == 'samsung-fcm-metadata-selector-v1' and all(selector.get(k) == policy[k] for k in ['tenantId', 'principalId']) and ('sessionIdHash' not in selector or selector['sessionIdHash'] == policy['sessionIdHash']) and selector.get('appVersion') == '0.1.0' and selector.get('actorEvidenceSha256') == artifacts['actor-evidence.json']['sha256'] and selector.get('handsetEvidenceSha256') == artifacts['handset-evidence.json']['sha256'] and registration.get('selectorSha256') == collected['selectorSHA256'], 'FRESH_TRIAL_REGISTRATION_SELECTOR_JOIN_REQUIRED')
    for key, name in [('actorEvidenceSHA256', 'actor-evidence.json'), ('handsetEvidenceSHA256', 'handset-evidence.json')]:
        require(collected.get(key) == artifacts[name]['sha256'] and registration.get(key[0].lower() + key[1:].replace('SHA256', 'Sha256')) == artifacts[name]['sha256'], 'FRESH_TRIAL_ACTOR_HANDSET_JOIN_REQUIRED')
    if enable:
        observed = datetime.datetime.fromisoformat(registration['completedAt'].replace('Z', '+00:00'))
        require(0 <= (now - observed).total_seconds() <= 600 and datetime.datetime.fromisoformat(row['expiresAt'].replace('Z', '+00:00')) > now, 'FRESH_TRIAL_REGISTRATION_RECENCY_REFUSED')
    render = fcm_bound(trial['renderPolicy'])
    require(render.get('kind') == 'fcm-fresh-event-trial-render-policy-v1' and render.get('phase') == trial['phase'] and render.get('allowedChanges') == FRESH_TRIAL_CHANGES and all(render.get(k) is True for k in ['mandatoryPreEffectGateRequired', 'fixturesBeforeHelmRequired', 'preserveAllOtherDocuments', 'preserveAllHooks', 'preserveNonPolicySecretReferences', 'clientSideApply', 'noHooks', 'noForce', 'allPathRetentionRequired']) and render.get('candidateQualified') is False, 'FRESH_TRIAL_FINITE_RENDER_SCOPE_REQUIRED')
    require(render.get('helmTimeoutSeconds') == 600 and render.get('postproofReserveSeconds') == 120 and render.get('eventConfirmationReserveSeconds') == (180 if enable else 0), 'FRESH_TRIAL_RUNTIME_RESERVE_REQUIRED')
    controls, capsule = fcm_bound(trial['controlManifest']), fcm_bound(trial['liveSourceProof'])
    files = controls.get('files', [])
    require(type(files) is list and files and len({x.get('path') for x in files}) == len(files) and all(isinstance(x.get('path'), str) and not x['path'].startswith('/') and '..' not in x['path'].split('/') and is_hash(x.get('sha256')) for x in files), 'FRESH_TRIAL_CONTROL_MANIFEST_REQUIRED')
    require(set('dispatch.sh trial-release.sh trial-guard.cjs trial-guard.test.cjs prepare-trial-values.py restore-current-chart.py stage-predecessor.sh retain-fcm.py retention_files.py gate-fcm.py'.split()) <= {x['path'] for x in files}, 'FRESH_TRIAL_MANDATORY_CONTROLS_REQUIRED')
    require(capsule.get('kind') == 'fcm-fresh-event-trial-live-source-proof-v1' and capsule.get('phase') == trial['phase'] and capsule.get('liveSource') == admission['source'] and capsule.get('liveSourceArchiveSha256') == admission['sourceArchiveSha256'] and capsule.get('runtimeAdmissionSha256') == trial['runtimeAdmission']['sha256'] and capsule.get('controlManifestSha256') == trial['controlManifest']['sha256'] and capsule.get('renderPolicySha256') == trial['renderPolicy']['sha256'] and capsule.get('mandatoryPreEffectGate') is True and capsule.get('candidateQualified') is False and type(capsule.get('requestStepSha256')) is list and len(capsule['requestStepSha256']) == 6 and all(is_hash(x) for x in capsule['requestStepSha256']), 'FRESH_TRIAL_IMMUTABLE_CONTROL_JOIN_REQUIRED')
    qualification = admission['qualification']; qualified = fcm_bound({'path': qualification['proofPath'], 'sha256': qualification['proofSha256']})
    require(qualification.get('buildId') == cleanup['id'] and qualified.get('kind') == 'fcm-fresh-event-trial-admission-proof-v1' and qualified.get('buildId') == cleanup['id'] and qualified.get('providerStatus') == cleanup['status'] and qualified.get('runtimeAdmissionSha256') == trial['runtimeAdmission']['sha256'] and qualified.get('sourceProofSha256') == trial['liveSourceProof']['sha256'] and qualified.get('candidateQualified') is False and qualified.get('runtimeEffectsAuthorized') is False, 'FRESH_TRIAL_ACTUAL_PREDECESSOR_PROOF_REQUIRED')
    if not enable:
        restore = trial['restoreProof']
        require(type(restore) is dict and set(restore) == {'enable-provider.json', 'enable-outcome.json', 'enable-runtime-proof.json', 'pretrial-values.json'}, 'FRESH_TRIAL_RESTORE_PROOF_REQUIRED')
        previous = {k: fresh_json(fresh_bytes(v)) for k, v in restore.items()}
        provider, outcome, proof = [previous[k] for k in ['enable-provider.json', 'enable-outcome.json', 'enable-runtime-proof.json']]
        require(provider.get('projectId') == 'veyviz-staging' and provider.get('status') == 'SUCCESS' and provider.get('id') == runtime.get('enableBuildId') and provider.get('steps') and all(s.get('status') == 'SUCCESS' for s in provider['steps']) and outcome.get('exitCode') == 0 and outcome.get('mutationStarted') is True, 'FRESH_TRIAL_ACTUAL_ENABLE_REQUIRED')
        require(proof.get('kind') == 'fcm-fresh-event-trial-runtime-proof-v1' and proof.get('phase') == 'enable' and proof.get('status') == 'restricted-trial-enabled' and proof.get('helmRevision') == runtime['baseRevision'] and proof.get('policySha256') == runtime['policySha256'] and proof.get('meDigest') == FRESH_TRIAL_IMAGE and proof.get('meSourceRevision') == FCM_NEW_ME_SOURCE and runtime.get('enableArtifactSHA256') == {k: v['sha256'] for k, v in restore.items()}, 'FRESH_TRIAL_ENABLE_BASELINE_JOIN_REQUIRED')
        require(runtime['restoreBaselineRevision'] == proof.get('baselineRevision') == runtime['cleanupRevision'] and is_hash(proof.get('baselineChartSha256')) and runtime['restoreChartSha256'] == proof['baselineChartSha256'] and proof.get('baselineValuesCanonicalSha256') == canonical(previous['pretrial-values.json']), 'FRESH_TRIAL_RESTORE_BASELINE_REFUSED')
        original = previous['pretrial-values.json'].get('mobileApi', {})
        require(original.get('pushProviderMode') == 'no-send' and original.get('pushDispatchScope', '') == '' and original.get('pushTrialPolicySecretEnabled', False) is False and original.get('pushTrialPolicySecretResource', '') == '', 'FRESH_TRIAL_PRETRIAL_NO_SEND_REQUIRED')
        samsung = fcm_bound(trial['samsungProof'])
        require(runtime.get('actualSamsungProofSHA256') == trial['samsungProof']['sha256'] and samsung.get('kind') == 'samsung-fcm-fresh-event-observation-v1' and samsung.get('rootReviewed') is True and samsung.get('eventId') == policy['eventId'] and samsung.get('registrationId') == policy['registrationId'] and samsung.get('outcome') in ['PASS', 'HOLD', 'FAILED', 'UNKNOWN'], 'FRESH_TRIAL_ACTUAL_SAMSUNG_OBSERVATION_REQUIRED')


def validate_fresh_trial_request(request, admission):
    trial = admission['freshTrial']; phase = 'trial-' + trial['phase']
    validate_fcm_request(request, admission, phase)
    require(set(request) <= {'source', 'serviceAccount', 'timeout', 'options', 'substitutions', 'steps'} and request.get('timeout') == '1800s', 'FRESH_TRIAL_CLOUD_REQUEST_FIELDS_REFUSED')
    sdk = 'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae'
    shell = 'mcr.microsoft.com/powershell@sha256:042240d57ec9e47e511033b92625a8d95875ee5860af3015992c248b58a8be81'
    require([s.get('name') for s in request['steps']] == [sdk, sdk, sdk, shell, sdk, sdk] and [s.get('entrypoint') for s in request['steps']] == ['python3', 'bash', 'python3', 'bash', 'python3', 'python3'], 'FRESH_TRIAL_PINNED_BUILDERS_REQUIRED')
    capsule = fcm_bound(trial['liveSourceProof'])
    actual = [digest(json.dumps(s, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()) for s in request['steps']]
    require(actual == capsule['requestStepSha256'], 'FRESH_TRIAL_REVIEWED_STEP_INPUTS_CHANGED')


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(value):
    return hashlib.sha256(value).hexdigest()


def is_hash(value, length=64):
    return isinstance(value, str) and re.fullmatch('[a-f0-9]{' + str(length) + '}', value) is not None


def command(args):
    return subprocess.check_output(args, timeout=60, stderr=subprocess.PIPE)


def clock():
    return datetime.datetime.now(datetime.timezone.utc)


def validate_fresh_correction(qualification, proof, now, integrated=False):
    kind = 'finite-hub-correction-fresh177-proof-v1' if integrated else 'finite-controller-correction-fresh177-proof-v1'
    require(proof.get('kind') == kind and proof.get('qualificationMethod') == FRESH_CORRECTION, 'CORRECTION_FRESH_METHOD_REQUIRED')
    scope_flags = ['capturedFiniteCorrectionVerified', 'integratedSourceQualificationsBound', 'mandatoryCombinedOrderedGateRequired'] if integrated else ['exactFiniteCorrectionVerified', 'sourceDefinedMetadataOnly', 'controllerImageOnly']
    require(all(proof.get(k) is True for k in ['completeOrderedDriftCaptured', 'freshRelease177BaselineBound', 'zeroUnexplainedDifferences', 'originalProcessScalerReadinessPassed', 'allEvidenceRetained', 'exactRequestedStepsJoinedAfterStandardSubstitution', 'originalControlPinsJoined', 'controllerImageQualificationPassed', 'allCorrectedUidsMatched'] + scope_flags), 'CORRECTION_FRESH_PROOF_INCOMPLETE')
    if integrated:
        require(proof.get('effectScope') == INTEGRATED_SCOPE and proof.get('combinedTargetQualified') is False and all(k not in proof for k in ['controllerImageOnly', 'sourceDefinedMetadataOnly', 'correctionQualificationPassed', 'mandatoryCorrectionProofGatePassed']), 'CORRECTION_INTEGRATED_FUTURE_PASS_REFUSED')
    require(proof.get('qualificationAccepted') is False and proof.get('baselineRevision') == 177, 'CORRECTION_FRESH_BASELINE_REFUSED')
    for key in ['captureReceiptSha256', 'captureSourceArchiveSha256', 'captureControlSetSha256', 'freshValuesSha256', 'literalManifestSha256', 'baselineHooksSha256', 'fullInventorySha256']:
        require(is_hash(proof.get(key)), 'CORRECTION_FRESH_HASH_REQUIRED')
    require(proof['captureSourceArchiveSha256'] == proof.get('sourceArchiveSha256') and proof['captureControlSetSha256'] == proof.get('qualifiedControlSetSha256'), 'CORRECTION_CAPTURE_SOURCE_JOIN_REFUSED')
    binding = qualification.get('captureReceipt', {})
    require(isinstance(binding.get('path'), str) and binding.get('sha256') == proof['captureReceiptSha256'], 'CORRECTION_CAPTURE_BINDING_REQUIRED')
    raw = Path(binding['path']).read_bytes()
    require(digest(raw) == binding['sha256'], 'CORRECTION_CAPTURE_BYTES_CHANGED')
    capture = json.loads(raw)
    require(capture.get('schema') == 'all-ordered-drift-retained-v1' and capture.get('buildId') == proof.get('captureBuildId') == qualification['buildId'] and capture.get('readGatePassed') is True and capture.get('proofState') == 'VALID' and capture.get('wrapper') == {'actualScriptExitCode': 0, 'readOnly': True}, 'CORRECTION_COMPLETE_CAPTURE_REQUIRED')
    require(capture.get('qualificationAccepted') is False and capture.get('runtimeEffectsAuthorized') is False and type(capture.get('runtimeMutations')) is int and capture['runtimeMutations'] == 0, 'CORRECTION_CAPTURE_EFFECT_REFUSED')
    outcome = capture.get('outcome', {})
    require(outcome.get('state') == 'VALID' and outcome.get('value', {}).get('exitCode') == 0, 'CORRECTION_CAPTURE_OUTCOME_REQUIRED')
    replay = capture.get('proof', {})
    require(all(replay.get(k) is True for k in ['completed', 'readOnly', 'protectedInventoryUnchanged']) and all(type(replay.get(k)) is int and replay[k] == v for k, v in {'entryCount': 271, 'uniqueIdentityCount': 270, 'getCount': 540, 'replayErrorCount': 0, 'unadmittedEntryCount': 0, 'runtimeMutations': 0, 'serverMutationRequests': 0, 'baselineRevision': 177}.items()), 'CORRECTION_COMPLETE_ORDERED_REPLAY_REQUIRED')
    require(replay.get('inventoryProjection') == 'FULL_OBJECT_EXCEPT_STATUS_METADATA_RESOURCE_VERSION' and replay.get('completeLiveInventoryBeforeSha256') == replay.get('completeLiveInventoryAfterSha256') == proof['fullInventorySha256'], 'CORRECTION_FRESH_INVENTORY_JOIN_REFUSED')
    rows = replay.get('rows', [])
    require(len(rows) == 271 and all(type(row.get('ordinal')) is int and row['ordinal'] == i and row.get('replayComplete') is True and row.get('withinExistingFiniteCandidate') is True for i, row in enumerate(rows)), 'CORRECTION_UNEXPLAINED_ORDERED_DIFFERENCE')
    require(capture.get('stability') == {'release177Stable': True, 'literalValuesManifestHooksUnchanged': True, 'originalWorkloadScalerProcessProjectionUnchanged': True, 'qualificationAccepted': False, 'runtimeMutations': 0}, 'CORRECTION_FRESH_STABILITY_REQUIRED')
    anchors = capture.get('baselineOriginalHashes', {})
    for key, filename in [('freshValuesSha256', 'values.before.json'), ('literalManifestSha256', 'manifest.before.yaml'), ('baselineHooksSha256', 'hooks.before.yaml')]:
        require(anchors.get(filename, {}).get('sha256') == proof[key], 'CORRECTION_FRESH_RELEASE_HASH_JOIN_REFUSED')
    dates = []
    for key in ['capturedAt', 'expiresAt']:
        value = proof.get(key)
        require(isinstance(value, str) and value.endswith('Z'), 'CORRECTION_FRESH_UTC_REQUIRED')
        dates.append(datetime.datetime.fromisoformat(value.replace('Z', '+00:00')))
    captured, expires = dates
    require(captured <= now < expires and datetime.timedelta(0) < expires - captured <= datetime.timedelta(minutes=29), 'CORRECTION_FRESH_CAPTURE_EXPIRED')


def validate_integrated_diagnostic(qualification, proof, effect_scope=INTEGRATED_SCOPE):
    require(effect_scope in [INTEGRATED_SCOPE, GATE_SCOPE] and proof.get('kind') == 'finite-hub-diagnostic-admission-v1' and proof.get('qualificationMethod') == DIAGNOSTIC_CORRECTION and proof.get('effectScope') == effect_scope, 'CORRECTION_DIAGNOSTIC_METHOD_REQUIRED')
    require(proof.get('combinedTargetQualified') is False and all(k not in proof for k in ['controllerImageOnly', 'sourceDefinedMetadataOnly', 'correctionQualificationPassed', 'mandatoryCorrectionProofGatePassed']), 'CORRECTION_DIAGNOSTIC_FUTURE_PASS_REFUSED')
    if effect_scope == GATE_SCOPE:
        require(proof.get('controllerImageDeploymentAuthorized') is True and proof.get('controllerImageDeployed', False) is False, 'CORRECTION_GATE_CONTROLLER_DEPLOYMENT_REFUSED')
    require(all(proof.get(k) is True for k in ['diagnosticCoverageComplete', 'retainedEvidenceBound', 'independentSourceImageQualificationsBound', 'mandatoryPreEffectGateRequired', 'diagnosticEvidenceReuseRequiresFreshBaseline', 'originalProcessScalerReadinessGateRequired', 'controllerImageQualificationPassed', 'allCorrectedUidsMatched']), 'CORRECTION_DIAGNOSTIC_GATES_REQUIRED')
    objects = {}
    for key, field in [('captureReceipt', 'captureReceiptSha256'), ('diagnosticInterpretation', 'diagnosticInterpretationSha256')]:
        binding = qualification.get(key, {})
        require(isinstance(binding.get('path'), str) and is_hash(binding.get('sha256')) and binding['sha256'] == proof.get(field), 'CORRECTION_DIAGNOSTIC_BINDING_REQUIRED')
        raw = Path(binding['path']).read_bytes()
        require(digest(raw) == binding['sha256'], 'CORRECTION_DIAGNOSTIC_BYTES_CHANGED')
        objects[key] = json.loads(raw)
    capture, interpretation = objects['captureReceipt'], objects['diagnosticInterpretation']
    require(capture.get('schema') == 'all-ordered-drift-retained-v1' and capture.get('buildId') == proof.get('captureBuildId') == qualification['buildId'] and capture.get('readGatePassed') is False and capture.get('proofState') == 'VALID' and capture.get('privateRetentionPassed') is True, 'CORRECTION_AUTHENTIC_FAILED_CAPTURE_REQUIRED')
    require(capture.get('qualificationAccepted') is False and capture.get('runtimeEffectsAuthorized') is False and type(capture.get('runtimeMutations')) is int and capture['runtimeMutations'] == 0 and capture.get('wrapper') == {'actualScriptExitCode': 1, 'readOnly': True}, 'CORRECTION_DIAGNOSTIC_SCOPE_REFUSED')
    outcome = capture.get('outcome', {})
    require(outcome.get('state') == 'VALID' and outcome.get('value', {}).get('exitCode') == 1 and outcome['value'].get('stage') == 'fresh-full-inventory-proof', 'CORRECTION_DIAGNOSTIC_FAILURE_CAUSE_REFUSED')
    replay = capture.get('proof', {})
    require(replay.get('completed') is False and replay.get('protectedInventoryUnchanged') is False and replay.get('readOnly') is True and all(type(replay.get(k)) is int and replay[k] == v for k, v in {'entryCount': 271, 'uniqueIdentityCount': 270, 'getCount': 540, 'replayErrorCount': 0, 'unadmittedEntryCount': 7, 'runtimeMutations': 0, 'serverMutationRequests': 0, 'baselineRevision': 177}.items()), 'CORRECTION_DIAGNOSTIC_COMPLETE_COVERAGE_REQUIRED')
    known = [175, 199, 200, 215, 227, 228, 229]
    rows = replay.get('rows', [])
    require(len(rows) == 271 and all(type(row.get('ordinal')) is int and row['ordinal'] == i and row.get('replayComplete') is True and row.get('withinExistingFiniteCandidate') is (i not in known) for i, row in enumerate(rows)), 'CORRECTION_DIAGNOSTIC_UNKNOWN_REPLAY_DIFFERENCE')
    require([row.get('ordinal') for row in interpretation.get('materialDetails', [])] == known and interpretation.get('inventoryChangedIdentityCount') == 19 and interpretation.get('allInventoryChangesOnlyManagedFieldsTime') is True, 'CORRECTION_DIAGNOSTIC_CLASSIFICATION_REQUIRED')
    clocks = interpretation.get('protectedInventoryChanges', [])
    require([row.get('ordinal') for row in clocks] == [207] + list(range(209, 227)) and all(row.get('kindClass') == 'HorizontalPodAutoscaler' and row.get('leafCount') == 1 and row.get('paths') == [['metadata', 'managedFields', '1', 'time']] and row.get('onlyManagedFieldsTime') is True and row.get('managers') == [{'managerClass': 'OTHER', 'managerSha256': '3c29208ad53a0a7725c23227b07e7138c3440cf696de6bbcbd8ffbecea16d237', 'operation': 'Update', 'subresource': 'status', 'apiVersion': 'autoscaling/v2'}] for row in clocks), 'CORRECTION_DIAGNOSTIC_CLOCK_SCOPE_REFUSED')
    require(interpretation.get('rawBeforeAfterSnapshotHashEqual') == {key: True for key in ['values', 'manifest', 'hooks', 'history', 'release-metadata']}, 'CORRECTION_DIAGNOSTIC_RELEASE_DRIFT_REFUSED')
    for key in ['captureSourceArchiveSha256', 'captureControlSetSha256', 'diagnosticInterpretationSha256', 'captureReceiptSha256', 'privateBundleSha256']:
        require(is_hash(proof.get(key)), 'CORRECTION_DIAGNOSTIC_SOURCE_PIN_REQUIRED')
    require(proof['captureSourceArchiveSha256'] == proof.get('sourceArchiveSha256') and proof['captureControlSetSha256'] == proof.get('qualifiedControlSetSha256') and proof['privateBundleSha256'] == capture.get('privateBundleSha256'), 'CORRECTION_DIAGNOSTIC_SOURCE_JOIN_REFUSED')


def validate_gate_scope(scope):
    require(scope.get('includeOriginalSingletonBridge') is False and scope.get('controllerImageChangeAuthorized') is True and all(scope.get(k) is False for k in GATE_UNCHANGED_FLAGS), 'CORRECTION_GATE_EXCLUDED_EFFECT_REFUSED')
    require(scope.get('images') == GATE_IMAGES and scope.get('imageValueKeys') == {'controller': 'runtime-config-controller', 'gateway': 'api-gateway', 'alerts': 'alerts-service', 'analytics': 'analytics-service'}, 'CORRECTION_GATE_EXACT_IMAGES_REQUIRED')
    require(scope.get('optionalHomeTargets') == {'analytics': {'kind': 'Deployment', 'name': 'analytics-service', 'container': 'analytics-service'}}, 'CORRECTION_GATE_EXACT_TARGET_REQUIRED')
    receipts = scope.get('optionalHomeImageReceipts')
    require(type(receipts) is dict and set(receipts) == {'analytics'} and type(receipts['analytics']) is dict, 'CORRECTION_GATE_EXACT_RECEIPT_REQUIRED')
    receipt = receipts['analytics']
    require(set(receipt) == {'path', 'sha256'} and isinstance(receipt['path'], str) and not receipt['path'].startswith(('/', '\\')) and '..' not in receipt['path'].replace('\\', '/').split('/') and is_hash(receipt['sha256']), 'CORRECTION_GATE_IMAGE_RECEIPT_REQUIRED')
    require(scope.get('topologyPatchSha256') == '5bad60a5730e6d400c95a23f2bfe9c29b20f1b69af299bcd37a694eaf2abc0d0' and is_hash(scope.get('topologyChecksumSourceSha256')) and type(scope.get('existingGatewayHookImageAliasCount')) is int and scope['existingGatewayHookImageAliasCount'] == 4, 'CORRECTION_GATE_TOPOLOGY_OR_ALIAS_REQUIRED')


def validate_gate_policy(admission, proof, scope, capsule, expected):
    binding = admission.get('prospectiveGatePolicy', {})
    require(type(binding) is dict and set(binding) == {'path', 'sha256'} and type(scope.get('prospectiveGatePolicy')) is dict, 'CORRECTION_GATE_POLICY_BINDING_REQUIRED')
    require(binding.get('sha256') == admission.get('prospectiveGatePolicySha256') == proof.get('prospectiveGatePolicySha256') == capsule.get('prospectiveGatePolicySha256') == scope.get('prospectiveGatePolicy', {}).get('sha256'), 'CORRECTION_GATE_POLICY_JOIN_REQUIRED')
    require(scope['prospectiveGatePolicy'].get('path') == 'prospective-gate-policy.actual.json', 'CORRECTION_GATE_POLICY_PATH_REQUIRED')
    policy = fcm_bound(binding)
    require(binding['sha256'] == '22fa36d8d20479b8097ce737ce7089e28bd9584255adb8501ff1da58078652fb', 'CORRECTION_GATE_REVIEWED_POLICY_REQUIRED')
    require(policy.get('schema') == 'prospective-gate-policy-v1' and policy.get('rootReviewed') is True and all(policy.get(k) is False for k in ['effectsAuthorized', 'qualificationAccepted', 'historicalAcceptance']), 'CORRECTION_GATE_HISTORICAL_PASS_REFUSED')
    rows = policy.get('rows', [])
    classes = {49: 'pdb-status-clock', 53: 'pdb-status-clock', 125: 'controller-owned-generated', 126: 'controller-owned-generated', 127: 'controller-owned-generated', 128: 'controller-owned-request'}
    require(type(rows) is list and len(rows) == 6 and all(type(r) is dict and type(r.get('ordinal')) is int for r in rows) and sorted(r['ordinal'] for r in rows) == sorted(classes), 'CORRECTION_GATE_EXACT_SIX_CLASSES_REQUIRED')
    for row in rows:
        require(row.get('class') == classes[row['ordinal']] and is_hash(row.get('fingerprint')) and isinstance(row.get('uid'), str) and re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', row['uid']), 'CORRECTION_GATE_IDENTITY_CLASS_REQUIRED')
        for side in ['historical', 'current']:
            item = row.get(side, {})
            require(type(item) is dict and set(item) == {'path', 'sha256'} and item['path'] == '/workspace/prospective-policy-evidence/' + ('old-' if side == 'historical' else 'current-') + str(row['ordinal']) + '.private.json' and is_hash(item['sha256']), 'CORRECTION_GATE_CURRENT_BASELINE_REQUIRED')
        require(isinstance(row.get('sourceTemplatePath'), str) and row['sourceTemplatePath'].startswith('/workspace/prospective-source/') and '..' not in row['sourceTemplatePath'].split('/') and is_hash(row.get('sourceTemplateSha256')), 'CORRECTION_GATE_SOURCE_TEMPLATE_REQUIRED')
    uids = sorted(r['uid'] for r in rows if r['ordinal'] >= 125)
    require(len(set(uids)) == 4 and len({r['fingerprint'] for r in rows}) == 6 and len({r['uid'] for r in rows}) == 6, 'CORRECTION_GATE_FOUR_UIDS_REQUIRED')
    uid_hash = digest(json.dumps(uids, separators=(',', ':')).encode())
    for bound in [scope, proof, expected]:
        require(type(bound.get('correctedConfigMapCount')) is int and bound['correctedConfigMapCount'] == 4 and bound.get('correctedConfigMapOrdinals') == [125, 126, 127, 128] and bound.get('fourConfigMapUidSetSha256') == uid_hash, 'CORRECTION_GATE_FOUR_CONFIGMAP_BINDINGS_REQUIRED')
    require(all(bound.get(key) is True for bound in [scope, proof] for key in ['mandatorySameRun271ApiValidationRequired', 'mandatoryPostproofRequired']), 'CORRECTION_GATE_SAME_RUN_AND_POSTPROOF_REQUIRED')
    read = policy.get('readEvidence', {})
    require(read.get('buildId') == 'db233e06-bb05-4455-b52b-f6f35de86e21' and all(type(read.get(k)) is dict and set(read[k]) == {'path', 'sha256'} and is_hash(read[k]['sha256']) for k in ['provider', 'safeReceipt', 'sourcePins', 'collector']), 'CORRECTION_GATE_ACTUAL_READ_REQUIRED')
    source = policy.get('controllerQualification', {})
    require(source.get('imageDigest') == GATE_IMAGES['controller'].split('@')[1] and source.get('sourceRevision') == '65c7868ebdf3715397059e307d2b5aa551fc9bf0' and type(source.get('tapPass')) is int and source['tapPass'] == 168 and all(type(source.get(k)) is dict and set(source[k]) == {'path', 'sha256'} and is_hash(source[k]['sha256']) for k in ['receipt', 'clientSource', 'generatorSource']), 'CORRECTION_GATE_QUALIFIED_CONTROLLER_SOURCE_REQUIRED')
    require(expected.get('controllerImage') == GATE_IMAGES['controller'] and expected.get('controllerSourceCommit') == source['sourceRevision'] and expected.get('controllerImageQualificationReceiptSha256') == source['receipt']['sha256'], 'CORRECTION_GATE_CONTROLLER_QUALIFICATION_JOIN_REQUIRED')
    def public_receipt(item, filename):
        require(item.get('path') == '/workspace/prospective-policy-evidence/' + filename, 'CORRECTION_GATE_PUBLIC_RECEIPT_PATH_REQUIRED')
        root = Path(binding['path']).resolve().parent
        local = root / 'prospective-policy-evidence' / filename
        require(not local.is_symlink() and local.resolve().is_relative_to(root / 'prospective-policy-evidence'), 'CORRECTION_GATE_PUBLIC_RECEIPT_PATH_REQUIRED')
        return fcm_bound({'path': str(local), 'sha256': item['sha256']})
    provider = public_receipt(read['provider'], 'provider.actual.json')
    observed = public_receipt(read['safeReceipt'], 'six-current-drift.safe.json')
    require(provider.get('id') == read['buildId'] and provider.get('status') == 'SUCCESS' and observed.get('buildId') == read['buildId'] and observed.get('schema') == 'six-current-drift-read-v1' and all(observed.get(k) is True for k in ['readComplete', 'contextBound', 'privateReadbackVerified']) and observed.get('qualificationAccepted') is False and all(type(observed.get(k)) is int and observed[k] == 0 for k in ['runtimeMutations', 'providerRequests', 'sendRequests']), 'CORRECTION_GATE_ACTUAL_READ_RECEIPT_REQUIRED')
    require(len(observed.get('rows', [])) == 6, 'CORRECTION_GATE_ACTUAL_READ_MEMBERSHIP_REQUIRED')
    for row in rows:
        actual = [r for r in observed['rows'] if r.get('ordinal') == row['ordinal']]
        require(len(actual) == 1 and actual[0].get('uidEqual') is True and actual[0].get('fingerprint') == row['fingerprint'] and actual[0].get('currentRawSha256') == row['current']['sha256'] and actual[0].get('historicalRawSha256') == row['historical']['sha256'], 'CORRECTION_GATE_ACTUAL_CURRENT_SOURCE_JOIN_REQUIRED')
    qualified = public_receipt(source['receipt'], 'controller.actual.json')
    require(qualified.get('providerStatus') == 'SUCCESS' and qualified.get('qualified') is True and qualified.get('sourceRevision') == source['sourceRevision'] and qualified.get('image', {}).get('digest') == source['imageDigest'] and qualified.get('tap') == {'tests': 168, 'pass': 168, 'fail': 0, 'cancelled': 0, 'skipped': 0, 'todo': 0} and all(qualified.get(k) is False for k in ['controllerRolloutAuthorized', 'fullCsaAccepted', 'runtimeAcceptance']), 'CORRECTION_GATE_ACTUAL_CONTROLLER_QUALIFICATION_REQUIRED')



def fcm_phase(admission):
    selected = FCM_KINDS.get(admission.get('kind'))
    return selected[0] if selected and admission.get('effectType') == selected[1] else None


def fcm_bound(binding):
    require(type(binding) is dict and set(binding) == {'path', 'sha256'} and isinstance(binding['path'], str) and is_hash(binding['sha256']), 'FCM_ARTIFACT_BINDING_REQUIRED')
    path = Path(binding['path'])
    require(path.is_file() and not path.is_symlink() and path.stat().st_size <= 16 << 20, 'FCM_ARTIFACT_FILE_REFUSED')
    raw = path.read_bytes()
    require(digest(raw) == binding['sha256'], 'FCM_ARTIFACT_BYTES_CHANGED')
    return json.loads(raw)


def validate_fcm_new_me(composition, runtime):
    names = {'new-me-provider.json', 'new-me-source-manifest.json', 'new-me-qualification.actual.json', 'search-composition.actual.json'}
    require(type(composition) is dict and set(composition) == names and runtime.get('meCompositionArtifactSHA256') == {n: b.get('sha256') for n, b in composition.items()}, 'FCM_NEW_ME_BINDINGS_REQUIRED')
    docs = {n: fcm_bound(b) for n, b in composition.items()}
    provider, manifest, qualified, copied = [docs[n] for n in ['new-me-provider.json', 'new-me-source-manifest.json', 'new-me-qualification.actual.json', 'search-composition.actual.json']]
    image = runtime.get('meDigest')
    require(isinstance(image, str) and re.fullmatch('sha256:[a-f0-9]{64}', image) and runtime.get('meSourceRevision') == FCM_NEW_ME_SOURCE, 'FCM_NEW_QUALIFIED_ME_SOURCE_REQUIRED')
    require(provider.get('status') == 'SUCCESS' and provider.get('id') == runtime.get('qualifiedMeBuildId') and re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', str(provider.get('id'))) and provider.get('steps') and all(s.get('status') == 'SUCCESS' for s in provider['steps']) and any(x.get('digest') == image and x.get('name', '').startswith('asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mobile-experience-service:') for x in provider.get('results', {}).get('images', [])), 'FCM_NEW_ME_ACTUAL_IMAGE_REQUIRED')
    require(qualified.get('kind') in ['fcm-generic-full-provider-qualification-v1', 'fcm-673-full-provider-qualification-v1'] and qualified.get('status') == 'SUCCESS' and qualified.get('buildId') == provider['id'] and qualified.get('requestedSourceRevision') == qualified.get('sourceGuardResolvedGitCommit') == FCM_NEW_ME_SOURCE and qualified.get('project') == 'veyviz-staging' and qualified.get('region') == 'asia-south1' and qualified.get('configSha256') == '65b4fce9a60e680d64fd8609b107b66059e3847df207bc0d4001310c664c0b5f' and qualified.get('image', {}).get('digest') == qualified.get('artifactRegistryDigest') == image, 'FCM_NEW_ME_ACTUAL_QUALIFICATION_REQUIRED')
    require(qualified.get('sourcePinsPassed') == 610 and all(qualified.get(k) is True for k in ['sourcePinInventoryExact', 'providerCommandsExactlyMatchSubmittedControls', 'contractsBuildPassed', 'sharedBuildPassed', 'meBuildPassed', 'originalMeSuiteInventoryExact', 'allAssertionIdentitiesRetainedFromCloudLogs', 'helmPublishedChecksumPassed', 'helmFullTapRetained']) and qualified.get('runtimeEffect') is False and qualified.get('phoneOrProviderEffect') is False, 'FCM_NEW_ME_COMPLETE_SOURCE_GATES_REQUIRED')
    package = qualified.get('fullMeJest', {})
    require(package.get('sourceRevision') == FCM_NEW_ME_SOURCE and package.get('success') is True and type(package.get('tests')) is int and package['tests'] > 0 and package.get('passed') == package['tests'] and package.get('testSuites') == package.get('passedSuites') == 16 and package.get('pending') == package.get('todo') == 0, 'FCM_NEW_ME_COMPLETE_TESTS_REQUIRED')
    helm, tap = qualified.get('fullHelm', {}), qualified.get('fullHelmTapSummary', {})
    require(qualified.get('originalHelmFiles') == ['tools/deploy/helm-runtime-chart.test.mjs', 'tools/deploy/helm-runtime-bundle-parity.test.mjs', 'tools/deploy/forensics-owner-runtime-helm.test.mjs'] and helm.get('sourceRevision') == FCM_NEW_ME_SOURCE and type(helm.get('tests')) is int and helm['tests'] > 0 and helm.get('passed') == tap.get('tests') == tap.get('passed') == helm['tests'] and helm.get('failed') == helm.get('skipped') == 0 and all(type(tap.get(k)) is int and tap[k] == 0 for k in ['failed', 'cancelled', 'skipped', 'todo']) and qualified.get('helmFailedTestIdentities') == [], 'FCM_NEW_ME_FULL_HELM_REQUIRED')
    require(composition['new-me-provider.json']['sha256'] in [v.get('sha256') for v in qualified.get('originals', {}).values() if type(v) is dict], 'FCM_NEW_ME_ORIGINAL_PROVIDER_JOIN_REQUIRED')
    require(composition['search-composition.actual.json']['sha256'] == FCM_SEARCH_COMPOSITION_SHA and copied.get('schema') == 'generic-fcm-qualified-search-composition-v1' and copied.get('newImageQualified') is False and copied.get('productTestsRun') is False, 'FCM_AUTHENTIC_SEARCH_SOURCE_ONLY_REQUIRED')
    files = manifest.get('files', [])
    require(type(files) is list and len(files) == 610 and all(type(x) is dict and isinstance(x.get('path'), str) and is_hash(x.get('sha256')) for x in files) and len({x['path'] for x in files}) == len(files), 'FCM_NEW_ME_MANIFEST_REQUIRED')
    pins = {x['path']: x['sha256'] for x in files}
    rows = copied.get('copiedFiles', [])
    require(type(rows) is list and len(rows) == 8 and len({x.get('path') for x in rows}) == 8 and all(x.get('sourceSha256') == x.get('afterSha256') == pins.get(x.get('path')) and is_hash(x.get('afterSha256')) for x in rows), 'FCM_QUALIFIED_SEARCH_INPUTS_CHANGED')


def validate_fcm_current179(fcm, runtime, qualification, proof):
    artifacts = fcm['predecessorArtifacts']
    require(type(artifacts) is dict and set(artifacts) == FCM_CURRENT179_ARTIFACTS and runtime.get('currentReadArtifactSHA256') == {n: b.get('sha256') for n, b in artifacts.items()}, 'FCM_CURRENT179_ARTIFACTS_REQUIRED')
    docs = {n: fcm_bound(b) for n, b in artifacts.items()}
    provider, result, ready, baseline, slo, retained = [docs[n] for n in ['current-read-provider.json', 'current179-verification.safe.json', 'current178-readiness.actual.json', 'authentic-r6-ownership-baseline.safe.json', 'runtime-slo.actual.json', 'current-read-retention.actual.json']]
    require(provider.get('id') == qualification['buildId'] == runtime.get('currentReadBuildId') == FCM_CURRENT179_READ and provider.get('status') == 'SUCCESS' and provider.get('source') == fcm['predecessorSource'] and fcm['predecessorSource'].get('storageSource', {}).get('generation') == '1792169115964648', 'FCM_CURRENT179_ACTUAL_READ_PROVIDER_REQUIRED')
    require(proof.get('currentReadSourceArchiveSha256') == runtime.get('currentReadSourceArchiveSha256') == FCM_CURRENT179_SOURCE_SHA and runtime.get('predecessorMethod') == FCM_CURRENT179_METHOD and runtime.get('predecessorBasis') == proof.get('predecessorBasis') == FCM_CURRENT179_BASIS and type(runtime.get('baselineRevision')) is int and runtime['baselineRevision'] == 179 and runtime.get('historicalPostproofPassed') is False and proof.get('historicalPostproofPassed') is False, 'FCM_CURRENT179_SOURCE_BASIS_REQUIRED')
    require(result.get('schema') == 'hub179-current-read-completion-v1' and result.get('verificationBuildId') == FCM_CURRENT179_READ and all(result.get(k) is True for k in ['passed', 'currentReadinessPassed', 'runtimeSmokePassed']) and result.get('historicalPostproofPassed') is False and type(result.get('runtimeMutations')) is int and result['runtimeMutations'] == 0, 'FCM_CURRENT179_COMPLETION_REQUIRED')
    for name, build in [('failed-r6-provider.json', METADATA_REPAIR_PREDECESSOR), ('failed-repair-provider.json', '38f70996-32bd-4137-981b-2188632760f0')]:
        require(docs[name].get('id') == build and docs[name].get('status') == 'FAILURE', 'FCM_HISTORICAL_FAILURE_MUST_REMAIN_FAILURE')
    require(result.get('runtimeSmokeSourceBuildId') == docs['failed-repair-provider.json']['id'], 'FCM_ACTUAL_SMOKE_SOURCE_REQUIRED')
    require(ready.get('schema') == 'hub178-current-readiness-v1' and ready.get('passed') is True and ready.get('errors') == [] and ready.get('historicalPostproofPassed') is False and type(ready.get('runtimeMutations')) is int and ready['runtimeMutations'] == 0 and ready.get('release', {}).get('version') == '179' and ready['release'].get('status') == 'deployed' and ready['release'].get('owner') == 'helm', 'FCM_ACTUAL179_READINESS_REQUIRED')
    expected_names = {'alerts-service', 'analytics-service', 'api-gateway-alerts', 'api-gateway-core', 'runtime-config-controller', 'topology-service', 'mobile-experience-service', 'mqtt-bridge'}
    rows = ready.get('workloads', [])
    require(type(rows) is list and len(rows) == 8 and {r.get('name') for r in rows} == expected_names and all(type(r.get('desired')) is int and r['desired'] > 0 and r.get('generation') == r.get('observedGeneration') and all(r.get(k) == r['desired'] for k in ['ready', 'available', 'updated']) and len(r.get('pods', [])) == r['desired'] and all(p.get('ready') is True and p.get('images') == r.get('images') and p.get('imageIDs') == r.get('images') for p in r['pods']) for r in rows), 'FCM_CURRENT179_WORKLOADS_REQUIRED')
    me = next(r for r in rows if r['name'] == 'mobile-experience-service')
    require(me.get('images') == {'mobile-experience-service': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mobile-experience-service@sha256:457ef68fd7231c678ea41a0c8e53cd6db283f3d6375b74296533b2484ab8637d'} and runtime.get('baselineMeDigest') == 'sha256:457ef68fd7231c678ea41a0c8e53cd6db283f3d6375b74296533b2484ab8637d' and ready.get('mobilePush', {}).get('enabled') == 'false' and ready['mobilePush'].get('providerMode') == 'no-send' and ready.get('topology', {}).get('host') == 'analytics-service' and ready['topology'].get('port') == '7001' and ready.get('transcoderMemory') == ['1Gi'], 'FCM_CURRENT179_RUNTIME_SCOPE_REQUIRED')
    expected = {x['name']: x['uid'] for x in METADATA_REPAIR_CONFIGMAPS} | {'runtime-config-request': 'b07d6b6b-cefc-4d19-a59f-33d3ee769548'}
    maps, originals = ready.get('configMaps', []), baseline.get('objects', [])
    require(type(maps) is list and len(maps) == 4 and {x.get('name') for x in maps} == set(expected) and all(x.get('uid') == expected[x['name']] and all(x.get(k) is True for k in ['helmMetadataRepaired', 'managedFieldsPresent', 'helmDataOwnershipUnchanged']) and is_hash(x.get('dataSha256')) and is_hash(x.get('binaryDataSha256')) for x in maps), 'FCM_CURRENT179_REAL_METADATA_REQUIRED')
    require(len(originals) == 4 and {x.get('name') for x in originals} == set(expected) and all(x.get('uid') == expected[x['name']] and x.get('managedFieldsPresent') is True and x.get('helmDataOwnership') == [] and is_hash(x.get('originalSha256')) for x in originals), 'FCM_AUTHENTIC_R6_DATA_OWNERSHIP_REQUIRED')
    statuses = {'gateway-health': 200, 'gateway-deep-health': 200, 'login-page': 200, 'bff-browser-block': 403, 'query-token-rejection': 400}
    checks = slo.get('results', [])
    require(slo.get('suite') == 'runtime-slo-security' and len(checks) == 5 and {r.get('name') for r in checks} == set(statuses) and all(r.get('ok') is True and r.get('status') == statuses[r['name']] for r in checks), 'FCM_CURRENT179_RETAINED_SMOKE_REQUIRED')
    require(retained.get('schema') == 'hub179-current-read-retention-v1' and type(retained.get('runtimeMutations')) is int and retained['runtimeMutations'] == 0, 'FCM_CURRENT179_RETENTION_REQUIRED')
    retained_names = {'current179-verification.safe.json', 'current178-readiness.actual.json', 'authentic-r6-ownership-baseline.safe.json', 'runtime-slo.actual.json'}
    objects = retained.get('objects', [])
    require(len(objects) == 4 and {x.get('name') for x in objects} == retained_names, 'FCM_CURRENT179_RETENTION_MEMBERS_REQUIRED')
    for row in objects:
        require(row.get('sha256') == artifacts[row['name']]['sha256'] and type(row.get('bytes')) is int and row['bytes'] == Path(artifacts[row['name']]['path']).stat().st_size and re.fullmatch('[1-9][0-9]*', str(row.get('generation', ''))), 'FCM_CURRENT179_RETAINED_OBJECT_JOIN_REQUIRED')
    require(isinstance(ready.get('metadataPersistedSince'), str) and ready['metadataPersistedSince'] and isinstance(ready.get('completedAt'), str), 'FCM_CURRENT179_PERSISTENCE_EVIDENCE_REQUIRED')


def candidate_keys_for_finite():
    return ['candidateQualifiedValuesCanonicalSha256', 'candidateQualifiedRenderCanonicalSha256', 'originalFullCsaOracleRequired', 'complete271InventoryOracleRequired']


def validate_fcm_current180_recovery(first, facts, runtime, qualification, artifacts):
    require(all(artifacts[n]['sha256'] == sha for n, sha in FCM_FAILED_FIRST_USE_PINS.items()), 'FCM_RECOVERY_ORIGINAL_FAILURE_BYTES_REQUIRED')
    require(first.get('status') == 'current180-state-reconciled' and type(first.get('helmRevision')) is int and first['helmRevision'] == 180 and runtime.get('predecessorMethod') == FCM_CURRENT_RECOVERY_METHOD and first.get('historicalWatchProved') is False and first.get('originalFirstUseAccepted') is False, 'FCM_RECOVERY_HISTORICAL_ACCEPTANCE_REFUSED')
    require(all(first.get(k) is True for k in ['recoveryReadOnly', 'fullCurrentRenderBound', 'currentEightWorkloadsBound', 'protectedImagesAndHpaBound', 'uniqueCurrentMePodBound']) and all(type(first.get(k)) is int and first[k] == 0 for k in ['runtimeMutations', 'providerRequests']), 'FCM_RECOVERY_COMPLETE_CURRENT_READ_REQUIRED')
    provider = first.get('recoveryProvider', {})
    require(type(provider) is dict and provider.get('id') == qualification['buildId'] == runtime.get('recoveryReadBuildId') and provider.get('id') != FCM_FAILED_FIRST_USE and provider.get('status') == 'SUCCESS' and provider.get('source') == runtime.get('recoveryReadSource'), 'FCM_RECOVERY_ACTUAL_READ_PROVIDER_REQUIRED')
    source = provider.get('source', {}).get('storageSource', {})
    require(source.get('bucket') == 'veyviz-staging_cloudbuild' and isinstance(source.get('object'), str) and source['object'].startswith('source/') and re.fullmatch('[1-9][0-9]*', str(source.get('generation', ''))), 'FCM_RECOVERY_IMMUTABLE_READ_SOURCE_REQUIRED')
    require(is_hash(FCM_CURRENT180_READ_SOURCE_SHA) and first.get('recoveryReadSourceArchiveSha256') == runtime.get('recoveryReadSourceArchiveSha256') == FCM_CURRENT180_READ_SOURCE_SHA and runtime.get('recoveryProviderSha256') == digest(json.dumps(provider, sort_keys=True, separators=(',', ':')).encode()), 'FCM_RECOVERY_FRESH_READ_SOURCE_JOIN_REQUIRED')
    steps = provider.get('steps', [])
    require(type(steps) is list and [s.get('id') for s in steps] == FCM_CURRENT180_READ_STEPS and all(s.get('status') == 'SUCCESS' and ('exitCode' not in s or (type(s['exitCode']) is int and s['exitCode'] == 0)) for s in steps) and any(FCM_CURRENT180_READ_SOURCE_SHA in arg for arg in steps[0].get('args', []) if isinstance(arg, str)), 'FCM_RECOVERY_COMPLETE_ORIGINAL_READ_STEPS_REQUIRED')
    require(facts.get('buildId') == provider['id'] and facts.get('project') == facts.get('namespace') == 'veyviz-staging' and all(type(facts.get(k)) is int and facts[k] == 0 for k in ['runtimeMutations', 'providerRequests']), 'FCM_RECOVERY_FRESH_FACTS_REQUIRED')
    owners = facts.get('owners', {})
    for role in ['alerts', 'mobile-experience']:
        owner = owners.get(role, {})
        observed = owner.get('facts', {})
        registry = observed.get('registry', {})
        require(owner.get('runtimeIdentityStable') is True and observed.get('status') == 'read-complete' and type(observed.get('databaseWrites')) is int and observed['databaseWrites'] == 0 and observed.get('appBootstrap') is False and type(registry.get('count')) is int and registry['count'] == 0 and registry.get('versionGroupsTruncated') is False, 'FCM_RECOVERY_EMPTY_STABLE_REGISTRIES_REQUIRED')
    me = owners['mobile-experience']['facts']
    flags = me.get('flags', {})
    require(flags.get('enabled') is False and flags.get('providerMode') == 'no-send' and flags.get('registrationAuthority') == 'mobile-experience' and flags.get('migrationEnabled') is True and all(type(me.get('expoJobs', {}).get(k)) is int and me['expoJobs'][k] == 0 for k in ['total', 'pending', 'due', 'sending', 'staleLease']), 'FCM_RECOVERY_NO_SEND_EMPTY_JOBS_REQUIRED')


def validate_fcm_phase(admission, qualification, proof, phase, now):
    method = admission.get('qualificationMethod')
    conditional = method == FCM_CONDITIONAL_METHOD
    current179 = method == FCM_CURRENT179_METHOD
    fresh_cleanup = method == FCM_CURRENT_CLEANUP_METHOD
    recovery = method == FCM_CURRENT_RECOVERY_METHOD
    current_cleanup = fresh_cleanup or recovery
    finite = current179 or current_cleanup
    require(not finite or (current179 and phase == 'first-use') or (current_cleanup and phase == 'cleanup'), 'FCM_CURRENT_METHOD_CROSS_PHASE_REFUSED')
    common = 'kind effectType qualificationMethod project region canonicalEntryPoint cloudRequest executorSourceRevision expectedOperatorAccount rootReviewed runtimeEffectsAuthorized wrapperSha256 dispatcherSha256 controlSha256 issuedAt startNotAfter completeNotAfter qualification source sourceArchiveSha256 buildServiceAccount soleHelmEffectOwner noParallelBootstrapOrManualWriter noLegacyWriterRollback providerEffectsAuthorized phoneEffectsAuthorized sendAuthorized noAutomaticRetry fcm'
    require(set(admission) <= set(common.split()), 'FCM_UNREVIEWED_OR_PAYLOAD_FIELD_REFUSED')
    require(all(admission.get(k) is True for k in ['soleHelmEffectOwner', 'noParallelBootstrapOrManualWriter', 'noLegacyWriterRollback', 'noAutomaticRetry']) and all(admission.get(k) is False for k in ['providerEffectsAuthorized', 'phoneEffectsAuthorized', 'sendAuthorized']), 'FCM_OWNER_OR_SEND_SCOPE_REFUSED')
    require(proof.get('kind') == ('mobile-fcm-current-deployed-phase-admission-v1' if finite else 'mobile-fcm-conditional-phase-admission-v1') and proof.get('phase') == phase and proof.get('qualificationMethod') == method and proof.get('providerStatus') == 'SUCCESS' and proof.get('buildId') == qualification['buildId'], 'FCM_ACTUAL_PREDECESSOR_REQUIRED')
    proof_fields = 'kind phase qualificationMethod providerStatus buildId phaseTargetQualified mandatoryPreEffectGateRequired sourceCompositionGateRequired runtimeEffectsAuthorized noSend original43HookMapBound originalFullCsaOracleRequired complete271InventoryOracleRequired singletonNoOverlapRequired allPathRetentionRequired runtimeMutations providerRequests sendRequests runtimeAdmissionSha256 candidateQualifiedValuesCanonicalSha256 candidateQualifiedRenderCanonicalSha256 phaseControlSetSha256 requiredPhaseOracles'
    if conditional:
        proof_fields = ' '.join(k for k in proof_fields.split() if k not in ['candidateQualifiedValuesCanonicalSha256', 'candidateQualifiedRenderCanonicalSha256']) + ' mandatorySameRunGate sameRunGateProfileSha256'
    if finite:
        proof_fields = ' '.join(k for k in proof_fields.split() if k not in candidate_keys_for_finite()) + ' finiteChangedObjectRenderRequired affectedRuntimeGuardsRequired'
        if current179:
            proof_fields += ' predecessorBasis historicalPostproofPassed currentReadSourceArchiveSha256'
    require(set(proof) == set(proof_fields.split()) and set(qualification) == {'buildId', 'proofPath', 'proofSha256'}, 'FCM_CLOSED_PROOF_OR_PAYLOAD_FIELD_REFUSED')
    require(proof.get('phaseTargetQualified') is False and proof.get('mandatoryPreEffectGateRequired') is True and proof.get('sourceCompositionGateRequired') is True and proof.get('runtimeEffectsAuthorized') is False and proof.get('noSend') is True, 'FCM_FUTURE_GATE_OR_DELIVERY_CLAIM_REFUSED')
    require(all(proof.get(k) is True for k in (['original43HookMapBound', 'singletonNoOverlapRequired', 'allPathRetentionRequired'] + (['finiteChangedObjectRenderRequired', 'affectedRuntimeGuardsRequired'] if finite else ['originalFullCsaOracleRequired', 'complete271InventoryOracleRequired']))) and all(type(proof.get(k)) is int and proof[k] == 0 for k in ['runtimeMutations', 'providerRequests', 'sendRequests']), 'FCM_ORIGINAL_ORACLES_REQUIRED')
    require(proof.get('requiredPhaseOracles') == FCM_PHASE_ORACLES[phase], 'FCM_ORIGINAL_PHASE_ORACLES_REQUIRED')
    fcm = admission.get('fcm', {})
    require(type(fcm) is dict and set(fcm) == ({'phase', 'runtimeAdmission', 'predecessorArtifacts', 'predecessorSource', 'meCompositionArtifacts', 'phaseControlManifest', 'liveSourceProof', 'preEffectGate'} | ({'sameRunGateProfile'} if conditional else set())), 'FCM_CLOSED_PHASE_BINDINGS_REQUIRED')
    require(fcm['phase'] == phase, 'FCM_CROSS_KIND_REFUSED')
    runtime = fcm_bound(fcm['runtimeAdmission'])
    require(not any(re.search(r'payload|credential|password|privatekey', key, re.I) for key in runtime), 'FCM_SECRET_PAYLOAD_FIELD_REFUSED')
    require(proof.get('runtimeAdmissionSha256') == fcm['runtimeAdmission']['sha256'], 'FCM_RUNTIME_ADMISSION_JOIN_REFUSED')
    require(all(runtime.get(k) is True for k in ['rootReviewed', 'runtimeEffectsAuthorized', 'soleHelmEffectOwner', 'noParallelBootstrapOrManualWriter', 'noLegacyWriterRollback']) and runtime.get('providerEffectsAuthorized') is False and runtime.get('phoneEffectsAuthorized') is False, 'FCM_RUNTIME_ROOT_AND_ACTUAL_CANDIDATE_REQUIRED')
    expiry = runtime.get('expiresAt')
    require(isinstance(expiry, str) and expiry.endswith('Z'), 'FCM_RUNTIME_UTC_REQUIRED')
    left = datetime.datetime.fromisoformat(expiry.replace('Z', '+00:00')) - now
    require(datetime.timedelta(0) < left <= datetime.timedelta(minutes=30), 'FCM_RUNTIME_ADMISSION_EXPIRED')
    candidate_keys = ['candidateQualifiedValuesCanonicalSha256', 'candidateQualifiedRenderCanonicalSha256']
    if finite:
        require(all(k not in runtime for k in ['integratedBaselineTerminalSuccess', 'originalFullCsaOracleRequired', 'complete271InventoryOracleRequired']), 'FCM_RETIRED_BASELINE_PASS_CLAIM_REFUSED')
        require(runtime.get('candidateQualificationReviewed') is False and runtime.get('candidateQualificationMethod') == method and runtime.get('phaseTargetQualified') is False and all(k not in runtime and k not in proof for k in candidate_keys) and all(runtime.get(k) is True for k in ['mandatoryPreEffectGateRequired', 'finiteChangedObjectRenderRequired', 'affectedRuntimeGuardsRequired']), 'FCM_FINITE_FUTURE_GATE_REQUIRED')
    elif conditional:
        require(proof.get('mandatorySameRunGate') is True and runtime.get('mandatorySameRunGate') is True and runtime.get('candidateQualificationReviewed') is False and runtime.get('candidateQualificationMethod') == 'same-run-finite-ordered-csa-v1' and runtime.get('phaseTargetQualified') is False and all(k not in runtime and k not in proof for k in candidate_keys), 'FCM_FUTURE_CANDIDATE_PASS_OR_HASH_REFUSED')
    else:
        require(runtime.get('candidateQualificationReviewed') is True, 'FCM_RUNTIME_ROOT_AND_ACTUAL_CANDIDATE_REQUIRED')
        for key in candidate_keys:
            require(is_hash(runtime.get(key)) and proof.get(key) == runtime[key], 'FCM_ACTUAL_CANDIDATE_HASH_REQUIRED')
    require(type(runtime.get('restoreBaselineRevision')) is int and runtime['restoreBaselineRevision'] == 177, 'FCM_AUTHENTIC_NORMAL_RESTORE_REQUIRED')
    source = fcm['predecessorSource'].get('storageSource', {})
    require(source.get('bucket') == 'veyviz-staging_cloudbuild' and isinstance(source.get('object'), str) and source['object'].startswith('source/') and re.fullmatch('[1-9][0-9]*', source.get('generation', '')), 'FCM_IMMUTABLE_PREDECESSOR_SOURCE_REQUIRED')
    composition = fcm['meCompositionArtifacts']
    if finite:
        validate_fcm_new_me(composition, runtime)
    else:
        require(type(composition) is dict and set(composition) == set(FCM_ME_SOURCE_PINS), 'FCM_ME_SOURCE_COMPOSITION_REQUIRED')
        me = {}
        for name, expected in FCM_ME_SOURCE_PINS.items():
            require(composition[name].get('sha256') == expected, 'FCM_ME_QUALIFIED_INPUT_PIN_CHANGED')
            me[name] = fcm_bound(composition[name])
        provider, current, original, jest = [me[n] for n in ['current-provider.json', 'current-qualification.json', 'original-qualification.json', 'current-me-jest.json']]
        require(provider.get('id') == '21ab273d-a443-4904-84b9-dc964808558c' and provider.get('status') == 'SUCCESS' and any(x.get('digest') == FCM_ME_DIGEST and '/mobile-experience-service:' in x.get('name', '') for x in provider.get('results', {}).get('images', [])), 'FCM_QUALIFIED_ME_IMAGE_REQUIRED')
        require(current.get('qualification') == 'PASS' and current.get('sourceJoin', {}).get('exactPathAndSHA256Match') is True and current['sourceJoin'].get('fileCount') == 868 and len(current.get('allFourteenNumericGates', {})) == 14 and all(type(v) is int and v == 0 for v in current['allFourteenNumericGates'].values()), 'FCM_CURRENT_ME_SOURCE_QUALIFICATION_REQUIRED')
        require(original.get('status') == 'SUCCESS' and all(original.get('fullMeJest', {}).get(k) == v for k, v in {'tests': 262, 'passed': 262, 'testSuites': 15}.items()) and all(jest.get(k) == v for k, v in {'numPassedTests': 136, 'numTotalTests': 136, 'numPassedTestSuites': 5, 'numFailedTests': 0, 'numPendingTests': 0, 'numTodoTests': 0}.items()), 'FCM_COMPOSED_ME_ORIGINAL_TESTS_REQUIRED')
    artifacts = fcm['predecessorArtifacts']
    first_names = {'integrated-provider.json', 'finite-live-retention.safe.json', 'finite-live-postproof.safe.json', 'integrated-combined-gate.safe.json', 'integrated-render.safe.json', 'original43-source-proof.json', 'full-csa-proof.json', 'ownership271-proof.json'}
    cleanup_names = {'first-use-provider.json', 'first-use-outcome.json', 'first-use-runtime-proof.json', 'first-use-prerequisites.after.json', 'first-use-approved-admission.json', 'first-use-reviewed-render.json'}
    require(type(artifacts) is dict and set(artifacts) == (FCM_CURRENT179_ARTIFACTS if current179 else first_names if phase == 'first-use' else cleanup_names), 'FCM_COMPLETE_PHASE_PREDECESSOR_SET_REQUIRED')
    docs = {name: fcm_bound(value) for name, value in artifacts.items()}
    predecessor = docs['current-read-provider.json' if current179 else 'integrated-provider.json' if phase == 'first-use' else 'first-use-provider.json']
    if recovery:
        require(predecessor.get('id') == FCM_FAILED_FIRST_USE and predecessor.get('status') == 'FAILURE' and predecessor.get('source') == fcm['predecessorSource'], 'FCM_RECOVERY_ORIGINAL_FAILED_PREDECESSOR_REQUIRED')
    else:
        require(predecessor.get('id') == qualification['buildId'] and predecessor.get('status') == 'SUCCESS' and predecessor.get('source') == fcm['predecessorSource'], 'FCM_SUCCESSFUL_EXACT_PREDECESSOR_REQUIRED')
    if current179:
        validate_fcm_current179(fcm, runtime, qualification, proof)
        require(runtime.get('cipherVersion') == 'v1' and runtime.get('keyResource') == 'projects/687844045024/secrets/veyviz-staging-premium-cell-mobile-push-token-encryption-key/versions/1' and re.fullmatch(r'projects/687844045024/secrets/veyviz-staging-premium-cell-alerts-mongo-uri/versions/[1-9][0-9]*', runtime.get('sourceResource', '')), 'FCM_NUMERIC_SECRET_VERSION_REFS_ONLY')
        require(all(runtime.get(k) is True for k in ['keyPrivatelyValidated32Bytes', 'keyVersionMetadataVerified', 'temporarySourceAccessGranted', 'keyAccessGranted', 'unchangedMeRuntimeImageJoinProven']), 'FCM_KEY_SOURCE_IMAGE_PREREQUISITES_REQUIRED')
    elif phase == 'first-use':
        require(type(runtime.get('baselineRevision')) is int and runtime['baselineRevision'] > 177 and runtime.get('integratedBaselineTerminalSuccess') is True and runtime.get('integratedBuildId') == predecessor['id'], 'FCM_CURRENT_INTEGRATED_REVISION_REQUIRED')
        require(runtime.get('baselineMeDigest') == 'sha256:457ef68fd7231c678ea41a0c8e53cd6db283f3d6375b74296533b2484ab8637d', 'FCM_INTEGRATED_ME_BASELINE_CHANGED')
        require(runtime.get('meDigest') == FCM_ME_DIGEST and runtime.get('cipherVersion') == 'v1' and runtime.get('keyResource') == 'projects/687844045024/secrets/veyviz-staging-premium-cell-mobile-push-token-encryption-key/versions/1' and re.fullmatch(r'projects/687844045024/secrets/veyviz-staging-premium-cell-alerts-mongo-uri/versions/[1-9][0-9]*', runtime.get('sourceResource', '')), 'FCM_NUMERIC_SECRET_VERSION_REFS_ONLY')
        require(all(runtime.get(k) is True for k in ['keyPrivatelyValidated32Bytes', 'keyVersionMetadataVerified', 'temporarySourceAccessGranted', 'keyAccessGranted', 'unchangedMeRuntimeImageJoinProven']), 'FCM_KEY_SOURCE_IMAGE_PREREQUISITES_REQUIRED')
        for name, field in {'integrated-provider.json': 'integratedProviderSha256', 'finite-live-retention.safe.json': 'integratedRetentionSha256', 'finite-live-postproof.safe.json': 'integratedPostproofSha256', 'integrated-combined-gate.safe.json': 'integratedCombinedGateSha256', 'integrated-render.safe.json': 'integratedRenderSha256', 'original43-source-proof.json': 'original43SourceProofSha256', 'full-csa-proof.json': 'fullCsaProofSha256', 'ownership271-proof.json': 'ownership271ProofSha256'}.items():
            require(runtime.get(field) == artifacts[name]['sha256'], 'FCM_ORIGINAL_PREDECESSOR_HASH_JOIN_REFUSED')
        retention, postproof, gate, render = [docs[n] for n in ['finite-live-retention.safe.json', 'finite-live-postproof.safe.json', 'integrated-combined-gate.safe.json', 'integrated-render.safe.json']]
        require(retention.get('schema') == 'finite-correction-live-retention-v1' and retention.get('postproofPassed') is True and retention.get('exactRetainedBytesVerified') is True and retention.get('effectState') == 'POSTPROOF_PASSED_RETENTION_PENDING', 'FCM_INTEGRATED_RETENTION_REQUIRED')
        for name in ['finite-live-postproof.safe.json', 'integrated-combined-gate.safe.json', 'integrated-render.safe.json']:
            objects = [x for x in retention.get('objects', []) if x.get('name') == name]
            require(len(objects) == 1 and objects[0].get('sha256') == artifacts[name]['sha256'] and re.fullmatch('[1-9][0-9]*', str(objects[0].get('generation', ''))) and type(objects[0].get('size')) is int and objects[0]['size'] > 0, 'FCM_RETAINED_PREDECESSOR_OBJECT_JOIN_REQUIRED')
        require(postproof.get('schema') == 'finite-hub-integrated-postproof-v1' and postproof.get('passed') is True and postproof.get('actualHelmRevision') == runtime['baselineRevision'] and all(postproof.get(k) is True for k in ['noSend', 'MEtemplateUnchanged', 'MEprocessUnchanged']) and postproof.get('entryCount') == 271 and postproof.get('uniqueIdentityCount') == 270 and postproof.get('serviceEffects') == postproof.get('unclassifiedChanges') == 0 and postproof.get('hooksExecuted') is False, 'FCM_INTEGRATED_ORIGINAL_ORACLES_REQUIRED')
        require(gate.get('preEffectGatePassed') is True and gate.get('combinedTargetQualified') is True and gate.get('serverMinor') == '1.35' and gate.get('targetManifestSha256') == runtime.get('manifestSha256') and postproof.get('combinedGateSha256') == artifacts['integrated-combined-gate.safe.json']['sha256'] and gate.get('integratedScopeSha256') == postproof.get('integratedScopeSha256') and render.get('gateInputSha256') == gate.get('inputSha256') and render.get('exactFiniteRenderScopePassed') is True and render.get('hookExecutionAuthorized') is False, 'FCM_ACTUAL_INTEGRATED_GATE_RENDER_JOIN_REQUIRED')
    else:
        require(type(runtime.get('firstUseRevision')) is int and runtime['firstUseRevision'] > 177 and runtime.get('firstUseBuildId') == predecessor['id'] and runtime.get('registrationCapabilityEnableApproved') is True, 'FCM_ACTUAL_FIRST_USE_PREDECESSOR_REQUIRED')
        require(runtime.get('firstUseArtifactSHA256') == {n: v['sha256'] for n, v in artifacts.items()}, 'FCM_FIRST_USE_ORIGINAL_ARTIFACTS_CHANGED')
        first, facts, outcome, approved = [docs[n] for n in ['first-use-runtime-proof.json', 'first-use-prerequisites.after.json', 'first-use-outcome.json', 'first-use-approved-admission.json']]
        if recovery:
            validate_fcm_current180_recovery(first, facts, runtime, qualification, artifacts)
        require(first.get('status') == ('current180-state-reconciled' if recovery else 'canonical-empty-first-use-marker-proved') and first.get('helmRevision') == runtime['firstUseRevision'] and all(first.get(k) is True for k in ['noSend', 'sourceRetained', 'unrelatedRuntimeStrict', 'cleanupStillRequired']) and first.get('providerDeliveryProved') is False, 'FCM_DURABLE_FIRST_USE_PROOF_REQUIRED')
        require(isinstance(first.get('meImage'), str) and first['meImage'].endswith('@' + (runtime['meDigest'] if current_cleanup else FCM_ME_DIGEST)), 'FCM_ACTUAL_FIRST_USE_IMAGE_UNQUALIFIED')
        marker = facts.get('owners', {}).get('mobile-experience', {}).get('facts', {}).get('authorityMarker')
        require(facts.get('complete') is True and facts.get('helmRevisionBefore') == facts.get('helmRevisionAfter') == runtime['firstUseRevision'] and marker == {'found': True, 'unique': True, 'state': 'target_authoritative', 'currentAuthority': 'mobile-experience', 'previousAuthority': 'alerts', 'sourceRetained': True, 'switchEnabled': True, 'tenantProofPresent': True}, 'FCM_ACTUAL_DURABLE_MARKER_REQUIRED')
        require(outcome.get('exitCode') == (1 if recovery else 0) and outcome.get('mutationStarted') is True and approved.get('meDigest') == (runtime['meDigest'] if current_cleanup else FCM_ME_DIGEST) and approved.get('restoreBaselineRevision') == runtime['restoreBaselineRevision'], 'FCM_FIRST_USE_OUTCOME_SOURCE_RESTORE_REQUIRED')
    if current_cleanup:
        require(runtime['firstUseRevision'] > 179 and approved.get('meSourceRevision') == runtime.get('meSourceRevision') == FCM_NEW_ME_SOURCE and approved.get('qualifiedMeBuildId') == runtime.get('qualifiedMeBuildId') and approved.get('meCompositionArtifactSHA256') == runtime.get('meCompositionArtifactSHA256') and approved.get('predecessorMethod') == FCM_CURRENT179_METHOD and first.get('meSourceRevision') == FCM_NEW_ME_SOURCE, 'FCM_FIRST_USE_NEW_ME_SOURCE_JOIN_REQUIRED')
    manifest = fcm_bound(fcm['phaseControlManifest'])
    require(manifest.get('schema') == 'fcm-after-integrated-controls-v1' and proof.get('phaseControlSetSha256') == fcm['phaseControlManifest']['sha256'], 'FCM_PHASE_CONTROL_SET_REQUIRED')
    files = manifest.get('files', [])
    require(type(files) is list and len({x.get('path') for x in files}) == len(files) and all(is_hash(x.get('sha256')) and type(x.get('bytes')) is int and x['bytes'] > 0 for x in files), 'FCM_PHASE_CONTROL_MEMBER_PINS_REQUIRED')
    control_pins = {x['path']: x['sha256'] for x in files}
    names = ['dispatch.sh', 'effect-admission.cjs', phase + '-guard.cjs' if phase == 'first-use' else 'cleanup-guard.cjs', phase + '-release.sh', 'successor-binding.cjs', 'control-fixtures.test.cjs', 'gate-fcm.py', 'retain-fcm.py']
    require(all(n in control_pins for n in names), 'FCM_MATCHING_GATE_CONTROLS_REQUIRED')
    require(fcm['preEffectGate'] == {'phase': phase, 'stepId': FCM_STEPS[3], 'releaseScript': phase + '-release.sh', 'admissionScript': 'effect-admission.cjs', 'candidateArgument': '--candidate', 'fixtureCount': 17, 'requiredBeforeHelm': True, 'controlSha256': {n: control_pins[n] for n in names}}, 'FCM_MATCHING_MANDATORY_BEFORE_HELM_GATE_REQUIRED')
    if conditional:
        profile = fcm_bound(fcm['sameRunGateProfile'])
        require(proof.get('sameRunGateProfileSha256') == runtime.get('sameRunGateControlSha256') == fcm['sameRunGateProfile']['sha256'], 'FCM_SAME_RUN_GATE_PROFILE_JOIN_REQUIRED')
        gate_names = FCM_SAME_RUN_CONTROLS
        require(all(n in control_pins for n in gate_names) and is_hash(control_pins.get('integrated-source-binding.json')) and control_pins.get('gate-control-binding.json') == fcm['sameRunGateProfile']['sha256'], 'FCM_SAME_RUN_GATE_SOURCE_PINS_REQUIRED')
        require(profile == {'schema': 'finite-fcm-same-run-gate-controls-v1', 'phases': ['first-use', 'cleanup'], 'candidateQualificationMethod': 'same-run-finite-ordered-csa-v1', 'inputSchema': 'finite-fcm-successor-ordered-input-v1', 'orderedReceiptSchema': 'finite-fcm-successor-ordered-dry-run-v1', 'phaseReceiptSchema': 'finite-fcm-phase-qualification-v1', 'entryCount': 271, 'uniqueIdentityCount': 270, 'dryRun': 'All', 'fieldValidation': 'Strict', 'mandatoryBeforeHelm': True, 'effectBoundaryRecheckRequired': True, 'integratedSourceBindingSha256': control_pins['integrated-source-binding.json'], 'controlSha256': {n: control_pins[n] for n in gate_names}}, 'FCM_MANDATORY_FINITE_SAME_RUN_GATE_REQUIRED')
    capsule = fcm_bound(fcm['liveSourceProof'])
    if conditional:
        require(capsule.get('sameRunGateProfileSha256') == fcm['sameRunGateProfile']['sha256'] and capsule.get('mandatorySameRunGate') is True, 'FCM_CAPSULE_SAME_RUN_GATE_JOIN_REQUIRED')
    require(capsule.get('kind') == 'mobile-fcm-phase-live-capsule-source-proof-v1' and capsule.get('phase') == phase and capsule.get('liveSource') == admission['source'] and capsule.get('liveSourceArchiveSha256') == admission['sourceArchiveSha256'] and capsule.get('runtimeAdmissionSha256') == fcm['runtimeAdmission']['sha256'] and capsule.get('phaseControlSetSha256') == fcm['phaseControlManifest']['sha256'] and capsule.get('qualificationProofSha256') == qualification['proofSha256'] and all(capsule.get(k) is True for k in ['phaseControlsByteEqual', 'allOriginalProofBindingsJoined', 'mandatoryPhaseGateBeforeHelm']), 'FCM_IMMUTABLE_PHASE_CAPSULE_JOIN_REQUIRED')


def validate_fcm_request(request, admission, phase):
    require(request.get('substitutions', {}).get('_FCM_PHASE') == phase and [s.get('id') for s in request.get('steps', [])] == FCM_STEPS and not request.get('images') and not request.get('secrets') and not request.get('availableSecrets'), 'FCM_REQUEST_PHASE_OR_PAYLOAD_SCOPE_REFUSED')
    for step in request['steps']:
        require(not step.get('secretEnv'), 'FCM_CLOUD_SECRET_PAYLOAD_REFUSED')
        phases = [x for x in step.get('env', []) if x.startswith('FCM_PHASE=')]
        require(phases == (['FCM_PHASE=${_FCM_PHASE}'] if step['id'] in FCM_STEPS[3:] else []), 'FCM_REQUEST_CROSS_KIND_REFUSED')
    effect, retain, gate = request['steps'][3:]
    require(effect.get('entrypoint') == 'bash' and effect.get('allowFailure') is True and '/workspace/dispatch.sh' in ' '.join(effect.get('args', [])) and retain.get('entrypoint') == gate.get('entrypoint') == 'python3' and retain.get('args') == ['/workspace/retain-fcm.py'] and gate.get('args') == ['/workspace/gate-fcm.py'] and gate.get('allowFailure', False) is False, 'FCM_ALL_PATH_RETENTION_AND_GATE_REQUIRED')


def validate_current_metadata_repair(admission, qualification, proof):
    """Admit only the current178 three-map metadata repair; Cloud guards remain mandatory."""
    common = {'kind', 'effectType', 'qualificationMethod', 'project', 'region', 'canonicalEntryPoint', 'rootReviewed', 'runtimeEffectsAuthorized', 'cloudRequest', 'executorSourceRevision', 'expectedOperatorAccount', 'issuedAt', 'startNotAfter', 'completeNotAfter', 'qualification', 'source', 'sourceArchiveSha256', 'buildServiceAccount', 'wrapperSha256', 'dispatcherSha256', 'controlSha256'}
    fields = {'currentRevision', 'targetRevision', 'controllerImage', 'configMaps', 'metadataRepairPolicy', 'metadataRepairSourceProof'} | set(METADATA_REPAIR_FLAGS)
    require(set(admission) == common | fields and admission['qualificationMethod'] == METADATA_REPAIR_METHOD, 'METADATA_REPAIR_CLOSED_SCOPE_REQUIRED')
    for obj in [admission, proof]:
        require(type(obj.get('currentRevision')) is int and obj['currentRevision'] == 178 and type(obj.get('targetRevision')) is int and obj['targetRevision'] == 179, 'METADATA_REPAIR_EXACT_REVISIONS_REQUIRED')
    require(admission['controllerImage'] == GATE_IMAGES['controller'] and admission['configMaps'] == METADATA_REPAIR_CONFIGMAPS and all(admission.get(k) is True for k in METADATA_REPAIR_FLAGS), 'METADATA_REPAIR_FINITE_SCOPE_REQUIRED')
    require(qualification['buildId'] == METADATA_REPAIR_PREDECESSOR and proof.get('kind') == 'current-hub-metadata-repair-admission-proof-v1' and proof.get('buildId') == METADATA_REPAIR_PREDECESSOR and proof.get('providerStatus') == 'FAILURE' and proof.get('historicalPostproofPassed') is False and proof.get('helmWaitCompleted') is True and proof.get('effectStage') == 'finite-postproof', 'METADATA_REPAIR_ACTUAL_PREDECESSOR_REQUIRED')
    require(proof.get('mandatoryCurrentGuardRequired') is True and proof.get('mandatoryPostRepairProofRequired') is True and proof.get('futureGuardPassed') is False, 'METADATA_REPAIR_FUTURE_GUARDS_REQUIRED')
    provider = fcm_bound(proof.get('predecessorProvider', {}))
    outcome = fcm_bound(proof.get('predecessorOutcome', {}))
    require(provider.get('id') == METADATA_REPAIR_PREDECESSOR and provider.get('status') == 'FAILURE', 'METADATA_REPAIR_PROVIDER_REQUIRED')
    require(outcome == {'schema': 'finite-correction-runner-outcome-v1', 'stage': 'finite-postproof', 'exitCode': 2, 'helmDispatched': 1, 'postproofPassed': 0, 'state': 'EFFECT_OUTCOME_UNCERTAIN', 'automaticRetry': False} and all(type(outcome[k]) is int for k in ['exitCode', 'helmDispatched', 'postproofPassed']), 'METADATA_REPAIR_ORIGINAL_OUTCOME_REQUIRED')
    policy_binding, source_binding = admission['metadataRepairPolicy'], admission['metadataRepairSourceProof']
    policy, source = fcm_bound(policy_binding), fcm_bound(source_binding)
    require(proof.get('metadataRepairPolicySha256') == policy_binding['sha256'] == source.get('metadataRepairPolicySha256') and proof.get('metadataRepairSourceProofSha256') == source_binding['sha256'], 'METADATA_REPAIR_SOURCE_POLICY_JOIN_REQUIRED')
    require(policy.get('kind') == 'current-hub-three-configmap-metadata-policy-v1' and type(policy.get('currentRevision')) is int and policy['currentRevision'] == 178 and type(policy.get('targetRevision')) is int and policy['targetRevision'] == 179 and policy.get('controllerImage') == GATE_IMAGES['controller'] and policy.get('configMaps') == METADATA_REPAIR_CONFIGMAPS and all(policy.get(k) is True for k in METADATA_REPAIR_FLAGS) and is_hash(policy.get('manifestSha256')), 'METADATA_REPAIR_POLICY_SCOPE_REQUIRED')
    require(set(policy) <= {'kind', 'currentRevision', 'targetRevision', 'controllerImage', 'configMaps', 'sourceBindings', 'manifestSha256'} | set(METADATA_REPAIR_FLAGS), 'METADATA_REPAIR_UNKNOWN_POLICY_SCOPE')
    combined = fcm_bound(proof.get('predecessorCombinedGate', {}))
    require(combined.get('schema') == 'finite-hub-combined-ordered-gate-v1' and combined.get('preEffectGatePassed') is True and combined.get('combinedTargetQualified') is True and combined.get('targetManifestSha256') == policy['manifestSha256'], 'METADATA_REPAIR_ACTUAL_TARGET_MANIFEST_REQUIRED')
    require(source.get('kind') == 'current-hub-metadata-repair-source-proof-v1' and source.get('liveSource') == admission['source'] and source.get('liveSourceArchiveSha256') == admission['sourceArchiveSha256'], 'METADATA_REPAIR_LIVE_SOURCE_JOIN_REQUIRED')
    files, bindings = source.get('controlFiles'), policy.get('sourceBindings')
    require(type(files) is list and len(files) > 0 and type(bindings) is list and len(bindings) > 0, 'METADATA_REPAIR_CONTROL_FILES_REQUIRED')
    seen = set()
    for item in files:
        require(type(item) is dict and set(item) == {'path', 'sha256', 'bytes'} and isinstance(item['path'], str) and item['path'] and not item['path'].startswith(('/', '\\')) and ':' not in item['path'] and '\\' not in item['path'] and '..' not in item['path'].split('/') and item['path'] not in seen and is_hash(item['sha256']) and type(item['bytes']) is int and item['bytes'] >= 0, 'METADATA_REPAIR_CONTROL_MEMBER_REFUSED')
        seen.add(item['path'])
    require(len({item.get('path') for item in bindings if type(item) is dict}) == len(bindings) and all(item in files for item in bindings), 'METADATA_REPAIR_POLICY_SOURCE_MEMBERS_REQUIRED')
    require(sum(item['sha256'] == policy_binding['sha256'] for item in files) == 1 and all(item['sha256'] != policy_binding['sha256'] for item in bindings), 'METADATA_REPAIR_POLICY_MEMBER_JOIN_REQUIRED')


def validate_me_image_only(admission, qualification, provider):
    common = set('kind effectType qualificationMethod project region canonicalEntryPoint cloudRequest executorSourceRevision expectedOperatorAccount rootReviewed runtimeEffectsAuthorized wrapperSha256 dispatcherSha256 controlSha256 issuedAt startNotAfter completeNotAfter qualification source sourceArchiveSha256 buildServiceAccount soleHelmEffectOwner noParallelBootstrapOrManualWriter noAutomaticRetry providerEffectsAuthorized phoneEffectsAuthorized sendAuthorized imageUpdate'.split())
    require(set(admission) == common and admission.get('qualificationMethod') is None and set(qualification) == {'buildId', 'proofPath', 'proofSha256'}, 'ME_IMAGE_CLOSED_ADMISSION_REQUIRED')
    require(all(admission.get(k) is True for k in ['soleHelmEffectOwner', 'noParallelBootstrapOrManualWriter', 'noAutomaticRetry']) and all(admission.get(k) is False for k in ['providerEffectsAuthorized', 'phoneEffectsAuthorized', 'sendAuthorized']), 'ME_IMAGE_OWNER_OR_SEND_SCOPE_REFUSED')
    update = admission.get('imageUpdate')
    require(type(update) is dict and set(update) == set('baselineRevision service fromDigest toDigest imageSourceRevision meJUnit meSuiteInventory runtimeGuard sourceManifest'.split()), 'ME_IMAGE_CLOSED_UPDATE_REQUIRED')
    require(type(update.get('baselineRevision')) is int and update['baselineRevision'] == 181 and update.get('service') == 'mobile-experience-service' and update.get('fromDigest') == ME_IMAGE_FROM and update.get('imageSourceRevision') == ME_IMAGE_SOURCE and isinstance(update.get('toDigest'), str) and re.fullmatch(r'sha256:[a-f0-9]{64}', update['toDigest']) and update['toDigest'] != update['fromDigest'], 'ME_IMAGE_EXACT_OWNED_UPDATE_REQUIRED')
    repository = 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2'
    require(provider.get('id') == qualification['buildId'] and provider.get('projectId') == 'veyviz-staging' and provider.get('status') == 'SUCCESS' and provider.get('source', {}).get('connectedRepository') == {'repository': repository, 'revision': ME_IMAGE_SOURCE} and provider.get('substitutions', {}).get('_SOURCE_REVISION') == ME_IMAGE_SOURCE, 'ME_IMAGE_ACTUAL_PROVIDER_SOURCE_REQUIRED')
    steps = provider.get('steps', [])
    require(type(steps) is list and [s.get('id') for s in steps] == ME_IMAGE_STEPS and all(s.get('status') == 'SUCCESS' and s.get('allowFailure', False) is False and not s.get('allowExitCodes') for s in steps), 'ME_IMAGE_ALL_QUALIFICATION_STEPS_REQUIRED')
    images = provider.get('results', {}).get('images', [])
    require(type(images) is list and len(images) == 1 and images[0].get('digest') == update['toDigest'] and re.fullmatch(r'asia-south1-docker\.pkg\.dev/veyviz-staging/veyviz/mobile-experience-service:[A-Za-z0-9._-]+', images[0].get('name', '')), 'ME_IMAGE_SOLE_QUALIFIED_RESULT_REQUIRED')
    junit = fresh_json(fresh_bytes(update['meJUnit']))
    inventory = fresh_json(fresh_bytes(update['meSuiteInventory']))
    expected = sorted('/workspace/services/mobile-experience/src/' + name for name in ME_IMAGE_SUITES)
    require(type(inventory) is list and sorted(inventory) == expected and junit.get('success') is True and type(junit.get('numTotalTests')) is int and junit['numTotalTests'] >= 319 and junit.get('numPassedTests') == junit['numTotalTests'] and junit.get('numTotalTestSuites') == junit.get('numPassedTestSuites') == 16 and all(type(junit.get(k)) is int and junit[k] == 0 for k in ['numFailedTests', 'numFailedTestSuites', 'numPendingTests', 'numPendingTestSuites', 'numTodoTests']), 'ME_IMAGE_FULL_PASSING_SUITE_INVENTORY_REQUIRED')
    suites = junit.get('testResults', [])
    require(type(suites) is list and sorted(s.get('name', '') for s in suites) == expected and all(s.get('status') == 'passed' and type(s.get('assertionResults')) is list and len(s['assertionResults']) > 0 for s in suites), 'ME_IMAGE_ALL_SUITE_RESULTS_REQUIRED')
    assertions = [test for suite in suites for test in suite['assertionResults']]
    require(len(assertions) == junit['numTotalTests'] and all(test.get('status') == 'passed' and isinstance(test.get('fullName'), str) and test['fullName'].strip() for test in assertions), 'ME_IMAGE_EVERY_ASSERTION_REQUIRED')
    guard = fresh_bytes(update['runtimeGuard'])
    manifest = fresh_json(fresh_bytes(update['sourceManifest']))
    require(set(manifest) == set('kind liveSource liveSourceArchiveSha256 imageUpdate runtimeGuard controlFiles requestStepSha256 mandatoryImageOnlyFullRenderGuard providerEffectsAuthorized sendAuthorized'.split()) and manifest.get('kind') == 'qualified-me-image-only-live-source-v1' and manifest.get('liveSource') == admission['source'] and manifest.get('liveSourceArchiveSha256') == admission['sourceArchiveSha256'] and manifest.get('imageUpdate') == {k: update[k] for k in ['baselineRevision', 'service', 'fromDigest', 'toDigest', 'imageSourceRevision']} and manifest.get('mandatoryImageOnlyFullRenderGuard') is True and manifest.get('providerEffectsAuthorized') is False and manifest.get('sendAuthorized') is False, 'ME_IMAGE_LIVE_SOURCE_AND_RENDER_GUARD_REQUIRED')
    members = manifest.get('controlFiles', [])
    require(type(members) is list and len(members) > 0 and all(type(m) is dict and set(m) == {'path', 'sha256', 'bytes'} and isinstance(m.get('path'), str) and m['path'] and not m['path'].startswith(('/', '\\')) and ':' not in m['path'] and '\\' not in m['path'] and '..' not in m['path'].split('/') and is_hash(m.get('sha256')) and type(m.get('bytes')) is int and m['bytes'] >= 0 for m in members) and len({m['path'] for m in members}) == len(members), 'ME_IMAGE_CONTROL_MEMBERS_REQUIRED')
    require(all(sum(m['sha256'] == sha for m in members) == 1 for sha in [qualification['proofSha256'], update['meJUnit']['sha256'], update['meSuiteInventory']['sha256']]), 'ME_IMAGE_QUALIFICATION_SOURCE_MEMBERS_REQUIRED')
    runtime = manifest.get('runtimeGuard', {})
    require(type(runtime) is dict and set(runtime) == {'path', 'sha256'} and runtime.get('sha256') == update['runtimeGuard']['sha256'] and {'path': runtime.get('path'), 'sha256': runtime.get('sha256'), 'bytes': len(guard)} in members and type(manifest.get('requestStepSha256')) is list and len(manifest['requestStepSha256']) > 0 and all(is_hash(h) for h in manifest['requestStepSha256']), 'ME_IMAGE_GUARD_SOURCE_MEMBER_REQUIRED')


def validate_reports_image_only(admission, qualification, provider):
    common = set('kind effectType qualificationMethod project region canonicalEntryPoint cloudRequest executorSourceRevision expectedOperatorAccount rootReviewed runtimeEffectsAuthorized wrapperSha256 dispatcherSha256 controlSha256 issuedAt startNotAfter completeNotAfter qualification source sourceArchiveSha256 buildServiceAccount soleHelmEffectOwner noParallelBootstrapOrManualWriter noAutomaticRetry providerEffectsAuthorized phoneEffectsAuthorized sendAuthorized imageUpdate'.split())
    require(set(admission) == common and admission.get('qualificationMethod') is None and set(qualification) == {'buildId', 'proofPath', 'proofSha256'}, 'REPORTS_IMAGE_CLOSED_ADMISSION_REQUIRED')
    require(all(admission.get(k) is True for k in ['soleHelmEffectOwner', 'noParallelBootstrapOrManualWriter', 'noAutomaticRetry']) and all(admission.get(k) is False for k in ['providerEffectsAuthorized', 'phoneEffectsAuthorized', 'sendAuthorized']), 'REPORTS_IMAGE_EFFECT_SCOPE_REFUSED')
    update = admission.get('imageUpdate')
    require(type(update) is dict and set(update) == set('baselineRevision service fromDigest toDigest imageSourceRevision checksNative runtimeInput runtimeGuard sourceManifest'.split()), 'REPORTS_IMAGE_CLOSED_UPDATE_REQUIRED')
    require(type(update.get('baselineRevision')) is int and update['baselineRevision'] > 0 and update.get('service') == 'reports-service' and is_hash(update.get('imageSourceRevision'), 40) and all(isinstance(update.get(k), str) and re.fullmatch(r'sha256:[a-f0-9]{64}', update[k]) for k in ['fromDigest', 'toDigest']) and update['toDigest'] != update['fromDigest'], 'REPORTS_IMAGE_EXACT_UPDATE_REQUIRED')
    repository = 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2'
    checks = fresh_json(fresh_bytes(update['checksNative']))
    for native in [provider, checks]:
        require(native.get('projectId') == 'veyviz-staging' and native.get('status') == 'SUCCESS' and native.get('source', {}).get('connectedRepository') == {'repository': repository, 'revision': update['imageSourceRevision']} and native.get('substitutions', {}).get('_SOURCE_REVISION') == update['imageSourceRevision'], 'REPORTS_IMAGE_ACTUAL_SOURCE_REQUIRED')
        steps = native.get('steps', [])
        require(type(steps) is list and len(steps) > 0 and all(s.get('status') == 'SUCCESS' and s.get('allowFailure', False) is False and not s.get('allowExitCodes') for s in steps), 'REPORTS_IMAGE_FAILED_STEPS_REFUSED')
    require(provider.get('id') == qualification['buildId'] and [s.get('id') for s in provider['steps']] == ['verify-release-provenance', 'reports-buildx', 'reports-service'], 'REPORTS_IMAGE_NATIVE_BUILD_REQUIRED')
    require(re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', checks.get('id', '')) and [s.get('id') for s in checks['steps']] == ['reports-printer-concurrency-regression', 'retain-reports-printer-owner-checks', 'enforce-reports-printer-owner-checks'], 'REPORTS_IMAGE_REGRESSION_PROOF_REQUIRED')
    images = provider.get('results', {}).get('images', [])
    require(len(images) == 1 and images[0].get('digest') == update['toDigest'] and re.fullmatch(r'asia-south1-docker\.pkg\.dev/veyviz-staging/veyviz/reports-service:[A-Za-z0-9._-]+', images[0].get('name', '')), 'REPORTS_IMAGE_SOLE_RESULT_REQUIRED')
    runtime_input = fresh_json(fresh_bytes(update['runtimeInput']))
    require(all(runtime_input.get(k) == update[k] for k in ['baselineRevision', 'service', 'fromDigest', 'toDigest', 'imageSourceRevision']) and runtime_input.get('qualifiedBuildId') == qualification['buildId'] and runtime_input.get('qualifiedBuildSha256') == qualification['proofSha256'] and runtime_input.get('expiresAt') == admission['completeNotAfter'] and runtime_input.get('lease', {}).get('issuedAt') == admission['issuedAt'] and runtime_input['lease'].get('expiresAt') == admission['completeNotAfter'] and runtime_input['lease'].get('owner') == 'Root' and runtime_input['lease'].get('exclusive') is True and runtime_input.get('providerEffectsAuthorized') is False and runtime_input.get('sendAuthorized') is False, 'REPORTS_IMAGE_RUNTIME_ADMISSION_CHANGED')
    guard = fresh_bytes(update['runtimeGuard'])
    manifest = fresh_json(fresh_bytes(update['sourceManifest']))
    require(set(manifest) == set('kind liveSource liveSourceArchiveSha256 imageUpdate runtimeGuard controlFiles requestStepSha256 mandatoryImageOnlyFullRenderGuard providerEffectsAuthorized sendAuthorized'.split()) and manifest.get('kind') == 'qualified-reports-image-only-live-source-v1' and manifest.get('liveSource') == admission['source'] and manifest.get('liveSourceArchiveSha256') == admission['sourceArchiveSha256'] and manifest.get('imageUpdate') == {k: update[k] for k in ['baselineRevision', 'service', 'fromDigest', 'toDigest', 'imageSourceRevision']} and manifest.get('mandatoryImageOnlyFullRenderGuard') is True and manifest.get('providerEffectsAuthorized') is False and manifest.get('sendAuthorized') is False, 'REPORTS_IMAGE_SOURCE_MANIFEST_REQUIRED')
    members = manifest.get('controlFiles', [])
    require(type(members) is list and len(members) > 0 and all(type(m) is dict and set(m) == {'path', 'sha256', 'bytes'} and isinstance(m.get('path'), str) and m['path'] and not m['path'].startswith(('/', '\\')) and ':' not in m['path'] and '\\' not in m['path'] and '..' not in m['path'].split('/') and is_hash(m.get('sha256')) and type(m.get('bytes')) is int and m['bytes'] >= 0 for m in members) and len({m['path'] for m in members}) == len(members), 'REPORTS_IMAGE_CONTROL_MEMBERS_REQUIRED')
    require(all(sum(m['sha256'] == h for m in members) == 1 for h in [qualification['proofSha256'], update['checksNative']['sha256'], update['runtimeInput']['sha256']]), 'REPORTS_IMAGE_QUALIFICATION_MEMBERS_REQUIRED')
    runtime = manifest.get('runtimeGuard', {})
    require(type(runtime) is dict and set(runtime) == {'path', 'sha256'} and runtime.get('sha256') == update['runtimeGuard']['sha256'] and {'path': runtime.get('path'), 'sha256': runtime.get('sha256'), 'bytes': len(guard)} in members and type(manifest.get('requestStepSha256')) is list and len(manifest['requestStepSha256']) > 0 and all(is_hash(h) for h in manifest['requestStepSha256']), 'REPORTS_IMAGE_GUARD_MEMBER_REQUIRED')


REPORT_OWNER_SUMMARY_KIND = 'qualified-reports-owner-summary-image-only-cloud-submission-v1'
REPORT_OWNER_SUMMARY_EFFECT = 'reports-owner-summary-image-only'
REPORT_OWNER_SUMMARY_SERVICES = ['web', 'reports-service', 'lpr-service', 'watchlist-service', 'recordings-service']
REPORT_OWNER_SUMMARY_SLOTS = [
    {'part': 'manifest', 'kind': 'Deployment', 'name': service, 'container': container, 'service': service}
    for service in REPORT_OWNER_SUMMARY_SERVICES
    for container in (['reports-service', 'reports-printer'] if service == 'reports-service' else [service])
]
REPORT_OWNER_SUMMARY_BUILD_STEPS = {
    'web': ['verify-release-provenance', 'buildx', 'web'],
    'reports-service': ['verify-release-provenance', 'reports-buildx', 'reports-service'],
    'lpr-service': ['verify-release-provenance', 'build-lpr-service'],
    'watchlist-service': ['verify-release-provenance', 'buildx-init', 'build-watchlist-service'],
    'recordings-service': ['verify-release-provenance', 'buildx-init', 'recordings-service'],
}
HELD_FIVE_KIND = 'qualified-held-five-image-only-cloud-submission-v1'
ARCHIVE_OWNER_SERVICES = ['reports-service', 'lpr-service', 'watchlist-service', 'recordings-service', 'runtime-config-controller']
ARCHIVE_OWNER_SLOTS = [
    {'part': 'manifest', 'kind': 'Deployment', 'name': service, 'container': container, 'service': service}
    for service in ARCHIVE_OWNER_SERVICES
    for container in (['reports-service', 'reports-printer'] if service == 'reports-service' else [service])
]
ARCHIVE_OWNER_BUILD_STEPS = {service: ['verify-release-provenance', 'buildx', service] if service == 'runtime-config-controller' else REPORT_OWNER_SUMMARY_BUILD_STEPS[service].copy() for service in ARCHIVE_OWNER_SERVICES}
ARCHIVE_OWNER_SOURCES = {service: '734120b63855c64ca9f38bb5a540b16f8b05c6d5' if service == 'runtime-config-controller' else '17384123f8ce7bc9f9ab9cfd6d91b0c00e0fdc84' if service == 'lpr-service' else '43f796efe00d0aea79429b87e0634aff22d759c7' for service in ARCHIVE_OWNER_SERVICES}
ARCHIVE_OWNER_CHECK_STEP_SHA256 = {
    'reports-service': '809995554a1b819e4e0e50c1d4602544a7476ca4f61be23f60b36535abd5948f',
    'lpr-service': '28ccf0bced7f044ee43021acde932b296de475ade75b3db5e2e3df7fc88cbe54',
    'watchlist-service': '809995554a1b819e4e0e50c1d4602544a7476ca4f61be23f60b36535abd5948f',
    'recordings-service': '809995554a1b819e4e0e50c1d4602544a7476ca4f61be23f60b36535abd5948f',
    'runtime-config-controller': '4e9e60292b55b9a0adf0530cd35f52bb5d2d24cc59c4b4816f8cb33b882dfe54',
}
HELD_FIVE_EFFECT = 'held-five-image-only'
HELD_FIVE_SERVICES = ['web', 'reports-service', 'api-gateway', 'watchlist-service', 'recordings-service', 'topology-service']
HELD_FIVE_SLOTS = [s.copy() for s in REPORT_OWNER_SUMMARY_SLOTS if s['service'] in HELD_FIVE_SERVICES] + [s.copy() for s in SETUP_BUNDLE_SLOTS if s['service'] in ['api-gateway', 'topology-service']]
HELD_FIVE_BUILD_STEPS = {service: ['verify-release-provenance', 'buildx', service] if service in ['api-gateway', 'topology-service'] else REPORT_OWNER_SUMMARY_BUILD_STEPS[service].copy() for service in HELD_FIVE_SERVICES}
# Root-reviewed exact Cloud request recipes; native success and source joins remain mandatory.
HELD_FIVE_CHECK_STEP_SHA256 = {
    'web': '16a5e2467773ed967c20a0f6d6816e89b836500449b4858f080ab40df20fb985',
    'reports-service': '1142e2c5c2da5a81faa6008fa505929b574315b799d8fed4dea76aa3c676ab88',
    'api-gateway': 'fc8a9ad88cbecaa34cc61fdb0af14033a359b8548e78b799bb8ecc8538d349f2',
    'watchlist-service': '316dc93cb28428342e61f2e49df027f749d24eaad854ff9ac3c2e4e806f4564e',
    'recordings-service': '768121aa72c25af29a97c31e7059e0cc039cb13166430a0ca2a3c0b8913b7d9b',
    'topology-service': '87d3a1a17b837332d69154f3d5e8453bae2ad5c5adec75958a8c94a5dc4f18e7',
}

# Root-reviewed source-specific request/native recipe joins; terminal success is checked separately.
REPORT_OWNER_SUMMARY_CHECK_STEP_SHA256 = {
    "web": "f1f52c40a47eb74b86ede166a57bc4e024a9fb1bd219b707125c6c8279039504",
    "reports-service": "7adb941ba3ae24c29d8ea7670828d8a077f04ec2d9d2be34d0dd218f224d7280",
    "lpr-service": "f5edacc070a4005ed8bd019a16d5acb88eebe9b3af400847d9f39baf26ebc09b",
    "watchlist-service": "dcf24e9f438a4fa265175c2773d7eb81a5c301bb8f63c0cd0fa3669ac3aa0541",
    "recordings-service": "dfe3c6797d402dd67493d5d2798919ba70066c52635ad2f83b9aa19c0f928af9"
}


def report_owner_summary_check_steps_sha256(steps, source_revision, build_id=None):
    """Hash exact Cloud input steps after standard substitution; strip only native output fields."""
    require(type(steps) is list and steps and is_hash(source_revision, 40), 'REPORT_OWNER_SUMMARY_RECIPE_INPUT_REQUIRED')
    output_fields = {'status', 'timing', 'pullTiming', 'exitCode'}
    input_fields = {'name', 'id', 'entrypoint', 'args', 'env', 'dir', 'waitFor', 'volumes', 'timeout', 'allowFailure', 'allowExitCodes', 'script', 'secretEnv', 'automapSubstitutions'}
    def standard(value):
        if isinstance(value, str):
            if build_id is not None:
                return value.replace(build_id, '__BUILD_ID__')
            escaped = value.replace('$$', '\x00')
            replacements = {'PROJECT_ID': 'veyviz-staging', 'BUILD_ID': '__BUILD_ID__', '_SOURCE_REVISION': source_revision}
            escaped = re.sub(r'\$(?:\{(PROJECT_ID|BUILD_ID|_SOURCE_REVISION)\}|(PROJECT_ID|BUILD_ID|_SOURCE_REVISION)\b)', lambda m: replacements[m.group(1) or m.group(2)], escaped)
            return escaped.replace('\x00', '$')
        if type(value) is list:
            return [standard(v) for v in value]
        if type(value) is dict:
            return {k: standard(v) for k, v in value.items()}
        return value
    normalized = []
    for step in steps:
        require(type(step) is dict and set(step) <= input_fields | (output_fields if build_id is not None else set()), 'REPORT_OWNER_SUMMARY_RECIPE_STEP_FIELDS_REFUSED')
        row = {k: v for k, v in step.items() if k not in output_fields}
        row.setdefault('allowFailure', False)
        normalized.append(standard(row))
    return digest(json.dumps(normalized, sort_keys=True, separators=(',', ':')).encode())


def validate_report_owner_summary_check_options(build, source_revision, native=False):
    options = build.get('options')
    allowed = {'logging', 'pool', 'workerRelease', 'requestedVerifyOption'} if native else {'logging'}
    require(type(options) is dict and set(options) <= allowed and options.get('logging') == 'CLOUD_LOGGING_ONLY', 'REPORT_OWNER_SUMMARY_BUILD_OPTIONS_CHANGED')
    require(options.get('pool', {}) == {} and options.get('requestedVerifyOption', 'NOT_VERIFIED') in ['NOT_VERIFIED', 'VERIFIED'] and ('workerRelease' not in options or isinstance(options['workerRelease'], str)), 'REPORT_OWNER_SUMMARY_NATIVE_OPTION_METADATA_CHANGED')
    require(build.get('substitutions') == {'_SOURCE_REVISION': source_revision}, 'REPORT_OWNER_SUMMARY_CUSTOM_SUBSTITUTIONS_REFUSED')
    require(not build.get('secrets') and not build.get('availableSecrets'), 'REPORT_OWNER_SUMMARY_BUILD_SECRETS_REFUSED')


def report_owner_summary_check_request_sha256(request, source_revision):
    """Validate the reviewed request envelope before deriving its source-specific recipe pin."""
    validate_report_owner_summary_check_options(request, source_revision)
    repository = 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2'
    require(request.get('source', {}).get('connectedRepository') == {'repository': repository, 'revision': source_revision}, 'REPORT_OWNER_SUMMARY_REQUEST_SOURCE_CHANGED')
    return report_owner_summary_check_steps_sha256(request.get('steps'), source_revision)


def validate_report_owner_summary_checks(native, service, source_revision, held_five=False, archive_owner=False):
    require(type(archive_owner) is bool and not (archive_owner and held_five), 'ARCHIVE_OWNER_MODE_REFUSED')
    if archive_owner:
        require(source_revision == ARCHIVE_OWNER_SOURCES.get(service), 'ARCHIVE_OWNER_FIXED_SOURCE_REQUIRED')
    services = HELD_FIVE_SERVICES if held_five else ARCHIVE_OWNER_SERVICES if archive_owner else REPORT_OWNER_SUMMARY_SERVICES
    pins = HELD_FIVE_CHECK_STEP_SHA256 if held_five else ARCHIVE_OWNER_CHECK_STEP_SHA256 if archive_owner else REPORT_OWNER_SUMMARY_CHECK_STEP_SHA256
    require(service in services and is_hash(pins.get(service)), 'REPORT_OWNER_SUMMARY_RECIPE_NOT_PINNED')
    require(not any(k in native for k in ['synthetic', 'syntheticMerged', 'merged', 'mergedFrom', 'mergedFromBuilds', 'reconstructed', 'reconstructedReceipt']), 'REPORT_OWNER_SUMMARY_SYNTHETIC_CHECK_REFUSED')
    require(re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', native.get('id', '')) and native.get('projectId') == 'veyviz-staging' and native.get('status') == 'SUCCESS', 'REPORT_OWNER_SUMMARY_NATIVE_CHECK_SUCCESS_REQUIRED')
    repository = 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2'
    require(native.get('source', {}).get('connectedRepository', {}).get('repository') == repository and native['source']['connectedRepository'].get('revision') == source_revision and native.get('substitutions', {}).get('_SOURCE_REVISION') == source_revision, 'REPORT_OWNER_SUMMARY_IMAGE_CHECK_SOURCE_JOIN_REQUIRED')
    validate_report_owner_summary_check_options(native, source_revision, native=True)
    steps = native.get('steps')
    require(type(steps) is list and steps and all(step.get('status') == 'SUCCESS' and not step.get('allowExitCodes') and ('exitCode' not in step or step['exitCode'] == 0) for step in steps), 'REPORT_OWNER_SUMMARY_CHECK_STEP_FAILED')
    require(report_owner_summary_check_steps_sha256(steps, source_revision, native['id']) == pins[service], 'REPORT_OWNER_SUMMARY_EXACT_CHECK_RECIPE_CHANGED')


def validate_held_five_network_policy(policy):
    require(type(policy) is dict and set(policy) == {'kind', 'policyName', 'beforeSha256', 'afterSha256', 'templates'}, 'HELD_FIVE_NETWORK_POLICY_FIELDS_REQUIRED')
    require(policy['kind'] == 'held-five-recordings-topology-ingress-v1' and policy['policyName'] == 'recordings-ingress-boundary', 'HELD_FIVE_NETWORK_POLICY_SCOPE_REQUIRED')
    require(all(is_hash(policy[k]) for k in ['beforeSha256', 'afterSha256']) and policy['beforeSha256'] != policy['afterSha256'], 'HELD_FIVE_NETWORK_POLICY_HASH_REQUIRED')
    templates = policy['templates']
    require(type(templates) is list and len(templates) == 2 and all(type(t) is dict and set(t) == {'name', 'beforeSha256', 'afterSha256'} and all(is_hash(t[k]) for k in ['beforeSha256', 'afterSha256']) and t['beforeSha256'] != t['afterSha256'] for t in templates), 'HELD_FIVE_TEMPLATE_HASHES_REQUIRED')
    require(sorted(t['name'] for t in templates) == ['templates/runtime-bundle-cost-cell.yaml', 'templates/runtime-bundle.yaml'], 'HELD_FIVE_TEMPLATE_NAMES_REQUIRED')


def validate_topology_recordings_repair(repair):
    require(type(repair) is dict and set(repair) == set('kind configMapName tlsEnabled dataBeforeSha256 dataAfterSha256 checksumAfter templates'.split()), 'TOPOLOGY_RECORDINGS_REPAIR_FIELDS_REFUSED')
    require(repair['kind'] == 'topology-recordings-dependency-repair-v1' and repair['configMapName'] == 'topology-service-config' and repair['tlsEnabled'] in ['true', 'false'], 'TOPOLOGY_RECORDINGS_REPAIR_SCOPE_REFUSED')
    require(all(is_hash(repair[k]) for k in ['dataBeforeSha256', 'dataAfterSha256']) and repair['dataBeforeSha256'] != repair['dataAfterSha256'], 'TOPOLOGY_RECORDINGS_DATA_HASH_REQUIRED')
    values = {'RECORDINGS_SERVICE_HOST': 'recordings-service', 'RECORDINGS_SERVICE_PORT': '7001', 'RECORDINGS_SERVICE_TLS_ENABLED': repair['tlsEnabled']}
    require(repair['checksumAfter'] == 'sha256:' + digest(json.dumps(values, sort_keys=True, separators=(',', ':')).encode()), 'TOPOLOGY_RECORDINGS_DERIVED_CHECKSUM_REQUIRED')
    templates = repair['templates']
    require(type(templates) is list and len(templates) == 2 and all(type(t) is dict and set(t) == {'name', 'beforeSha256', 'afterSha256'} and is_hash(t['beforeSha256']) and is_hash(t['afterSha256']) and t['beforeSha256'] != t['afterSha256'] for t in templates), 'TOPOLOGY_RECORDINGS_TEMPLATE_HASH_REQUIRED')
    require(sorted(t['name'] for t in templates) == ['templates/runtime-bundle-cost-cell.yaml', 'templates/runtime-bundle.yaml'], 'TOPOLOGY_RECORDINGS_TEMPLATE_NAMES_REQUIRED')


def validate_topology_recordings_checks(native, source_revision):
    require(is_hash(source_revision, 40), 'TOPOLOGY_RECORDINGS_FROZEN_SOURCE_AND_RECIPE_REQUIRED')
    recipe = {TOPOLOGY_RECORDINGS_IMAGE_SOURCE: TOPOLOGY_RECORDINGS_CHECK_STEP_SHA256,
              TOPOLOGY_ARCHIVE_RETRY_SOURCE: TOPOLOGY_ARCHIVE_RETRY_CHECK_STEP_SHA256}.get(source_revision)
    require(is_hash(source_revision, 40) and is_hash(recipe), 'TOPOLOGY_RECORDINGS_FROZEN_SOURCE_AND_RECIPE_REQUIRED')
    require(native.get('projectId') == 'veyviz-staging' and native.get('status') == 'SUCCESS' and re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', native.get('id', '')), 'TOPOLOGY_RECORDINGS_NATIVE_SUCCESS_REQUIRED')
    repository = 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2'
    require(native.get('source', {}).get('connectedRepository') == {'repository': repository, 'revision': source_revision} and not any(key in native for key in ['synthetic', 'syntheticMerged', 'merged', 'mergedFrom', 'mergedFromBuilds', 'reconstructed', 'reconstructedReceipt']), 'TOPOLOGY_RECORDINGS_NATIVE_SOURCE_REQUIRED')
    validate_report_owner_summary_check_options(native, source_revision, True)
    steps = native.get('steps')
    require(type(steps) is list and len(steps) == 6 and len({s.get('id') for s in steps}) == len(steps) and all(s.get('status') == 'SUCCESS' and s.get('exitCode', 0) == 0 and not s.get('allowExitCodes') and type(s.get('allowFailure', False)) is bool for s in steps), 'TOPOLOGY_RECORDINGS_ALL_CHECK_STEPS_REQUIRED')
    require(report_owner_summary_check_steps_sha256(steps, source_revision, native['id']) == recipe, 'TOPOLOGY_RECORDINGS_CHECK_RECIPE_CHANGED')


WORKSPACE_KIND = 'qualified-alerts-workspace-cloud-submission-v1'
WORKSPACE_EFFECT = 'alerts-workspace-ordered-images'
WORKSPACE_SOURCE = '016f532e4bba533577ff7d0f818be21696019f58'
WORKSPACE_IMAGE_SOURCES = MappingProxyType({
    'web': WORKSPACE_SOURCE,
    'api-gateway': '374147555dcf1d8a284eba8ca239a26739ac8ed8',
    'alerts-service': '374147555dcf1d8a284eba8ca239a26739ac8ed8',
    'operations-ledger-service': '374147555dcf1d8a284eba8ca239a26739ac8ed8',
    'tenancy-service': '374147555dcf1d8a284eba8ca239a26739ac8ed8',
})
WORKSPACE_MIGRATIONS_SHA = 'f50aaead522d6f53bcf462ed551bf6b3012f5a6e6d949903e9b4abeaf769a7f1'
# Native Cloud serialization omits the final step's empty env array.
WORKSPACE_CHECK_RECIPE_SHA = 'e2772d09c828083a6d15478aecc05a14b081304419347041d2d12e10cee79d69'
WORKSPACE_CHECK_SUBSTITUTIONS = {'_SOURCE_REVISION': WORKSPACE_SOURCE, '_SOURCE_TREE': '36fb934cc7b502ad9397f0c93a6198bb167f641b', '_EVIDENCE_PREFIX': 'gs://veyviz-staging-release-evidence/alerts-workspace-20261025/qualification-v8'}
WORKSPACE_OWNERS = ['web', 'api-gateway', 'alerts-service', 'operations-ledger-service']


def workspace_services(workspace):
    require(type(workspace) is dict and set(workspace) == {'phase', 'featureSourceRevision', 'migrationsSha256', 'ownerProofSha256'}, 'WORKSPACE_FIELDS_REFUSED')
    require(workspace['phase'] in ['owners', 'driver'] and workspace['featureSourceRevision'] == WORKSPACE_SOURCE and workspace['migrationsSha256'] == WORKSPACE_MIGRATIONS_SHA, 'WORKSPACE_SCOPE_UNQUALIFIED')
    require(workspace['ownerProofSha256'] is None if workspace['phase'] == 'owners' else is_hash(workspace['ownerProofSha256']), 'WORKSPACE_OWNER_PROOF_REQUIRED')
    return WORKSPACE_OWNERS if workspace['phase'] == 'owners' else ['tenancy-service']


def workspace_cloud_timeout(workspace):
    workspace_services(workspace)
    return '7200s' if workspace['phase'] == 'owners' else '4800s'


def workspace_slots(workspace):
    services = workspace_services(workspace)
    if workspace['phase'] == 'driver':
        return [{'part': 'manifest', 'kind': 'Deployment', 'name': 'tenancy-service', 'container': 'tenancy-service', 'service': 'tenancy-service'}]
    return [s.copy() for s in SETUP_BUNDLE_SLOTS if s['service'] in ['web', 'api-gateway']] + [{'part': 'manifest', 'kind': 'Deployment', 'name': s, 'container': s, 'service': s} for s in services if s not in ['web', 'api-gateway']]


def workspace_image_source(service):
    require(isinstance(service, str) and service in WORKSPACE_IMAGE_SOURCES, 'WORKSPACE_IMAGE_SERVICE_REFUSED')
    return WORKSPACE_IMAGE_SOURCES[service]


def workspace_docker_input_roots(service):
    workspace_image_source(service)
    roots = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json', '.dockerignore', 'patches', 'libs/contracts', 'libs/shared', 'docker/prune-node-runtime.sh', 'docker/strip-package-managers.sh']
    roots.append('apps/web' if service == 'web' else 'services/' + service.removesuffix('-service'))
    if service == 'api-gateway':
        roots.append('libs/internal-rpc')
    return roots


def workspace_verify_executor_inputs(repo, executor_revision, services, run=command):
    # Reused native images and a later controls executor must share every consumed Docker input.
    proofs = []
    for service in services:
        roots = workspace_docker_input_roots(service)
        image = run(['git', '-C', str(repo), 'ls-tree', '-r', workspace_image_source(service), '--', *roots])
        feature = run(['git', '-C', str(repo), 'ls-tree', '-r', WORKSPACE_SOURCE, '--', *roots])
        executor = run(['git', '-C', str(repo), 'ls-tree', '-r', executor_revision, '--', *roots])
        require(image and image == feature, 'WORKSPACE_IMAGE_FEATURE_INPUTS_CHANGED')
        require(feature == executor, 'WORKSPACE_EXECUTOR_APPLICATION_INPUTS_CHANGED')
        proofs.append({'service': service, 'imageSourceRevision': workspace_image_source(service), 'featureSourceRevision': WORKSPACE_SOURCE, 'executorSourceRevision': executor_revision, 'inputRoots': roots, 'inputTreeSha256': digest(feature)})
    return proofs


def validate_workspace_checks(native, source_revision):
    require(source_revision == WORKSPACE_SOURCE and native.get('projectId') == 'veyviz-staging' and native.get('status') == 'SUCCESS', 'WORKSPACE_QUALIFICATION_REQUIRED')
    require(re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', native.get('id', '')), 'WORKSPACE_NATIVE_ID_REQUIRED')
    require(native.get('source', {}).get('connectedRepository') == {'repository': 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2', 'revision': source_revision} and native.get('substitutions') == WORKSPACE_CHECK_SUBSTITUTIONS, 'WORKSPACE_QUALIFICATION_SOURCE_CHANGED')
    require(not any(k in native for k in ['synthetic', 'syntheticMerged', 'merged', 'mergedFrom', 'mergedFromBuilds', 'reconstructed', 'reconstructedReceipt']), 'WORKSPACE_SYNTHETIC_QUALIFICATION_REFUSED')
    steps = native.get('steps')
    require(type(steps) is list and steps and all(s.get('status') == 'SUCCESS' and not s.get('allowExitCodes') and s.get('exitCode', 0) == 0 for s in steps), 'WORKSPACE_CHECK_STEP_FAILED')
    def standard(v):
        if isinstance(v, str):
            return v.replace(native['id'], '__BUILD_ID__')
        if type(v) is list:
            return [standard(x) for x in v]
        if type(v) is dict:
            return {k: standard(x) for k, x in v.items()}
        return v
    inputs = {'name', 'id', 'entrypoint', 'args', 'env', 'dir', 'waitFor', 'volumes', 'timeout', 'allowFailure', 'allowExitCodes', 'script', 'secretEnv', 'automapSubstitutions'}
    require(all(set(s) <= inputs | {'status', 'timing', 'pullTiming', 'exitCode'} for s in steps), 'WORKSPACE_CHECK_FIELDS_REFUSED')
    normalized = [standard({'allowFailure': False, **{k: v for k, v in s.items() if k in inputs}}) for s in steps]
    require(digest(json.dumps(normalized, sort_keys=True, separators=(',', ':')).encode()) == WORKSPACE_CHECK_RECIPE_SHA, 'WORKSPACE_EXACT_QUALIFICATION_RECIPE_CHANGED')


def scoped_runtime_guard(profile):
    matches = [row for row in SCOPED_RUNTIME_PROFILES.values() if row[2] == profile]
    require(len(matches) == 1, 'SCOPED_GUARD_PROFILE_REFUSED')
    return ('''import hashlib,json,os,pathlib,re,subprocess,sys,traceback
root=pathlib.Path('/workspace');out=pathlib.Path('/run/veyviz-private/capture-scoped-runtime-control');out.mkdir(mode=0o700,parents=True,exist_ok=True)
receipt={'kind':'scoped-runtime-control-outcome-v1','complete':False,'runtimeStarted':False,'providerRequests':0,'sendRequests':0,'productAcceptance':False};stage='CLOUD_ONLY';code=2
def run(args,name):
 with (out/(name+'.stdout.private.txt')).open('wb') as stdout,(out/(name+'.stderr.private.txt')).open('wb') as stderr:
  result=subprocess.run(args,stdout=stdout,stderr=stderr,check=False)
 if result.returncode:raise RuntimeError(name+'_FAILED')
try:
 assert os.environ.get('PROJECT_ID')=='veyviz-staging' and re.fullmatch('[a-f0-9-]{36}',os.environ.get('BUILD_ID',''))
 stage='SOURCE_MEMBERS';raw=(root/'capsule-manifest.json').read_bytes();assert hashlib.sha256(raw).hexdigest()==os.environ['EXPECTED_CAPSULE_MANIFEST_SHA256']
 manifest=json.loads(raw);assert manifest['kind']=='qualified-scoped-runtime-capsule-members-v1'
 for row in manifest['files']:
  p=root/row['path'];assert p.is_file() and not p.is_symlink();b=p.read_bytes();assert len(b)==row['bytes'] and hashlib.sha256(b).hexdigest()==row['sha256']
 assert (root/'source-members-verified').read_text()==os.environ['EXPECTED_CAPSULE_MANIFEST_SHA256']
 stage='TOOLCHAIN';assert (root/'toolchain-ready').read_text().strip()=='complete'
 for p in ['/tools/bin/node','/tools/bin/helm','/tools/bin/kubectl','/tools/bin/gke-gcloud-auth-plugin','/tools/cloud-sdk/bin/gcloud']:assert pathlib.Path(p).is_file()
 stage='FULL_CANONICAL_HELPER_TESTS';run(['python3',str(root/'tools/deploy/mobile-csa-bridge-control.test.py')],'helper-tests')
 os.environ['@PROFILE_FLAG@']='1'
 stage='FINITE_SCOPED_EFFECT';receipt['runtimeStarted']=True;run(['/tools/bin/node',str(root/'reports-image-update-runtime/reports-image-update.cjs')],'runtime')
 receipt['complete']=True;code=0;stage='SCOPED_RUNTIME_POSTPROOF_COMPLETE'
except Exception:
 (out/'failure.private.txt').write_text(traceback.format_exc())
finally:
 receipt.update(stage=stage,exitCode=code);(out/'outcome.json').write_text(json.dumps(receipt)+'\\n')
 try:
  build=os.environ.get('BUILD_ID','');assert re.fullmatch('[a-f0-9-]{36}',build)
  key=root/'retention-public.pem';request=root/'scoped-control-seal-request.json';sealed=root/'scoped-control-originals.sealed.json'
  request.write_text(json.dumps({'roots':[str(out)],'publicKey':{'path':str(key),'sha256':hashlib.sha256(key.read_bytes()).hexdigest()},'buildId':build,'attempt':'stg133-20261010-'+build}))
  run(['/tools/bin/node',str(root/'tools/deploy/cloud-runtime/seal-runtime-originals.mjs'),str(request),str(sealed)],'seal')
  run(['gcloud','storage','cp',str(sealed),'gs://veyviz-staging-release-evidence/release-evidence/scoped-runtime-control/@PROFILE@/'+build+'/originals.sealed.json','--project=veyviz-staging','--quiet'],'retention')
 except Exception:
  code=2;receipt.update(complete=False,exitCode=2,retentionFailed=True);(out/'retention-failure.private.txt').write_text(traceback.format_exc());(out/'outcome.json').write_text(json.dumps(receipt)+'\\n')
 print(json.dumps(receipt));sys.exit(code)
'''.replace('@PROFILE_FLAG@', matches[0][3]).replace('@PROFILE@', profile)).encode()


def analytics_only_provenance(image):
    restore = image['imageSourceRevision'] == ANALYTICS_ROLLBACK_SOURCE
    expected = (ANALYTICS_ROLLBACK_SOURCE, ANALYTICS_ROLLBACK_BUILD_ID, ANALYTICS_ONLY_DIGEST, ANALYTICS_ROLLBACK_DIGEST) if restore else (ANALYTICS_ONLY_SOURCE, ANALYTICS_ONLY_BUILD_ID, ANALYTICS_ROLLBACK_DIGEST, ANALYTICS_ONLY_DIGEST)
    require(tuple(image[k] for k in ['imageSourceRevision', 'qualifiedBuildId', 'fromDigest', 'toDigest']) == expected, 'ANALYTICS_ONLY_CLOSED_IMAGE_TARGET_REQUIRED')
    return ANALYTICS_ROLLBACK_PROVENANCE_SHA256 if restore else ANALYTICS_ONLY_PROVENANCE_SHA256


def validate_scoped_native(native, build_id, step_ids, source_revision, images=None, analytics_only=False, ai_intake=False):
    require(type(native) is dict and re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', build_id or '') and native.get('id') == build_id and native.get('projectId') == 'veyviz-staging' and native.get('status') == 'SUCCESS', 'SCOPED_ACTUAL_NATIVE_REQUIRED')
    require(not any(k in native for k in ['synthetic', 'syntheticMerged', 'merged', 'mergedFrom', 'mergedFromBuilds', 'reconstructed', 'reconstructedReceipt', 'evidenceType', 'imageOrigins', 'sourceControlOnly']), 'SCOPED_SYNTHETIC_NATIVE_REFUSED')
    connected = native.get('source', {}).get('connectedRepository', {})
    require(connected.get('repository') == 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2' and connected.get('revision') == source_revision, 'SCOPED_NATIVE_SOURCE_CHANGED')
    require(type(step_ids) is list and step_ids and len(set(step_ids)) == len(step_ids) and all(isinstance(s, str) and s for s in step_ids), 'SCOPED_EXACT_NATIVE_STEPS_REQUIRED')
    steps = native.get('steps', [])
    require([s.get('id') for s in steps] == step_ids and all(s.get('status') == 'SUCCESS' and s.get('allowFailure', False) is False and ('exitCode' not in s or s['exitCode'] == 0) and not s.get('allowExitCodes') for s in steps), 'SCOPED_NATIVE_STEP_FAILED')
    substitutions = native.get('substitutions') or {}
    require('_SOURCE_REVISION' not in substitutions or substitutions['_SOURCE_REVISION'] == source_revision, 'SCOPED_NATIVE_SUBSTITUTION_CHANGED')
    if images is not None:
        if ai_intake:
            require(set(images) == set(AI_INTAKE_SERVICES) and source_revision == AI_INTAKE_SOURCE
                    and build_id == AI_INTAKE_BUILD_ID and step_ids == AI_INTAKE_STEP_IDS, 'AI_INTAKE_EXACT_NATIVE_RECIPE_REQUIRED')
            for service, image in images.items():
                ai_intake_image_provenance(service, image)
            first, args = steps[0], steps[0].get('args', [])
            require(first.get('name') == 'gcr.io/cloud-builders/docker@sha256:6c9b879570fe1c63a78af0b575ca5ac52f6c2c7e25f76f91ae1f2d6cb2a872ee'
                    and first.get('entrypoint') == 'bash' and len(args) == 2 and args[0] == '-ceu'
                    and isinstance(args[1], str) and digest(args[1].encode()) == AI_INTAKE_PROVENANCE_SHA256,
                    'AI_INTAKE_EXACT_SOURCE_PROOF_REQUIRED')
        if analytics_only:
            require(set(images) == set(ANALYTICS_ONLY_SERVICES) and source_revision == images['analytics-service']['imageSourceRevision'] and build_id == images['analytics-service']['qualifiedBuildId'] and step_ids == ['verify-release-provenance', 'buildx-init', 'analytics-service'], 'ANALYTICS_ONLY_EXACT_NATIVE_RECIPE_REQUIRED')
            provenance = analytics_only_provenance(images['analytics-service'])
            first = steps[0]
            args = first.get('args', [])
            require(first.get('name') == 'gcr.io/cloud-builders/docker@sha256:6c9b879570fe1c63a78af0b575ca5ac52f6c2c7e25f76f91ae1f2d6cb2a872ee' and first.get('entrypoint') == 'bash' and len(args) == 2 and args[0] == '-ceu' and isinstance(args[1], str) and digest(args[1].encode()) == provenance, 'ANALYTICS_ONLY_EXACT_SOURCE_PROOF_REQUIRED')
        require((analytics_only or ai_intake or substitutions.get('_SOURCE_REVISION') == source_revision) and all(s.get('allowFailure', False) is False for s in steps), 'SCOPED_IMAGE_SOURCE_OR_FAILURE_ALLOWANCE_CHANGED')
        rows = native.get('results', {}).get('images', [])
        expected = {'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + key: image['toDigest'] for key, image in images.items()}
        require(len(rows) == len(expected) and {row.get('name', '').split('@')[0].split(':')[0]: row.get('digest') for row in rows} == expected, 'SCOPED_EXACT_NATIVE_IMAGES_REQUIRED')


def scoped_forensics_hook(raw, retained_value=None):
    names = list(re.finditer(rb'^  name: forensics-migrate\r?$', raw, re.M))
    require(len(names) == 1, 'DASHBOARD_FORENSICS_NAMED_JOB_REQUIRED')
    headers = list(re.finditer(rb'^apiVersion: batch/v1\r?$', raw[:names[0].start()], re.M))
    require(headers, 'DASHBOARD_FORENSICS_JOB_HEADER_REQUIRED')
    start = headers[-1].start()
    prefix = raw[start:names[0].start()]
    require(len(re.findall(rb'^kind: Job\r?$', prefix, re.M)) == 1, 'DASHBOARD_FORENSICS_JOB_KIND_REQUIRED')
    hooks = list(re.finditer(rb'^    helm\.sh/hook: (post-install(?:,post-upgrade)?)\r?$', prefix, re.M))
    require(len(hooks) == 1 and len(re.findall(rb'^    helm\.sh/hook:', prefix, re.M)) == 1, 'DASHBOARD_FORENSICS_EXACT_HOOK_REQUIRED')
    value = hooks[0].group(1)
    if retained_value is None:
        return value
    require(retained_value in [b'post-install', b'post-install,post-upgrade'], 'DASHBOARD_FORENSICS_HOOK_VALUE_REFUSED')
    lower, upper = start + hooks[0].start(1), start + hooks[0].end(1)
    return raw[:lower] + retained_value + raw[upper:]


def validate_scoped_configuration(configuration, repo):
    require(type(configuration) is dict and set(configuration) == {'kind', 'tenantId', 'siteId', 'settings', 'config', 'templates'}, 'DASHBOARD_CONFIGURATION_FIELDS_REFUSED')
    require(configuration['kind'] == 'closed-dashboard-runtime-configuration-v1' and configuration['tenantId'] == 'gated-community' and configuration['siteId'] == 'aluva-ekm', 'DASHBOARD_CONFIGURATION_TARGET_REFUSED')
    require(configuration['settings'] == {'streamEnabled': '1', 'trialScope': 'gated-community:aluva-ekm', 'exactCrossingEnabled': 'true'}, 'DASHBOARD_CONFIGURATION_SETTINGS_REFUSED')
    config = configuration['config']
    require(type(config) is dict and config.get('contractVersion') == 2 and type(config.get('assignments')) is list and len(config['assignments']) == 1, 'DASHBOARD_EXACT_ASSIGNMENT_REQUIRED')
    assignment = config['assignments'][0]
    require(assignment.get('tenantId') == 'gated-community' and assignment.get('canonicalCameraId') == 'kgf-studio-cam-05' and assignment.get('boundaryId') == assignment.get('itemKey') == 'gated-dashboard-demo-door' and isinstance(assignment.get('publisherGeneration'), str) and assignment['publisherGeneration'] and isinstance(assignment.get('sourceStream'), str) and assignment['sourceStream'].startswith('tenant:gated-community:publisher:'), 'DASHBOARD_SOURCE_ASSIGNMENT_REFUSED')
    templates = configuration['templates']
    require(type(templates) is list and sorted(t.get('name', '') for t in templates) == sorted(SCOPED_TEMPLATE_NAMES), 'DASHBOARD_CLOSED_TEMPLATE_SET_REQUIRED')
    for row in templates:
        require(type(row) is dict and set(row) == {'name', 'beforeSha256', 'afterSha256', 'sourceSha256', 'data'} and all(is_hash(row.get(k)) for k in ['beforeSha256', 'afterSha256', 'sourceSha256']), 'DASHBOARD_TEMPLATE_FIELDS_REFUSED')
        try:
            raw = base64.b64decode(row['data'], validate=True)
        except Exception:
            raise RuntimeError('DASHBOARD_TEMPLATE_BASE64_REFUSED')
        require(digest(raw) == row['afterSha256'] and digest((repo / 'deploy/helm/veyviz-hub' / row['name']).read_bytes()) == row['sourceSha256'], 'DASHBOARD_COMMITTED_TEMPLATE_CHANGED')
        if row['name'] == 'templates/mongodb-index-migrations.yaml':
            text = raw.decode()
            require(text.count(SCOPED_INDEX_RETAINED_EXPRESSION) == 1 and SCOPED_INDEX_EXPRESSION not in text and digest(text.replace(SCOPED_INDEX_RETAINED_EXPRESSION, SCOPED_INDEX_EXPRESSION, 1).encode()) == row['beforeSha256'], 'DASHBOARD_ONLY_RETAINED_INDEX_EXPRESSION_ALLOWED')
        elif row['name'] in ['templates/runtime-bundle-cost-cell.yaml', 'templates/runtime-bundle.yaml']:
            scoped_forensics_hook(raw)
            require(digest(scoped_forensics_hook(raw, b'post-install,post-upgrade')) == row['sourceSha256'], 'DASHBOARD_ONLY_RETAINED_FORENSICS_HOOK_ALLOWED')
        else:
            require(row['afterSha256'] == row['sourceSha256'], 'DASHBOARD_ONLY_COMMITTED_CONSUMER_TEMPLATES_ALLOWED')


def validate_scoped_runtime(runtime, profile, repo):
    fields = set('kind baselineRevision images slots controllerUids baseline lease expiresAt providerEffectsAuthorized sendAuthorized qualification retention'.split())
    dashboard = profile == 'dashboard-runtime'
    analytics = profile == 'analytics-only'
    reports_model = profile == 'current-application-five' and reports_model_runtime(runtime)
    ai_intake = profile == 'current-application-five' and ai_intake_runtime(runtime)
    require(profile in ['dashboard-runtime', 'current-application-five', 'analytics-only'], 'SCOPED_PROFILE_REFUSED')
    require(type(runtime) is dict and set(runtime) == fields | ({'configuration'} if dashboard else set() if analytics else {'hookImageRetention'}), 'SCOPED_RUNTIME_FIELDS_REFUSED')
    require(runtime['kind'] == ('dashboard-runtime-configuration-update-v1' if dashboard else 'analytics-only-image-update-v1' if analytics else 'current-application-five-image-update-v1') and type(runtime['baselineRevision']) is int and runtime['baselineRevision'] >= (227 if analytics else 1), 'SCOPED_RUNTIME_KIND_OR_BASELINE_REFUSED')
    require(runtime['providerEffectsAuthorized'] is False and runtime['sendAuthorized'] is False, 'SCOPED_PROVIDER_OR_SEND_REFUSED')
    require(set(runtime['baseline']) == {'valuesSha256', 'manifestSha256', 'hooksSha256', 'chartSha256'} and all(is_hash(h) for h in runtime['baseline'].values()), 'SCOPED_BASELINE_HASHES_REQUIRED')
    lease = runtime['lease']
    require(type(lease) is dict and set(lease) == {'owner', 'leaseId', 'exclusive', 'issuedAt', 'expiresAt'} and lease['owner'] == 'Root' and lease['exclusive'] is True and isinstance(lease['leaseId'], str) and re.fullmatch('[A-Za-z0-9][A-Za-z0-9._:-]{7,199}', lease['leaseId']), 'SCOPED_ROOT_EXCLUSIVE_LEASE_REQUIRED')
    require(lease['expiresAt'] == runtime['expiresAt'], 'SCOPED_LEASE_EXPIRY_CHANGED')
    issued, complete = [datetime.datetime.fromisoformat(lease[k].replace('Z', '+00:00')) for k in ['issuedAt', 'expiresAt']]
    require(all(isinstance(lease[k], str) and lease[k].endswith('Z') for k in ['issuedAt', 'expiresAt']) and datetime.timedelta(0) < complete - issued <= datetime.timedelta(minutes=90), 'SCOPED_FINITE_LEASE_REQUIRED')
    require(complete <= (ANALYTICS_ONLY_COMPLETE_NOT_AFTER if analytics else AI_INTAKE_COMPLETE_NOT_AFTER if ai_intake else REPORT_MODEL_COMPLETE_NOT_AFTER if reports_model else SCOPED_COMPLETE_NOT_AFTER), 'SCOPED_ORIGINAL_ROOT_WINDOW_EXCEEDED')
    uids = runtime['controllerUids']
    require(type(uids) is dict and uids and all(re.fullmatch('(Deployment|StatefulSet|DaemonSet)/[^/]+', k) and isinstance(v, str) and v for k, v in uids.items()), 'SCOPED_COMPLETE_CONTROLLER_IDENTITIES_REQUIRED')
    require(type(runtime['retention']) is dict and set(runtime['retention']) == {'publicKeySha256'} and is_hash(runtime['retention']['publicKeySha256']), 'SCOPED_SEALED_RETENTION_KEY_REQUIRED')
    q = runtime['qualification']
    require(type(q) is dict and set(q) == {'buildId', 'sha256', 'sourceRevision', 'stepIds'} and is_hash(q['sha256']) and is_hash(q['sourceRevision'], 40), 'SCOPED_RUNTIME_QUALIFICATION_REQUIRED')
    if dashboard:
        require(runtime['images'] == {} and runtime['slots'] == [], 'DASHBOARD_CANNOT_REPLACE_IMAGES')
        validate_scoped_configuration(runtime['configuration'], repo)
    else:
        services, expected_slots = (ANALYTICS_ONLY_SERVICES, ANALYTICS_ONLY_SLOTS) if analytics else (AI_INTAKE_SERVICES, AI_INTAKE_SLOTS) if ai_intake else (REPORT_MODEL_SERVICES, REPORT_MODEL_SLOTS) if reports_model else (CURRENT_APPLICATION_FIVE_SERVICES, CURRENT_APPLICATION_FIVE_SLOTS)
        require(set(runtime['images']) == set(services) and sorted(json.dumps(s, sort_keys=True) for s in runtime['slots']) == sorted(json.dumps(s, sort_keys=True) for s in expected_slots), 'ANALYTICS_ONLY_EXACT_IMAGE_AND_SLOT_REQUIRED' if analytics else 'CURRENT_FIVE_EXACT_IMAGES_AND_SEVEN_SLOTS_REQUIRED')
        fields = set('fromDigest toDigest imageSourceRevision qualifiedBuildId qualifiedBuildSha256 qualifiedStepIds qualifiedImageServices'.split())
        for service, image in runtime['images'].items():
            require(type(image) is dict and set(image) == fields and all(re.fullmatch('sha256:[a-f0-9]{64}', image.get(k, '')) for k in ['fromDigest', 'toDigest']) and image['fromDigest'] != image['toDigest'] and is_hash(image['imageSourceRevision'], 40) and is_hash(image['qualifiedBuildSha256']), 'CURRENT_FIVE_IMAGE_BINDING_REFUSED')
            if analytics:
                analytics_only_provenance(image)
                require(image['qualifiedImageServices'] == ANALYTICS_ONLY_SERVICES and image['qualifiedStepIds'] == ['verify-release-provenance', 'buildx-init', 'analytics-service'], 'ANALYTICS_ONLY_SOURCE_AND_NATIVE_RECIPE_REQUIRED')
            elif reports_model:
                reports_model_image_provenance(service, image)
            elif ai_intake:
                ai_intake_image_provenance(service, image)
        if analytics:
            return runtime
        retention = runtime['hookImageRetention']
        require(type(retention) is dict and set(retention) == {'kind', 'template'} and retention['kind'] == 'retain-current-five-hook-images-v1', 'CURRENT_FIVE_HOOK_RETENTION_REQUIRED')
        row = retention['template']
        require(type(row) is dict and set(row) == {'name', 'beforeSha256', 'afterSha256', 'data'} and row['name'] == 'templates/keycloak-prod-bootstrap.yaml' and is_hash(row['beforeSha256']) and is_hash(row['afterSha256']), 'CURRENT_FIVE_HOOK_TEMPLATE_FIELDS_REFUSED')
        raw = base64.b64decode(row['data'], validate=True)
        require(digest(raw) == row['afterSha256'], 'CURRENT_FIVE_HOOK_AFTER_CHANGED')
    return runtime


def validate_scoped_mobile_profile(admission, qualification, checks, repo):
    _, _, profile, _ = SCOPED_RUNTIME_PROFILES[admission['kind']]
    common = set('kind effectType qualificationMethod project region canonicalEntryPoint cloudRequest executorSourceRevision expectedOperatorAccount rootReviewed runtimeEffectsAuthorized wrapperSha256 dispatcherSha256 controlSha256 issuedAt startNotAfter completeNotAfter qualification source sourceArchiveSha256 buildServiceAccount soleHelmEffectOwner noParallelBootstrapOrManualWriter noAutomaticRetry providerEffectsAuthorized phoneEffectsAuthorized sendAuthorized imageUpdate'.split())
    require(set(admission) == common and set(qualification) == {'buildId', 'proofPath', 'proofSha256'} and admission['effectType'] == SCOPED_RUNTIME_PROFILES[admission['kind']][1] and admission['qualificationMethod'] is None, 'SCOPED_CLOSED_ADMISSION_REQUIRED')
    require(admission['buildServiceAccount'] == SCOPED_STAGING_ACCOUNT and all(admission.get(k) is True for k in ['soleHelmEffectOwner', 'noParallelBootstrapOrManualWriter', 'noAutomaticRetry']) and all(admission.get(k) is False for k in ['providerEffectsAuthorized', 'phoneEffectsAuthorized', 'sendAuthorized']), 'SCOPED_EXISTING_IDENTITY_AND_EFFECTS_REQUIRED')
    update = admission['imageUpdate']
    require(type(update) is dict and set(update) == set('profile baselineRevision images checksStepIds runtimeInput runtimeGuard sourceManifest'.split()) | ({'configuration'} if profile == 'dashboard-runtime' else set() if profile == 'analytics-only' else {'hookImageRetention'}) and update['profile'] == profile, 'SCOPED_UPDATE_FIELDS_REFUSED')
    runtime = validate_scoped_runtime(fresh_json(fresh_bytes(update['runtimeInput'])), profile, repo)
    require(runtime['baselineRevision'] == update['baselineRevision'] and runtime['lease']['issuedAt'] == admission['issuedAt'] and runtime['expiresAt'] == admission['completeNotAfter'], 'SCOPED_RUNTIME_LEASE_OR_BASELINE_CHANGED')
    require(runtime['qualification'] == {'buildId': qualification['buildId'], 'sha256': qualification['proofSha256'], 'sourceRevision': admission['executorSourceRevision'], 'stepIds': update['checksStepIds']}, 'SCOPED_QUALIFICATION_JOIN_CHANGED')
    validate_scoped_native(checks, qualification['buildId'], update['checksStepIds'], admission['executorSourceRevision'])
    images = update['images']
    require(type(images) is dict and set(images) == set(runtime['images']), 'SCOPED_IMAGE_INVENTORY_CHANGED')
    if profile in ['current-application-five', 'analytics-only']:
        if profile == 'current-application-five':
            require(update['hookImageRetention'] == runtime['hookImageRetention'], 'CURRENT_FIVE_HOOK_RETENTION_BINDING_CHANGED')
        reports_model = profile == 'current-application-five' and reports_model_runtime(runtime)
        ai_intake = profile == 'current-application-five' and ai_intake_runtime(runtime)
        anchor = AI_INTAKE_SOURCE if ai_intake else None if reports_model else runtime['images']['analytics-service']['imageSourceRevision'] if profile == 'analytics-only' else re.search(r"RELEASE_APPLICATION_SOURCE = '([a-f0-9]{40})'", (repo / 'tools/deploy/release-source-inventory.mjs').read_text()).group(1)
        services = AI_INTAKE_SERVICES if ai_intake else REPORT_MODEL_SERVICES if reports_model else ANALYTICS_ONLY_SERVICES if profile == 'analytics-only' else CURRENT_APPLICATION_FIVE_SERVICES
        primary = None
        for service, image in images.items():
            require(set(image) == set(runtime['images'][service]) | {'providerNative'}, 'CURRENT_FIVE_PROVIDER_FIELDS_CHANGED')
            image_anchor = REPORT_MODEL_IMAGE_PINS[service]['sourceRevision'] if reports_model else anchor
            require({k: v for k, v in image.items() if k != 'providerNative'} == runtime['images'][service] and image['imageSourceRevision'] == image_anchor and image['qualifiedImageServices'] == ([service] if reports_model else services), 'CURRENT_FIVE_RUNTIME_IMAGE_CHANGED')
            if reports_model:
                reports_model_image_provenance(service, image)
            raw = fresh_bytes(image['providerNative'])
            require(digest(raw) == image['qualifiedBuildSha256'], 'CURRENT_FIVE_NATIVE_BYTES_CHANGED')
            native = fresh_json(raw)
            validate_scoped_native(native, image['qualifiedBuildId'], image['qualifiedStepIds'], image_anchor, {service: runtime['images'][service]} if reports_model else runtime['images'], analytics_only=profile == 'analytics-only', ai_intake=ai_intake)
            if primary is None:
                primary = raw
            require(reports_model or raw == primary, 'CURRENT_FIVE_SINGLE_ACTUAL_NATIVE_REQUIRED')
    else:
        require(images == {} and update['configuration'] == runtime['configuration'], 'DASHBOARD_RETAINED_IMAGES_OR_CONFIGURATION_CHANGED')
    manifest = fresh_json(fresh_bytes(update['sourceManifest']))
    require(set(manifest) == set('kind liveSource liveSourceArchiveSha256 imageUpdate runtimeGuard controlFiles requestStepSha256 mandatoryImageOnlyFullRenderGuard providerEffectsAuthorized sendAuthorized'.split()) and manifest['kind'] == 'qualified-' + profile + '-live-source-v1' and manifest['liveSource'] == admission['source'] and manifest['liveSourceArchiveSha256'] == admission['sourceArchiveSha256'] and manifest['mandatoryImageOnlyFullRenderGuard'] is True and manifest['providerEffectsAuthorized'] is False and manifest['sendAuthorized'] is False, 'SCOPED_SOURCE_MANIFEST_REQUIRED')
    expected = {'profile': profile, 'baselineRevision': update['baselineRevision'], 'images': runtime['images']}
    if profile == 'dashboard-runtime':
        expected['configuration'] = runtime['configuration']
    elif profile == 'current-application-five':
        expected['hookImageRetention'] = runtime['hookImageRetention']
    require(manifest['imageUpdate'] == expected, 'SCOPED_SOURCE_SCOPE_CHANGED')
    directory = Path(update['runtimeInput']['path']).resolve().parent
    members = manifest['controlFiles']
    require(type(members) is list and members and len({m.get('path') for m in members}) == len(members), 'SCOPED_SOURCE_MEMBERS_REQUIRED')
    forbidden = {'manifest.before.yaml', 'hooks.before.yaml', 'stored-release.before.private.json', 'runtime.before.private.json', 'chart.before.tar'}
    for member in members:
        require(type(member) is dict and set(member) == {'path', 'sha256', 'bytes'} and isinstance(member['path'], str) and not member['path'].startswith(('/', '\\')) and ':' not in member['path'] and '\\' not in member['path'] and '..' not in member['path'].split('/') and Path(member['path']).name not in forbidden and is_hash(member['sha256']) and type(member['bytes']) is int and member['bytes'] >= 0, 'SCOPED_PRIVATE_BASELINE_BODY_OR_MEMBER_REFUSED')
        local = directory / member['path']
        require(local.is_file() and not local.is_symlink() and digest(local.read_bytes()) == member['sha256'] and local.stat().st_size == member['bytes'], 'SCOPED_SOURCE_MEMBER_BYTES_CHANGED')
    require_i5_fixture_members(members, directory)
    for relative, source in [(CONTROL, CONTROL), ('tools/deploy/mobile-csa-bridge-control.test.py', 'tools/deploy/mobile-csa-bridge-control.test.py'), (WRAPPER, WRAPPER), (DISPATCHER, DISPATCHER), ('tools/deploy/operator-label-image-update/prepare.py', 'tools/deploy/operator-label-image-update/prepare.py'), ('reports-image-update-runtime/reports-image-update.cjs', 'tools/deploy/reports-image-update.cjs'), ('reports-image-update-runtime/reports-image-update.test.cjs', 'tools/deploy/reports-image-update.test.cjs'), ('tools/deploy/cloud-runtime/seal-runtime-originals.mjs', 'tools/deploy/cloud-runtime/seal-runtime-originals.mjs')]:
        require(any(m['path'] == relative and m['sha256'] == digest((repo / source).read_bytes()) for m in members), 'SCOPED_MANDATORY_COMMITTED_HELPER_REQUIRED')
    key = directory / 'retention-public.pem'
    require(digest(key.read_bytes()) == runtime['retention']['publicKeySha256'] and key.read_bytes().startswith(b'-----BEGIN PUBLIC KEY-----') and b'PRIVATE KEY' not in key.read_bytes(), 'SCOPED_PUBLIC_RETENTION_KEY_CHANGED')
    require(any(m['path'] == 'retention-public.pem' and m['sha256'] == runtime['retention']['publicKeySha256'] for m in members), 'SCOPED_RETENTION_MEMBER_REQUIRED')
    guard = fresh_bytes(update['runtimeGuard'])
    require(guard == scoped_runtime_guard(profile), 'SCOPED_EXACT_RUNTIME_GUARD_REQUIRED')
    require(manifest['runtimeGuard'] == {'path': Path(update['runtimeGuard']['path']).name, 'sha256': digest(guard)} and any(m['path'] == manifest['runtimeGuard']['path'] and m['sha256'] == digest(guard) for m in members), 'SCOPED_RUNTIME_GUARD_MEMBER_CHANGED')
    hashes = {qualification['proofSha256'], update['runtimeInput']['sha256']} | {i['qualifiedBuildSha256'] for i in images.values()}
    require(all(any(m['sha256'] == h for m in members) for h in hashes), 'SCOPED_NATIVE_MEMBERS_REQUIRED')


def validate_operator_image_only(admission, qualification, checks, repo):
    workspace = admission.get('kind') == WORKSPACE_KIND
    held_five = admission.get('kind') == HELD_FIVE_KIND
    owner_summary = workspace or held_five or admission.get('kind') == REPORT_OWNER_SUMMARY_KIND
    jpeg = admission.get('kind') == JPEG_PREVIEW_KIND
    bundle = admission.get('kind') == SETUP_BUNDLE_KIND
    iam = admission.get('kind') == IAM_IMAGE_KIND
    gateway = admission.get('kind') == GATEWAY_IMAGE_KIND
    web = admission.get('kind') == WEB_IMAGE_KIND
    alerts = admission.get('kind') == ALERTS_IMAGE_KIND
    topology = admission.get('kind') == TOPOLOGY_IMAGE_KIND
    update = admission.get('imageUpdate')
    storage_custody = update.get('gatewayStorageCustody') if gateway and type(update) is dict else None
    archive_owner = type(update) is dict and 'archiveOwnerClosure' in update
    if archive_owner:
        require(admission.get('kind') == REPORT_OWNER_SUMMARY_KIND and update['archiveOwnerClosure'] is True, 'ARCHIVE_OWNER_OPT_IN_REQUIRED')
    services = workspace_services(update.get('workspace')) if workspace else HELD_FIVE_SERVICES if held_five else ARCHIVE_OWNER_SERVICES if archive_owner else REPORT_OWNER_SUMMARY_SERVICES if owner_summary else JPEG_PREVIEW_SERVICES if jpeg else SETUP_BUNDLE_SERVICES if bundle else ['iam-service'] if iam else ['api-gateway'] if gateway else ['web'] if web else ['alerts-service'] if alerts else ['topology-service'] if topology else OPERATOR_IMAGE_SERVICES
    build_steps = ['verify-release-provenance', 'buildx', 'iam-service'] if iam else ['verify-release-provenance', 'buildx', 'api-gateway'] if gateway else ['verify-release-provenance', 'buildx', 'web'] if web else ['verify-release-provenance', 'buildx', 'alerts-service'] if alerts else ['verify-release-provenance', 'buildx', 'topology-service'] if topology else OPERATOR_IMAGE_BUILD_STEPS
    common = set('kind effectType qualificationMethod project region canonicalEntryPoint cloudRequest executorSourceRevision expectedOperatorAccount rootReviewed runtimeEffectsAuthorized wrapperSha256 dispatcherSha256 controlSha256 issuedAt startNotAfter completeNotAfter qualification source sourceArchiveSha256 buildServiceAccount soleHelmEffectOwner noParallelBootstrapOrManualWriter noAutomaticRetry providerEffectsAuthorized phoneEffectsAuthorized sendAuthorized imageUpdate'.split())
    require(set(admission) == common and admission.get('qualificationMethod') is None and set(qualification) == {'buildId', 'proofPath', 'proofSha256'}, 'OPERATOR_IMAGE_CLOSED_ADMISSION_REQUIRED')
    require(all(admission.get(k) is True for k in ['soleHelmEffectOwner', 'noParallelBootstrapOrManualWriter', 'noAutomaticRetry']) and all(admission.get(k) is False for k in ['providerEffectsAuthorized', 'phoneEffectsAuthorized', 'sendAuthorized']), 'OPERATOR_IMAGE_EFFECT_SCOPE_REFUSED')
    update = admission.get('imageUpdate')
    topology_recordings = topology and type(update) is dict and 'recordingsRepair' in update
    require(type(update) is dict and set(update) == set('baselineRevision images checksStepIds runtimeInput runtimeGuard sourceManifest'.split()) | ({'checksNative'} if bundle or owner_summary else set()) | ({'workspace'} if workspace else set()) | ({'archiveOwnerClosure'} if archive_owner else set()) | ({'networkPolicy'} if held_five else set()) | ({'repair'} if jpeg else set()) | ({'recordingsRepair'} if topology_recordings else set()) | ({'gatewayStorageCustody'} if storage_custody else set()) and type(update.get('baselineRevision')) is int and update['baselineRevision'] > 0, 'OPERATOR_IMAGE_CLOSED_UPDATE_REQUIRED')
    if workspace:
        workspace_verify_executor_inputs(repo, admission['executorSourceRevision'], services)
        require(update['baselineRevision'] == (212 if update['workspace']['phase'] == 'owners' else 213), 'WORKSPACE_BASELINE_REFUSED')
    if topology_recordings:
        validate_topology_recordings_repair(update['recordingsRepair'])
    if held_five:
        validate_held_five_network_policy(update.get('networkPolicy'))
    images = update.get('images')
    require(type(images) is dict and set(images) == set(services), 'OPERATOR_IMAGE_CLOSED_SERVICES_REQUIRED')
    topology_retry = topology and not topology_recordings and type(images['topology-service']) is dict and images['topology-service'].get('imageSourceRevision') == TOPOLOGY_ARCHIVE_RETRY_SOURCE
    fields = set('fromDigest toDigest imageSourceRevision qualifiedBuildId qualifiedBuildSha256 qualifiedStepIds qualifiedImageServices providerNative'.split())
    for service, image in images.items():
        require(type(image) is dict and set(image) == fields and all(isinstance(image.get(k), str) and re.fullmatch(r'sha256:[a-f0-9]{64}', image[k]) for k in ['fromDigest', 'toDigest']) and image['fromDigest'] != image['toDigest'] and is_hash(image.get('imageSourceRevision'), 40) and is_hash(image.get('qualifiedBuildSha256')) and re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', image.get('qualifiedBuildId', '')), 'OPERATOR_IMAGE_DESCRIPTOR_REFUSED')
        require(type(image['qualifiedStepIds']) is list and len(image['qualifiedStepIds']) > 0 and all(isinstance(s, str) and s for s in image['qualifiedStepIds']) and len(set(image['qualifiedStepIds'])) == len(image['qualifiedStepIds']), 'OPERATOR_IMAGE_NATIVE_STEPS_REQUIRED')
        require(type(image['qualifiedImageServices']) is list and service in image['qualifiedImageServices'] and set(image['qualifiedImageServices']) <= set(services) and len(set(image['qualifiedImageServices'])) == len(image['qualifiedImageServices']), 'OPERATOR_IMAGE_NATIVE_INVENTORY_REQUIRED')
        if workspace:
            require(image['imageSourceRevision'] == workspace_image_source(service), 'WORKSPACE_IMAGE_SOURCE_CHANGED')
        if archive_owner:
            require(image['imageSourceRevision'] == ARCHIVE_OWNER_SOURCES[service], 'ARCHIVE_OWNER_FIXED_SOURCE_REQUIRED')
        if owner_summary:
            require(image['qualifiedStepIds'] == ({s: ['verify-release-provenance', 'buildx', s] for s in services} if workspace else HELD_FIVE_BUILD_STEPS if held_five else ARCHIVE_OWNER_BUILD_STEPS if archive_owner else REPORT_OWNER_SUMMARY_BUILD_STEPS)[service] and image['qualifiedImageServices'] == [service], 'REPORT_OWNER_SUMMARY_SINGLE_NATIVE_IMAGE_REQUIRED')
        elif jpeg:
            require(image['qualifiedStepIds'] == ['verify-release-provenance', 'buildx', service] and image['qualifiedImageServices'] == [service], 'JPEG_SINGLE_NATIVE_IMAGE_REQUIRED')
        elif bundle:
            fixed = SETUP_BUNDLE_IMAGES[service]
            require(image['qualifiedStepIds'] == ['verify-release-provenance', 'buildx', service] and image['qualifiedImageServices'] == [service] and image['imageSourceRevision'] == fixed['source'] and image['qualifiedBuildId'] == fixed['buildId'] and image['toDigest'] == fixed['digest'], 'SETUP_BUNDLE_FIXED_NATIVE_IMAGE_REQUIRED')
        elif topology:
            if topology_recordings:
                fixed_image = is_hash(TOPOLOGY_RECORDINGS_IMAGE_SOURCE, 40) and image['imageSourceRevision'] == TOPOLOGY_RECORDINGS_IMAGE_SOURCE
            elif topology_retry:
                fixed_image = image['qualifiedBuildId'] == TOPOLOGY_ARCHIVE_RETRY_IMAGE_BUILD
            else:
                fixed_image = image['imageSourceRevision'] == TOPOLOGY_IMAGE_SOURCE and image['qualifiedBuildId'] == TOPOLOGY_IMAGE_BUILD_ID
            require(image['qualifiedStepIds'] == build_steps and image['qualifiedImageServices'] == services and fixed_image, 'TOPOLOGY_RECORDINGS_FIXED_NATIVE_IMAGE_REQUIRED' if topology_recordings else 'TOPOLOGY_FIXED_NATIVE_IMAGE_REQUIRED')
        else:
            require(image['qualifiedStepIds'] == (validate_staff_gateway_storage(fresh_json(fresh_bytes(image['providerNative'])), storage_custody, repo, command) if storage_custody else build_steps) and sorted(image['qualifiedImageServices']) == sorted(services) and all(image[k] == images[services[0]][k] for k in ['imageSourceRevision', 'qualifiedBuildId', 'qualifiedBuildSha256']), 'OPERATOR_IMAGE_SINGLE_NATIVE_BUILD_REQUIRED')
    if jpeg:
        require(type(update.get('repair')) is dict and is_hash(update['repair'].get('checkSourceRevision'), 40), 'JPEG_CHECK_SOURCE_REQUIRED')
    revisions = {i['imageSourceRevision'] for i in images.values()}
    require(owner_summary or bundle or len(revisions) == 1, 'OPERATOR_IMAGE_SHARED_SOURCE_REQUIRED')
    revision = WORKSPACE_SOURCE if workspace else update['repair']['checkSourceRevision'] if jpeg else images[services[0]]['imageSourceRevision']
    if jpeg:
        require(all(i['imageSourceRevision'] == JPEG_IMAGE_SOURCE for i in images.values()), 'JPEG_FIXED_IMAGE_SOURCE_REQUIRED')
    repository = 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2'

    def native_build(native, build_id, step_ids, product_checks=False, focused_web=False, focused_alerts=False, focused_topology=False, priority=False, expected_revision=None, jpeg_checks=False):
        require(not any(k in native for k in ['synthetic', 'syntheticMerged', 'merged', 'mergedFrom', 'mergedFromBuilds', 'reconstructed', 'reconstructedReceipt']), 'OPERATOR_IMAGE_SYNTHETIC_NATIVE_REFUSED')
        actual_revision = expected_revision or revision
        substitutions = native.get('substitutions') or {}
        source_valid = (actual_revision == storage_custody['sourceRevision'] and validate_staff_gateway_storage(native, storage_custody, repo, command) == step_ids) if storage_custody else (native.get('source', {}).get('connectedRepository', {}).get('repository') == repository and native['source']['connectedRepository'].get('revision') == actual_revision and (substitutions.get('_SOURCE_REVISION') == actual_revision or (focused_web and '_SOURCE_REVISION' not in substitutions)))
        require(native.get('id') == build_id and native.get('projectId') == 'veyviz-staging' and native.get('status') == 'SUCCESS' and source_valid, 'OPERATOR_IMAGE_ACTUAL_NATIVE_SOURCE_REQUIRED')
        steps = native.get('steps')
        require(type(steps) is list and len(steps) > 0 and [s.get('id') for s in steps] == step_ids and all(s.get('status') == 'SUCCESS' and (s.get('allowFailure', False) is False or ((priority and s.get('id') == native['steps'][0]['id'] or product_checks and s.get('id') in OPERATOR_PRODUCT_CHECKS or focused_web and s.get('id') == 'focused-web-checks' or focused_alerts and s.get('id') == 'focused-alerts-checks' or focused_topology and s.get('id') == 'focused-topology-checks' or jpeg_checks and s.get('id') in ['jpeg-node-checks','jpeg-python-checks']) and s.get('allowFailure') is True)) and not s.get('allowExitCodes') and ('exitCode' not in s or s['exitCode'] == 0) for s in steps), 'OPERATOR_IMAGE_NATIVE_STEPS_CHANGED')

    require(type(update['checksStepIds']) is list and len(update['checksStepIds']) > 0 and all(isinstance(s, str) and s for s in update['checksStepIds']) and len(set(update['checksStepIds'])) == len(update['checksStepIds']), 'OPERATOR_IMAGE_CHECKS_STEPS_REQUIRED')
    if owner_summary:
        require(type(update.get('checksNative')) is dict and set(update['checksNative']) == set(services), 'HELD_FIVE_SIX_ORIGINAL_CHECKS_REQUIRED' if held_five else 'REPORT_OWNER_SUMMARY_FIVE_ORIGINAL_CHECKS_REQUIRED')
        require(update['checksNative'][services[0]]['sha256'] == qualification['proofSha256'] and checks.get('id') == qualification['buildId'] and update['checksStepIds'] == [step.get('id') for step in checks.get('steps', [])], 'REPORT_OWNER_SUMMARY_PRIMARY_CHECK_JOIN_REQUIRED')
        for service in services:
            check = fresh_json(fresh_bytes(update['checksNative'][service]))
            if workspace:
                validate_workspace_checks(check, WORKSPACE_SOURCE)
            else:
                validate_report_owner_summary_checks(check, service, images[service]['imageSourceRevision'], held_five, archive_owner)
    else:
        require(update['checksStepIds'] == (validate_staff_gateway_storage(checks, storage_custody, repo, command) if storage_custody else [s.get('id') for s in checks.get('steps', [])] if topology_recordings or topology_retry else [s['id'] for s in jpeg_check_recipe(revision)] if jpeg else priority_check_steps('topology') if bundle else operator_check_steps(gateway, web, alerts, topology, iam, checks)), 'OPERATOR_CHECKS_EXACT_STEPS_REQUIRED')
        if topology_recordings or topology_retry:
            require(checks.get('id') == qualification['buildId'] and update['checksStepIds'] == [s.get('id') for s in checks.get('steps', [])], 'TOPOLOGY_RECORDINGS_CHECKS_NATIVE_JOIN_REQUIRED')
            validate_topology_recordings_checks(checks, revision)
        else:
            native_build(checks, qualification['buildId'], update['checksStepIds'], priority=priority_checks_selected(checks), product_checks=not (jpeg or bundle or gateway or web or alerts or topology or iam), focused_web=web, focused_alerts=alerts, focused_topology=topology, jpeg_checks=jpeg, expected_revision=TOPOLOGY_CHECK_SOURCE if topology else None)
        if jpeg:
            validate_jpeg_checks(checks, revision)
        elif bundle:
            require(type(update['checksNative']) is dict and set(update['checksNative']) == set(services), 'SETUP_BUNDLE_THREE_ORIGINAL_CHECKS_REQUIRED')
            for service, fixed in SETUP_BUNDLE_IMAGES.items():
                check = fresh_json(fresh_bytes(update['checksNative'][service]))
                native_build(check, fixed['checkId'], priority_check_steps(fixed['recipe']), priority=True, expected_revision=fixed['source'])
                validate_priority_checks(check, fixed['recipe'])
            require(update['checksNative']['topology-service']['sha256'] == qualification['proofSha256'] and qualification['buildId'] == SETUP_BUNDLE_IMAGES['topology-service']['checkId'], 'SETUP_BUNDLE_PRIMARY_ORIGINAL_JOIN_REQUIRED')
        elif iam or gateway and priority_checks_selected(checks):
            validate_priority_checks(checks, 'gateway-iam')
        elif topology:
            if not topology_recordings and not topology_retry:
                validate_topology_checks(checks)
        elif alerts:
            validate_alerts_checks(checks)
        elif web:
            validate_web_checks(checks)
        elif not gateway:
            validate_operator_checks(checks)
    for service, image in images.items():
        raw = fresh_bytes(image['providerNative'])
        require(digest(raw) == image['qualifiedBuildSha256'], 'OPERATOR_IMAGE_NATIVE_HASH_JOIN_REQUIRED')
        native = fresh_json(raw)
        native_build(native, image['qualifiedBuildId'], image['qualifiedStepIds'], expected_revision=image['imageSourceRevision'])
        native_images = native.get('results', {}).get('images')
        prefix = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/'
        require(type(native_images) is list and sorted(i.get('name', '').split('@')[0].split(':')[0] for i in native_images) == sorted(prefix + s for s in image['qualifiedImageServices']), 'OPERATOR_IMAGE_NATIVE_RESULTS_INVENTORY_CHANGED')
        for sibling in image['qualifiedImageServices']:
            matches = [i for i in native_images if i.get('name', '').split('@')[0].split(':')[0] == prefix + sibling]
            require(len(matches) == 1 and matches[0].get('digest') == images[sibling]['toDigest'] and ('@' not in matches[0].get('name', '') or matches[0]['name'] == prefix + sibling + '@' + matches[0]['digest']), 'OPERATOR_IMAGE_NATIVE_RESULT_DIGEST_CHANGED')
    runtime_raw = fresh_bytes(update['runtimeInput'])
    runtime = fresh_json(runtime_raw)
    if workspace:
        require(runtime.get('workspace') == update['workspace'], 'WORKSPACE_RUNTIME_SCOPE_CHANGED')
    if archive_owner:
        require(runtime.get('archiveOwnerClosure') is True, 'ARCHIVE_OWNER_RUNTIME_OPT_IN_REQUIRED')
    expected_images = {s: {k: v for k, v in i.items() if k != 'providerNative'} for s, i in images.items()}
    require(set(runtime) == set('kind baselineRevision images slots controllerUids baseline lease expiresAt providerEffectsAuthorized sendAuthorized'.split()) | ({'archiveOwnerClosure'} if archive_owner else set()) | ({'networkPolicy'} if held_five else set()) | ({'repair'} if jpeg else set()) | ({'recordingsRepair'} if topology_recordings else set()) | ({'workspace'} if workspace else set()) and runtime.get('kind') == ('alerts-workspace-image-update-v1' if workspace else 'held-five-image-update-v1' if held_five else 'reports-owner-summary-image-update-v1' if owner_summary else 'jpeg-preview-repair-v1' if jpeg else 'setup-bundle-image-update-v1' if bundle else 'iam-image-update-v1' if iam else 'gateway-image-update-v1' if gateway else 'web-image-update-v1' if web else 'alerts-image-update-v1' if alerts else 'topology-image-update-v1' if topology else 'operator-label-image-update-v1') and runtime.get('baselineRevision') == update['baselineRevision'] and runtime.get('images') == expected_images and runtime.get('expiresAt') == admission['completeNotAfter'] and runtime.get('lease', {}).get('issuedAt') == admission['issuedAt'] and runtime['lease'].get('expiresAt') == admission['completeNotAfter'] and runtime['lease'].get('owner') == 'Root' and runtime['lease'].get('exclusive') is True and runtime.get('providerEffectsAuthorized') is False and runtime.get('sendAuthorized') is False, 'OPERATOR_IMAGE_RUNTIME_ADMISSION_CHANGED')
    if topology_recordings:
        require(runtime.get('recordingsRepair') == update['recordingsRepair'] and type(runtime.get('controllerUids')) is dict and len(runtime['controllerUids']) == 36, 'TOPOLOGY_RECORDINGS_RUNTIME_BINDING_CHANGED')
    if jpeg:
        require(type(runtime.get('slots')) is list and sorted(json.dumps(s, sort_keys=True) for s in runtime['slots']) == sorted(json.dumps(s, sort_keys=True) for s in JPEG_PREVIEW_SLOTS), 'JPEG_EXACT_EIGHT_SLOTS_REQUIRED')
        repair = update.get('repair')
        require(type(repair) is dict and set(repair) == set('enabled chart parts aclBefore aclAfter processorMessageBefore processorMessageAfter checkSourceRevision egressCidr egressCidrBefore'.split()) and repair['enabled'] is True and is_hash(repair['checkSourceRevision'], 40) and repair == runtime.get('repair'), 'JPEG_REPAIR_BINDING_CHANGED')
        require(type(runtime.get('controllerUids')) is dict and len(runtime['controllerUids']) == 35 and 'Deployment/cloud-processor' not in runtime['controllerUids'], 'JPEG_ALL_CONTROLLER_UIDS_REQUIRED')
    if held_five:
        require(runtime.get('networkPolicy') == update['networkPolicy'], 'HELD_FIVE_NETWORK_POLICY_RUNTIME_BINDING_CHANGED')
    if owner_summary:
        require(type(runtime.get('slots')) is list and sorted(json.dumps(s, sort_keys=True) for s in runtime['slots']) == sorted(json.dumps(s, sort_keys=True) for s in (workspace_slots(update['workspace']) if workspace else HELD_FIVE_SLOTS if held_five else ARCHIVE_OWNER_SLOTS if archive_owner else REPORT_OWNER_SUMMARY_SLOTS)), 'HELD_FIVE_EXACT_TWELVE_SLOTS_REQUIRED' if held_five else 'REPORT_OWNER_SUMMARY_EXACT_SIX_SLOTS_REQUIRED')
        require(type(runtime.get('controllerUids')) is dict and len(runtime['controllerUids']) == 36, 'REPORT_OWNER_SUMMARY_36_CONTROLLERS_REQUIRED')
    if bundle:
        require(type(runtime.get('slots')) is list and sorted(json.dumps(s, sort_keys=True) for s in runtime['slots']) == sorted(json.dumps(s, sort_keys=True) for s in SETUP_BUNDLE_SLOTS), 'SETUP_BUNDLE_EXACT_EIGHT_SLOTS_REQUIRED')
        require(type(runtime.get('controllerUids')) is dict and len(runtime['controllerUids']) == 35, 'SETUP_BUNDLE_35_CONTROLLERS_REQUIRED')
    if iam:
        require(runtime['slots'] == [
            {'part': 'manifest', 'kind': 'Deployment', 'name': 'iam-service', 'container': 'iam-service', 'service': 'iam-service'},
            {'part': 'hooks', 'kind': 'Job', 'name': 'tenant-client-reconcile', 'container': 'reconcile', 'service': 'iam-service'},
        ], 'IAM_EXACT_TWO_SLOTS_REQUIRED')
    if topology:
        require(runtime['slots'] == [{'part': 'manifest', 'kind': 'Deployment', 'name': 'topology-service', 'container': 'topology-service', 'service': 'topology-service'}], 'TOPOLOGY_EXACT_SINGLE_SLOT_REQUIRED')
    if alerts:
        require(runtime['slots'] == [{'part': 'manifest', 'kind': 'Deployment', 'name': 'alerts-service', 'container': 'alerts-service', 'service': 'alerts-service'}], 'ALERTS_EXACT_SINGLE_SLOT_REQUIRED')
    if web:
        require(runtime['slots'] == [{'part': 'manifest', 'kind': 'Deployment', 'name': 'web', 'container': 'web', 'service': 'web'}], 'WEB_EXACT_SINGLE_SLOT_REQUIRED')
    if not owner_summary and not jpeg and not bundle and not gateway and not web and not alerts and not topology and not iam:
        require([s for s in runtime['slots'] if s.get('service') == 'topology-service'] == [{'part': 'manifest', 'kind': 'Deployment', 'name': 'topology-service', 'container': 'topology-service', 'service': 'topology-service'}], 'OPERATOR_TOPOLOGY_SINGLE_SLOT_REQUIRED')
    if gateway:
        expected_slots = [('manifest', 'Deployment', name, name, 'api-gateway') for name in ['api-gateway-alerts', 'api-gateway-core']] + [('hooks', 'Job', name, 'keycloak-prod-bootstrap', 'api-gateway') for name in ['keycloak-prod-bootstrap', 'keycloak-prod-bootstrap-bhive-workspace', 'keycloak-prod-bootstrap-pukalakkatt-builders', 'keycloak-prod-bootstrap-sparemate']]
        require(type(runtime['slots']) is list and all(type(s) is dict and set(s) == {'part', 'kind', 'name', 'container', 'service'} for s in runtime['slots']) and sorted(tuple(s[k] for k in ['part', 'kind', 'name', 'container', 'service']) for s in runtime['slots']) == sorted(expected_slots), 'GATEWAY_EXACT_SIX_SLOTS_REQUIRED')
    guard = fresh_bytes(update['runtimeGuard'])
    manifest = fresh_json(fresh_bytes(update['sourceManifest']))
    image_update = {'baselineRevision': update['baselineRevision'], 'images': expected_images}
    if workspace:
        image_update['workspace'] = update['workspace']
    if jpeg:
        image_update['repair'] = repair
    if archive_owner:
        image_update['archiveOwnerClosure'] = True
    if held_five:
        image_update['networkPolicy'] = update['networkPolicy']
    if topology_recordings:
        image_update['recordingsRepair'] = update['recordingsRepair']
    require(set(manifest) == set('kind liveSource liveSourceArchiveSha256 imageUpdate runtimeGuard controlFiles requestStepSha256 mandatoryImageOnlyFullRenderGuard providerEffectsAuthorized sendAuthorized'.split()) and manifest.get('kind') == ('qualified-alerts-workspace-live-source-v1' if workspace else 'qualified-held-five-image-only-live-source-v1' if held_five else 'qualified-reports-owner-summary-image-only-live-source-v1' if owner_summary else 'qualified-jpeg-preview-repair-live-source-v1' if jpeg else 'qualified-setup-bundle-image-only-live-source-v1' if bundle else 'qualified-iam-image-only-live-source-v1' if iam else 'qualified-gateway-image-only-live-source-v1' if gateway else 'qualified-web-image-only-live-source-v1' if web else 'qualified-alerts-image-only-live-source-v1' if alerts else 'qualified-topology-image-only-live-source-v1' if topology else 'qualified-operator-label-image-only-live-source-v1') and manifest.get('liveSource') == admission['source'] and manifest.get('liveSourceArchiveSha256') == admission['sourceArchiveSha256'] and manifest.get('imageUpdate') == image_update and manifest.get('mandatoryImageOnlyFullRenderGuard') is True and manifest.get('providerEffectsAuthorized') is False and manifest.get('sendAuthorized') is False, 'OPERATOR_IMAGE_SOURCE_MANIFEST_REQUIRED')
    members = manifest.get('controlFiles')
    require(type(members) is list and len(members) > 0 and all(type(m) is dict and set(m) == {'path', 'sha256', 'bytes'} and isinstance(m.get('path'), str) and m['path'] and not m['path'].startswith(('/', '\\')) and ':' not in m['path'] and '\\' not in m['path'] and '..' not in m['path'].split('/') and is_hash(m.get('sha256')) and type(m.get('bytes')) is int and m['bytes'] >= 0 for m in members) and len({m['path'] for m in members}) == len(members), 'OPERATOR_IMAGE_CONTROL_MEMBERS_REQUIRED')
    directory = Path(update['runtimeInput']['path']).resolve().parent
    if workspace:
        require(digest((directory / 'workspace-migrations.authorities.yaml').read_bytes()) == WORKSPACE_MIGRATIONS_SHA, 'WORKSPACE_MIGRATIONS_BYTES_CHANGED')
        require(any(m['path'] == 'workspace-migrations.authorities.yaml' and m['sha256'] == WORKSPACE_MIGRATIONS_SHA for m in members), 'WORKSPACE_MIGRATIONS_MEMBER_REQUIRED')
        if update['workspace']['phase'] == 'driver':
            owner_raw = (directory / 'workspace-owner-proof.original.json').read_bytes()
            require(digest(owner_raw) == update['workspace']['ownerProofSha256'], 'WORKSPACE_OWNER_PROOF_BYTES_CHANGED')
            require(any(m['path'] == 'workspace-owner-proof.original.json' and m['sha256'] == digest(owner_raw) for m in members), 'WORKSPACE_OWNER_PROOF_MEMBER_REQUIRED')
            owner = fresh_json(owner_raw)
            require(owner.get('status') == 'alerts-workspace-owners-update-proved' and owner.get('helmRevision') == 213 and owner.get('allCurrentControllersBound') is True and owner.get('fullCurrentRenderBound') is True and type(owner.get('images')) is dict and set(owner['images']) == set(WORKSPACE_OWNERS), 'WORKSPACE_OWNER_CONVERGENCE_UNPROVED')
            require(owner.get('effectLedger') and len(owner['effectLedger']) == 1 and all(owner['effectLedger'][0].get(k) == v for k, v in {'phase': 'alerts-workspace-owners', 'commandReturnedSuccess': True, 'postproofPassed': True, 'actualRevision': 213}.items()), 'WORKSPACE_OWNER_ORDER_UNPROVED')
            workspace_verify_executor_inputs(repo, admission['executorSourceRevision'], WORKSPACE_OWNERS)
            for service in WORKSPACE_OWNERS:
                image = owner['images'][service]
                original = (directory / ('workspace-owner-build.' + service + '.original.json')).read_bytes()
                require(any(m['path'] == 'workspace-owner-build.' + service + '.original.json' and m['sha256'] == digest(original) for m in members), 'WORKSPACE_OWNER_NATIVE_MEMBER_REQUIRED')
                require(digest(original) == image.get('qualifiedBuildSha256') and image.get('imageSourceRevision') == workspace_image_source(service) and image.get('qualifiedStepIds') == ['verify-release-provenance', 'buildx', service] and image.get('qualifiedImageServices') == [service], 'WORKSPACE_OWNER_NATIVE_JOIN_CHANGED')
                native = fresh_json(original)
                native_build(native, image.get('qualifiedBuildId'), image['qualifiedStepIds'], expected_revision=workspace_image_source(service))
                result = native.get('results', {}).get('images')
                require(type(result) is list and len(result) == 1 and result[0].get('name', '').split('@')[0].split(':')[0] == 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service and result[0].get('digest') == image.get('toDigest'), 'WORKSPACE_OWNER_QUALIFIED_DIGEST_CHANGED')
    for member in members:
        local = directory / member['path']
        require(local.is_file() and not local.is_symlink() and len(local.read_bytes()) == member['bytes'] and digest(local.read_bytes()) == member['sha256'], 'OPERATOR_IMAGE_LOCAL_SOURCE_MEMBER_CHANGED')
    require_i5_fixture_members(members, directory)
    helper_controls = [(CONTROL, CONTROL), ('tools/deploy/mobile-csa-bridge-control.test.py', 'tools/deploy/mobile-csa-bridge-control.test.py'), ('reports-image-update-runtime/reports-image-update.cjs', 'tools/deploy/reports-image-update.cjs'), ('reports-image-update-runtime/reports-image-update.test.cjs', 'tools/deploy/reports-image-update.test.cjs')]
    if not (gateway or web or alerts or iam):
        helper_controls.append(('reports-image-update-runtime/drawing-capability.cjs', 'tools/deploy/operator-label-image-update/drawing-capability.cjs'))
    for relative, original in helper_controls:
        matches = [m for m in members if m['path'] == relative]
        expected_helper_sha = digest(operator_runtime_module((repo / original).read_bytes(), gateway, images.get('api-gateway', {}).get('imageSourceRevision'), storage_custody, fresh_json(fresh_bytes(images['api-gateway']['providerNative'])) if storage_custody else None)) if relative == 'reports-image-update-runtime/reports-image-update.cjs' else digest((repo / original).read_bytes())
        require(len(matches) == 1 and matches[0]['sha256'] == expected_helper_sha, 'OPERATOR_IMAGE_MANDATORY_CONTROL_MEMBER_REQUIRED')
    required_hashes = {qualification['proofSha256'], update['runtimeInput']['sha256']} | {i['qualifiedBuildSha256'] for i in images.values()}
    if owner_summary or bundle:
        required_hashes |= {binding['sha256'] for binding in update['checksNative'].values()}
    require(all(any(m['sha256'] == h for m in members) for h in required_hashes), 'OPERATOR_IMAGE_NATIVE_MEMBERS_REQUIRED')
    runtime_guard = manifest.get('runtimeGuard', {})
    require(type(runtime_guard) is dict and set(runtime_guard) == {'path', 'sha256'} and runtime_guard.get('sha256') == update['runtimeGuard']['sha256'] and {'path': runtime_guard.get('path'), 'sha256': runtime_guard.get('sha256'), 'bytes': len(guard)} in members and type(manifest.get('requestStepSha256')) is list and len(manifest['requestStepSha256']) > 0 and all(is_hash(h) for h in manifest['requestStepSha256']), 'OPERATOR_IMAGE_GUARD_MEMBER_REQUIRED')


def validate_me_image_only_request(request, admission):
    manifest = fresh_json(fresh_bytes(admission['imageUpdate']['sourceManifest']))
    steps = request.get('steps', [])
    require(type(steps) is list and len(steps) > 0 and all(type(s) is dict and not s.get('secretEnv') for s in steps) and not request.get('images') and not request.get('secrets') and not request.get('availableSecrets'), 'ME_IMAGE_REQUEST_BUILD_OR_SECRET_REFUSED')
    require([digest(json.dumps(s, sort_keys=True, separators=(',', ':')).encode()) for s in steps] == manifest['requestStepSha256'], 'ME_IMAGE_REQUEST_STEPS_CHANGED')
    guards = [s for s in steps if s.get('entrypoint') == 'python3' and s.get('args') == ['/workspace/' + manifest['runtimeGuard']['path']]]
    require(len(guards) == 1 and guards[0].get('allowFailure', False) is False and not guards[0].get('allowExitCodes'), 'ME_IMAGE_MANDATORY_CLOUD_GUARD_REQUIRED')


I5_QUALIFIED_LEDGER_BINDING = MappingProxyType({'activeDigest': 'sha256:90c28034cf81bf2d59e903be473c968c35ffaa9f4beb189d8e417303bc1fe4ee', 'floorDigest': 'sha256:7371fed1dc0b7954e259ab206ad044d30404cf7e45b24075dd5c154b50eded35', 'kind': 'i5-ledger-image-binding-v1', 'proofGeneration': '1793957588966463', 'proofSha256': 'ccbd849ccfaaa56e4559467fe09e6f5f86b8d77c5cbd778f38440c9b87231fde', 'providerId': 'a105c302-25d6-4ddc-bea8-191f598bc34b', 'requestSha256': '56e0c42bf391d78499713f0599f7fb16fa54e8291d4bf6a3014a9ffe1381fae7', 'sourceRevision': '1942194f19c3044774591ebec6b84627cb1154d8', 'sourceTree': 'd917201e73cf318b03667d15e06f72221f64403c', 'variant': 'qualified_successor'})
I5_QUALIFIED_LEDGER_BINDING_SHA256 = '7c84ad49bb2eeb43ec37638d02699a32366eeb22a4677562d60d32a759af66eb'
I5_QUALIFIED_LEDGER_BINDING_FILE_SHA256 = '9414b2f5ca04a9d23430966e3017b99c1377753151e41f9f69d2d1c4efc0bf31'
I5_QUALIFIED_LEDGER_REQUEST_NATIVE = MappingProxyType({'uri': 'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/a105c302-25d6-4ddc-bea8-191f598bc34b/image-build-request.original.json', 'generation': '1793957825203113', 'sha256': '56e0c42bf391d78499713f0599f7fb16fa54e8291d4bf6a3014a9ffe1381fae7'})
I5_QUALIFIED_GATEWAY_BASELINE = 'sha256:aa4d3ed8660026c619a5170ac6b51541b1fbbaa812e86d491e647c14bc76a31a'


def validate_i5_image_binding(member, image, repo, source_revision, run):
    require(type(member) is dict and set(member) == {'binding', 'request', 'requestNative'}, 'I5_SUCCESSOR_BINDING_MEMBERS_REQUIRED')
    binding_raw = fresh_bytes(member['binding'])
    binding = fresh_json(binding_raw)
    require(digest(binding_raw) == I5_QUALIFIED_LEDGER_BINDING_FILE_SHA256 and binding == dict(I5_QUALIFIED_LEDGER_BINDING), 'I5_SUCCESSOR_REVIEWED_BINDING_REQUIRED')
    request_bytes = fresh_bytes(member['request'])
    require(digest(request_bytes) == binding['requestSha256'] and (image is None or image.get('buildConfig') == member['request']), 'I5_SUCCESSOR_REVIEWED_REQUEST_CHANGED')
    require(member['requestNative'] == dict(I5_QUALIFIED_LEDGER_REQUEST_NATIVE), 'I5_SUCCESSOR_REQUEST_STORAGE_CHANGED')
    retained_request = run([GCLOUD, 'storage', 'cat', member['requestNative']['uri'] + '#' + member['requestNative']['generation'], '--project=veyviz-staging'])
    require(retained_request == request_bytes, 'I5_SUCCESSOR_OFFICIAL_REQUEST_CHANGED')
    provider_raw = run([GCLOUD, 'builds', 'describe', binding['providerId'], '--project=veyviz-staging', '--region=asia-south1', '--format=json'])
    provider = fresh_json(provider_raw)
    require(image is None or provider == fresh_json(fresh_bytes(image['providerNative'])), 'I5_SUCCESSOR_OFFICIAL_PROVIDER_CHANGED')
    proof_uri = 'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/' + binding['providerId'] + '/image-defaults.safe.json'
    proof_raw = run([GCLOUD, 'storage', 'cat', proof_uri + '#' + binding['proofGeneration'], '--project=veyviz-staging'])
    require(digest(proof_raw) == binding['proofSha256'], 'I5_SUCCESSOR_OFFICIAL_DEFAULT_PROOF_CHANGED')
    helper = repo / 'tools/deploy/i5-original17/i5-successor-image-verifier.cjs'
    require(helper.is_file() and not helper.is_symlink() and helper.read_bytes() == run(['git', '-C', str(repo), 'show', source_revision + ':tools/deploy/i5-original17/i5-successor-image-verifier.cjs']), 'I5_SUCCESSOR_VERIFIER_SOURCE_CHANGED')
    # One reviewed verifier; original records never become shell arguments or logs.
    import tempfile
    payload = {key: binding[key] for key in ['requestSha256', 'proofSha256', 'proofGeneration', 'sourceRevision', 'sourceTree']}
    payload.update(provider=provider, proofBase64=base64.b64encode(proof_raw).decode())
    script = "const fs=require('node:fs');try{const x=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));x.requestBytes=fs.readFileSync(process.argv[3]);x.proofBytes=Buffer.from(x.proofBase64,'base64');delete x.proofBase64;process.stdout.write(JSON.stringify(require(process.argv[1]).verify(x)));}catch(e){const m=String(e.message).match(/^I5_SUCCESSOR_[A-Z0-9_]+/);process.stdout.write(JSON.stringify({refused:m?m[0]:'I5_SUCCESSOR_NATIVE_VERIFIER_REFUSED'}));}"
    with tempfile.TemporaryDirectory(prefix='veyviz-i5-successor-') as temporary:
        private = Path(temporary) / 'verification-input.json'
        private.write_text(json.dumps(payload, separators=(',', ':')), encoding='utf-8')
        private.chmod(0o600)
        verified = fresh_json(run(['node', '-e', script, str(helper), str(private), member['request']['path']]))
    if type(verified) is dict and set(verified) == {'refused'} and re.fullmatch(r'I5_SUCCESSOR_[A-Z0-9_]+', str(verified['refused'])):
        raise ValueError(verified['refused'])
    require(verified == binding, 'I5_SUCCESSOR_OFFICIAL_BINDING_CHANGED')
    return binding


def validate_i5_current_prerequisite(member, repo, source_revision, run):
    # Descriptor is reviewed/pinned; every record below is independently read from
    # its official fixed provider or exact immutable object generation.
    import tempfile
    raw = fresh_bytes(member)
    descriptor = fresh_json(raw)
    require(type(descriptor) is dict and descriptor.get('kind') == 'i5-current-prerequisite-v1', 'I5_CURRENT_DESCRIPTOR_REQUIRED')
    source=descriptor.get('source',{})
    require(type(source) is dict and set(source)=={'revision','tree'} and is_hash(source['revision'],40) and is_hash(source['tree'],40), 'I5_CURRENT_SOURCE_REQUIRED')
    require(run(['git','-C',str(repo),'rev-parse',source['revision']+'^{tree}']).decode().strip()==source['tree'], 'I5_CURRENT_SOURCE_TREE_CHANGED')
    run_id = descriptor.get('runId', '')
    require(re.fullmatch(r'i5-prerequisite-[a-f0-9]{32}', run_id) is not None, 'I5_CURRENT_RUN_REFUSED')
    producer = descriptor.get('producer', {})
    require(type(producer) is dict and set(producer) == {'id', 'request'} and re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', str(producer.get('id', ''))) is not None, 'I5_CURRENT_PRODUCER_REQUIRED')
    evidence_prefix = 'gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/' + run_id + '/'
    backup_prefix = 'gs://veyviz-staging-mongodb-backups/ops-backups/mongodb/' + run_id + '/'
    def pin(x, prefix, extra=frozenset()):
        require(type(x) is dict and set(x) == {'uri','generation','sha256'} | set(extra), 'I5_CURRENT_PIN_REQUIRED')
        require(type(x['uri']) is str and x['uri'].startswith(prefix) and re.fullmatch(r'gs://[A-Za-z0-9._/-]+', x['uri']) and '..' not in x['uri'] and re.fullmatch(r'[1-9][0-9]*', str(x['generation'])) and is_hash(x['sha256']), 'I5_CURRENT_PIN_REFUSED')
        return x['uri'] + '#' + x['generation']
    request_ref = pin(producer['request'], evidence_prefix)
    capture_ref = pin(descriptor.get('capture'), evidence_prefix, {'revision','gatewayDigest','valuesSha256','manifestSha256','hooksSha256','chartSha256','historySha256','workloadsSha256'})
    expected_jobs_ref = pin(descriptor.get('expectedJobs'), evidence_prefix)
    expected_indexes_ref = pin(descriptor.get('expectedIndexReadback'), evidence_prefix)
    index_ref = pin(descriptor.get('indexReadback'), evidence_prefix)
    proof_ref = pin(descriptor.get('proof'), backup_prefix)
    archive = descriptor.get('archive', {})
    require(type(archive) is dict and set(archive)=={'uri','generation','sha256','size','md5','crc32c','archiveFormat'}, 'I5_CURRENT_ARCHIVE_REQUIRED')
    archive_ref = pin({k:archive[k] for k in ('uri','generation','sha256')}, backup_prefix)
    calls = [
        ['storage','cat',request_ref,'--project=veyviz-staging'],
        ['builds','describe',producer['id'],'--project=veyviz-staging','--region=asia-south1','--format=json'],
        ['storage','objects','describe',archive_ref,'--project=veyviz-staging','--format=json'],
        ['storage','objects','describe',proof_ref,'--project=veyviz-staging','--format=json'],
        ['storage','cat',proof_ref,'--project=veyviz-staging'],
        ['storage','cat',capture_ref,'--project=veyviz-staging'],
        ['storage','objects','describe',capture_ref,'--project=veyviz-staging','--format=json'],
        ['storage','objects','describe',index_ref,'--project=veyviz-staging','--format=json'],
        ['storage','objects','describe',expected_jobs_ref,'--project=veyviz-staging','--format=json'],
        ['storage','cat',expected_jobs_ref,'--project=veyviz-staging'],
        ['storage','cat',expected_indexes_ref,'--project=veyviz-staging'],
        ['storage','cat',index_ref,'--project=veyviz-staging'],
    ]
    require(len({json.dumps(x,separators=(',',':')) for x in calls}) == len(calls), 'I5_CURRENT_DUPLICATE_INPUT_REFUSED')
    records = {json.dumps(args,separators=(',',':')):base64.b64encode(run([GCLOUD]+args)).decode('ascii') for args in calls}
    helper=repo/'tools/deploy/i5-original17/i5-current-prerequisite-verifier.cjs'
    require(helper.is_file() and not helper.is_symlink() and helper.read_bytes()==run(['git','-C',str(repo),'show',source_revision+':tools/deploy/i5-original17/i5-current-prerequisite-verifier.cjs']), 'I5_CURRENT_VERIFIER_SOURCE_CHANGED')
    capture_module=repo/'tools/deploy/i5-original17/current-capture-material.py'
    require(capture_module.is_file() and not capture_module.is_symlink() and capture_module.read_bytes()==run(['git','-C',str(repo),'show',source_revision+':tools/deploy/i5-original17/current-capture-material.py']), 'I5_CURRENT_CAPTURE_LOADER_SOURCE_CHANGED')
    imported_capture=repo/'tools/deploy/i5-original17/capture-material.py'
    require(imported_capture.is_file() and not imported_capture.is_symlink() and imported_capture.read_bytes()==run(['git','-C',str(repo),'show',source_revision+':tools/deploy/i5-original17/capture-material.py']), 'I5_CURRENT_CAPTURE_IMPORT_SOURCE_CHANGED')
    import importlib.util
    spec=importlib.util.spec_from_file_location('i5_current_capture_material',capture_module);loader=importlib.util.module_from_spec(spec);spec.loader.exec_module(loader)
    def record(args):return base64.b64decode(records[json.dumps(args,separators=(',',':'))],validate=True)
    provider=fresh_json(record(['builds','describe',producer['id'],'--project=veyviz-staging','--region=asia-south1','--format=json']))
    metadata=lambda ref:fresh_json(record(['storage','objects','describe',ref,'--project=veyviz-staging','--format=json']))
    started,finished=loader._capture.stamp(provider['startTime']),loader._capture.stamp(provider['finishTime'])
    for ref,pin_value in [(index_ref,descriptor['indexReadback']),(expected_jobs_ref,descriptor['expectedJobs']),(proof_ref,descriptor['proof']),(archive_ref,descriptor['archive'])]:
        m=metadata(ref);require(str(m.get('generation'))==pin_value['generation'] and m.get('storage_url') in [pin_value['uri'],ref] and int(started.timestamp())<=int(loader._capture.stamp(m['creation_time']).timestamp())<=int(finished.timestamp()),'I5_CURRENT_OUTPUT_METADATA_CHANGED')
    key=Path('C:/secure/veyviz-staging-runtime-retention-20261010-r01/cloud-runtime-retention.private.pem');require(key.is_file() and not key.is_symlink(),'I5_CURRENT_PRIVATE_KEY_REQUIRED')
    public=run([GCLOUD,'storage','cat','gs://veyviz-staging-release-evidence/release-evidence/stg133-20261010-r01/cloud-inputs/b4c1bc8a-b065-4d10-9a69-59683d59777f/assets/160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c.bin','--project=veyviz-staging'])
    members,chart=loader.authenticate(record(['storage','cat',capture_ref,'--project=veyviz-staging']),metadata(capture_ref),provider,descriptor,key.read_bytes(),public)
    current={'revision':descriptor['capture']['revision'],'valuesRaw':members['values.before.json'].decode(),'manifestRaw':members['manifest.before.yaml'].decode(),'hooksRaw':members['hooks.before.yaml'].decode(),'chartRaw':chart.decode(),'historyRaw':members['history.before.json'].decode(),'workloadsRaw':members['workloads.before.json'].decode()}
    script="const fs=require('node:fs');try{const p=JSON.parse(fs.readFileSync(0,'utf8'));const io=a=>{const k=JSON.stringify(a);if(!Object.prototype.hasOwnProperty.call(p.records,k))throw Error('I5_CURRENT_IO_REFUSED');return Buffer.from(p.records[k],'base64')};process.stdout.write(JSON.stringify(require(process.argv[1]).fetchAndVerify(p.descriptor,io,()=>Buffer.from(p.capture,'base64'))));}catch(e){const m=String(e.message).match(/^I5_CURRENT_[A-Z0-9_]+/);process.stdout.write(JSON.stringify({refused:m?m[0]:'I5_CURRENT_VERIFIER_REFUSED'}));}"
    payload=json.dumps({'descriptor':descriptor,'records':records,'capture':base64.b64encode(json.dumps(current,separators=(',',':')).encode()).decode()},separators=(',',':')).encode()
    child=subprocess.run(['node','-e',script,str(helper)],input=payload,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=90,check=True)
    verified=fresh_json(child.stdout)
    if type(verified) is dict and set(verified)=={'refused'}:raise ValueError(verified['refused'])
    require(type(verified) is dict and verified.get('kind')=='i5-current-prerequisite-binding-v1' and verified.get('descriptorSha256')==digest(json.dumps(descriptor,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()), 'I5_CURRENT_OFFICIAL_BINDING_CHANGED')
    return verified


def validate_i5_current_source_fixture_hint(hint):
    require(type(hint) is dict and set(hint)=={'privateMembers'} and type(hint['privateMembers']) is dict and set(hint['privateMembers'])=={'uri','generation','sha256','bytes'}, 'I5_CURRENT_SOURCE_FIXTURE_REQUIRED')
    obj=hint['privateMembers'];require(is_hash(obj['sha256']) and obj['uri']=='gs://veyviz-staging_cloudbuild/source/i5-original17-current/'+obj['sha256']+'.json' and re.fullmatch('[1-9][0-9]*',str(obj['generation'])) and type(obj['bytes']) is int and 0<obj['bytes']<=32<<20,'I5_CURRENT_SOURCE_FIXTURE_REFUSED')


def validate_i5_runtime_capture_descriptor(admission, recipe):
    require('currentPrerequisite' in admission and type(recipe) is dict and recipe.get('runtimeCaptureMembers')==admission.get('runtimeCaptureMembers') and type(admission.get('runtimeCaptureMembers')) is dict, 'I5_RUNTIME_CAPSULE_ADMISSION_CHANGED')
    try:validate_i5_current_source_fixture_hint({'privateMembers':admission['runtimeCaptureMembers']})
    except (KeyError,TypeError,ValueError) as error:raise ValueError('I5_RUNTIME_CAPSULE_REFUSED') from error


def validate_i5_runtime_capture_members(reference, binding, repo, revision, run):
    validate_i5_current_source_fixture_hint({'privateMembers':reference})
    import importlib.util
    relative='tools/deploy/i5-original17/current-runtime-capsule.py';path=repo/relative
    require(path.is_file() and not path.is_symlink() and path.read_bytes()==run(['git','-C',str(repo),'show',revision+':'+relative]), 'I5_RUNTIME_CAPSULE_SOURCE_CHANGED')
    spec=importlib.util.spec_from_file_location('i5_runtime_capsule',path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    try:native=module.verify(reference,binding,io=lambda args:run([GCLOUD,*args]))
    except (AssertionError,KeyError,TypeError,ValueError) as error:raise ValueError('I5_RUNTIME_CAPSULE_REFUSED') from error
    require(isinstance(native,bytes) and digest(native)==binding['capture']['workloadsSha256'],'I5_RUNTIME_CAPSULE_MEMBER_CHANGED')
    return True


def validate_i5_ledger_native(native, archive_pin, config_pin, phase):
    archive_sha = '938f0c6e838cff5e29f76bda89265670bd6ed2d262d1b5be0702fafa3aa5e4d5'
    config_sha = 'd0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5'
    require(digest(fresh_bytes(archive_pin)) == archive_sha and digest(fresh_bytes(config_pin)) == config_sha, 'I5_LEDGER_FROZEN_INPUT_CHANGED')
    source = {'bucket': 'veyviz-staging_cloudbuild', 'object': 'source/1793690800.434464-e2a6cac564704e56b19fe37c8a706f63.gz', 'generation': '1793690807760378'}
    require(native.get('id') == 'e1762bcd-3ca3-4b12-bcc6-9a8f9a930d05' and native.get('status') == 'SUCCESS' and native.get('projectId') == 'veyviz-staging' and native.get('source', {}).get('storageSource') == source and native.get('sourceProvenance', {}).get('resolvedStorageSource') == source, 'I5_LEDGER_NATIVE_SOURCE_REQUIRED')
    key = 'gs://' + source['bucket'] + '/' + source['object'] + '#' + source['generation']
    hashes = native['sourceProvenance'].get('fileHashes', {}).get(key, {}).get('fileHash', [])
    require(any(h.get('type') == 'SHA256' and base64.b64decode(h.get('value', ''), altchars=b'-_', validate=True).hex() == archive_sha for h in hashes), 'I5_LEDGER_OFFICIAL_ARCHIVE_HASH_REQUIRED')
    config = fresh_json(fresh_bytes(config_pin))
    def resolved(value):
        if isinstance(value, str):
            return value.replace('$$', '$').replace('${BUILD_ID}', native['id']).replace('$BUILD_ID', native['id'])
        if isinstance(value, list):
            return [resolved(item) for item in value]
        if isinstance(value, dict):
            return {key: resolved(item) for key, item in value.items()}
        return value
    steps = [{k: v for k, v in step.items() if k not in ['status', 'timing', 'pullTiming', 'exitCode']} for step in native.get('steps', [])]
    require(steps == resolved(config.get('steps', [])) and steps and all(step.get('status') == 'SUCCESS' for step in native['steps']), 'I5_LEDGER_NATIVE_RECIPE_CHANGED')
    expected = {'floor': 'sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee', 'active': 'sha256:fb58b785f361db07d4be309119649858a79c432bc46d677dc601bb852f3b2af6'}
    images = native.get('results', {}).get('images', [])
    require(len(images) == 2 and {image.get('digest') for image in images} == set(expected.values()) and all(image.get('name', '').split(':')[0] == 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/operations-ledger-service' for image in images), 'I5_LEDGER_NATIVE_IMAGES_CHANGED')
    return expected[phase]


def validate_i5_two_phase(inputs, admission, repo, now, run, expected_region='global', qualification_join=None, current_binding=None):
    fields = set('kind effectType project region canonicalEntryPoint rootReviewed runtimeEffectsAuthorized cloudRequest executorSourceRevision expectedOperatorAccount wrapperSha256 dispatcherSha256 controlSha256 issuedAt startNotAfter completeNotAfter source buildServiceAccount capsulePlan qualification'.split())
    if 'imageBinding' in admission:
        fields.add('imageBinding')
    require(set(admission) == fields and admission['effectType'] == I5_TWO_PHASE_EFFECT, 'I5_CAPSULE_CLOSED_ADMISSION_REQUIRED')
    require(admission['project'] == 'veyviz-staging' and admission['region'] == expected_region and admission['canonicalEntryPoint'] == WRAPPER and admission['rootReviewed'] is True and admission['runtimeEffectsAuthorized'] is True, 'I5_CAPSULE_TARGET_OR_REVIEW_REFUSED')
    require(admission['cloudRequest'] == {k: inputs[k] for k in ['uri', 'generation', 'sha256']} and is_hash(inputs['sha256']) and re.fullmatch(r'gs://veyviz-staging-release-evidence/[A-Za-z0-9._/-]+', inputs['uri']) and re.fullmatch(r'[0-9]+', inputs['generation']), 'I5_CAPSULE_REQUEST_PIN_REFUSED')
    require(is_hash(inputs['sourceRevision'], 40) and admission['executorSourceRevision'] == inputs['sourceRevision'] and admission['expectedOperatorAccount'] == inputs['caller'] and re.fullmatch(r'[A-Za-z0-9_.+@-]+', inputs['caller']), 'I5_CAPSULE_CALLER_REFUSED')
    require(run(['git', '-C', str(repo), 'rev-parse', 'HEAD']).decode().strip() == inputs['sourceRevision'], 'I5_CAPSULE_EXECUTOR_CHANGED')
    for field, relative in [('wrapperSha256', WRAPPER), ('dispatcherSha256', DISPATCHER), ('controlSha256', CONTROL)]:
        require(admission[field] == digest((repo / relative).read_bytes()), 'I5_CAPSULE_CONTROL_CHANGED')
    issued, start, complete = [datetime.datetime.fromisoformat(admission[k].replace('Z', '+00:00')) for k in ['issuedAt', 'startNotAfter', 'completeNotAfter']]
    require(issued <= now < start < complete and complete - issued <= datetime.timedelta(seconds=5400) and start - issued <= datetime.timedelta(seconds=930) and complete - now >= datetime.timedelta(seconds=4470), 'I5_CAPSULE_FINITE_LEASE_REFUSED')
    plan = fresh_json(fresh_bytes(admission['capsulePlan']))
    if current_binding is None:
        require(set(plan) == set('kind phase baselineRevision baselineHashes gatewayBaselineDigest images indexes guards operationBudget requestSha256 source floorClosure'.split()) and plan['kind'] == 'i5-257-two-phase-plan-v1' and plan['phase'] in ['floor', 'active'], 'I5_CAPSULE_PLAN_REFUSED')
    else:
        require(plan.get('kind')=='i5-original17-current-floor-plan-v1' and plan.get('phase')=='floor', 'I5_CURRENT_CLOSED_FLOOR_REQUIRED')
    selected_binding = None
    if 'imageBinding' in admission:
        require(type(plan['images']) is dict and set(plan['images']) == {'operations-ledger-service'} and type(plan['images']['operations-ledger-service']) is dict, 'I5_CAPSULE_IMAGE_OR_INDEX_SCOPE_CHANGED')
        selected_binding = validate_i5_image_binding(admission['imageBinding'], plan['images']['operations-ledger-service'], repo, inputs['sourceRevision'], run)
    if current_binding is not None:
        require(selected_binding is not None, 'I5_CURRENT_IMAGE_BINDING_REQUIRED')
        import importlib.util
        rel='tools/deploy/i5-original17/captured262.py';path=repo/rel
        require(path.is_file() and not path.is_symlink() and path.read_bytes()==run(['git','-C',str(repo),'show',inputs['sourceRevision']+':'+rel]), 'I5_CURRENT_PLAN_VALIDATOR_CHANGED')
        spec=importlib.util.spec_from_file_location('i5_current_shared_plan',path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        module.validate_plan_shape(plan,selected_binding,current_binding)
    require(plan['gatewayBaselineDigest'] == (I5_QUALIFIED_GATEWAY_BASELINE if selected_binding else 'sha256:b76e919bf1e4df91327f8b86576bff808a5650b9c58ebed799afc7bdf892698f'), 'I5_CAPSULE_GATEWAY_BASELINE_REQUIRED')
    require(plan['requestSha256'] == inputs['sha256'] and plan['source'] == admission['source'] and set(plan['baselineHashes']) == {'history', 'values', 'manifest', 'hooks', 'workloads', 'chart'} and all(is_hash(x) for x in plan['baselineHashes'].values()), 'I5_CAPSULE_BASELINE_BINDING_REQUIRED')
    require(plan['operationBudget'] == {'reserveSeconds': 4470, 'maximumPreEffectAgeSeconds': 930, 'helmTimeoutSeconds': 1800, 'rollbackTimeoutSeconds': 1800, 'hardDeadlineUtc': admission['completeNotAfter']}, 'I5_CAPSULE_RECOVERY_BUDGET_CHANGED')
    required_guards = I5_TWO_PHASE_GUARDS + (I5_ACTIVE_GUARDS if plan['phase'] == 'active' else ['zeroExistingReservationsBeforeFloor', 'floorCannotCreateReservations'])
    require(plan['guards'] == dict.fromkeys(required_guards, True), 'I5_CAPSULE_REQUIRED_GUARDS_MISSING')
    keys = {'operations-ledger-service'}
    require(type(plan['images']) is dict and set(plan['images']) == keys and plan['indexes'] == (I5_TWO_PHASE_INDEXES if plan['phase'] == 'floor' else []), 'I5_CAPSULE_IMAGE_OR_INDEX_SCOPE_CHANGED')
    for service, image in plan['images'].items():
        require(set(image) == {'fromDigest', 'toDigest', 'sourceRevision', 'providerNative', 'sourceArchive', 'buildConfig', 'reservationAdmissionEnabled'} and all(re.fullmatch(r'sha256:[a-f0-9]{64}', image[k]) for k in ['fromDigest', 'toDigest']) and image['fromDigest'] != image['toDigest'] and image['sourceRevision'] == (selected_binding['sourceRevision'] if selected_binding else 'f86c44ffb12efeffa08bbedd48aa6d777282cc8a'), 'I5_CAPSULE_IMAGE_TUPLE_REFUSED')
        expected_gate = plan['phase'] == 'active' if service == 'operations-ledger-service' else None
        require(image['reservationAdmissionEnabled'] is expected_gate, 'I5_CAPSULE_BAKED_GATE_REFUSED')
        native = fresh_json(fresh_bytes(image['providerNative']))
        if selected_binding:
            require(digest(fresh_bytes(image['sourceArchive'])) == '938f0c6e838cff5e29f76bda89265670bd6ed2d262d1b5be0702fafa3aa5e4d5', 'I5_LEDGER_FROZEN_MIGRATION_ARCHIVE_CHANGED')
            require(image['toDigest'] == selected_binding[plan['phase'] + 'Digest'], 'I5_SUCCESSOR_PHASE_DIGEST_CHANGED')
            if plan['phase'] == 'active':
                require(image['fromDigest'] == selected_binding['floorDigest'], 'I5_SUCCESSOR_ACTIVE_PREDECESSOR_CHANGED')
        else:
            require(validate_i5_ledger_native(native, image['sourceArchive'], image['buildConfig'], plan['phase']) == image['toDigest'], 'I5_CAPSULE_NATIVE_DIGEST_REQUIRED')
    ledger = plan['images']['operations-ledger-service']
    if plan['phase'] == 'floor':
        require(type(plan['baselineRevision']) is int and plan['baselineRevision'] > 257 and plan['floorClosure'] is None and ledger['fromDigest'] == 'sha256:36c2abb483b283d5c0cf82d2c50139572ec48ba0eca76878229242ac2bee8794', 'I5_CAPSULE_FLOOR_BASELINE_REFUSED')
    else:
        floor = fresh_json(fresh_bytes(plan['floorClosure']))
        require(floor.get('kind') == 'i5-compatible-floor-install-closure-v1' and floor.get('passed') is True and floor.get('revision') == plan['baselineRevision'] and type(plan['baselineRevision']) is int and plan['baselineRevision'] > 257 and floor.get('ledgerDigest') == ledger['fromDigest'] and floor.get('ledgerSourceRevision') == ledger['sourceRevision'] and floor.get('reservationAdmissionEnabled') is False, 'I5_CAPSULE_COMPATIBLE_FLOOR_REQUIRED')
    q = admission['qualification']
    require(set(q) == {'proof', 'providerNative'}, 'I5_CAPSULE_QUALIFICATION_PINS_REQUIRED')
    proof = fresh_json(fresh_bytes(q['proof']))
    provider = fresh_json(fresh_bytes(q['providerNative']))
    require(provider.get('status') == 'SUCCESS' and provider.get('projectId') == 'veyviz-staging' and re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', provider.get('id', '')) and provider.get('source', {}).get('connectedRepository') == {'repository': 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2', 'revision': inputs['sourceRevision']} and provider.get('steps') and all(s.get('status') == 'SUCCESS' for s in provider['steps']), 'I5_CAPSULE_INDEPENDENT_CLOUD_CHECK_REQUIRED')
    expected_proof = {'kind': 'i5-two-phase-capsule-qualification-v1', 'buildId': provider.get('id'), 'phase': plan['phase'], 'planSha256': admission['capsulePlan']['sha256'], 'requestSha256': inputs['sha256'], 'allOriginalGuardsQualified': True, 'invalidProviderCalls': 0, 'validProviderCalls': 1, 'bakedGateVerified': True, 'runtimeWrites': 0, 'indexScopeQualified': True, 'rollbackQualified': True}
    if selected_binding:
        expected_proof['imageBindingSha256'] = I5_QUALIFIED_LEDGER_BINDING_SHA256
    if qualification_join is not None:
        require(set(qualification_join) in ({'kind', 'stableQualificationPlanSha256'}, {'kind', 'stableQualificationPlanSha256', 'currentPrerequisiteSha256'}) and qualification_join['kind'] == 'i5-original17-source-qualification-v2' and is_hash(qualification_join['stableQualificationPlanSha256']), 'I5_ORIGINAL17_V2_JOIN_REQUIRED')
        del expected_proof['planSha256']
        expected_proof.update(qualification_join)
    require(proof == expected_proof, 'I5_CAPSULE_QUALIFIED_BYTES_JOIN_REFUSED')
    require(admission['source'] == {'connectedRepository': {'repository': 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2', 'revision': 'eb62eeb1e67c9424d347e3d6fee26c4a02fe90b5'}} and admission['buildServiceAccount'] == SCOPED_STAGING_ACCOUNT, 'I5_CAPSULE_ORIGINAL_CARRIER_REQUIRED')
    return selected_binding


def validate_i5_original17(inputs, admission, repo, now, run):
    require(set(admission) == (set('kind effectType project region canonicalEntryPoint rootReviewed runtimeEffectsAuthorized cloudRequest executorSourceRevision expectedOperatorAccount wrapperSha256 dispatcherSha256 controlSha256 issuedAt startNotAfter completeNotAfter source buildServiceAccount capsulePlan qualification recipe'.split()) | ({'imageBinding'} if 'imageBinding' in admission else set()) | ({'currentPrerequisite','runtimeCaptureMembers'} if 'currentPrerequisite' in admission else set())), 'I5_ORIGINAL17_CLOSED_ADMISSION_REQUIRED')
    legacy = dict(admission)
    legacy['kind'] = I5_TWO_PHASE_KIND
    recipe = legacy.pop('recipe')
    legacy.pop('currentPrerequisite', None)
    legacy.pop('runtimeCaptureMembers', None)
    require(type(recipe) is dict and set(recipe) == {'baseline', 'scope', 'originalRequest', 'qualificationOutput', 'executorTree', 'qualificationPlan'} | ({'representative259'} if fresh_json(fresh_bytes(recipe['baseline'])).get('baselineRevision') in (261,262) or 'currentPrerequisite' in admission else set()) | ({'captured262'} if fresh_json(fresh_bytes(recipe['baseline'])).get('baselineRevision') == 262 else set()) | ({'imageBinding'} if 'imageBinding' in admission else set()) | ({'currentPrerequisite','currentSourceFixture','runtimeCaptureMembers'} if 'currentPrerequisite' in admission else set()), 'I5_ORIGINAL17_RECIPE_REQUIRED')
    selected_binding = None
    if 'imageBinding' in admission:
        require(recipe['imageBinding'] == admission['imageBinding'], 'I5_ORIGINAL17_IMAGE_BINDING_CHANGED')
        selected_plan = fresh_json(fresh_bytes(admission['capsulePlan']))
        selected_binding = validate_i5_image_binding(admission['imageBinding'], selected_plan['images']['operations-ledger-service'], repo, inputs['sourceRevision'], run)
    current_binding = None
    if 'currentPrerequisite' in admission:
        validate_i5_current_source_fixture_hint(recipe['currentSourceFixture'])
        require(selected_binding is not None and recipe['currentPrerequisite']==admission['currentPrerequisite'], 'I5_CURRENT_ADMISSION_CHANGED')
        current_binding=validate_i5_current_prerequisite(admission['currentPrerequisite'],repo,inputs['sourceRevision'],run)
        validate_i5_runtime_capture_descriptor(admission,recipe)
        validate_i5_runtime_capture_members(admission['runtimeCaptureMembers'],current_binding,repo,inputs['sourceRevision'],run)
        actual_scope=fresh_json(fresh_bytes(recipe['scope']))
        current_sha=digest(json.dumps(current_binding,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode())
        require(actual_scope.get('currentPrerequisite')==current_binding and actual_scope.get('currentPrerequisiteSha256')==current_sha, 'I5_CURRENT_SCOPE_CHANGED')
        base=fresh_json(fresh_bytes(recipe['baseline']))
        require(current_binding['capture']['revision']==base['baselineRevision'] and all(current_binding['capture'][k]==base[k] for k in ('valuesSha256','manifestSha256','hooksSha256','chartSha256')), 'I5_CURRENT_BASELINE_CHANGED')
    import importlib.util
    qualifier_path = repo / 'tools/deploy/i5-original17/qualification.py'
    require(qualifier_path.is_file() and not qualifier_path.is_symlink() and qualifier_path.read_bytes() == run(['git', '-C', str(repo), 'show', inputs['sourceRevision'] + ':tools/deploy/i5-original17/qualification.py']), 'I5_ORIGINAL17_EXECUTOR_BYTES_CHANGED')
    spec = importlib.util.spec_from_file_location('i5_stable_plan', repo / 'tools/deploy/i5-original17/qualification.py')
    qualified = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(qualified)
    stable = qualified.stable_qualification_plan_sha256(fresh_bytes(recipe['qualificationPlan']), selected_binding, current_binding) if current_binding else qualified.stable_qualification_plan_sha256(fresh_bytes(recipe['qualificationPlan']), selected_binding) if selected_binding else qualified.stable_qualification_plan_sha256(fresh_bytes(recipe['qualificationPlan']))
    require((qualified.stable_qualification_plan_sha256(fresh_bytes(admission['capsulePlan']), selected_binding, current_binding) if current_binding else qualified.stable_qualification_plan_sha256(fresh_bytes(admission['capsulePlan']), selected_binding) if selected_binding else qualified.stable_qualification_plan_sha256(fresh_bytes(admission['capsulePlan']))) == stable, 'I5_ORIGINAL17_NONCLOCK_PLAN_CHANGED')
    validate_i5_two_phase(inputs, legacy, repo, now, run, expected_region='asia-south1', qualification_join={'kind':'i5-original17-source-qualification-v2', 'stableQualificationPlanSha256':stable, **({'currentPrerequisiteSha256':current_sha} if current_binding else {})}, current_binding=current_binding)
    require(is_hash(recipe['executorTree'], 40) and run(['git', '-C', str(repo), 'rev-parse', inputs['sourceRevision'] + '^{tree}']).decode().strip() == recipe['executorTree'], 'I5_ORIGINAL17_EXECUTOR_TREE_CHANGED')
    # Every executable assembler member must be the qualified executor Git bytes.
    members = ['qualification.py', 'build-vertical-config.py', 'assemble-original17-ledger.py', 'original17-step0-ledger.sh', 'original17-step2-ledger.mjs', 'original17-step3-ledger.sh', 'original17-step4-ledger.mjs', 'original17-step6-ledger.sh', 'original17-step8-ledger.sh', 'original17-step9-ledger.py', 'original17-step12-ledger.sh', 'original17-step16-ledger.cjs', 'original17-runtime-ledger.mjs', 'original17-verify-ledger-native.py', 'ledger-migration.cjs', 'ledger-compare.cjs', 'ledger-original17-adapter.cjs', 'original17-ledger-comparator.cjs', 'ledger-index-authority.json', 'i5-owner-read-floor.cjs'] + (['representative259.py', 'representative259.test.py', 'actual261.py', 'actual-floor-qualification.test.py', 'actual-floor-proof.py'] if 'representative259' in recipe else []) + (['capture-material.py','captured262.py','captured262-factory.py','captured262-qualification.test.py','captured262-proof.py','derive-captured-inputs.cjs','derive-ledger-scope.cjs','prepare-captured262-cloud-inputs.cjs'] if 'captured262' in recipe else [])
    if selected_binding:
        members += ['i5-successor-image-verifier.cjs', 'i5-ledger-image-binding.cjs']
    if current_binding:
        members += ['i5-current-prerequisite-verifier.cjs','captured262.py','capture-material.py']
    for member in members:
        relative = 'tools/deploy/i5-original17/' + member
        path = repo / relative
        require(path.is_file() and not path.is_symlink() and path.read_bytes() == run(['git', '-C', str(repo), 'show', inputs['sourceRevision'] + ':' + relative]), 'I5_ORIGINAL17_MEMBER_CHANGED')
    issued, start, complete = [datetime.datetime.fromisoformat(admission[k].replace('Z', '+00:00')) for k in ['issuedAt', 'startNotAfter', 'completeNotAfter']]
    require(start - issued <= datetime.timedelta(seconds=885) and complete - now >= datetime.timedelta(seconds=4515), 'I5_ORIGINAL17_RECOVERY_RESERVE_REQUIRED')
    plan = fresh_json(fresh_bytes(admission['capsulePlan']))
    require(plan['phase'] == 'floor', 'I5_ORIGINAL17_FLOOR_ONLY')
    baseline = fresh_json(fresh_bytes(recipe['baseline']))
    scope = fresh_json(fresh_bytes(recipe['scope']))
    if selected_binding:
        require(scope.get('imageBinding') == selected_binding and scope.get('imageBindingSha256') == I5_QUALIFIED_LEDGER_BINDING_SHA256, 'I5_ORIGINAL17_SCOPE_IMAGE_BINDING_CHANGED')
    require(baseline.get('baselineRevision') == plan['baselineRevision'] == scope.get('baselineRevision'), 'I5_ORIGINAL17_BASELINE_CHANGED')
    require(all(baseline.get(a) == plan['baselineHashes'][b] for a, b in [('valuesSha256','values'),('manifestSha256','manifest'),('hooksSha256','hooks'),('chartSha256','chart')]), 'I5_ORIGINAL17_BASELINE_HASH_CHANGED')
    require(digest(fresh_bytes(recipe['originalRequest'])) == '233f080e38e18686550a85cd420a299cfdba7d22773d3af4905eceef50a83aa3', 'I5_ORIGINAL17_SOURCE_CHANGED')

def validate_i5_original17_phase(inputs, admission, repo, now, run):
    fields = set('kind effectType project region canonicalEntryPoint rootReviewed runtimeEffectsAuthorized cloudRequest executorSourceRevision expectedOperatorAccount wrapperSha256 dispatcherSha256 controlSha256 issuedAt startNotAfter completeNotAfter source buildServiceAccount capsulePlan qualification recipe'.split())
    require(set(admission)==fields | ({'imageBinding'} if 'imageBinding' in admission else set()) | ({'currentPrerequisite','runtimeCaptureMembers'} if 'currentPrerequisite' in admission else set()) and admission['effectType']==I5_TWO_PHASE_EFFECT and admission['project']=='veyviz-staging' and admission['region']=='asia-south1' and admission['canonicalEntryPoint']==WRAPPER and admission['rootReviewed'] is True and admission['runtimeEffectsAuthorized'] is True, 'I5_PHASE_CLOSED_ADMISSION_REQUIRED')
    require(admission['cloudRequest']=={k:inputs[k] for k in ('uri','generation','sha256')} and is_hash(inputs['sha256']) and re.fullmatch(r'gs://veyviz-staging-release-evidence/[A-Za-z0-9._/-]+',inputs['uri']) and re.fullmatch(r'[0-9]+',inputs['generation']), 'I5_PHASE_REQUEST_PIN_REFUSED')
    require(is_hash(inputs['sourceRevision'],40) and admission['executorSourceRevision']==inputs['sourceRevision'] and admission['expectedOperatorAccount']==inputs['caller'] and re.fullmatch(r'[A-Za-z0-9_.+@-]+',inputs['caller']) and run(['git','-C',str(repo),'rev-parse','HEAD']).decode().strip()==inputs['sourceRevision'], 'I5_PHASE_EXECUTOR_CHANGED')
    for field,relative in [('wrapperSha256',WRAPPER),('dispatcherSha256',DISPATCHER),('controlSha256',CONTROL)]:require(admission[field]==digest((repo/relative).read_bytes()),'I5_PHASE_CONTROL_CHANGED')
    issued,start,complete=[datetime.datetime.fromisoformat(admission[k].replace('Z','+00:00')) for k in ('issuedAt','startNotAfter','completeNotAfter')]
    require(issued<=now<start<complete and complete-issued<=datetime.timedelta(seconds=5400) and start-issued<=datetime.timedelta(seconds=885) and complete-now>=datetime.timedelta(seconds=4515), 'I5_PHASE_RECOVERY_RESERVE_REQUIRED')
    require(admission['source']=={'connectedRepository':{'repository':'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2','revision':'eb62eeb1e67c9424d347e3d6fee26c4a02fe90b5'}} and admission['buildServiceAccount']==SCOPED_STAGING_ACCOUNT, 'I5_PHASE_CARRIER_CHANGED')
    recipe=admission['recipe'];require(type(recipe) is dict and set(recipe)=={'baseline','scope','originalRequest','qualificationOutput','executorTree','qualificationPlan','phaseInput','phaseManifest','producerRecipes','hooks','floorQualification'} | ({'imageBinding'} if 'imageBinding' in admission else set()) | ({'currentPrerequisite','currentSourceFixture','runtimeCaptureMembers'} if 'currentPrerequisite' in admission else set()), 'I5_PHASE_RECIPE_REQUIRED')
    selected_binding = None
    if 'imageBinding' in admission:
        require(recipe['imageBinding'] == admission['imageBinding'], 'I5_PHASE_IMAGE_BINDING_CHANGED')
        selected_binding = validate_i5_image_binding(admission['imageBinding'], None, repo, inputs['sourceRevision'], run)
    current_binding=None
    if 'currentPrerequisite' in admission:
        validate_i5_current_source_fixture_hint(recipe['currentSourceFixture'])
        require(selected_binding is not None and recipe['currentPrerequisite']==admission['currentPrerequisite'], 'I5_CURRENT_ADMISSION_CHANGED')
        current_binding=validate_i5_current_prerequisite(admission['currentPrerequisite'],repo,inputs['sourceRevision'],run)
        validate_i5_runtime_capture_descriptor(admission,recipe)
        validate_i5_runtime_capture_members(admission['runtimeCaptureMembers'],current_binding,repo,inputs['sourceRevision'],run)
        current_sha=digest(json.dumps(current_binding,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode())
    require(is_hash(recipe['executorTree'],40) and run(['git','-C',str(repo),'rev-parse',inputs['sourceRevision']+'^{tree}']).decode().strip()==recipe['executorTree'], 'I5_PHASE_TREE_CHANGED')
    import importlib.util
    relative='tools/deploy/i5-original17/qualification.py';path=repo/relative
    require(path.is_file() and not path.is_symlink() and path.read_bytes()==run(['git','-C',str(repo),'show',inputs['sourceRevision']+':'+relative]), 'I5_PHASE_QUALIFIER_CHANGED')
    spec=importlib.util.spec_from_file_location('i5_phase_qualification',path);qualified=importlib.util.module_from_spec(spec);spec.loader.exec_module(qualified)
    plan_raw=fresh_bytes(admission['capsulePlan']);plan=fresh_json(plan_raw);stable=qualified.stable_phase_plan_sha256(plan_raw, selected_binding) if selected_binding else qualified.stable_phase_plan_sha256(plan_raw)
    require((qualified.stable_phase_plan_sha256(fresh_bytes(recipe['qualificationPlan']), selected_binding) if selected_binding else qualified.stable_phase_plan_sha256(fresh_bytes(recipe['qualificationPlan'])))==stable and plan['requestSha256']==inputs['sha256'] and plan['source']==admission['source'] and plan['operationBudget']['hardDeadlineUtc']==admission['completeNotAfter'], 'I5_PHASE_PLAN_CHANGED')
    baseline=fresh_json(fresh_bytes(recipe['baseline']));scope_raw=fresh_bytes(recipe['scope']);scope=fresh_json(scope_raw);phase_raw=fresh_bytes(recipe['phaseInput']);packet=fresh_json(phase_raw)
    if selected_binding:
        require(scope.get('imageBinding') == selected_binding and scope.get('imageBindingSha256') == I5_QUALIFIED_LEDGER_BINDING_SHA256, 'I5_PHASE_SCOPE_IMAGE_BINDING_CHANGED')
    if current_binding:require(scope.get('currentPrerequisite')==current_binding and scope.get('currentPrerequisiteSha256')==current_sha, 'I5_CURRENT_SCOPE_CHANGED')
    require(scope.get('phase')==plan['phase'] and scope.get('baselineRevision')==plan['baselineRevision']==baseline.get('baselineRevision') and scope.get('overlay')==plan['overlay'] and scope.get('retainedJob')==plan['retainedJob'] and scope.get('phaseInputSha256')==digest(phase_raw), 'I5_PHASE_SCOPE_CHANGED')
    require(all(baseline.get(a)==plan['baselineHashes'][b] for a,b in [('valuesSha256','values'),('manifestSha256','manifest'),('hooksSha256','hooks'),('chartSha256','chart')]) and packet.get('baseline',{}).get('revision')==plan['baselineRevision'], 'I5_PHASE_BASELINE_CHANGED')
    require(all(packet['baseline'].get(k,{}).get('sha256')==plan['baselineHashes'][k] for k in ('history','values','manifest','hooks','workloads','chart')), 'I5_PHASE_BASELINE_CHANGED')
    if plan['phase']=='active':require(scope.get('baselineHashes')==plan['baselineHashes'] and scope.get('observationSha256')==plan['observationSha256'], 'I5_PHASE_ACTIVE_SCOPE_CHANGED')
    else:require(scope.get('floorMemberSha256')==plan['floorMemberSha256'], 'I5_PHASE_FLOOR_MEMBER_CHANGED')
    require(digest(fresh_bytes(recipe['originalRequest']))=='233f080e38e18686550a85cd420a299cfdba7d22773d3af4905eceef50a83aa3', 'I5_PHASE_ORIGINAL_CHANGED')
    manifest=fresh_json(fresh_bytes(recipe['phaseManifest']));required={'floorClosure'} if plan['phase']=='drain' else {'floorClosure','drainClosure','postDrainFloor'}
    require(set(manifest.get('members',{}))==required and type(recipe['producerRecipes']) is dict and set(recipe['producerRecipes'])==set(manifest.get('producers',{})), 'I5_PHASE_MEMBER_SET_CHANGED')
    require(manifest['members']['floorClosure'].get('producer')=='floor' and set(manifest['producers'])==({'floor'} if plan['phase']=='drain' else {'floor','drain'}), 'I5_PHASE_PRODUCER_SCOPE_CHANGED')
    if plan['phase']=='active':require(manifest['members']['drainClosure'].get('producer')=='drain' and manifest['members']['postDrainFloor'].get('producer')=='drain', 'I5_PHASE_PRODUCER_SCOPE_CHANGED')
    for producer in recipe['producerRecipes'].values():
        require(type(producer) is dict and set(producer)=={'baseline','scope','originalRequest','phaseInput','executorRevision','executorTree'} | ({'imageBinding'} if selected_binding else set()) | ({'currentPrerequisite','runtimeCaptureMembers'} if current_binding else set()) and producer['executorRevision']==inputs['sourceRevision'] and producer['executorTree']==recipe['executorTree'], 'I5_PHASE_PRODUCER_RECIPE_REQUIRED')
        if selected_binding:require(producer['imageBinding'] == admission['imageBinding'], 'I5_PHASE_PRODUCER_IMAGE_BINDING_CHANGED')
        if current_binding:require(producer['currentPrerequisite']==admission['currentPrerequisite'] and producer['runtimeCaptureMembers']==admission['runtimeCaptureMembers'], 'I5_CURRENT_PRODUCER_BINDING_CHANGED')
        for key in ('baseline','scope','originalRequest'):fresh_bytes(producer[key])
        if producer['phaseInput'] is not None:fresh_bytes(producer['phaseInput'])
    floor_fixture=recipe['floorQualification'];require(type(floor_fixture) is dict and set(floor_fixture)=={'baseline','scope','qualificationPlan','requestSha256'} and is_hash(floor_fixture['requestSha256']), 'I5_PHASE_FLOOR_FIXTURE_REQUIRED')
    for key in ('baseline','scope','qualificationPlan'):fresh_bytes(floor_fixture[key])
    require(type(admission['qualification']) is dict and set(admission['qualification'])=={'proof','providerNative'}, 'I5_PHASE_QUALIFICATION_REQUIRED')
    proof=fresh_json(fresh_bytes(admission['qualification']['proof']));provider=fresh_json(fresh_bytes(admission['qualification']['providerNative']))
    require(proof.get('kind')=='i5-original17-phase-source-qualification-v1' and proof.get('stableQualificationPlanSha256')==stable and proof.get('requestSha256')==inputs['sha256'] and proof.get('buildId')==provider.get('id') and provider.get('status')=='SUCCESS', 'I5_PHASE_QUALIFICATION_JOIN_REFUSED')
    if selected_binding:require(proof.get('imageBindingSha256') == I5_QUALIFIED_LEDGER_BINDING_SHA256, 'I5_PHASE_QUALIFIED_IMAGE_BINDING_CHANGED')
    if current_binding:require(proof.get('currentPrerequisiteSha256')==current_sha, 'I5_CURRENT_QUALIFICATION_CHANGED')


def verify_i5_original17_phase_custody(admission, repo, run):
    import importlib.util, tempfile
    recipe=admission['recipe'];revision=admission['executorSourceRevision'];root=Path(repo)
    def checked_module(name,relative):
        path=root/relative
        require(path.is_file() and not path.is_symlink() and path.read_bytes()==run(['git','-C',str(root),'show',revision+':'+relative]), 'I5_PHASE_GIT_MEMBER_CHANGED')
        spec=importlib.util.spec_from_file_location(name,path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
    qualifier=checked_module('i5_phase_qualification_checked','tools/deploy/i5-original17/qualification.py')
    custody=checked_module('i5_phase_custody_checked','tools/deploy/i5-original17/phase-custody.py')
    for relative in ('tools/deploy/i5-original17/derive-ledger-scope.cjs','tools/deploy/i5-original17/ledger-phase-scope.cjs'):
        path=root/relative;require(path.is_file() and not path.is_symlink() and path.read_bytes()==run(['git','-C',str(root),'show',revision+':'+relative]),'I5_PHASE_GIT_MEMBER_CHANGED')
    if 'imageBinding' in admission:
        for member in ('i5-ledger-image-binding.cjs', 'i5-successor-image-verifier.cjs'):
            relative='tools/deploy/i5-original17/'+member;path=root/relative
            require(path.is_file() and not path.is_symlink() and path.read_bytes()==run(['git','-C',str(root),'show',revision+':'+relative]), 'I5_PHASE_GIT_MEMBER_CHANGED')
    manifest=fresh_json(fresh_bytes(recipe['phaseManifest']))
    def producer(name,request,provider):
        return qualifier.verify_phase_producer_request(name,request,provider,recipe['producerRecipes'][name],repo,run,revision,report_owner_summary_check_steps_sha256)
    resolved=custody.verify_phase_members(manifest,run,producer,gcloud=GCLOUD)
    packet=fresh_json(fresh_bytes(recipe['phaseInput']));phase=packet['phase'];plan=fresh_json(fresh_bytes(admission['capsulePlan']))
    mapping=[('floorClosure','originalFloor','floorProvider','ledger-floor-closure.json')]
    if plan['phase']=='active':mapping += [('drainClosure','drainClosure','drainProvider','ledger-drain-closure.json'),('postDrainFloor','postDrainFloor','postDrainProvider','ledger-floor-closure.json')]
    evidence={}
    for name,member_key,binding_key,filename in mapping:
        item=resolved[name];raw=item['memberRaw'];require(isinstance(raw,bytes) and digest(raw)==item['memberSha256'] and phase[member_key]=={'raw':raw.decode('utf-8'),'sha256':item['memberSha256']}, 'I5_PHASE_CUSTODY_MEMBER_CHANGED')
        binding={'provider':{'sha256':item['providerSha256']},'officialProvider':{'sha256':item['providerSha256']},'request':{'sha256':item['requestSha256']},'envelope':{'sha256':item['envelopeSha256']},'envelopeMetadata':{'sha256':item['envelopeMetadataSha256']},'envelopeGeneration':item['envelopeGeneration'],'memberGeneration':item['memberGeneration']}
        require(phase[binding_key]==binding,'I5_PHASE_CUSTODY_BINDING_CHANGED')
        evidence[item['memberSha256']]={'filename':filename,'provider':item['provider'],'request':item['request'],'requestSha256':item['requestSha256'],'binding':binding}
    require(resolved['floorClosure']['memberSha256']==plan['floorMemberSha256'], 'I5_PHASE_FLOOR_MEMBER_CHANGED')
    if plan['phase']=='active':require(resolved['drainClosure']['memberSha256']==plan['drainMemberSha256'], 'I5_PHASE_DRAIN_MEMBER_CHANGED')
    js=r"""const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');const root=process.argv[1],args=process.argv.slice(2),proof=JSON.parse(fs.readFileSync(args.pop(),'utf8'));const verify=(binding,member,filename)=>{const row=proof[member.sha256];assert(row&&row.filename===filename);assert.deepStrictEqual(binding,row.binding);return {provider:row.provider,request:row.request,requestSha256:row.requestSha256}};process.argv=[process.execPath,path.join(root,'tools/deploy/i5-original17/derive-ledger-scope.cjs'),...args];require(process.argv[1]).derive(verify,proof.__currentPrerequisite??null);"""
    # Current evidence is fetched again by fixed official calls immediately before custody derivation.
    if 'currentPrerequisite' in admission:
        current=validate_i5_current_prerequisite(admission['currentPrerequisite'],root,revision,run)
        require(fresh_json(fresh_bytes(recipe['scope'])).get('currentPrerequisite')==current,'I5_CURRENT_SCOPE_CHANGED')
        evidence['__currentPrerequisite']=current
        descriptor=fresh_bytes(admission['currentPrerequisite'])
        js='process.env.I5_CURRENT_PREREQUISITE_DESCRIPTOR_B64='+json.dumps(base64.b64encode(descriptor).decode())+';process.env.I5_CURRENT_PREREQUISITE_DESCRIPTOR_SHA256='+json.dumps(digest(descriptor))+';'+js
    else:
        js='delete process.env.I5_CURRENT_PREREQUISITE_DESCRIPTOR_B64;delete process.env.I5_CURRENT_PREREQUISITE_DESCRIPTOR_SHA256;'+js
    # Bind the selected source explicitly; an ambient operator variable cannot select a different image.
    js = ('process.env.I5_SUCCESSOR_SELECTED_BINDING=' + json.dumps(recipe['imageBinding']['binding']['path']) + ';' if 'imageBinding' in admission else 'delete process.env.I5_SUCCESSOR_SELECTED_BINDING;') + js
    with tempfile.TemporaryDirectory(prefix='i5-phase-custody-') as tmp:
        evidence_path=Path(tmp)/'evidence.json';evidence_path.write_text(json.dumps(evidence,separators=(',',':')),encoding='utf-8');output=Path(tmp)/'scope.json'
        run(['node','-e',js,str(root),recipe['baseline']['path'],recipe['hooks']['path'],recipe['originalRequest']['path'],fresh_json(fresh_bytes(recipe['baseline']))['ledgerJobLeaseId'],str(output),recipe['phaseInput']['path'],str(evidence_path)])
        require(output.is_file() and output.read_bytes()==fresh_bytes(recipe['scope']), 'I5_PHASE_CUSTODY_SCOPE_CHANGED')
    return True


def validate_i5_original17_request(request, admission, repo, run=command):
    import importlib.util
    recipe = admission['recipe']
    baseline = fresh_json(fresh_bytes(recipe['baseline']))
    scope = fresh_bytes(recipe['scope'])
    original = fresh_bytes(recipe['originalRequest'])
    module_path = repo / 'tools/deploy/i5-original17/assemble-original17-ledger.py'
    require(module_path.is_file() and not module_path.is_symlink(), 'I5_ORIGINAL17_ASSEMBLER_REQUIRED')
    require(module_path.read_bytes() == run(['git', '-C', str(repo), 'show', admission['executorSourceRevision'] + ':tools/deploy/i5-original17/assemble-original17-ledger.py']), 'I5_ORIGINAL17_ASSEMBLER_SOURCE_CHANGED')
    spec = importlib.util.spec_from_file_location('i5_original17_assembler', module_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    try:
        phase_input = fresh_bytes(recipe['phaseInput']) if admission['kind'] == I5_ORIGINAL17_PHASE_KIND else None
        expected = module.assemble(baseline, scope, original, phase_input, recipe['imageBinding']['requestNative'], recipe.get('runtimeCaptureMembers')) if 'imageBinding' in recipe else module.assemble(baseline, scope, original, phase_input) if phase_input is not None else module.assemble(baseline, scope, original)
    except (AssertionError, KeyError, TypeError, ValueError) as exc:
        raise ValueError('I5_ORIGINAL17_DERIVATION_REFUSED') from exc
    require(request == expected, 'I5_ORIGINAL17_REQUEST_BODY_CHANGED')
    validate_i5_two_phase_request(request, admission)

def validate_i5_two_phase_request(request, admission):
    require(request.get('timeout') == '7200s' and not request.get('images') and not request.get('secrets') and not request.get('availableSecrets'), 'I5_CAPSULE_REQUEST_SCOPE_REFUSED')
    require([s.get('id') for s in request.get('steps', [])] == I5_TWO_PHASE_STEPS and all(not s.get('secretEnv') for s in request['steps']), 'I5_CAPSULE_ORIGINAL_17_STEPS_REQUIRED')
    require(request.get('source') == admission['source'] and request.get('serviceAccount') == admission['buildServiceAccount'], 'I5_CAPSULE_REQUEST_CARRIER_CHANGED')


def selected_reader_admission(repo, source_revision, run):
    import importlib.util
    relative = 'tools/deploy/count-reader-selected-admission.py'
    path = repo / relative
    require(path.is_file() and not path.is_symlink() and is_hash(source_revision, 40), 'D4_ADMISSION_HELPER_REQUIRED')
    require(run(['git', '-C', str(repo), 'rev-parse', 'HEAD']).decode().strip() == source_revision and path.read_bytes() == run(['git', '-C', str(repo), 'show', source_revision + ':' + relative]), 'D4_ADMISSION_HELPER_SOURCE_CHANGED')
    spec = importlib.util.spec_from_file_location('count_reader_selected_admission', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def current_producer_admission(repo, source_revision, run):
    import importlib.util
    relative = 'tools/deploy/i5-original17/current-producer-outer-admission.py'
    path = repo / relative
    require(path.is_file() and not path.is_symlink() and is_hash(source_revision, 40), 'I5_CURRENT_OUTER_HELPER_REQUIRED')
    require(run(['git', '-C', str(repo), 'rev-parse', 'HEAD']).decode().strip() == source_revision and path.read_bytes() == run(['git', '-C', str(repo), 'show', source_revision + ':' + relative]), 'I5_CURRENT_OUTER_HELPER_CHANGED')
    spec = importlib.util.spec_from_file_location('i5_current_producer_outer', path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


def validate(inputs, admission, repo, now, run=command):
    central = admission.get('kind') == 'central-connected-cloud-submission-v1'
    require(central == (inputs.get('centralConnectedOnly') is True), 'CENTRAL_EXPLICIT_MODE_REQUIRED')
    if central:
        import importlib.util
        path = repo / 'tools/deploy/central-connected-admission.py'
        require(path.is_file() and not path.is_symlink() and is_hash(inputs.get('sourceRevision'), 40), 'CENTRAL_ADMISSION_HELPER_REQUIRED')
        require(run(['git', '-C', str(repo), 'rev-parse', 'HEAD']).decode().strip() == inputs['sourceRevision'] and digest(path.read_bytes()) == digest(run(['git', '-C', str(repo), 'show', inputs['sourceRevision'] + ':tools/deploy/central-connected-admission.py'])), 'CENTRAL_ADMISSION_HELPER_SOURCE_CHANGED')
        spec = importlib.util.spec_from_file_location('central_connected_admission', path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        module.validate_central(inputs, admission, repo, now, run, GCLOUD, WRAPPER, DISPATCHER, CONTROL)
        return
    if admission.get('kind') == D4_SELECTED_KIND:
        selected_reader_admission(repo, inputs.get('sourceRevision'), run).validate_selected(inputs, admission, repo, now, run, GCLOUD, WRAPPER, DISPATCHER, CONTROL)
        return
    if admission.get('kind') == I5_CURRENT_PRODUCER_KIND:
        current_producer_admission(repo, inputs['sourceRevision'], run).validate_outer(inputs, admission, repo, now, run, GCLOUD, WRAPPER, DISPATCHER, CONTROL, report_owner_summary_check_steps_sha256)
        return
    if admission.get('kind') == I5_ORIGINAL17_PHASE_KIND:
        validate_i5_original17_phase(inputs, admission, repo, now, run)
        return
    if admission.get('kind') == I5_ORIGINAL17_KIND:
        validate_i5_original17(inputs, admission, repo, now, run)
        return
    if admission.get('kind') == I5_TWO_PHASE_KIND:
        validate_i5_two_phase(inputs, admission, repo, now, run)
        return
    if admission.get('kind') == FRESH_TRIAL_KIND:
        validate_fresh_trial(inputs, admission, repo, now, run)
        return
    bridge = admission.get('kind') == 'mobile-csa-bridge-cloud-submission-177-five-v1' and admission.get('effectType') == 'unchanged-me-csa-bridge'
    integrated = admission.get('kind') == 'mobile-finite-hub-correction-cloud-submission-177-five-v1' and admission.get('effectType') == 'finite-hub-corrective-functional'
    correction = integrated or (admission.get('kind') == 'mobile-runtime-controller-metadata-correction-cloud-submission-177-five-v1' and admission.get('effectType') == 'runtime-controller-chart-metadata-correction')
    phase = fcm_phase(admission)
    metadata_repair = admission.get('kind') == METADATA_REPAIR_KIND and admission.get('effectType') == METADATA_REPAIR_EFFECT
    me_image = admission.get('kind') == ME_IMAGE_KIND and admission.get('effectType') == ME_IMAGE_EFFECT
    reports_image = admission.get('kind') == REPORTS_IMAGE_KIND and admission.get('effectType') == REPORTS_IMAGE_EFFECT
    scoped_profile = admission.get('kind') in SCOPED_RUNTIME_PROFILES and admission.get('effectType') == SCOPED_RUNTIME_PROFILES[admission['kind']][1]
    operator_image = admission.get('kind') == OPERATOR_IMAGE_KIND and admission.get('effectType') == OPERATOR_IMAGE_EFFECT
    gateway_image = admission.get('kind') == GATEWAY_IMAGE_KIND and admission.get('effectType') == GATEWAY_IMAGE_EFFECT
    web_image = admission.get('kind') == WEB_IMAGE_KIND and admission.get('effectType') == WEB_IMAGE_EFFECT
    alerts_image = admission.get('kind') == ALERTS_IMAGE_KIND and admission.get('effectType') == ALERTS_IMAGE_EFFECT
    topology_image = admission.get('kind') == TOPOLOGY_IMAGE_KIND and admission.get('effectType') == TOPOLOGY_IMAGE_EFFECT
    iam_image = admission.get('kind') == IAM_IMAGE_KIND and admission.get('effectType') == IAM_IMAGE_EFFECT
    jpeg_image = admission.get('kind') == JPEG_PREVIEW_KIND and admission.get('effectType') == JPEG_PREVIEW_EFFECT
    workspace_image = admission.get('kind') == WORKSPACE_KIND and admission.get('effectType') == WORKSPACE_EFFECT
    owner_summary_image = workspace_image or (admission.get('kind') == HELD_FIVE_KIND and admission.get('effectType') == HELD_FIVE_EFFECT) or (admission.get('kind') == REPORT_OWNER_SUMMARY_KIND and admission.get('effectType') == REPORT_OWNER_SUMMARY_EFFECT)
    bundle_image = admission.get('kind') == SETUP_BUNDLE_KIND and admission.get('effectType') == SETUP_BUNDLE_EFFECT
    operator_image = operator_image or owner_summary_image or jpeg_image or bundle_image or iam_image or gateway_image or web_image or alerts_image or topology_image
    require(bridge or correction or phase or metadata_repair or me_image or reports_image or operator_image or scoped_profile, 'BRIDGE_EFFECT_KIND_REFUSED')
    method = admission.get('qualificationMethod')
    require((not phase and not metadata_repair and method is None) or (correction and method == FRESH_CORRECTION) or (integrated and method == DIAGNOSTIC_CORRECTION) or (phase and method in [FCM_PHASE_METHOD, FCM_CONDITIONAL_METHOD, FCM_CURRENT179_METHOD, FCM_CURRENT_CLEANUP_METHOD, FCM_CURRENT_RECOVERY_METHOD]) or (metadata_repair and method == METADATA_REPAIR_METHOD), 'CORRECTION_QUALIFICATION_METHOD_REFUSED')
    require(not integrated or (method in [FRESH_CORRECTION, DIAGNOSTIC_CORRECTION] and admission.get('effectScope') in [INTEGRATED_SCOPE, GATE_SCOPE]), 'CORRECTION_INTEGRATED_METHOD_REQUIRED')
    gate = admission.get('effectScope') == GATE_SCOPE
    require(not gate or (integrated and method == DIAGNOSTIC_CORRECTION), 'CORRECTION_GATE_DIAGNOSTIC_METHOD_REQUIRED')
    require(all(admission.get(k) == v for k, v in {'project': 'veyviz-staging', 'region': 'global', 'canonicalEntryPoint': WRAPPER}.items()), 'BRIDGE_FIXED_TARGET_SCOPE_REFUSED')
    require(admission.get('rootReviewed') is True and admission.get('runtimeEffectsAuthorized') is True, 'BRIDGE_ROOT_ADMISSION_REFUSED')
    require(admission.get('cloudRequest') == {k: inputs[k] for k in ['uri', 'generation', 'sha256']} and is_hash(inputs['sha256']), 'BRIDGE_REQUEST_PIN_REFUSED')
    require(re.fullmatch(r'gs://veyviz-staging-release-evidence/[A-Za-z0-9._/-]+', inputs['uri']) and re.fullmatch(r'[0-9]+', inputs['generation']), 'BRIDGE_IMMUTABLE_REQUEST_REQUIRED')
    require(is_hash(inputs['sourceRevision'], 40) and inputs['sourceRevision'] == admission.get('executorSourceRevision') and inputs['caller'] == admission.get('expectedOperatorAccount') and re.fullmatch(r'[A-Za-z0-9_.+@-]+', inputs['caller']), 'BRIDGE_CALLER_SOURCE_REFUSED')
    require(run(['git', '-C', str(repo), 'rev-parse', 'HEAD']).decode().strip() == inputs['sourceRevision'], 'BRIDGE_EXECUTOR_REVISION_CHANGED')
    for field, relative in [('wrapperSha256', WRAPPER), ('dispatcherSha256', DISPATCHER), ('controlSha256', CONTROL)]:
        require(is_hash(admission.get(field)) and digest((repo / relative).read_bytes()) == admission[field], 'BRIDGE_EXECUTOR_BYTES_CHANGED')
    dates = []
    for key in ['issuedAt', 'startNotAfter', 'completeNotAfter']:
        value = admission.get(key)
        require(isinstance(value, str) and value.endswith('Z'), 'BRIDGE_UTC_LEASE_REQUIRED')
        dates.append(datetime.datetime.fromisoformat(value.replace('Z', '+00:00')))
    issued, start, complete = dates
    minimum_reserve = datetime.timedelta(seconds=ANALYTICS_ONLY_RESERVE_SECONDS if admission['kind'] == ANALYTICS_ONLY_KIND else SCOPED_MINIMUM_RESERVE_SECONDS) if scoped_profile else datetime.timedelta(minutes=100 if workspace_image and admission['imageUpdate']['workspace']['phase'] == 'owners' else 12 if web_image and analytics_web_images(admission.get('imageUpdate', {}).get('images')) else 65 if owner_summary_image or jpeg_image or bundle_image or gateway_image or web_image or alerts_image or topology_image or iam_image else 160 if operator_image else 40)
    scoped_cap = ANALYTICS_ONLY_COMPLETE_NOT_AFTER if admission['kind'] == ANALYTICS_ONLY_KIND else AI_INTAKE_COMPLETE_NOT_AFTER if admission['kind'] == CURRENT_APPLICATION_FIVE_KIND and ai_intake_images(admission.get('imageUpdate', {}).get('images')) else REPORT_MODEL_COMPLETE_NOT_AFTER if admission['kind'] == CURRENT_APPLICATION_FIVE_KIND and reports_model_images(admission.get('imageUpdate', {}).get('images')) else SCOPED_COMPLETE_NOT_AFTER
    require(issued <= now < start and datetime.timedelta(0) < start - issued <= datetime.timedelta(minutes=29) and start < complete <= issued + datetime.timedelta(minutes=120 if workspace_image else 180 if operator_image and not (owner_summary_image or jpeg_image or bundle_image or gateway_image or web_image or alerts_image or topology_image or iam_image) else 90 if me_image or reports_image or operator_image or scoped_profile else 60) and complete - now >= minimum_reserve and (not scoped_profile or complete <= scoped_cap) and (not (web_image and analytics_web_images(admission.get('imageUpdate', {}).get('images'))) or complete <= ANALYTICS_WEB_COMPLETE_NOT_AFTER), 'BRIDGE_FINITE_LEASE_REFUSED')
    qualification = admission.get('qualification', {})
    require(re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', qualification.get('buildId', '')) and is_hash(qualification.get('proofSha256')), 'BRIDGE_QUALIFICATION_BINDING_REQUIRED')
    proof_bytes = Path(qualification['proofPath']).read_bytes()
    require(digest(proof_bytes) == qualification['proofSha256'], 'BRIDGE_QUALIFICATION_BYTES_CHANGED')
    proof = fresh_json(proof_bytes) if me_image or reports_image or operator_image or scoped_profile else json.loads(proof_bytes)
    if scoped_profile:
        validate_scoped_mobile_profile(admission, qualification, proof, repo)
    elif operator_image:
        validate_operator_image_only(admission, qualification, proof, repo)
    elif reports_image:
        validate_reports_image_only(admission, qualification, proof)
    elif me_image:
        validate_me_image_only(admission, qualification, proof)
    elif metadata_repair:
        validate_current_metadata_repair(admission, qualification, proof)
    elif phase:
        validate_fcm_phase(admission, qualification, proof, phase, now)
    elif bridge:
        require(proof.get('buildId') == qualification['buildId'] and proof.get('providerStatus') == 'SUCCESS' and all(proof.get(k) is True for k in ['qualificationPassed', 'exactRequestedStepsJoinedAfterStandardSubstitution', 'originalControlPinsJoined', 'mandatoryOriginalProofGatePassed', 'retentionAllUploadsAndReceiptPassed']), 'BRIDGE_SUCCESSFUL_ORIGINAL_QUALIFICATION_REQUIRED')
        require(proof.get('canonicalPolicyProofCount') == 5 and all(proof.get(k) is False for k in ['liveBridgeAssertionPassed', 'runtimeEffectsAuthorized']) and all(type(proof.get(k)) is int and proof[k] == 0 for k in ['runtimeMutations', 'providerRequests', 'sendRequests']), 'BRIDGE_QUALIFICATION_SCOPE_REFUSED')
    else:
        if method == DIAGNOSTIC_CORRECTION:
            require(proof.get('buildId') == qualification['buildId'] and proof.get('providerStatus') == 'FAILURE', 'CORRECTION_DIAGNOSTIC_PROVIDER_FAILURE_REQUIRED')
            validate_integrated_diagnostic(qualification, proof, admission['effectScope'])
        elif method == FRESH_CORRECTION:
            require(proof.get('buildId') == qualification['buildId'] and proof.get('providerStatus') == 'SUCCESS', 'CORRECTION_SUCCESSFUL_CAPTURE_PROVIDER_REQUIRED')
            validate_fresh_correction(qualification, proof, now, integrated)
        else:
            require(proof.get('buildId') == qualification['buildId'] and proof.get('providerStatus') == 'SUCCESS' and all(proof.get(k) is True for k in ['correctionQualificationPassed', 'exactRequestedStepsJoinedAfterStandardSubstitution', 'originalControlPinsJoined', 'mandatoryCorrectionProofGatePassed', 'retentionAllUploadsAndReceiptPassed', 'sourceDefinedMetadataOnly', 'allCorrectedUidsMatched', 'controllerImageOnly', 'controllerImageQualificationPassed', 'completeLiveInventoryUnchanged']), 'CORRECTION_SUCCESSFUL_NAMED_QUALIFICATION_REQUIRED')
        require(proof.get('canonicalPolicyProofCount') == 5 and proof.get('correctedConfigMapCount') == (4 if gate else 3) and proof.get('completeLiveInventoryCount') == 271 and proof.get('uniqueIdentityCount') == 270 and all(proof.get(k) is False for k in ['originalBridgeOraclePassed', 'runtimeEffectsAuthorized', 'liveCorrectionAssertionPassed']) and all(type(proof.get(k)) is int and proof[k] == 0 for k in ['runtimeMutations', 'providerRequests', 'sendRequests']), 'CORRECTION_QUALIFICATION_SCOPE_REFUSED')
        expected = admission.get('correction', {})
        require(re.fullmatch(r'asia-south1-docker\.pkg\.dev/veyviz-staging/veyviz/runtime-config-controller@sha256:[a-f0-9]{64}', expected.get('controllerImage', '')) and is_hash(expected.get('controllerSourceCommit'), 40) and all(is_hash(expected.get(k)) for k in ['controllerImageQualificationReceiptSha256', 'correctionBindingSha256', 'correctedIdentityUidSetSha256', 'qualificationSourceArchiveSha256', 'qualifiedControlSetSha256']), 'CORRECTION_FIXED_SOURCE_IMAGE_REQUIRED')
        require(all(proof.get(k) == expected[k] for k in ['controllerImage', 'controllerSourceCommit', 'controllerImageQualificationReceiptSha256', 'correctionBindingSha256', 'correctedIdentityUidSetSha256']) and proof.get('sourceArchiveSha256') == expected['qualificationSourceArchiveSha256'] and proof.get('qualifiedControlSetSha256') == expected['qualifiedControlSetSha256'], 'CORRECTION_QUALIFIED_CAPSULE_JOIN_REFUSED')
        capsule_binding = admission.get('correctionLiveSourceProof', {})
        require(is_hash(capsule_binding.get('sha256')) and isinstance(capsule_binding.get('path'), str), 'CORRECTION_LIVE_MEMBER_PROOF_REQUIRED')
        capsule_bytes = Path(capsule_binding['path']).read_bytes()
        require(digest(capsule_bytes) == capsule_binding['sha256'], 'CORRECTION_LIVE_MEMBER_PROOF_CHANGED')
        capsule = json.loads(capsule_bytes)
        capsule_kind = 'finite-hub-correction-fresh177-live-capsule-source-proof-v1' if integrated else ('finite-controller-correction-fresh177-live-capsule-source-proof-v1' if method == FRESH_CORRECTION else 'finite-controller-correction-live-capsule-source-proof-v1')
        member_flag = 'freshReadSourceControlMembersByteEqual' if method in [FRESH_CORRECTION, DIAGNOSTIC_CORRECTION] else 'allQualifiedEngineSourceControlMembersByteEqual'
        require(capsule.get('kind') == capsule_kind and all(capsule.get(k) is True for k in [member_flag, 'allOriginalProofBindingsJoined']) and capsule.get('qualificationSourceArchiveSha256') == expected['qualificationSourceArchiveSha256'] and capsule.get('qualifiedControlSetSha256') == expected['qualifiedControlSetSha256'] and capsule.get('qualificationProofSha256') == qualification['proofSha256'] and capsule.get('qualificationBuildId') == qualification['buildId'] and capsule.get('liveSourceArchiveSha256') == admission.get('sourceArchiveSha256') and capsule.get('liveSource') == admission.get('source'), 'CORRECTION_SEPARATE_LIVE_CAPSULE_SOURCE_JOIN_REFUSED')
        if integrated:
            # Admission binds the conditional Cloud gate; its combined replay has not run yet.
            scope_binding = admission.get('integratedScope', {})
            require(is_hash(scope_binding.get('sha256')) and isinstance(scope_binding.get('path'), str), 'CORRECTION_INTEGRATED_SCOPE_REQUIRED')
            scope_raw = Path(scope_binding['path']).read_bytes()
            require(digest(scope_raw) == scope_binding['sha256'] == proof.get('integratedScopeSha256') == capsule.get('integratedScopeSha256'), 'CORRECTION_INTEGRATED_SCOPE_JOIN_REFUSED')
            scope = json.loads(scope_raw)
            require(scope.get('effectScope') == admission['effectScope'] and scope.get('baselineRevision') == 177 and scope.get('rootReviewed') is True and scope.get('mandatoryCombinedOrderedGateRequired') is True and scope.get('combinedTargetQualified') is False and scope.get('sendAuthorized') is False, 'CORRECTION_INTEGRATED_CONDITIONAL_SCOPE_REQUIRED')
            if gate:
                validate_gate_scope(scope)
                validate_gate_policy(admission, proof, scope, capsule, expected)
            require(is_hash(scope.get('preEffectControlSetSha256')) and scope['preEffectControlSetSha256'] == capsule.get('integratedPreEffectControlSetSha256'), 'CORRECTION_INTEGRATED_GATE_CONTROL_JOIN_REFUSED')
            if method == DIAGNOSTIC_CORRECTION:
                require(scope.get('mandatoryPreEffectGateRequired') is True and all(capsule.get(k) == proof.get(k) for k in ['captureReceiptSha256', 'diagnosticInterpretationSha256', 'privateBundleSha256']), 'CORRECTION_DIAGNOSTIC_CAPSULE_JOIN_REFUSED')
    source = admission.get('source', {}).get('storageSource', {})
    require(source.get('bucket') == 'veyviz-staging_cloudbuild' and isinstance(source.get('object'), str) and source['object'].startswith('source/') and re.fullmatch(r'[0-9]+', source.get('generation', '')) and is_hash(admission.get('sourceArchiveSha256')), 'BRIDGE_SOURCE_ARCHIVE_REQUIRED')
    require(isinstance(admission.get('buildServiceAccount'), str) and re.fullmatch(r'projects/[^/]+/serviceAccounts/[^/]+@veyviz-staging\.iam\.gserviceaccount\.com', admission['buildServiceAccount']), 'BRIDGE_BUILD_CALLER_REQUIRED')


def post(request_bytes, token, region='global'):
    require(region in ['global', 'asia-south1'], 'BRIDGE_POST_REGION_REFUSED')
    endpoint = ENDPOINT if region == 'global' else 'https://cloudbuild.googleapis.com/v1/projects/veyviz-staging/locations/asia-south1/builds?projectId=veyviz-staging'
    request = urllib.request.Request(endpoint, data=request_bytes, headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'}, method='POST')
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)



SUBMISSION_REFUSAL_CODES = frozenset(['I5_OUTER_CACHE_CHANGED', 'BRIDGE_ACTIVE_CALLER_CHANGED', 'BRIDGE_ADMISSION_BYTES_CHANGED', 'BRIDGE_BUILD_CALLER_REQUIRED', 'BRIDGE_CALLER_SOURCE_REFUSED', 'BRIDGE_CANONICAL_CALLER_REQUIRED', 'BRIDGE_CLOUD_CREDENTIAL_UNAVAILABLE', 'BRIDGE_EFFECT_KIND_REFUSED', 'BRIDGE_EXECUTE_FLAG_REFUSED', 'BRIDGE_EXECUTOR_BYTES_CHANGED', 'BRIDGE_EXECUTOR_REVISION_CHANGED', 'BRIDGE_FINITE_LEASE_REFUSED', 'BRIDGE_FIXED_CLOUD_REQUEST_CHANGED', 'BRIDGE_FIXED_TARGET_SCOPE_REFUSED', 'BRIDGE_IMMUTABLE_REQUEST_REQUIRED', 'BRIDGE_POST_REGION_REFUSED', 'BRIDGE_PRIOR_SUBMISSION_REQUIRES_ROOT_RECONCILIATION', 'BRIDGE_QUALIFICATION_BINDING_REQUIRED', 'BRIDGE_QUALIFICATION_BYTES_CHANGED', 'BRIDGE_QUALIFICATION_SCOPE_REFUSED', 'BRIDGE_REQUEST_BYTES_CHANGED', 'BRIDGE_REQUEST_PIN_REFUSED', 'BRIDGE_ROOT_ADMISSION_REFUSED', 'BRIDGE_SOURCE_ARCHIVE_REQUIRED', 'BRIDGE_SUCCESSFUL_ORIGINAL_QUALIFICATION_REQUIRED', 'BRIDGE_UTC_LEASE_REQUIRED', 'I5_CURRENT_ADMISSION_CHANGED', 'I5_CURRENT_ARCHIVE_REQUIRED', 'I5_CURRENT_BASELINE_CHANGED', 'I5_CURRENT_CAPTURE_IMPORT_SOURCE_CHANGED', 'I5_CURRENT_CAPTURE_LOADER_SOURCE_CHANGED', 'I5_CURRENT_CLOSED_FLOOR_REQUIRED', 'I5_CURRENT_DESCRIPTOR_REQUIRED', 'I5_CURRENT_DUPLICATE_INPUT_REFUSED', 'I5_CURRENT_IMAGE_BINDING_REQUIRED', 'I5_CURRENT_OFFICIAL_BINDING_CHANGED', 'I5_CURRENT_OUTER_FINAL_REQUEST_CHANGED', 'I5_CURRENT_OUTER_HELPER_CHANGED', 'I5_CURRENT_OUTER_HELPER_REQUIRED', 'I5_CURRENT_OUTPUT_METADATA_CHANGED', 'I5_CURRENT_PIN_REFUSED', 'I5_CURRENT_PIN_REQUIRED', 'I5_CURRENT_PLAN_VALIDATOR_CHANGED', 'I5_CURRENT_PRIVATE_KEY_REQUIRED', 'I5_CURRENT_PRODUCER_BINDING_CHANGED', 'I5_CURRENT_PRODUCER_REQUIRED', 'I5_CURRENT_QUALIFICATION_CHANGED', 'I5_CURRENT_RUN_REFUSED', 'I5_CURRENT_SCOPE_CHANGED', 'I5_CURRENT_SOURCE_FIXTURE_REFUSED', 'I5_CURRENT_SOURCE_FIXTURE_REQUIRED', 'I5_CURRENT_SOURCE_REQUIRED', 'I5_CURRENT_SOURCE_TREE_CHANGED', 'I5_CURRENT_VERIFIER_SOURCE_CHANGED', 'I5_OUTER_ACTIVE_BUILD_REFUSED', 'I5_OUTER_ADMISSION_KIND', 'I5_OUTER_AUTHORITY_CHANGED', 'I5_OUTER_CALLER_CHANGED', 'I5_OUTER_CLOUD_EXECUTOR_INPUT_CHANGED', 'I5_OUTER_CONTROL_CHANGED', 'I5_OUTER_DUPLICATE_KEY', 'I5_OUTER_EVIDENCE_BYTES', 'I5_OUTER_EVIDENCE_METADATA', 'I5_OUTER_EXECUTOR_CHANGED', 'I5_OUTER_EXECUTOR_ORACLE_CHANGED', 'I5_OUTER_EXECUTOR_PROVIDER_REQUIRED', 'I5_OUTER_EXECUTOR_REQUEST_CHANGED', 'I5_OUTER_EXPECTED_INDEX_CHANGED', 'I5_OUTER_INNER_LEASE_CHANGED', 'I5_OUTER_JOURNAL_OWNER_CHANGED', 'I5_OUTER_JOURNAL_PATH_CHANGED', 'I5_OUTER_LEASE_CHANGED', 'I5_OUTER_METADATA_CHANGED', 'I5_OUTER_MODULE_SOURCE_CHANGED', 'I5_OUTER_OBJECT_CHANGED', 'I5_OUTER_PARTIAL_REQUEST_CHANGED', 'I5_OUTER_PRIOR_REQUEST_CHANGED', 'I5_OUTER_PRIOR_RUN_REFUSED', 'I5_OUTER_PRIOR_SET_CHANGED', 'I5_OUTER_PRIOR_SOURCE_CHANGED', 'I5_OUTER_PROVIDER_CHANGED', 'I5_OUTER_PROVIDER_OPTIONS_CHANGED', 'I5_OUTER_PROVIDER_STAGE_CHANGED', 'I5_OUTER_PROVIDER_STEPS_CHANGED', 'I5_OUTER_PYTHON_ORACLE', 'I5_OUTER_QUALIFICATION_CHANGED', 'I5_OUTER_QUALIFICATION_STATUS', 'I5_OUTER_QUALIFICATION_SUMMARY_CHANGED', 'I5_OUTER_RECIPE_CHANGED', 'I5_OUTER_REFERENCE_CHANGED', 'I5_OUTER_REFERENCE_ORACLE_CHANGED', 'I5_OUTER_REQUEST_BYTES_CHANGED', 'I5_OUTER_REQUEST_METADATA_CHANGED', 'I5_OUTER_REQUEST_PIN_CHANGED', 'I5_OUTER_REQUEST_RECONSTRUCTION_CHANGED', 'I5_OUTER_TAP_ORACLE', 'I5_OUTER_TARGET_CHANGED', 'I5_OUTER_UTC_REQUIRED'])
SUBMISSION_REFUSAL_STAGES = frozenset(['initial_validation','final_validation','producer_final_validation','final_request','producer_pre_intent_lease','producer_pre_post_lease','exclusive_intent','post'])

def safe_submission_refusal(error, diagnostic, observed=None):
    diagnostic = diagnostic or {}
    observed = observed or clock()
    def passed(field, reserve=0):
        try:
            raw_deadline = diagnostic.get(field)
            if type(raw_deadline) is not str:
                return None
            deadline = datetime.datetime.fromisoformat(raw_deadline.replace('Z','+00:00'))
            return observed >= deadline if not reserve else (deadline-observed).total_seconds() >= reserve
        except (KeyError, TypeError, ValueError):
            return None
    code = error.args[0] if type(error) is ValueError and len(error.args)==1 and type(error.args[0]) is str and error.args[0] in SUBMISSION_REFUSAL_CODES else 'unclassified'
    post_kind, post_status = None, None
    if diagnostic.get('stage') == 'post':
        if isinstance(error, urllib.error.HTTPError):
            post_kind = 'http_error'
            post_status = error.code if type(error.code) is int and 100 <= error.code <= 599 else None
        elif isinstance(error, urllib.error.URLError):
            post_kind = 'url_error'
        elif isinstance(error, TimeoutError):
            post_kind = 'timeout'
        else:
            post_kind = 'other'
    return {'kind':'canonical-submission-refusal-v1','stage':diagnostic.get('stage') if diagnostic.get('stage') in SUBMISSION_REFUSAL_STAGES else 'unclassified',
        'code':code,'elapsedSeconds':round(max(0,time.monotonic()-diagnostic.get('started',time.monotonic())),3),
        'startNotAfterPassed':passed('startNotAfter'),'recoveryReserveRemaining':passed('completeNotAfter',8670),
        'intentCreated':diagnostic.get('intentCreated') is True,'postStarted':diagnostic.get('postStarted') is True,
        'postFailureKind':post_kind,'postHttpStatus':post_status}

def submit(inputs, repo, run=command, send=post, now=clock, diagnostic=None):
    admission_path = Path(inputs['admissionPath'])
    admission_bytes = admission_path.read_bytes()
    require(is_hash(inputs['admissionSha256']) and digest(admission_bytes) == inputs['admissionSha256'], 'BRIDGE_ADMISSION_BYTES_CHANGED')
    admission = json.loads(admission_bytes)
    if diagnostic is not None:
        diagnostic.update(i5Current=admission.get('kind')==I5_CURRENT_PRODUCER_KIND, started=time.monotonic(), startNotAfter=admission.get('startNotAfter'), completeNotAfter=admission.get('completeNotAfter'), intentCreated=False, postStarted=False)
    def stage(name):
        if diagnostic is not None:
            diagnostic['stage'] = name
    stage('initial_validation')
    if admission.get('kind') == I5_CURRENT_PRODUCER_KIND:
        run = current_producer_admission(repo, inputs['sourceRevision'], run).scoped_evidence_run(run)
    validate(inputs, admission, repo, now(), run)
    # Central preview includes read-only provider and immutable source checks.
    if not inputs['execute']:
        return {'preview': True, 'requestFetched': admission['kind'] in ['central-connected-cloud-submission-v1', I5_CURRENT_PRODUCER_KIND], 'submitted': False, 'runtimeEffectsExecutedLocally': 0}
    require(run([GCLOUD, 'auth', 'list', '--filter=status:ACTIVE', '--format=value(account)']).decode().strip() == inputs['caller'], 'BRIDGE_ACTIVE_CALLER_CHANGED')
    request_bytes = run([GCLOUD, 'storage', 'cat', inputs['uri'] + '#' + inputs['generation']])
    require(digest(request_bytes) == inputs['sha256'], 'BRIDGE_REQUEST_BYTES_CHANGED')
    request = json.loads(request_bytes)
    fresh_trial = admission['kind'] == FRESH_TRIAL_KIND
    require(request.get('source') == admission['source'] and request.get('serviceAccount') == admission['buildServiceAccount'] and request.get('timeout') == ('10800s' if admission['kind'] == I5_CURRENT_PRODUCER_KIND else '7200s' if admission['kind'] in [I5_TWO_PHASE_KIND, I5_ORIGINAL17_KIND, I5_ORIGINAL17_PHASE_KIND] else workspace_cloud_timeout(admission['imageUpdate']['workspace']) if admission['kind'] == WORKSPACE_KIND else '1800s' if fresh_trial else '9000s' if admission['kind'] in [OPERATOR_IMAGE_KIND, 'central-connected-cloud-submission-v1'] else '1080s' if admission['kind'] == ANALYTICS_ONLY_KIND or admission['kind'] == WEB_IMAGE_KIND and analytics_web_images(admission.get('imageUpdate', {}).get('images')) else '4800s' if admission['kind'] in [D4_SELECTED_KIND, ME_IMAGE_KIND, REPORTS_IMAGE_KIND, OPERATOR_IMAGE_KIND, GATEWAY_IMAGE_KIND, WEB_IMAGE_KIND, ALERTS_IMAGE_KIND, TOPOLOGY_IMAGE_KIND, IAM_IMAGE_KIND, SETUP_BUNDLE_KIND, JPEG_PREVIEW_KIND, REPORT_OWNER_SUMMARY_KIND, HELD_FIVE_KIND, *SCOPED_RUNTIME_PROFILES] else '3600s'), 'BRIDGE_FIXED_CLOUD_REQUEST_CHANGED')
    if admission['kind'] == I5_CURRENT_PRODUCER_KIND:
        current_producer_admission(repo, inputs['sourceRevision'], run).validate_request_bytes(request_bytes, admission, repo, run, GCLOUD)
    if admission['kind'] == D4_SELECTED_KIND:
        selected_reader_admission(repo, inputs['sourceRevision'], run).validate_selected_request(request, admission)
    if admission['kind'] in [I5_ORIGINAL17_KIND, I5_ORIGINAL17_PHASE_KIND]:
        validate_i5_original17_request(request, admission, repo, run)
    if admission['kind'] == I5_TWO_PHASE_KIND:
        validate_i5_two_phase_request(request, admission)
    phase = fcm_phase(admission)
    if phase:
        validate_fcm_request(request, admission, phase)
    if fresh_trial:
        validate_fresh_trial_request(request, admission)
    if admission['kind'] in [ME_IMAGE_KIND, REPORTS_IMAGE_KIND, OPERATOR_IMAGE_KIND, GATEWAY_IMAGE_KIND, WEB_IMAGE_KIND, ALERTS_IMAGE_KIND, TOPOLOGY_IMAGE_KIND, IAM_IMAGE_KIND, SETUP_BUNDLE_KIND, JPEG_PREVIEW_KIND, REPORT_OWNER_SUMMARY_KIND, HELD_FIVE_KIND, WORKSPACE_KIND, *SCOPED_RUNTIME_PROFILES]:
        validate_me_image_only_request(request, admission)
    if admission['kind'] == METADATA_REPAIR_KIND:
        require(not request.get('images') and not request.get('secrets') and not request.get('availableSecrets') and type(request.get('steps')) is list and len(request['steps']) > 0 and all(type(step) is dict and not step.get('secretEnv') for step in request['steps']), 'METADATA_REPAIR_BUILD_OR_SECRET_SCOPE_REFUSED')
    # Exact reviewed request bytes are posted unchanged; there is no plan/step renderer.
    correction = admission['kind'] in ['mobile-runtime-controller-metadata-correction-cloud-submission-177-five-v1', 'mobile-finite-hub-correction-cloud-submission-177-five-v1']
    stem = 'canonical-runtime-controller-metadata-correction-submission' if correction else 'canonical-bridge-submission'
    if admission['kind'] == I5_CURRENT_PRODUCER_KIND:
        stem = 'canonical-i5-current-prerequisite-producer-submission'
        current_producer_admission(repo, inputs['sourceRevision'], run).validate_journal_scope(inputs, admission['recipe']['runId'])
    if admission['kind'] == 'central-connected-cloud-submission-v1':
        stem = 'canonical-central-connected-floor-submission'
    if admission['kind'] == D4_SELECTED_KIND:
        stem = 'canonical-d4-reader-selected-' + admission['selected']['stage'] + '-submission'
    if admission['kind'] in [I5_TWO_PHASE_KIND, I5_ORIGINAL17_KIND, I5_ORIGINAL17_PHASE_KIND]:
        stem = 'canonical-i5-' + fresh_json(fresh_bytes(admission['capsulePlan']))['phase'] + '-submission'
    if phase:
        stem = 'canonical-fcm-' + ('first-use' if phase == 'first-use' else 'bootstrap-cleanup') + '-submission'
    metadata_repair = admission['kind'] == METADATA_REPAIR_KIND
    if metadata_repair:
        stem = 'canonical-current-hub-metadata-repair-submission'
    if fresh_trial:
        stem = 'canonical-fcm-fresh-event-' + admission['freshTrial']['phase'] + '-submission'
    if admission['kind'] == ME_IMAGE_KIND:
        stem = 'canonical-qualified-me-image-only-submission'
    if admission['kind'] == REPORTS_IMAGE_KIND:
        stem = 'canonical-qualified-reports-image-only-submission'
    if admission['kind'] == OPERATOR_IMAGE_KIND:
        stem = 'canonical-operator-label-image-only-submission'
    if admission['kind'] == JPEG_PREVIEW_KIND:
        stem = 'canonical-jpeg-preview-repair-submission'
    if admission['kind'] == REPORT_OWNER_SUMMARY_KIND:
        stem = 'canonical-reports-owner-summary-image-only-submission'
    if admission['kind'] == HELD_FIVE_KIND:
        stem = 'canonical-held-five-image-only-submission'
    if admission['kind'] == SETUP_BUNDLE_KIND:
        stem = 'canonical-setup-bundle-image-only-submission'
    if admission['kind'] == IAM_IMAGE_KIND:
        stem = 'canonical-iam-image-only-submission'
    if admission['kind'] == GATEWAY_IMAGE_KIND:
        stem = 'canonical-gateway-image-only-submission'
    if admission['kind'] == WEB_IMAGE_KIND:
        stem = 'canonical-web-image-only-submission'
    if admission['kind'] == ALERTS_IMAGE_KIND:
        stem = 'canonical-alerts-image-only-submission'
    if admission['kind'] == TOPOLOGY_IMAGE_KIND:
        stem = 'canonical-topology-image-only-submission'
    if admission['kind'] in SCOPED_RUNTIME_PROFILES:
        stem = 'canonical-' + SCOPED_RUNTIME_PROFILES[admission['kind']][2] + '-submission'
    intent = admission_path.parent / (stem + '.intent.actual.json')
    receipt = admission_path.parent / (stem + '.operation.actual.json')
    require(not intent.exists() and not receipt.exists(), 'BRIDGE_PRIOR_SUBMISSION_REQUIRES_ROOT_RECONCILIATION')
    if admission['kind'] == I5_ORIGINAL17_PHASE_KIND:
        verify_i5_original17_phase_custody(admission, repo, run)
    token = os.environ.get('CLOUDSDK_AUTH_ACCESS_TOKEN') or run([GCLOUD, 'auth', 'print-access-token', '--account=' + inputs['caller'], '--project=veyviz-staging']).decode().strip()
    require(bool(token), 'BRIDGE_CLOUD_CREDENTIAL_UNAVAILABLE')
    stage('final_validation')
    validate(inputs, admission, repo, now(), run)
    if admission['kind'] == I5_ORIGINAL17_KIND:
        import importlib.util
        spec = importlib.util.spec_from_file_location('i5_original17_qualification', repo / 'tools/deploy/i5-original17/qualification.py')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        module.validate_i5_original17_qualification(admission, inputs, repo, run, report_owner_summary_check_steps_sha256, current_binding=validate_i5_current_prerequisite(admission['currentPrerequisite'],repo,inputs['sourceRevision'],run) if 'currentPrerequisite' in admission else None)
        validate(inputs, admission, repo, now(), run)
    if admission['kind'] == I5_ORIGINAL17_PHASE_KIND:
        import importlib.util
        spec = importlib.util.spec_from_file_location('i5_phase_qualification_final', repo / 'tools/deploy/i5-original17/qualification.py')
        module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
        module.validate_i5_phase_qualification(admission, inputs, repo, run, report_owner_summary_check_steps_sha256, current_binding=validate_i5_current_prerequisite(admission['currentPrerequisite'],repo,inputs['sourceRevision'],run) if 'currentPrerequisite' in admission else None)
        validate(inputs, admission, repo, now(), run)
        verify_i5_original17_phase_custody(admission, repo, run)
        final_request = run([GCLOUD, 'storage', 'cat', inputs['uri'] + '#' + inputs['generation']])
        require(final_request == request_bytes and digest(final_request) == inputs['sha256'], 'I5_PHASE_FINAL_REQUEST_CHANGED')
        validate_i5_original17_request(json.loads(final_request), admission, repo, run)
        validate(inputs, admission, repo, now(), run)
    if admission['kind'] == I5_CURRENT_PRODUCER_KIND:
        stage('producer_final_validation')
        validate(inputs, admission, repo, now(), run)
        stage('final_request')
        final_request = run([GCLOUD, 'storage', 'cat', inputs['uri'] + '#' + inputs['generation']])
        require(final_request == request_bytes and digest(final_request) == inputs['sha256'], 'I5_CURRENT_OUTER_FINAL_REQUEST_CHANGED')
        producer_admission = current_producer_admission(repo, inputs['sourceRevision'], run)
        producer_admission.validate_request_bytes(final_request, admission, repo, run, GCLOUD)
        stage('producer_pre_intent_lease')
        producer_admission.validate_lease(admission, now())
    stage('exclusive_intent')
    with intent.open('x', encoding='utf-8') as stream:
        if diagnostic is not None:
            diagnostic['intentCreated'] = True
        json.dump({'kind': stem + '-intent' if phase or metadata_repair or fresh_trial or admission['kind'] == I5_CURRENT_PRODUCER_KIND else ('canonical-runtime-controller-metadata-correction-submission-intent' if correction else 'canonical-mobile-csa-bridge-submission-intent'), 'requestSha256': inputs['sha256'], 'admissionSha256': inputs['admissionSha256'], 'sourceRevision': inputs['sourceRevision'], 'submitted': False, 'noAutomaticRetry': True}, stream)
    if admission['kind'] == I5_CURRENT_PRODUCER_KIND:
        stage('producer_pre_post_lease')
        producer_admission.validate_lease(admission, now())
    if diagnostic is not None:
        diagnostic['postStarted'] = True
    stage('post')
    result = send(request_bytes, token, region='asia-south1') if admission['kind'] in [I5_ORIGINAL17_KIND, I5_ORIGINAL17_PHASE_KIND, I5_CURRENT_PRODUCER_KIND, D4_SELECTED_KIND] else send(request_bytes, token)
    with receipt.open('x', encoding='utf-8') as stream:
        json.dump(result, stream, indent=2)
    build = result.get('metadata', {}).get('build', {})
    return {'operation': result.get('name'), 'buildId': build.get('id'), 'status': build.get('status'), 'submitted': True, 'runtimeEffectsExecutedLocally': 0}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(allow_abbrev=False)
    for name in ['uri', 'generation', 'sha256', 'admissionPath', 'admissionSha256', 'sourceRevision', 'caller', 'parentPid', 'execute']:
        parser.add_argument('--' + name, required=True)
    parser.add_argument('--centralConnectedOnly', choices=['true', 'false'], default='false')
    args = vars(parser.parse_args())
    args['centralConnectedOnly'] = args['centralConnectedOnly'] == 'true'
    diagnostic = {}
    try:
        require(os.environ.get('VEYVIZ_MOBILE_CSA_CANONICAL_PARENT') == args['parentPid'] + ':' + WRAPPER, 'BRIDGE_CANONICAL_CALLER_REQUIRED')
        require(args['execute'] in ['true', 'false'], 'BRIDGE_EXECUTE_FLAG_REFUSED')
        args['execute'] = args['execute'] == 'true'
        print(json.dumps(submit(args, Path(__file__).resolve().parents[2], diagnostic=diagnostic)))
    except Exception as error:
        # Report fixed guard codes and stages only; never credential stdout or provider errors.
        if diagnostic.get('i5Current') is True:
            print(json.dumps(safe_submission_refusal(error, diagnostic)), file=__import__('sys').stderr)
        print('MOBILE_CSA_BRIDGE_CONTROL_REFUSED', file=__import__('sys').stderr)
        raise SystemExit(1)
