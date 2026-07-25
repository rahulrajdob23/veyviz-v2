import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(currentDir, '../..');

const read = (relativePath) => fs.readFileSync(path.join(appRoot, relativePath), 'utf8');

test('customer auth wiring discovers an account before native credential sign-in', () => {
  const tenantSource = read('app/tenant.tsx');
  const loginSource = read('app/login.tsx');
  const indexSource = read('app/index.tsx');
  const formSource = read('src/auth/NativeCredentialLoginForm.tsx');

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
  // AUTH-001: in-app sign-in is the only customer flow, and the password is
  // never logged, persisted, or carried into a browser handoff.
  assert.doesNotMatch(
    loginSource,
    /authRuntime|startLogin|openAuthSession|WebBrowser|System browser|getAuthConfig/,
  );
  assert.doesNotMatch(loginSource, /console\.|logger\.|setItemAsync\([^)]*password/i);
  assert.doesNotMatch(formSource, /console\.|logger\.|WebBrowser|openAuthSession/i);
});

test('tenant selection cannot be supplied by a route parameter or a display label', () => {
  const loginSource = read('app/login.tsx');
  const tenantSource = read('app/tenant.tsx');

  assert.match(loginSource, /tenantDiscovery\.selectedTenantId/);
  assert.doesNotMatch(loginSource, /useLocalSearchParams|params\.tenantId/);
  assert.match(tenantSource, /selectTenant\(tenant\.tenantId\)/);
  assert.doesNotMatch(tenantSource, /pathname:[\s\S]*tenantId/);
});
