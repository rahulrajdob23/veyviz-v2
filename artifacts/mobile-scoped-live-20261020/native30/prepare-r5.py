import base64
import gzip
import hashlib
import json
import pathlib
import re

p = pathlib.Path(__file__).resolve().parent
repo = p.parents[2]
sha = lambda data: hashlib.sha256(data).hexdigest()
canonical = (repo / 'apps/mobile/tools/operator-label-android-build.cjs').read_text()
old = (p / 'native-r4-helper.cjs').read_text()
block = canonical[canonical.index('// Historical local init scripts'):canonical.index('function run(')]
assert 'buildStagingDirectory' not in block and 'settingsEvaluated' not in block
assert "{ mode: 0o600 }" in block and "create('approvedCloud')" in block
previous_arg = "path.join(privateRoot, 'local-mobile-signing.init.gradle')"
assert old.count(previous_arg) == 1 and old.count('function run(') == 1
helper = old.replace('function run(', block + 'function run(', 1).replace(previous_arg, 'cloudSigningInit')
assert helper.replace(block, '', 1).replace('cloudSigningInit,', previous_arg + ',', 1) == old
assert ':app:bundleRelease' not in helper
helper_bytes = helper.encode()
(p / 'native-r5-helper.cjs').write_bytes(helper_bytes)

request = json.loads((p / 'native.r4.request.json').read_text())
command = request['steps'][1]['args'][1]
encoded = base64.b64encode(gzip.compress(helper_bytes, mtime=0)).decode()
command, count = re.subn(r"Buffer.from\('[A-Za-z0-9+/=]+','base64'\)", "Buffer.from('" + encoded + "','base64')", command)
assert count == 1 and len(command) <= 10000
request['steps'][1]['args'][1] = command
request['steps'][1]['env'] = [
    'MOBILE_HELPER_SHA256=' + sha(helper_bytes) if item.startswith('MOBILE_HELPER_SHA256=') else item
    for item in request['steps'][1]['env']
]
request['tags'] = ['mobile-grid-brightness-v30-audit-r5-native']
request_bytes = (json.dumps(request, indent=2) + '\n').encode()
(p / 'native.r5.request.json').write_bytes(request_bytes)

guard = (p / 'submit-cloud.py').read_text()
assert "kind=='native.r4'" in guard
guard = guard.replace("kind=='native.r4'", "kind=='native.r5'")
guard = guard.replace('audit-r4.review.json', 'audit-r5.review.json')
guard = guard.replace('native-r4-helper.cjs', 'native-r5-helper.cjs')
guard = guard.replace('native.r4.dispatch-guard.actual.json', 'native.r5.dispatch-guard.actual.json')
guard = guard.replace('native.r4.dispatched-request.json', 'native.r5.dispatched-request.json')
(p / 'submit-cloud-r5.py').write_text(guard)
guard_bytes = (p / 'submit-cloud-r5.py').read_bytes()
review = json.loads((p / 'audit-r4.review.json').read_text())
review.update({
    'helperSHA256': sha(helper_bytes), 'nativeRequestSHA256': sha(request_bytes),
    'dispatchGuardSHA256': sha(guard_bytes), 'nativeLargestArgChars': len(command),
    'controlFixRevision': '4ab256333',
    'controlFix': 'Only signing init block and Gradle init argument changed; no Windows init is imported.',
    'helperTransport': 'gzip base64; exact updated helper bytes verified',
    'reusedQualificationBuildId': '1cdcda8b-9435-41e9-a445-e293ed0f14de',
    'dispatchGuard': 'submit-cloud-r5.py preserves actual successful r4 qualification and immutable app-source checks before native.r5 POST',
    'nativeDispatchAuthorized': False,
})
assert request['source'] == review['source']
assert sha((p / 'checks.r4.request.json').read_bytes()) == review['checkRequestSHA256']
assert gzip.decompress(base64.b64decode(encoded)) == helper_bytes
(p / 'audit-r5.review.json').write_text(json.dumps(review, indent=2) + '\n')
print(json.dumps({'preparedOnly': True, 'helperSHA256': sha(helper_bytes), 'largestArgChars': len(command), 'historicalR4Unchanged': True}))
