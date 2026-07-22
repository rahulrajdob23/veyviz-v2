import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'privateAlertMediaCache.ts');
let source = fs
  .readFileSync(sourcePath, 'utf8')
  .replace(/export const privateAlertMediaCache[\s\S]*?\n\}\);\n/, '');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
vm.runInNewContext(
  compiled,
  { module, exports: module.exports, URL, Date, Map, Uint8Array },
  { filename: sourcePath },
);
const { PrivateAlertMediaCache } = module.exports;

function fixture(status = 200) {
  const deleted = [];
  const downloads = [];
  const fileSystem = {
    cacheDirectory: 'file:///private-cache',
    async makeDirectoryAsync() {},
    async downloadAsync(endpoint, uri, options) {
      downloads.push({ endpoint, uri, options });
      return { uri, status };
    },
    async getInfoAsync() {
      return { exists: true, size: 128 };
    },
    async deleteAsync(uri) {
      deleted.push(uri);
    },
  };
  const cache = new PrivateAlertMediaCache({
    apiBaseUrl: 'https://app.veyviz.com',
    fileSystemLoader: async () => fileSystem,
    clock: () => 1_000,
  });
  return { cache, deleted, downloads };
}

const session = { accessToken: 'private-token', tenantId: 'tenant-a', principalId: 'user-a' };

test('downloads protected preview to app-private cache with bearer authorization', async () => {
  const { cache, downloads } = fixture();
  const result = await cache.load({
    session,
    alertId: 'alert-1',
    kind: 'preview',
    path: '/api/mobile/v1/alerts/alert-1/preview',
  });
  assert.equal(result.ok, true);
  assert.equal(downloads.length, 1);
  assert.equal(
    downloads[0].endpoint,
    'https://app.veyviz.com/api/mobile/v1/alerts/alert-1/preview',
  );
  assert.equal(downloads[0].options.headers.authorization, 'Bearer private-token');
  assert.match(result.data.uri, /^file:\/\/\/private-cache\/veyviz-private-alert-media/);
});

test('rejects public or mismatched paths without fetching', async () => {
  const { cache, downloads } = fixture();
  const result = await cache.load({
    session,
    alertId: 'alert-1',
    kind: 'preview',
    path: 'https://storage.googleapis.com/public/object',
  });
  assert.equal(result.ok, false);
  assert.equal(downloads.length, 0);
});

test('purge clears tenant-private cache and invalidates prior entries', async () => {
  const { cache, deleted, downloads } = fixture();
  const input = {
    session,
    alertId: 'alert-1',
    kind: 'preview',
    path: '/api/mobile/v1/alerts/alert-1/preview',
  };
  await cache.load(input);
  await cache.clear();
  await cache.load(input);
  assert.equal(downloads.length, 2);
  assert.ok(deleted.some((uri) => uri.endsWith('/veyviz-private-alert-media')));
});

test('maps wrong-tenant denial without retaining bytes', async () => {
  const { cache, deleted } = fixture(403);
  const result = await cache.load({
    session,
    alertId: 'alert-1',
    kind: 'clip',
    path: '/api/mobile/v1/alerts/alert-1/clip',
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_PERMISSION_DENIED');
  assert.equal(deleted.length, 1);
});
