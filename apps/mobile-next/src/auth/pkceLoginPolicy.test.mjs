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
  assert.match(pkceConfigurationError({ issuer: 'https://id.example', clientId: 'mobile', redirectUri: 'veyviz://auth/callback' }), /valid tenant/i);
  assert.match(pkceConfigurationError({ tenantId: 'tenant-a' }), /not configured/i);
  assert.equal(pkceConfigurationError({
    issuer: 'https://id.example/realms/tenant-a',
    clientId: 'veyviz-mobile',
    redirectUri: 'veyviz://auth/callback',
    tenantId: 'tenant-a',
  }), null);
});

test('PKCE login keeps cancellation silent and redacts gateway diagnostics', () => {
  const { userSafePkceFailure } = loadPolicy();
  assert.equal(userSafePkceFailure({ code: 'MOBILE_AUTH_CANCELLED' }), null);
  assert.match(userSafePkceFailure({ code: 'MOBILE_AUTHORITY_MISMATCH' }), /selected tenant/i);
  assert.equal(userSafePkceFailure({ code: 'untrusted-internal-diagnostic' }), 'Sign-in could not be completed. Try again.');
});
