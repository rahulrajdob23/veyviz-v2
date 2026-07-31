import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

function loadTypeScriptModule(sourcePath, cache = new Map()) {
  const resolvedPath = path.resolve(sourcePath);
  if (cache.has(resolvedPath)) return cache.get(resolvedPath).exports;
  const compiled = ts.transpileModule(fs.readFileSync(resolvedPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: resolvedPath,
  }).outputText;
  const module = { exports: {} };
  cache.set(resolvedPath, module);
  const localRequire = (specifier) => {
    if (!specifier.startsWith('.')) return nodeRequire(specifier);
    const candidate = path.resolve(path.dirname(resolvedPath), specifier);
    return loadTypeScriptModule(fs.existsSync(candidate) ? candidate : `${candidate}.ts`, cache);
  };
  vm.runInContext(
    compiled,
    vm.createContext({
      module,
      exports: module.exports,
      require: localRequire,
      URL,
      Date,
      process: { env: {} },
    }),
    { filename: resolvedPath },
  );
  return module.exports;
}

function harness(options = {}) {
  const calls = [];
  const deleted = [];
  let now = Date.parse('2026-07-20T00:00:00.000Z');
  const fileSystem = {
    cacheDirectory: 'file:///private-cache',
    makeDirectoryAsync: async () => undefined,
    downloadAsync: async (url, uri, request) => {
      calls.push({ url, uri, headers: request.headers });
      return { status: options.status ?? 200, uri };
    },
    getInfoAsync: async () => ({ exists: true, size: options.size ?? 1024 }),
    deleteAsync: async (uri) => deleted.push(uri),
  };
  const { MobilePrivateThumbnailCache } = loadTypeScriptModule(
    path.join(currentDir, 'mobilePrivateThumbnailCache.ts'),
  );
  const cache = new MobilePrivateThumbnailCache({
    apiBaseUrl: 'https://hub.veyviz.com',
    fileSystemLoader: async () => fileSystem,
    clock: () => new Date(now),
    ttlMs: 1_000,
    maxEntries: options.maxEntries ?? 2,
    maxBytes: options.maxBytes ?? 4096,
  });
  return { cache, calls, deleted, advance: (ms) => (now += ms) };
}

const session = { accessToken: 'private-token', tenantId: 'tenant-a', principalId: 'user-a' };

test('downloads an authenticated alert thumbnail and reuses only the scoped private entry', async () => {
  const { cache, calls } = harness();
  const reference = {
    owner: 'alerts',
    resourceId: 'alert-1',
    path: '/api/mobile/v1/alerts/alert-1/preview',
  };
  const first = await cache.load({ session, reference });
  const second = await cache.load({ session, reference });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.authorization, 'Bearer private-token');
  assert.equal(calls[0].headers['cache-control'], 'no-store');
  assert.equal(second.meta.cached, true);
  assert.doesNotMatch(first.data.uri, /private-token/);
});

test('does not reuse a thumbnail across tenant or principal scope', async () => {
  const { cache, calls } = harness();
  const reference = {
    owner: 'recordings',
    resourceId: 'rec-1',
    path: '/api/mobile/v1/recordings/rec-1/thumbnail',
  };
  await cache.load({ session, reference });
  await cache.load({ session: { ...session, tenantId: 'tenant-b' }, reference });
  assert.equal(calls.length, 2);
});

test('evicts old entries at the configured bound and purges on background', async () => {
  const { cache, deleted } = harness({ maxEntries: 1 });
  await cache.load({
    session,
    reference: {
      owner: 'alerts',
      resourceId: 'alert-1',
      path: '/api/mobile/v1/alerts/alert-1/preview',
    },
  });
  await cache.load({
    session,
    reference: {
      owner: 'alerts',
      resourceId: 'alert-2',
      path: '/api/mobile/v1/alerts/alert-2/preview',
    },
  });
  assert.equal(deleted.length, 1);
  await cache.handleAppStateChange('background');
  assert.ok(deleted.some((uri) => uri.endsWith('/veyviz-private-thumbnails')));
});

test('fails closed for wrong owner paths and permission denial', async () => {
  const invalid = harness();
  const rejected = await invalid.cache.load({
    session,
    reference: {
      owner: 'alerts',
      resourceId: 'alert-1',
      path: '/api/mobile/v1/recordings/alert-1/thumbnail',
    },
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.code, 'MOBILE_VALIDATION_FAILED');
  const denied = harness({ status: 403 });
  const result = await denied.cache.load({
    session,
    reference: {
      owner: 'alerts',
      resourceId: 'alert-1',
      path: '/api/mobile/v1/alerts/alert-1/preview',
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_PERMISSION_DENIED');
});
