import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const uiRoot = fileURLToPath(new URL('.', import.meta.url));
const appRoot = resolve(uiRoot, '..', '..', 'app');

const source = (relativePath) => readFileSync(resolve(appRoot, relativePath), 'utf8');

test('tenant discovery prevents Android autofill without adding credential fields', () => {
  const tenant = source('tenant.tsx');
  assert.match(tenant, /autoComplete="off"/);
  assert.match(tenant, /importantForAutofill="noExcludeDescendants"/);
  assert.match(tenant, /textContentType="none"/);
  assert.doesNotMatch(tenant, /secureTextEntry|password|nativeCredential/i);
});

test('customer sign-in remains tenant-bound system-browser PKCE', () => {
  const login = source('login.tsx');
  assert.match(login, /createTenantBoundPkceConfig/);
  assert.match(login, /authRuntime\.startLogin\(config\)/);
  assert.match(login, /system browser/i);
  assert.match(login, /PKCE S256/);
  assert.doesNotMatch(login, /<TextInput|secureTextEntry|nativeCredential|api\.login/i);
});

test('entry, scope and recovery routes use the shared Stitch-native UI layer', () => {
  for (const route of [
    'tenant.tsx',
    'login.tsx',
    'site.tsx',
    'offline.tsx',
    'session-expired.tsx',
  ]) {
    const routeSource = source(route);
    assert.match(routeSource, /from '\.\.\/src\/ui'/, `${route} must use the shared UI layer`);
    assert.doesNotMatch(routeSource, /\bButton\b/, `${route} must not use the stock native Button`);
  }
});

test('shared entry layout uses only the tracked mobile-next branding asset', () => {
  const primitives = readFileSync(resolve(uiRoot, 'ScreenPrimitives.tsx'), 'utf8');
  assert.match(primitives, /assets\/branding\/app-icon\.png/);
  assert.doesNotMatch(primitives, /assets\/assets|stitch-source/);
});
