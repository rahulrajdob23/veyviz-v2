import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

function loadPolicy() {
  const sourcePath = path.join(currentDir, 'nativeCredentialLoginPolicy.ts');
  const source = fs.readFileSync(sourcePath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: sourcePath,
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports }, { filename: sourcePath });
  return module.exports;
}

test('native credential failures distinguish denied and unavailable states', () => {
  const { userSafeNativeCredentialFailure } = loadPolicy();
  assert.equal(
    userSafeNativeCredentialFailure({ code: 'HTTP_401', status: 401 }),
    'The email or password is incorrect.',
  );
  assert.match(
    userSafeNativeCredentialFailure({ code: 'HTTP_403', status: 403 }),
    /not permitted/i,
  );
  assert.match(
    userSafeNativeCredentialFailure({ code: 'HTTP_404', status: 404 }),
    /not available/i,
  );
});

test('native credential failures distinguish offline and throttled states', () => {
  const { userSafeNativeCredentialFailure } = loadPolicy();
  assert.match(userSafeNativeCredentialFailure({ code: 'NETWORK_ERROR' }), /connection/i);
  assert.match(userSafeNativeCredentialFailure({ code: 'HTTP_503', status: 503 }), /connection/i);
  assert.match(userSafeNativeCredentialFailure({ code: 'HTTP_429', status: 429 }), /too many/i);
});

test('native credential failures redact unknown server diagnostics', () => {
  const { userSafeNativeCredentialFailure } = loadPolicy();
  const message = userSafeNativeCredentialFailure({
    code: 'internal-secret-diagnostic',
    status: 500,
  });
  assert.equal(message, 'Sign-in could not be completed. Try again.');
  assert.doesNotMatch(message, /internal-secret-diagnostic/);
});
