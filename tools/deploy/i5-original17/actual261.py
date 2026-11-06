"""Historical actual261 source material, independently of runtime admission freshness."""
import hashlib
import json

BUILD_ID = '2bbd8e09-cc2c-4720-bd6a-c4a3dcf69a86'
SOURCE_REVISION = 'eaaa0daa5f75a084feb1fb76518a0a1d2033ed45'
CAPTURE_URI = ('gs://veyviz-staging-release-evidence/release-evidence/gateway-current-private-source/'
               + BUILD_ID + '/results/current-capture.public.json')
CAPTURE_GENERATION = '1793775477210292'
CAPTURE_SHA256 = 'ea5a6e9c54e792831533c8f8ac98a30430b8dcd7fb446a9ced5e407ad57986f7'
BASELINE = {
    'baselineRevision': 261,
    'valuesSha256': '792f69a74ce006e96d27be6b99b586c24c2c6ac4ef574aad5f4d16e20733caf5',
    'manifestSha256': 'ffa392c86dfcdceda0ceaeac87e0c0ccaef3432ede39d5aaf4c662cc9b33435a',
    'hooksSha256': 'bbf173284d12463d64248852d2e663a637509c060e93a2127e69d988259fb423',
    'chartSha256': '5a9624f9a0e54bdfd02fa4da78735be1115fc58e955ba5dce01a6de0a9ca0a07',
    # Prepared from the hash-matching original chart using step2's canonical shape expression.
    # Actual Cloud/native comparisons remain mandatory; this is not an execution receipt.
    'chartShapeSha256': '80b6b426d5de71122168376ff04602ab6715c2ef4454e24905bd1fa6a126117f',
    'analyticsDigest': 'sha256:faf192f6489bd8f793491af11913b9fe430d2da2d7cd75cd4f436f511df2f50b',
    'alertsDigest': 'sha256:84b12d019f4b42ff56a6e7e586fc3845a50d5a62e6d85d7ee5f4e68ee23de9d4',
    'webDigest': 'sha256:e9732d8346305d538c18025f709373f709ace4b6f7bab9de3e6feec14dd6948e',
    'analyticsSource': '84456b958ee9222c5f49a65245518509c0f2c0f7',
}


def validate(baseline, capture_raw, provider):
    def require(condition, code):
        if not condition:
            raise ValueError(code)
    require(hashlib.sha256(capture_raw).hexdigest() == CAPTURE_SHA256,
            'I5_ACTUAL261_CAPTURE_PROOF_BYTES_CHANGED')
    capture = json.loads(capture_raw)
    require(capture['revision'] == 261 and capture['beforeAfterHistoryIdentical'] is True and
            capture['baselineKind'] == 'actual-private-helm-baseline-read-v1' and
            capture['runtimeMutations'] == 0 and capture['rawBodiesUploaded'] is False,
            'I5_ACTUAL261_CAPTURE_SCOPE_CHANGED')
    require(all(baseline.get(key) == value for key, value in BASELINE.items()),
            'I5_ACTUAL261_RETAINED_BASELINE_CHANGED')
    require(provider.get('id') == BUILD_ID and provider.get('projectId') == 'veyviz-staging' and
            provider.get('source', {}).get('connectedRepository', {}).get('revision') == SOURCE_REVISION,
            'I5_ACTUAL261_CAPTURE_PROVIDER_CHANGED')
    steps = {step.get('id'): step for step in provider.get('steps', [])}
    for name in ['verify-native-profile-source', 'read-current-baseline-privately',
                 'remove-owned-private-capture', 'retain-native-profile-source-proof']:
        require(steps.get(name, {}).get('status') == 'SUCCESS' and steps[name].get('exitCode', 0) == 0,
                'I5_ACTUAL261_CAPTURE_STEP_NOT_SUCCESSFUL')
    return {'uri': CAPTURE_URI, 'generation': CAPTURE_GENERATION, 'sha256': CAPTURE_SHA256,
            'producerBuildId': BUILD_ID, 'sourceFixtureOnly': True, 'runtimeAcceptance': False}
