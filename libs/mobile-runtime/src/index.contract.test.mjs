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
  assert.doesNotMatch(
    source,
    /mock-token|device-123|ABC-1234|Front Door Cam|tenantId\s*[:=]\s*['"]default['"]/i,
  );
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

test('runtime package declares every native module it loads directly', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
  for (const dependency of [
    '@react-native-async-storage/async-storage',
    'expo-auth-session',
    'expo-crypto',
    'expo-secure-store',
    'expo-web-browser',
    'react-native-webrtc',
  ]) {
    assert.equal(typeof manifest.dependencies?.[dependency], 'string', dependency);
  }
});

test('customer runtime exposes the typed public native credential compatibility path', () => {
  const ports = fs.readFileSync(path.join(packageRoot, 'src', 'veyvizPorts.ts'), 'utf8');
  assert.match(ports, /MobileV1NativeCredentialInput/);
  assert.match(ports, /loginWithNativeCredential/);
  assert.match(ports, /\/api\/mobile\/v1\/auth\/login/);
  assert.doesNotMatch(ports, /login-internal|console\.|logger\./i);
});
test('recording ports preserve direct typed BFF rows and detail bodies', () => {
  const ports = fs.readFileSync(path.join(packageRoot, 'src', 'veyvizPorts.ts'), 'utf8');
  const recordingBlock = ports.slice(
    ports.indexOf('getRecordings: (session'),
    ports.indexOf('requestRecordingPlaybackToken:'),
  );
  assert.match(recordingBlock, /request<unknown\[\]>/);
  assert.match(recordingBlock, /request<unknown>/);
  assert.doesNotMatch(recordingBlock, /mobileP0|\.p0|mapRows|mapSingle|CanonicalRecording/);
});
function walk(root) {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const next = path.join(root, entry.name);
    return entry.isDirectory() ? walk(next) : [next];
  });
}
