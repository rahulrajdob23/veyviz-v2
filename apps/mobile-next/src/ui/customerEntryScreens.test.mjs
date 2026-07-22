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

test('customer sign-in renders a native password form for the discovered workspace', () => {
  const login = source('login.tsx');
  const form = readFileSync(
    resolve(appRoot, '..', 'src', 'auth', 'NativeCredentialLoginForm.tsx'),
    'utf8',
  );
  assert.match(login, /tenantDiscovery\.accountIdentifier/);
  assert.match(login, /tenantDiscovery\.selectedTenantId/);
  assert.match(form, /label="Password"/);
  assert.match(form, /secureTextEntry/);
  assert.match(form, /label="Sign In"/);
  assert.match(login, /api\.loginWithNativeCredential/);
  assert.match(form, /Secure in-app sign-in/);
  assert.doesNotMatch(login, /authRuntime|startLogin|System browser|WebBrowser|openAuthSession/);
  assert.doesNotMatch(form, /System browser|WebBrowser|openAuthSession/);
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
  const postLoginNavigation = login.slice(
    login.indexOf('await mobileSession.reload()'),
    login.indexOf("router.replace('/')") + "router.replace('/')".length,
  );
  assert.match(postLoginNavigation, /mobileSession\.reload\(\)[\s\S]*router\.replace\('\/'\)/);
  assert.doesNotMatch(postLoginNavigation, /tenantDiscovery\.clear\(\)/);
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
    if (route === 'login.tsx') {
      assert.match(routeSource, /NativeCredentialLoginForm/);
      assert.match(
        readFileSync(
          resolve(appRoot, '..', 'src', 'auth', 'NativeCredentialLoginForm.tsx'),
          'utf8',
        ),
        /from '\.\.\/ui'/,
      );
    } else {
      assert.match(routeSource, /from '\.\.\/src\/ui'/, `${route} must use the shared UI layer`);
    }
    assert.doesNotMatch(routeSource, /\bButton\b/, `${route} must not use the stock native Button`);
  }
});
test('shared entry layout uses only the tracked mobile-next branding asset', () => {
  const primitives = readFileSync(resolve(uiRoot, 'ScreenPrimitives.tsx'), 'utf8');
  assert.match(primitives, /assets\/branding\/app-icon\.png/);
  assert.doesNotMatch(primitives, /assets\/assets|stitch-source/);
});
