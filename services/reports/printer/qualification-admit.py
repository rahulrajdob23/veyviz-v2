"""Bounded Cloud-only source admission; no owner configuration is loaded."""
import hashlib
import json
import os
from pathlib import Path

root = Path('/workspace')
admission = json.loads((root / 'admission.json').read_text())
assert os.environ['PROJECT_ID'] == admission['project'] == 'veyviz-staging'
assert admission['uid'] == 10001 and admission['browserLimit'] == 1
assert admission['ownerIntegration'] is False and admission['runtimeMutation'] is False
assert admission['parentProfileSHA256'] == '1ad39dde4ba70201a0db4ce36434adfc9d12ca47bb6c0c743150a62d6baf3044'
names = {'launcher.c', 'chromium-gate.c', 'server.mjs', 'qualification.Dockerfile', 'qualification.sh', 'qualification-client.mjs', 'qualification-admit.py', 'parent-seccomp.json'}
assert set(admission['files']) == names
for name, digest in admission['files'].items():
    source = root / name
    assert source.is_file() and not source.is_symlink() and source.stat().st_size < 65536
    assert hashlib.sha256(source.read_bytes()).hexdigest() == digest, name
assert admission['files']['parent-seccomp.json'] == admission['parentProfileSHA256']
assert admission['baseImage'] in (root / 'qualification.Dockerfile').read_text()
print(json.dumps({'sourceAdmissionPassed': True, 'buildId': os.environ['BUILD_ID'], 'admission': admission}))
