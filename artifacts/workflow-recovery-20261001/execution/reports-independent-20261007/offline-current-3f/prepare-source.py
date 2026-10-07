"""Preserve exact, clean 3f renderer closure inside the lane-owned artifacts."""
import hashlib
import json
from pathlib import Path

here = Path(__file__).resolve().parent
candidate = Path('C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2')
repository = Path('E:/vw/veyviz-mobile-app-v2')
base = 'services/reports/src/'
names = [base + 'services/' + name + '.ts' for name in [
    'report-pdf.renderer', 'report-pdf', 'report-charts', 'report-html.renderer',
    'report-enterprise-html.renderer', 'report-forecast-renderer']]
names += [base + name + '.ts' for name in ['i18n/report-i18n', 'i18n/en/report',
                                          'i18n/ar/report', 'utils/html', 'utils/sort']]
pins = {'sourceCommit': '3f0f04f6431854c04fd05ff0e4cc13d870e4cae1',
        'sourceCheckout': str(candidate), 'sources': {}, 'packages': {},
        'admissionFreeFloorMiB': 3072,
        'memoryQualification': 'Conservative admission floor, not a measured Chromium peak; exclusive ROOT lease still required.'}
for name in names:
    data = (candidate / name).read_bytes()
    target = here / 'native' / name
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open('xb') as output:
        output.write(data)
    pins['sources'][name] = hashlib.sha256(data).hexdigest()
for name in ['ts-node', 'typescript', 'playwright', 'playwright-core']:
    path = (repository / 'node_modules' / name / 'package.json').resolve()
    data = path.read_bytes()
    pins['packages'][name] = {'path': str(path), 'version': json.loads(data)['version'],
                             'sha256': hashlib.sha256(data).hexdigest()}
path = (repository / 'node_modules/playwright-core/browsers.json').resolve()
data = path.read_bytes()
pins['packages']['browser-manifest'] = {'path': str(path), 'sha256': hashlib.sha256(data).hexdigest()}
chromium = next(browser for browser in json.loads(data)['browsers'] if browser['name'] == 'chromium')
binary = Path('C:/Users/rahul/AppData/Local/ms-playwright') / ('chromium-' + chromium['revision']) / 'chrome-win64/chrome.exe'
assert binary.is_file(), 'Matching installed Chromium binary missing'
pins['chromium'] = {**chromium, 'path': str(binary)}
snapshot = here.parent / 'pdf-readonly/frozen-snapshot.json'
data = snapshot.read_bytes()
assert hashlib.sha256(data).hexdigest() == 'a05e734b10c0a76d74c99f3512217a03dd15c7ff410587bb81bc4f4bd6f5eedf'
pins['snapshot'] = {'path': str(snapshot), 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}
with (here / 'source-pins.json').open('x', encoding='utf-8') as output:
    json.dump(pins, output, indent=2)
print(json.dumps({'sourceCount': len(names), 'sourceCommit': pins['sourceCommit'], 'chromium': pins['chromium'],
                  'snapshot': pins['snapshot'], 'admissionFreeFloorMiB': pins['admissionFreeFloorMiB']}))
