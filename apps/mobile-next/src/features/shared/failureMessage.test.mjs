import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

// Node's own loader only strips TypeScript types unflagged from ~22.18/23.6
// onward; the repo's declared floor is Node >=20.10.0 (package.json
// `engines`), and every other policy harness in this directory already
// avoids that dependency by transpiling through `typescript` and evaluating
// in a `vm` sandbox. This file follows the same pattern for the same reason.
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'failureMessage.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
vm.runInNewContext(compiled, { module, exports: module.exports }, { filename: sourcePath });
const { failureMessage } = module.exports;

test('a server-stated session expiry is the only thing that may claim one', () => {
  assert.equal(
    failureMessage({ code: 'MOBILE_SESSION_EXPIRED' }, 'Alerts'),
    'Your session has expired. Sign in again.',
  );
});

test('a bare 401 does not claim the session expired', () => {
  const message = failureMessage({ code: 'HTTP_401', retryable: false }, 'Plates');
  assert.ok(!/expired/i.test(message));
  assert.ok(!/sign in/i.test(message));
  assert.equal(message, 'Plates could not be loaded. Retry.');
});

test('a stated permission denial names the account, not the session', () => {
  assert.equal(
    failureMessage({ code: 'MOBILE_PERMISSION_DENIED' }, 'Recordings'),
    'Recordings are not available for this account.',
  );
  assert.equal(
    failureMessage({ code: 'HTTP_403' }, 'Recordings'),
    'Recordings are not available for this account.',
  );
});

test('a connection failure says so and offers the one action that helps', () => {
  for (const code of ['NETWORK_UNAVAILABLE', 'NETWORK_ERROR', 'REQUEST_TIMEOUT']) {
    assert.equal(
      failureMessage({ code, retryable: true }, 'Live cameras'),
      'Live cameras could not be loaded. Check your connection and retry.',
    );
  }
});

test('an unknown failure says what happened and nothing more', () => {
  assert.equal(
    failureMessage({ code: 'HTTP_500', retryable: true }, 'Analytics'),
    'Analytics could not be loaded. Retry.',
  );
  assert.equal(
    failureMessage({ code: 'MOBILE_UPSTREAM_UNAVAILABLE', retryable: false }, 'Analytics'),
    'Analytics could not be loaded. Retry.',
  );
});

test('a subject that is grammatically singular still reads correctly', () => {
  assert.equal(
    failureMessage({ code: 'HTTP_403' }, 'Dashboard data'),
    'Dashboard data is not available for this account.',
  );
});

test('a bare 404 only names what is missing when the caller says so', () => {
  // A mapper shared by a list and a single-resource fetch cannot tell, from
  // the shape of the error alone, whether "not found" means the list route
  // failed or the one thing the user asked for is genuinely gone. Only a
  // caller that knows it is in a single-resource context may supply that
  // message; a caller that does not stays on the generic retry copy.
  assert.equal(
    failureMessage(
      { code: 'HTTP_404' },
      'License plate activity',
      'This visit is no longer available.',
    ),
    'This visit is no longer available.',
  );
  assert.equal(
    failureMessage({ code: 'HTTP_404' }, 'License plate activity'),
    'License plate activity could not be loaded. Retry.',
  );
});
