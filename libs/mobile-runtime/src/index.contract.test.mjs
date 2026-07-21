import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(packageRoot, 'src', 'index.ts'), 'utf8');

test('exposes the complete supported native runtime boundary', () => {
  for (const symbol of [
    'NativePkceAuthRuntime',
    'createExpoPkceAuthorizationClient',
    'createPkceConfigFromEnv',
    'NativeMobileSessionRuntime',
    'createExpoSecureSessionStorage',
    'getOrCreateMobileDeviceInfo',
    'createMobileVeyvizApi',
    'NativeLiveGridPlaybackPool',
  ]) {
    assert.match(source, new RegExp(`\\b${symbol}\\b`));
  }
});

test('does not define runtime fallback data or authentication defaults', () => {
  assert.doesNotMatch(source, /mock-token|device-123|ABC-1234|Front Door Cam|tenantId\s*[:=]\s*['"]default['"]/i);
});

test('runtime package and mobile-next have no legacy app dependency', () => {
  const mobileNextRoot = path.resolve(packageRoot, '..', '..', 'apps', 'mobile-next');
  const sourceFiles = [
    ...walk(path.join(packageRoot, 'src')).filter((file) => /\.(ts|tsx)$/.test(file)),
    ...walk(mobileNextRoot).filter((file) => /\.(ts|tsx)$/.test(file)),
  ];
  for (const file of sourceFiles) {
    assert.doesNotMatch(
      fs.readFileSync(file, 'utf8'),
      /apps[\\/]mobile|@veyviz\/mobile(?:\/|['"])/,
    );
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
  assert.equal(manifest.dependencies?.['@veyviz/mobile'], undefined);
  assert.equal(manifest.devDependencies?.['@veyviz/mobile'], undefined);
});

function walk(root) {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const next = path.join(root, entry.name);
    return entry.isDirectory() ? walk(next) : [next];
  });
}
