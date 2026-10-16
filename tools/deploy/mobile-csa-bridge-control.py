"""Canonical control-plane submission only; never execute the Cloud capsule here."""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import urllib.request

WRAPPER = 'tools/deploy/invoke-veyviz-staging-deploy.ps1'
DISPATCHER = 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'
CONTROL = 'tools/deploy/mobile-csa-bridge-control.py'
ENDPOINT = 'https://cloudbuild.googleapis.com/v1/projects/veyviz-staging/locations/global/builds'
GCLOUD = 'gcloud.cmd' if os.name == 'nt' else 'gcloud'
FRESH_CORRECTION = 'complete-ordered-drift-fresh177-v1'
INTEGRATED_SCOPE = 'integrated-corrective-functional-v1'
DIAGNOSTIC_CORRECTION = 'complete-ordered-diagnostic-gated177-v1'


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


def validate_integrated_diagnostic(qualification, proof):
    require(proof.get('kind') == 'finite-hub-diagnostic-admission-v1' and proof.get('qualificationMethod') == DIAGNOSTIC_CORRECTION and proof.get('effectScope') == INTEGRATED_SCOPE, 'CORRECTION_DIAGNOSTIC_METHOD_REQUIRED')
    require(proof.get('combinedTargetQualified') is False and all(k not in proof for k in ['controllerImageOnly', 'sourceDefinedMetadataOnly', 'correctionQualificationPassed', 'mandatoryCorrectionProofGatePassed']), 'CORRECTION_DIAGNOSTIC_FUTURE_PASS_REFUSED')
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


def validate(inputs, admission, repo, now, run=command):
    bridge = admission.get('kind') == 'mobile-csa-bridge-cloud-submission-177-five-v1' and admission.get('effectType') == 'unchanged-me-csa-bridge'
    integrated = admission.get('kind') == 'mobile-finite-hub-correction-cloud-submission-177-five-v1' and admission.get('effectType') == 'finite-hub-corrective-functional'
    correction = integrated or (admission.get('kind') == 'mobile-runtime-controller-metadata-correction-cloud-submission-177-five-v1' and admission.get('effectType') == 'runtime-controller-chart-metadata-correction')
    require(bridge or correction, 'BRIDGE_EFFECT_KIND_REFUSED')
    method = admission.get('qualificationMethod')
    require(method is None or (correction and method == FRESH_CORRECTION) or (integrated and method == DIAGNOSTIC_CORRECTION), 'CORRECTION_QUALIFICATION_METHOD_REFUSED')
    require(not integrated or (method in [FRESH_CORRECTION, DIAGNOSTIC_CORRECTION] and admission.get('effectScope') == INTEGRATED_SCOPE), 'CORRECTION_INTEGRATED_METHOD_REQUIRED')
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
    require(issued <= now < start and datetime.timedelta(0) < start - issued <= datetime.timedelta(minutes=29) and start < complete <= issued + datetime.timedelta(minutes=60) and complete - now >= datetime.timedelta(minutes=40), 'BRIDGE_FINITE_LEASE_REFUSED')
    qualification = admission.get('qualification', {})
    require(re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', qualification.get('buildId', '')) and is_hash(qualification.get('proofSha256')), 'BRIDGE_QUALIFICATION_BINDING_REQUIRED')
    proof_bytes = Path(qualification['proofPath']).read_bytes()
    require(digest(proof_bytes) == qualification['proofSha256'], 'BRIDGE_QUALIFICATION_BYTES_CHANGED')
    proof = json.loads(proof_bytes)
    if bridge:
        require(proof.get('buildId') == qualification['buildId'] and proof.get('providerStatus') == 'SUCCESS' and all(proof.get(k) is True for k in ['qualificationPassed', 'exactRequestedStepsJoinedAfterStandardSubstitution', 'originalControlPinsJoined', 'mandatoryOriginalProofGatePassed', 'retentionAllUploadsAndReceiptPassed']), 'BRIDGE_SUCCESSFUL_ORIGINAL_QUALIFICATION_REQUIRED')
        require(proof.get('canonicalPolicyProofCount') == 5 and all(proof.get(k) is False for k in ['liveBridgeAssertionPassed', 'runtimeEffectsAuthorized']) and all(type(proof.get(k)) is int and proof[k] == 0 for k in ['runtimeMutations', 'providerRequests', 'sendRequests']), 'BRIDGE_QUALIFICATION_SCOPE_REFUSED')
    else:
        if method == DIAGNOSTIC_CORRECTION:
            require(proof.get('buildId') == qualification['buildId'] and proof.get('providerStatus') == 'FAILURE', 'CORRECTION_DIAGNOSTIC_PROVIDER_FAILURE_REQUIRED')
            validate_integrated_diagnostic(qualification, proof)
        elif method == FRESH_CORRECTION:
            require(proof.get('buildId') == qualification['buildId'] and proof.get('providerStatus') == 'SUCCESS', 'CORRECTION_SUCCESSFUL_CAPTURE_PROVIDER_REQUIRED')
            validate_fresh_correction(qualification, proof, now, integrated)
        else:
            require(proof.get('buildId') == qualification['buildId'] and proof.get('providerStatus') == 'SUCCESS' and all(proof.get(k) is True for k in ['correctionQualificationPassed', 'exactRequestedStepsJoinedAfterStandardSubstitution', 'originalControlPinsJoined', 'mandatoryCorrectionProofGatePassed', 'retentionAllUploadsAndReceiptPassed', 'sourceDefinedMetadataOnly', 'allCorrectedUidsMatched', 'controllerImageOnly', 'controllerImageQualificationPassed', 'completeLiveInventoryUnchanged']), 'CORRECTION_SUCCESSFUL_NAMED_QUALIFICATION_REQUIRED')
        require(proof.get('canonicalPolicyProofCount') == 5 and proof.get('correctedConfigMapCount') == 3 and proof.get('completeLiveInventoryCount') == 271 and proof.get('uniqueIdentityCount') == 270 and all(proof.get(k) is False for k in ['originalBridgeOraclePassed', 'runtimeEffectsAuthorized', 'liveCorrectionAssertionPassed']) and all(type(proof.get(k)) is int and proof[k] == 0 for k in ['runtimeMutations', 'providerRequests', 'sendRequests']), 'CORRECTION_QUALIFICATION_SCOPE_REFUSED')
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
            require(scope.get('effectScope') == INTEGRATED_SCOPE and scope.get('baselineRevision') == 177 and scope.get('rootReviewed') is True and scope.get('mandatoryCombinedOrderedGateRequired') is True and scope.get('combinedTargetQualified') is False and scope.get('sendAuthorized') is False, 'CORRECTION_INTEGRATED_CONDITIONAL_SCOPE_REQUIRED')
            require(is_hash(scope.get('preEffectControlSetSha256')) and scope['preEffectControlSetSha256'] == capsule.get('integratedPreEffectControlSetSha256'), 'CORRECTION_INTEGRATED_GATE_CONTROL_JOIN_REFUSED')
            if method == DIAGNOSTIC_CORRECTION:
                require(scope.get('mandatoryPreEffectGateRequired') is True and all(capsule.get(k) == proof.get(k) for k in ['captureReceiptSha256', 'diagnosticInterpretationSha256', 'privateBundleSha256']), 'CORRECTION_DIAGNOSTIC_CAPSULE_JOIN_REFUSED')
    source = admission.get('source', {}).get('storageSource', {})
    require(source.get('bucket') == 'veyviz-staging_cloudbuild' and isinstance(source.get('object'), str) and source['object'].startswith('source/') and re.fullmatch(r'[0-9]+', source.get('generation', '')) and is_hash(admission.get('sourceArchiveSha256')), 'BRIDGE_SOURCE_ARCHIVE_REQUIRED')
    require(isinstance(admission.get('buildServiceAccount'), str) and re.fullmatch(r'projects/[^/]+/serviceAccounts/[^/]+@veyviz-staging\.iam\.gserviceaccount\.com', admission['buildServiceAccount']), 'BRIDGE_BUILD_CALLER_REQUIRED')


def post(request_bytes, token):
    request = urllib.request.Request(ENDPOINT, data=request_bytes, headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'}, method='POST')
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)


def submit(inputs, repo, run=command, send=post, now=clock):
    admission_path = Path(inputs['admissionPath'])
    admission_bytes = admission_path.read_bytes()
    require(is_hash(inputs['admissionSha256']) and digest(admission_bytes) == inputs['admissionSha256'], 'BRIDGE_ADMISSION_BYTES_CHANGED')
    admission = json.loads(admission_bytes)
    validate(inputs, admission, repo, now(), run)
    # Preview verifies local admission/source only: no GCS fetch, token or Cloud POST.
    if not inputs['execute']:
        return {'preview': True, 'requestFetched': False, 'submitted': False, 'runtimeEffectsExecutedLocally': 0}
    require(run([GCLOUD, 'auth', 'list', '--filter=status:ACTIVE', '--format=value(account)']).decode().strip() == inputs['caller'], 'BRIDGE_ACTIVE_CALLER_CHANGED')
    request_bytes = run([GCLOUD, 'storage', 'cat', inputs['uri'] + '#' + inputs['generation']])
    require(digest(request_bytes) == inputs['sha256'], 'BRIDGE_REQUEST_BYTES_CHANGED')
    request = json.loads(request_bytes)
    require(request.get('source') == admission['source'] and request.get('serviceAccount') == admission['buildServiceAccount'] and request.get('timeout') == '3600s', 'BRIDGE_FIXED_CLOUD_REQUEST_CHANGED')
    # Exact reviewed request bytes are posted unchanged; there is no plan/step renderer.
    correction = admission['kind'] in ['mobile-runtime-controller-metadata-correction-cloud-submission-177-five-v1', 'mobile-finite-hub-correction-cloud-submission-177-five-v1']
    stem = 'canonical-runtime-controller-metadata-correction-submission' if correction else 'canonical-bridge-submission'
    intent = admission_path.parent / (stem + '.intent.actual.json')
    receipt = admission_path.parent / (stem + '.operation.actual.json')
    require(not intent.exists() and not receipt.exists(), 'BRIDGE_PRIOR_SUBMISSION_REQUIRES_ROOT_RECONCILIATION')
    token = os.environ.get('CLOUDSDK_AUTH_ACCESS_TOKEN') or run([GCLOUD, 'auth', 'print-access-token', '--account=' + inputs['caller'], '--project=veyviz-staging']).decode().strip()
    require(bool(token), 'BRIDGE_CLOUD_CREDENTIAL_UNAVAILABLE')
    validate(inputs, admission, repo, now(), run)
    with intent.open('x', encoding='utf-8') as stream:
        json.dump({'kind': 'canonical-runtime-controller-metadata-correction-submission-intent' if correction else 'canonical-mobile-csa-bridge-submission-intent', 'requestSha256': inputs['sha256'], 'admissionSha256': inputs['admissionSha256'], 'sourceRevision': inputs['sourceRevision'], 'submitted': False, 'noAutomaticRetry': True}, stream)
    result = send(request_bytes, token)
    with receipt.open('x', encoding='utf-8') as stream:
        json.dump(result, stream, indent=2)
    build = result.get('metadata', {}).get('build', {})
    return {'operation': result.get('name'), 'buildId': build.get('id'), 'status': build.get('status'), 'submitted': True, 'runtimeEffectsExecutedLocally': 0}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(allow_abbrev=False)
    for name in ['uri', 'generation', 'sha256', 'admissionPath', 'admissionSha256', 'sourceRevision', 'caller', 'parentPid', 'execute']:
        parser.add_argument('--' + name, required=True)
    args = vars(parser.parse_args())
    try:
        require(os.environ.get('VEYVIZ_MOBILE_CSA_CANONICAL_PARENT') == args['parentPid'] + ':' + WRAPPER, 'BRIDGE_CANONICAL_CALLER_REQUIRED')
        require(args['execute'] in ['true', 'false'], 'BRIDGE_EXECUTE_FLAG_REFUSED')
        args['execute'] = args['execute'] == 'true'
        print(json.dumps(submit(args, Path(__file__).resolve().parents[2])))
    except Exception:
        # Never echo credential stdout, request bodies or provider exceptions.
        print('MOBILE_CSA_BRIDGE_CONTROL_REFUSED', file=__import__('sys').stderr)
        raise SystemExit(1)
