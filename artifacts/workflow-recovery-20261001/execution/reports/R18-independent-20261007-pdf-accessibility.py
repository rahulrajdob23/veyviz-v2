"""Read-only structure checks on existing native PDF bytes; no regeneration."""
import hashlib, json, re
from pathlib import Path
from pypdf import PdfReader

HERE = Path(__file__).resolve().parent
sha = lambda b: hashlib.sha256(b).hexdigest()
diagnostic = HERE / 'enterprise-pdf-frozen-2026-10-02T13-41-50.404Z-8f4cdc06-f9e1-4008-9ef0-5c55581e34a9.json'
receipt = json.loads(diagnostic.read_text(encoding='utf-8-sig'))
inputs = [(r['filename'], r['sha256'], r['locale'], 'retained diagnostic render of native frozen snapshot') for r in receipt['outputs']]
native_name = 'R01-R03-display-after-2026-10-03T08-54-43.638Z-d66903bd-4d66-4497-987f-c8542c057fdc-original.pdf'
native_sha = '2f100378eeff50ed6f003c84de881ce2f3c5b8dd173edab3ad62908b3a137954'
native_receipt = HERE / 'R01-R03-display-after-2026-10-03T08-54-43.638Z-d66903bd-4d66-4497-987f-c8542c057fdc.json'
assert native_sha in native_receipt.read_text(encoding='utf-8-sig')
inputs.append((native_name, native_sha, 'en', 'retained original committed PDFKit artifact, rendererVersion enterprise-pdf-v1:pdfkit'))
results = []
for filename, expected, locale, provenance in inputs:
    file = HERE / filename
    before = file.read_bytes()
    assert sha(before) == expected
    reader = PdfReader(file)
    catalog = reader.trailer['/Root']
    roles, visited = [], set()
    def visit(node):
        if hasattr(node, 'get_object'): node = node.get_object()
        if isinstance(node, list):
            for child in node: visit(child)
        elif hasattr(node, 'get') and id(node) not in visited:
            visited.add(id(node))
            if '/S' in node: roles.append(str(node['/S']))
            if '/K' in node: visit(node['/K'])
    if '/StructTreeRoot' in catalog: visit(catalog['/StructTreeRoot'])
    page_text = [p.extract_text() or '' for p in reader.pages]
    result = {'file': filename, 'sha256': expected, 'locale': locale, 'provenance': provenance,
              'pages': len(reader.pages), 'extractableTextOnAllPages': all(t.strip() for t in page_text),
              'arabicCodepointsExtracted': sum(len(re.findall(r'[\u0600-\u06ff]', t)) for t in page_text),
              'replacementCharacters': sum(t.count('\ufffd') for t in page_text),
              'markedTagged': bool(catalog.get('/MarkInfo', {}).get('/Marked', False)),
              'structureTreePresent': '/StructTreeRoot' in catalog,
              'headingRoleCount': sum(bool(re.fullmatch('/H[1-6]?', r)) for r in roles),
              'tableRoleCount': roles.count('/Table'), 'documentLanguagePresent': '/Lang' in catalog,
              'outlineEntryCount': len(reader.outline), 'structureRoles': sorted(set(roles)),
              'allInputBytesUnchanged': sha(file.read_bytes()) == expected,
              'actualScreenReaderSpeechTested': False, 'browserZoomTested': False}
    results.append(result)
out = {'kind': 'R18-independent-retained-native-PDF-structure-readback', 'at': __import__('datetime').datetime.now(__import__('datetime').timezone.utc).isoformat(),
       'sourceReceipt': {'path': diagnostic.name, 'sha256': sha(diagnostic.read_bytes())},
       'originalArtifactReceipt': {'path': native_receipt.name, 'sha256': sha(native_receipt.read_bytes())},
       'results': results, 'nativeOwnersStarted': 0, 'authFlows': 0, 'dataWrites': 0, 'PDFsGenerated': 0,
       'priorVisualGateReplayed': False, 'familyAccepted': False,
       'limitations': ['Structure metadata is not actual screen-reader speech or task completion.',
                       'Retained diagnostic PDFs do not replace the committed native artifact.',
                       'Prior fourteen-page visual layout pass retained without regeneration or repeated review.',
                       'Phone, browser zoom, desktop actions and independent authenticated reopen remain outstanding.']}
target = HERE / 'R18-independent-20261007-pdf-accessibility.actual.json'
with target.open('x', encoding='utf-8') as stream: stream.write(json.dumps(out, indent=2) + '\n')
print(json.dumps({'path': str(target), 'sha256': sha(target.read_bytes()), 'results': results, 'familyAccepted': False}))
