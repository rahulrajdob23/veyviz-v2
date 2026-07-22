import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(dir, 'mobileDeviceIdentity.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
vm.runInNewContext(
  compiled,
  { module, exports: module.exports, require: () => ({}), Uint8Array },
  { filename: sourcePath },
);
const { getOrCreateMobileDeviceInfo } = module.exports;
function storage(initial) {
  let value = initial;
  let writes = 0;
  return {
    get writes() {
      return writes;
    },
    async getItemAsync() {
      return value ?? null;
    },
    async setItemAsync(_key, next) {
      value = next;
      writes += 1;
    },
    async deleteItemAsync() {
      value = null;
    },
  };
}
const generated = 'mob_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

test('reuses a valid device identity without rewriting it', async () => {
  const store = storage(generated);
  const result = await getOrCreateMobileDeviceInfo({
    secureStorage: store,
    platform: 'android',
    appVersion: '1.0.0',
    randomId: async () => {
      throw new Error('unexpected');
    },
  });
  assert.equal(result.deviceId, generated);
  assert.equal(store.writes, 0);
});
test('invalid stored identity is replaced by normalized secure identity', async () => {
  const store = storage('invalid');
  const result = await getOrCreateMobileDeviceInfo({
    secureStorage: store,
    platform: 'android',
    appVersion: '1.0.0',
    randomId: async () => generated.toUpperCase(),
  });
  assert.equal(result.deviceId, generated);
  assert.equal(store.writes, 1);
});
test('invalid generated identity fails closed without persistence', async () => {
  const store = storage(null);
  await assert.rejects(
    getOrCreateMobileDeviceInfo({
      secureStorage: store,
      platform: 'android',
      appVersion: '1.0.0',
      randomId: async () => 'predictable-device',
    }),
    /invalid/i,
  );
  assert.equal(store.writes, 0);
});
