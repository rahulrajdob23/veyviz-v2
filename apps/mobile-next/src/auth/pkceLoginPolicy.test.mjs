import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

function loadPolicy() {
  const sourcePath = path.join(currentDir, 'pkceLoginPolicy.ts');
  const source = fs.readFileSync(sourcePath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: sourcePath,
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports }, { filename: sourcePath });
  return module.exports;
}

test('PKCE login rejects missing configuration without a tenant fallback', () => {
  const { pkceConfigurationError } = loadPolicy();
  assert.match(
    pkceConfigurationError({
      issuer: 'https://id.example',
      clientId: 'mobile',
      redirectUri: 'veyviz://auth/callback',
    }),
    /valid tenant/i,
  );
  assert.match(pkceConfigurationError({ tenantId: 'tenant-a' }), /not configured/i);
  assert.equal(
    pkceConfigurationError({
      issuer: 'https://id.example/realms/tenant-a',
      clientId: 'veyviz-mobile',
      redirectUri: 'veyviz://auth/callback',
      tenantId: 'tenant-a',
    }),
    null,
  );
});

test('PKCE login keeps cancellation silent and redacts gateway diagnostics', () => {
  const { userSafePkceFailure } = loadPolicy();
  assert.equal(userSafePkceFailure({ code: 'MOBILE_AUTH_CANCELLED' }), null);
  assert.match(userSafePkceFailure({ code: 'MOBILE_AUTHORITY_MISMATCH' }), /selected tenant/i);
  assert.equal(
    userSafePkceFailure({ code: 'untrusted-internal-diagnostic' }),
    'Sign-in could not be completed. Try again.',
  );
});

test('tenant-bound PKCE config uses the exact discovered tenant response', () => {
  const { createTenantBoundPkceConfig } = loadPolicy();
  const device = {
    deviceId: 'mob_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    platform: 'android',
    appVersion: '1.0.0',
    osVersion: '13',
  };
  const response = {
    tenantId: 'tenant-a',
    issuer: 'https://id.example/realms/tenant-a',
    clientId: 'public-mobile-client',
    redirectUri: 'veyviz://auth/callback',
    scopes: ['openid', 'profile', 'email', 'offline_access'],
    pkceMethod: 'S256',
  };

  assert.equal(
    JSON.stringify(createTenantBoundPkceConfig('tenant-a', response, device)),
    JSON.stringify({
      tenantId: response.tenantId,
      issuer: response.issuer,
      clientId: response.clientId,
      redirectUri: response.redirectUri,
      scopes: response.scopes,
      device,
    }),
  );
});

test('tenant-bound PKCE config rejects tenant mismatch and incomplete or non-S256 authority', () => {
  const { createTenantBoundPkceConfig } = loadPolicy();
  const device = {
    deviceId: 'mob_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    platform: 'android',
    appVersion: '1.0.0',
  };
  const valid = {
    tenantId: 'tenant-a',
    issuer: 'https://id.example/realms/tenant-a',
    clientId: 'public-mobile-client',
    redirectUri: 'veyviz://auth/callback',
    scopes: ['openid'],
    pkceMethod: 'S256',
  };

  assert.throws(
    () => createTenantBoundPkceConfig('tenant-b', valid, device),
    /MOBILE_AUTH_CONFIG_INVALID/,
  );
  assert.throws(
    () => createTenantBoundPkceConfig('tenant-a', { ...valid, issuer: '' }, device),
    /MOBILE_AUTH_CONFIG_INVALID/,
  );
  assert.throws(
    () => createTenantBoundPkceConfig('tenant-a', { ...valid, pkceMethod: 'plain' }, device),
    /MOBILE_AUTH_CONFIG_INVALID/,
  );
});

test('tenant-bound PKCE config rejects response normalization and tenant guessing', () => {
  const { createTenantBoundPkceConfig } = loadPolicy();
  const device = {
    deviceId: 'mob_cccccccccccccccccccccccccccccccc',
    platform: 'android',
    appVersion: '1.0.0',
  };
  const response = {
    tenantId: ' tenant-a ',
    issuer: 'https://id.example/realms/tenant-a',
    clientId: 'public-mobile-client',
    redirectUri: 'veyviz://auth/callback',
    scopes: ['openid'],
    pkceMethod: 'S256',
  };

  assert.throws(
    () => createTenantBoundPkceConfig('tenant-a', response, device),
    /MOBILE_AUTH_CONFIG_INVALID/,
  );
});

test('customer auth wiring discovers an account before native credential sign-in', () => {
  const appRoot = path.resolve(currentDir, '../..');
  const tenantSource = fs.readFileSync(path.join(appRoot, 'app/tenant.tsx'), 'utf8');
  const loginSource = fs.readFileSync(path.join(appRoot, 'app/login.tsx'), 'utf8');
  const indexSource = fs.readFileSync(path.join(appRoot, 'app/index.tsx'), 'utf8');
  const formSource = fs.readFileSync(
    path.join(appRoot, 'src/auth/NativeCredentialLoginForm.tsx'),
    'utf8',
  );

  assert.match(indexSource, /session\.status === 'signed-out'[\s\S]*href="\/tenant"/);
  assert.match(tenantSource, /discover\(email\)/);
  assert.match(tenantSource, /router\.replace\('\/login'\)/);
  assert.match(loginSource, /tenantDiscovery\.selectedTenantId/);
  assert.match(loginSource, /tenantDiscovery\.accountIdentifier/);
  assert.match(formSource, /secureTextEntry/);
  assert.match(loginSource, /api\.loginWithNativeCredential\(/);
  assert.match(loginSource, /sessionRuntime\.saveSession\(result\.data\)/);
  assert.match(formSource, /clearPassword\(\)[\s\S]*props\.onSignIn\(submittedPassword\)/);
  assert.match(formSource, /submittedPassword = ''[\s\S]*await pendingSignIn/);
  assert.doesNotMatch(
    loginSource,
    /authRuntime|startLogin|openAuthSession|WebBrowser|System browser|getAuthConfig/,
  );
  assert.doesNotMatch(loginSource, /console\.|logger\.|setItemAsync\([^)]*password/i);
  assert.doesNotMatch(formSource, /console\.|logger\.|WebBrowser|openAuthSession/i);
});
test('tenant selection cannot be supplied by a route parameter or a display label', () => {
  const appRoot = path.resolve(currentDir, '../..');
  const loginSource = fs.readFileSync(path.join(appRoot, 'app/login.tsx'), 'utf8');
  const tenantSource = fs.readFileSync(path.join(appRoot, 'app/tenant.tsx'), 'utf8');

  assert.match(loginSource, /tenantDiscovery\.selectedTenantId/);
  assert.doesNotMatch(loginSource, /useLocalSearchParams|params\.tenantId/);
  assert.match(tenantSource, /selectTenant\(tenant\.tenantId\)/);
  assert.doesNotMatch(tenantSource, /pathname:[\s\S]*tenantId/);
});
