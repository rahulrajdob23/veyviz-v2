"""Closed point-in-time original17 fixture. This never authorizes runtime effects."""
import hashlib
import importlib.util
import json
from pathlib import Path

_spec = importlib.util.spec_from_file_location('i5_complete262_material', Path(__file__).with_name('capture-material.py'))
CAPTURE = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(CAPTURE)
require = CAPTURE.require
KIND = 'i5-original17-captured262-floor-plan-v1'
PLAN_FIELDS = set('kind phase baselineRevision baselineHashes gatewayBaselineDigest images indexes guards operationBudget requestSha256 source floorClosure provenance'.split())
CARRIER = {'connectedRepository': {'repository': 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2', 'revision': 'eb62eeb1e67c9424d347e3d6fee26c4a02fe90b5'}}


def baseline_identity():
    return {'kind':'i5-complete262-baseline-identity-v1','captureBuildId':CAPTURE.BUILD_ID,
            'captureSha256':CAPTURE.SHA256,'captureGeneration':CAPTURE.GENERATION,
            'gatewayRuntimeProofSha256':'1116c727fe14908195319127e2824f330850500c95fac683919b4149099b87f3'}


def validate_plan_shape(plan, image_binding=None, current_binding=None):
    if current_binding is None:
        require(type(plan) is dict and set(plan) == PLAN_FIELDS and plan['kind'] == KIND and
                plan['phase'] == 'floor' and plan['baselineRevision'] == 262 and plan['floorClosure'] is None,
                'I5_CAPTURED262_CLOSED_FLOOR_REQUIRED')
    else:
        require(type(current_binding) is dict and current_binding.get('kind')=='i5-current-prerequisite-binding-v1' and
                type(plan) is dict and set(plan)==PLAN_FIELDS and plan['kind']=='i5-original17-current-floor-plan-v1' and
                plan['phase']=='floor' and type(plan['baselineRevision']) is int and plan['baselineRevision']>262 and
                plan['baselineRevision']==current_binding.get('capture',{}).get('revision') and plan['floorClosure'] is None,
                'I5_CURRENT_CLOSED_FLOOR_REQUIRED')
    require(plan['source'] == CARRIER, 'I5_CAPTURED262_CARRIER_CHANGED')
    budget=plan['operationBudget']
    require(type(budget) is dict and set(budget)=={'reserveSeconds','maximumPreEffectAgeSeconds',
            'helmTimeoutSeconds','rollbackTimeoutSeconds','hardDeadlineUtc'} and
            {k:v for k,v in budget.items() if k!='hardDeadlineUtc'}=={'reserveSeconds':4470,
                'maximumPreEffectAgeSeconds':930,'helmTimeoutSeconds':1800,'rollbackTimeoutSeconds':1800},
            'I5_CAPTURED262_RECOVERY_BUDGET_CHANGED')
    CAPTURE.stamp(budget['hardDeadlineUtc'])
    require(plan['gatewayBaselineDigest'] == 'sha256:aa4d3ed8660026c619a5170ac6b51541b1fbbaa812e86d491e647c14bc76a31a',
            'I5_CAPTURED262_GATEWAY_DIGEST_CHANGED')
    spec=importlib.util.spec_from_file_location('complete262_original_controls',Path(__file__).parents[1]/'mobile-csa-bridge-control.py')
    core=importlib.util.module_from_spec(spec);spec.loader.exec_module(core)
    require(plan['indexes']==core.I5_TWO_PHASE_INDEXES and
            plan['guards']==dict.fromkeys(core.I5_TWO_PHASE_GUARDS+
                ['zeroExistingReservationsBeforeFloor','floorCannotCreateReservations'],True),
            'I5_CAPTURED262_ORIGINAL_GUARDS_CHANGED')
    require(type(plan['images']) is dict and set(plan['images'])=={'operations-ledger-service'},
            'I5_CAPTURED262_IMAGE_SCOPE_CHANGED')
    image=plan['images']['operations-ledger-service']
    require(type(image) is dict and set(image)=={'fromDigest','toDigest','sourceRevision','providerNative',
            'sourceArchive','buildConfig','reservationAdmissionEnabled'} and
            image['fromDigest']=='sha256:36c2abb483b283d5c0cf82d2c50139572ec48ba0eca76878229242ac2bee8794' and
            image['reservationAdmissionEnabled'] is False,'I5_CAPTURED262_FLOOR_IMAGE_CHANGED')
    if image_binding is None:
        require(image['toDigest']=='sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee' and
                image['sourceRevision']=='f86c44ffb12efeffa08bbedd48aa6d777282cc8a','I5_CAPTURED262_FLOOR_IMAGE_CHANGED')
        pins=[('providerNative','5dbee77f8a3c9dffa65ac61706ef6a3c7d229477635a8c20d0683ad4d427795e'),
              ('sourceArchive','938f0c6e838cff5e29f76bda89265670bd6ed2d262d1b5be0702fafa3aa5e4d5'),
              ('buildConfig','d0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5')]
    else:
        require(type(image_binding) is dict and CAPTURE.canonical_sha(image_binding)=='7c84ad49bb2eeb43ec37638d02699a32366eeb22a4677562d60d32a759af66eb' and
                image_binding.get('kind')=='i5-ledger-image-binding-v1' and image_binding.get('variant')=='qualified_successor' and
                image['toDigest']==image_binding['floorDigest'] and image['sourceRevision']==image_binding['sourceRevision'],
                'I5_CAPTURED262_FLOOR_IMAGE_CHANGED')
        # The archived source is migration provenance only, never the selected image build source.
        pins=[('sourceArchive','938f0c6e838cff5e29f76bda89265670bd6ed2d262d1b5be0702fafa3aa5e4d5'),('buildConfig',image_binding['requestSha256'])]
        provider=image['providerNative'];require(type(provider) is dict and set(provider)=={'path','sha256'} and isinstance(provider['path'],str) and
                isinstance(provider['sha256'],str) and len(provider['sha256'])==64 and all(c in '0123456789abcdef' for c in provider['sha256']),
                'I5_CAPTURED262_LEDGER_PROVENANCE_CHANGED')
    for name,digest in pins:
        require(type(image[name]) is dict and set(image[name])=={'path','sha256'} and
                isinstance(image[name]['path'],str) and image[name]['sha256']==digest,
                'I5_CAPTURED262_LEDGER_PROVENANCE_CHANGED')
    if current_binding is None:
        require(type(plan['provenance']) is dict and set(plan['provenance']) == {'kind', 'capture', 'gateway'} and
                plan['provenance']['kind'] == 'i5-complete-captured262-plan-provenance-v1',
                'I5_CAPTURED262_PROVENANCE_REQUIRED')
        require(CAPTURE.canonical_sha(plan['provenance']['gateway'])==
                'b6961d616afe8459aaef4db46396560f258545599594a15cbea1b1a97e2bf785',
                'I5_CAPTURED262_GATEWAY_PROVENANCE_CHANGED')
        capture = plan['provenance']['capture']
        require(type(capture) is dict and set(capture) == {'buildId','producerSourceRevision','requestSha256','uri',
                'generation','bytes','sha256','memberInventorySha256','nativeWorkloadsSha256',
                'protectedWorkloadsSha256','nativeKinds','protectedKinds'}, 'I5_CAPTURED262_CAPTURE_FIELDS_CHANGED')
        expected = {'buildId': CAPTURE.BUILD_ID, 'producerSourceRevision': CAPTURE.SOURCE_REVISION,
                    'requestSha256': CAPTURE.REQUEST_SHA256, 'uri': CAPTURE.URI, 'generation': CAPTURE.GENERATION,
                    'bytes': CAPTURE.BYTES, 'sha256': CAPTURE.SHA256, 'nativeKinds': CAPTURE.NATIVE_KINDS,
                    'protectedKinds': CAPTURE.PROTECTED_KINDS}
        require(all(capture.get(k) == v for k, v in expected.items()), 'I5_CAPTURED262_CAPTURE_PROVENANCE_CHANGED')
        require(set(plan['baselineHashes']) == {'history','values','manifest','hooks','workloads','chart'},
                'I5_CAPTURED262_BASELINE_FIELDS_CHANGED')
        for value in [*plan['baselineHashes'].values(), capture['memberInventorySha256'],
                      capture['nativeWorkloadsSha256'], capture['protectedWorkloadsSha256'], plan['requestSha256']]:
            require(isinstance(value, str) and len(value) == 64 and all(c in '0123456789abcdef' for c in value),
                    'I5_CAPTURED262_HASH_REQUIRED')
        require(plan['baselineHashes']['workloads'] == capture['nativeWorkloadsSha256'],
                'I5_CAPTURED262_NATIVE_EIGHT_REQUIRED')
        require(capture['nativeWorkloadsSha256'] != capture['protectedWorkloadsSha256'],
                'I5_CAPTURED262_PROTECTED_TWELVE_DISTINCT_REQUIRED')
    else:
        capture=current_binding['capture'];fields={'history':'historySha256','values':'valuesSha256','manifest':'manifestSha256','hooks':'hooksSha256','workloads':'workloadsSha256','chart':'chartSha256'}
        require(type(plan['baselineHashes']) is dict and set(plan['baselineHashes'])==set(fields) and
                all(isinstance(plan['baselineHashes'][k],str) and len(plan['baselineHashes'][k])==64 and all(c in '0123456789abcdef' for c in plan['baselineHashes'][k]) and plan['baselineHashes'][k]==capture.get(v) for k,v in fields.items()),'I5_CURRENT_BASELINE_HASH_CHANGED')
        require(capture.get('gatewayDigest')==plan['gatewayBaselineDigest'],'I5_CURRENT_GATEWAY_CHANGED')
        canonical=lambda x:json.dumps(x,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
        require(type(plan['provenance']) is dict and set(plan['provenance'])=={'kind','currentPrerequisiteSha256','capture','producer'} and
                plan['provenance']['kind']=='i5-current-floor-provenance-v1' and plan['provenance']['currentPrerequisiteSha256']==hashlib.sha256(canonical(current_binding)).hexdigest() and
                plan['provenance']['capture']==capture and plan['provenance']['producer']==current_binding.get('producer'), 'I5_CURRENT_PROVENANCE_CHANGED')
        require(isinstance(plan['requestSha256'],str) and len(plan['requestSha256'])==64 and all(c in '0123456789abcdef' for c in plan['requestSha256']),'I5_CURRENT_REQUEST_REQUIRED')
    return plan


def validate_fixture(directory, envelope_raw, object_metadata, capture_provider, capture_request_raw,
                     steps_sha256, baseline_raw, scope_raw, plan_raw, derived, original_request_raw,
                     gateway_provider_raw, gateway_proof_raw, gateway_image_provider_raw, image_binding=None):
    """Validate supplied private members, not a projection or a fresh runtime snapshot.

    `derived` must be produced in Cloud by the shared Node kernel using native js-yaml.
    The calling qualification test compares its complete baseline/scope/job output.
    """
    sealed = CAPTURE.validate_container(envelope_raw, object_metadata, capture_provider,
                                        capture_request_raw, steps_sha256)
    raw, binding = CAPTURE.validate_materialized(directory, sealed)
    baseline, scope, plan = map(CAPTURE.decoded, (baseline_raw, scope_raw, plan_raw))
    validate_plan_shape(plan,image_binding)
    require(type(derived) is dict and set(derived) == {'baseline','scope','indexJob'},
            'I5_CAPTURED262_CANONICAL_DERIVATION_REQUIRED')
    expected_scope=dict(derived['scope'])
    if image_binding is not None:
        require(expected_scope.get('imageBinding') == image_binding and expected_scope.get('imageBindingSha256') == CAPTURE.canonical_sha(image_binding),'I5_CAPTURED262_DERIVED_INPUT_CHANGED')
    require(derived['baseline'] == baseline and expected_scope == scope,
            'I5_CAPTURED262_DERIVED_INPUT_CHANGED')
    require(scope.get('captured262BaselineIdentity')==baseline_identity(),
            'I5_CAPTURED262_BASELINE_IDENTITY_REQUIRED')
    require(baseline['baselineRevision'] == scope['baselineRevision'] == 262,
            'I5_CAPTURED262_BASELINE_CHANGED')
    require(hashlib.sha256(original_request_raw).hexdigest() ==
            '233f080e38e18686550a85cd420a299cfdba7d22773d3af4905eceef50a83aa3',
            'I5_CAPTURED262_ORIGINAL_REQUEST_CHANGED')
    expected_hashes = {'history': CAPTURE.sha(raw['history.before.json']),
                       'values': CAPTURE.sha(raw['values.before.json']),
                       'manifest': CAPTURE.sha(raw['manifest.before.yaml']),
                       'hooks': CAPTURE.sha(raw['hooks.before.yaml']),
                       'workloads': CAPTURE.sha(raw['workloads.before.json']),
                       'chart': binding['chartSha256']}
    require(plan['baselineHashes'] == expected_hashes, 'I5_CAPTURED262_PLAN_BASELINE_CHANGED')
    for key, part in [('valuesSha256','values'), ('manifestSha256','manifest'),
                      ('hooksSha256','hooks'), ('chartSha256','chart')]:
        require(baseline[key] == expected_hashes[part], 'I5_CAPTURED262_BASELINE_HASH_CHANGED')
    provenance = CAPTURE.derive_plan_provenance(sealed, raw['values.before.json'], gateway_provider_raw,
                                               gateway_proof_raw, gateway_image_provider_raw)
    require(plan['provenance'] == provenance, 'I5_CAPTURED262_PLAN_PROVENANCE_CHANGED')
    return {'kind': 'i5-authentic-complete262-fixture-binding-v1', 'baselineRevision': 262,
            'capture': provenance['capture'], 'gateway': provenance['gateway'],
            'baselineSha256': CAPTURE.sha(baseline_raw), 'scopeSha256': CAPTURE.sha(scope_raw),
            'privateMembersChecked': 9, 'nativeKindsChecked': 8, 'protectedKindsChecked': 12,
            'canonicalNativeYamlDerivation': True, 'capturedHelmMetadataUnmodified': True,
            'sourceFixtureOnly': True, 'runtimeAcceptance': False}
