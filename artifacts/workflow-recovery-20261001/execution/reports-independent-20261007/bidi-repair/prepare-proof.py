"""Prepare isolated source custody and the existing native render adapter."""
import hashlib, json, pathlib, difflib

here = pathlib.Path(__file__).resolve().parent
original = here.parent / 'offline-current-3f'
source = 'services/reports/src/services/report-enterprise-html.renderer.ts'
target = here / 'native' / source
text = target.read_text(encoding='utf-8')
old = '<p>${escapeMultiline(normalize(report.summary.text) ?? copy.noSummary)}</p>'
assert text.count(old) == 1
target.write_text(text.replace(old, '<p dir="auto">${escapeMultiline(normalize(report.summary.text) ?? copy.noSummary)}</p>'), encoding='utf-8', newline='\n')

source2 = 'services/reports/src/services/report-forecast-renderer.ts'
forecast = here / 'native' / source2
text = forecast.read_text(encoding='utf-8')
old = '<td>${escapeHtml(row.day)}</td>'
assert text.count(old) == 1
forecast.write_text(text.replace(old, '<td><bdi dir="ltr">${escapeHtml(row.day)}</bdi></td>'), encoding='utf-8', newline='\n')

pins = json.loads((original / 'source-pins.json').read_text())
changes = []
for name, expected in list(pins['sources'].items()):
    old = (original / 'native' / name).read_bytes()
    assert hashlib.sha256(old).hexdigest() == expected
    new = (here / 'native' / name).read_bytes()
    digest = hashlib.sha256(new).hexdigest()
    if digest != expected:
        assert name in (source, source2)
        changes.append({'path': name, 'baseSHA256': expected, 'patchedSHA256': digest})
        pins['sources'][name] = digest
with (here / 'renderer-bidi.patch').open('x', encoding='utf-8', newline='\n') as patch:
    for change in changes:
        name = change['path']
        patch.writelines(difflib.unified_diff((original/'native'/name).read_text(encoding='utf-8').splitlines(True), (here/'native'/name).read_text(encoding='utf-8').splitlines(True), fromfile='a/'+name, tofile='b/'+name))
pins['repair'] = {'baseEquivalentCommit': '09efa595d80101aa2a90ea3be3b3f02696d3689c', 'changes': changes}
(here/'source-pins.json').write_text(json.dumps(pins, indent=2)+'\n')
runner = (original/'render-exact.cjs').read_text()
runner = runner.replace("'candidate-synthetic-ar-long-current-09.pdf'", "'candidate-synthetic-ar-long-bidi-fixed.pdf'")
runner = runner.replace("'render-receipt-synthetic-ar-long-current-09.json'", "'render-receipt-synthetic-ar-long-bidi-fixed.json'")
runner = runner.replace("sourceEquivalentTo: '09efa595d80101aa2a90ea3be3b3f02696d3689c',", "sourceBaseEquivalentTo: pins.repair.baseEquivalentCommit, repair: pins.repair,")
(here/'render-exact.cjs').write_text(runner, encoding='utf-8', newline='\n')
print(json.dumps({'status':'isolated_source_copies_prepared','changes':changes,'patchSHA256':hashlib.sha256((here/'renderer-bidi.patch').read_bytes()).hexdigest()}))
