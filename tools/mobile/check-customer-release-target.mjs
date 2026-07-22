import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const readJson = (path) => JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8'));

export function verifyCustomerReleaseTarget({ customerApp, previewApp, previewEas }) {
  const failures = [];
  const customerId = 'ai.veyviz.mobile.v1';
  const previewId = 'ai.veyviz.mobile.next.preview';

  if (customerApp.expo?.android?.package !== customerId) {
    failures.push(`apps/mobile Android package must be ${customerId}.`);
  }
  if (customerApp.expo?.ios?.bundleIdentifier !== customerId) {
    failures.push(`apps/mobile iOS bundle must be ${customerId}.`);
  }
  if (customerApp.expo?.scheme !== 'veyviz') {
    failures.push('apps/mobile must own the veyviz customer URL scheme.');
  }
  if (previewApp.expo?.android?.package !== previewId) {
    failures.push(`mobile-next Android package must be preview-only ${previewId}.`);
  }
  if (previewApp.expo?.ios?.bundleIdentifier !== previewId) {
    failures.push(`mobile-next iOS bundle must be preview-only ${previewId}.`);
  }
  if (previewApp.expo?.scheme === customerApp.expo?.scheme) {
    failures.push('mobile-next must not claim the customer URL scheme.');
  }
  if (previewApp.expo?.ios?.associatedDomains?.length) {
    failures.push('mobile-next must not claim customer associated domains.');
  }
  if (previewApp.expo?.android?.intentFilters?.length) {
    failures.push('mobile-next must not claim customer Android app links.');
  }
  if (previewEas.build?.production || previewEas.submit?.production) {
    failures.push('mobile-next must not expose production build or submission profiles.');
  }

  return failures;
}

export function main() {
  const failures = verifyCustomerReleaseTarget({
    customerApp: readJson('apps/mobile/app.json'),
    previewApp: readJson('apps/mobile-next/app.json'),
    previewEas: readJson('apps/mobile-next/eas.json'),
  });
  if (failures.length) {
    console.error('Customer mobile release target gate failed:');
    for (const failure of failures) console.error(`- ${failure}`);
    process.exitCode = 1;
    return;
  }
  console.log('apps/mobile is the sole customer identity; mobile-next is preview-only.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
