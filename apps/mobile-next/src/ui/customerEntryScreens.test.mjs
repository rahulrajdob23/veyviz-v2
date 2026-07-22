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

test('customer sign-in uses the discovered tenant and account with a native password field', () => {
  const login = source('login.tsx');
  assert.match(login, /tenantDiscovery\.accountIdentifier/);
  assert.match(login, /api\.signIn\(\{/);
  assert.match(login, /password: submittedPassword/);
  assert.match(login, /secureTextEntry/);
  assert.match(login, /setPassword\(''\)/);
  assert.match(login, /sessionRuntime\.saveSession\(result\.data\)/);
  assert.doesNotMatch(login, /authRuntime\.startLogin|system browser/i);
});

test('single-workspace discovery continues directly while multiple workspaces require a choice', () => {
  const tenant = source('tenant.tsx');
  assert.match(tenant, /tenants\.length === 1 && selectedTenantId/);
  assert.match(tenant, /router\.replace\('\/login'\)/);
  assert.match(tenant, /tenants\.map/);
});

test('authenticated sessions cannot regress to tenant discovery during sign-in navigation', () => {
  const login = source('login.tsx');
  const tenant = source('tenant.tsx');
  assert.match(login, /mobileSession\.status === 'authenticated'[\s\S]*<Redirect href="\/" \/>/);
  assert.match(tenant, /mobileSession\.status === 'authenticated'[\s\S]*<Redirect href="\/" \/>/);
  const postSaveNavigation = login.slice(
    login.indexOf('await sessionRuntime.saveSession(result.data)'),
    login.indexOf("router.replace('/')") + "router.replace('/')".length,
  );
  assert.match(postSaveNavigation, /mobileSession\.reload\(\)[\s\S]*router\.replace\('\/'\)/);
  assert.doesNotMatch(postSaveNavigation, /tenantDiscovery\.clear\(\)/);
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
