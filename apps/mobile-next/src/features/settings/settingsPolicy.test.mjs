import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'settingsPolicy.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
vm.runInNewContext(compiled, { module, exports: module.exports, URL }, { filename: sourcePath });
const policy = module.exports;

test('push controls stay hidden without an explicit provider-backed capability', () => {
  assert.equal(policy.pushPreferencesSupported(undefined), false);
  assert.equal(policy.pushPreferencesSupported({ criticalAlerts: true }), false);
  assert.equal(
    policy.pushPreferencesSupported({ providerBacked: true, preferencesSupported: true }),
    true,
  );
});

test('support and privacy links accept only credential-free HTTPS URLs', () => {
  assert.equal(policy.approvedExternalUrl('http://example.test/privacy'), undefined);
  assert.equal(policy.approvedExternalUrl('https://user:secret@example.test/privacy'), undefined);
  assert.equal(policy.approvedExternalUrl('not a url'), undefined);
  assert.equal(
    policy.approvedExternalUrl('https://app.veyviz.com/privacy'),
    'https://app.veyviz.com/privacy',
  );
});

test('build information never fabricates a release identity', () => {
  const known = policy.buildInformation('0.1.0', '57');
  assert.equal(known.version, '0.1.0');
  assert.equal(known.build, '57');
  const missing = policy.buildInformation(undefined, '');
  assert.equal(missing.version, 'Unavailable');
  assert.equal(missing.build, 'Unavailable');
});
