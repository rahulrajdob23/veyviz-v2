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

  const source = fs.readFileSync(resolvedPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: resolvedPath,
  }).outputText;
  const module = { exports: {} };
  cache.set(resolvedPath, module);
  const localRequire = (specifier) => {
    if (!specifier.startsWith('.')) return nodeRequire(specifier);
    const candidate = path.resolve(path.dirname(resolvedPath), specifier);
    return loadTypeScriptModule(fs.existsSync(candidate) ? candidate : `${candidate}.ts`, cache);
  };
  const context = vm.createContext({
    module,
    exports: module.exports,
    require: localRequire,
    AbortController,
    Response,
    clearTimeout,
    fetch,
    setTimeout,
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}

function loadCacheModule() {
  return loadTypeScriptModule(path.join(currentDir, 'mobileMetadataCache.ts'));
}

const scopeA = { tenantId: 'tenant-a', principalId: 'user-a' };
const scopeB = { tenantId: 'tenant-b', principalId: 'user-b' };

function createStorage() {
  const values = new Map();
  return {
    values,
    async getItem(key) {
      return values.get(key) ?? null;
    },
    async setItem(key, value) {
      values.set(key, value);
    },
    async removeItem(key) {
      values.delete(key);
    },
    async keys() {
      return [...values.keys()];
    },
  };
}

test('persists only recursively sanitized approved metadata', async () => {
  const { PersistentSanitizedMetadataCache } = loadCacheModule();
  const storage = createStorage();
  const cache = new PersistentSanitizedMetadataCache({
    storage,
    clock: () => new Date('2026-07-10T10:00:00.000Z'),
  });

  const stored = await cache.write(
    '/sites',
    {
      userId: 'user-1',
      displayName: 'Operator',
      supportUrl: 'https://support.veyviz.com/mobile',
      accessToken: 'access-secret',
      nested: {
        refreshToken: 'refresh-secret',
        sessionId: 'session-secret',
        pushToken: 'ExponentPushToken[secret]',
        streamUrl: 'rtsp://camera.internal/live',
        thumbnail: 'https://cdn.example/camera.jpg',
        safe: true,
      },
    },
    'GET',
    scopeA,
  );

  assert.equal(stored, true);
  assert.equal(storage.values.size, 1);
  const raw = [...storage.values.values()][0];
  assert.doesNotMatch(
    raw,
    /access-secret|refresh-secret|session-secret|ExponentPushToken|rtsp|camera\.jpg/,
  );

  const cached = await cache.read('/sites', scopeA);
  assert.deepEqual(plain(cached), {
    data: {
      userId: 'user-1',
      displayName: 'Operator',
      supportUrl: 'https://support.veyviz.com/mobile',
      nested: { safe: true },
    },
    cachedAt: '2026-07-10T10:00:00.000Z',
    stale: true,
  });
});

test('rejects auth, media, mutation, and non-whitelisted cache writes', async () => {
  const { PersistentSanitizedMetadataCache } = loadCacheModule();
  const storage = createStorage();
  const cache = new PersistentSanitizedMetadataCache({ storage });

  assert.equal(await cache.write('/auth/login', { ok: true }, 'GET', scopeA), false);
  assert.equal(await cache.write('/recordings', [{ id: 'recording-1' }], 'GET', scopeA), false);
  assert.equal(await cache.write('/alerts', [{ id: 'alert-1' }], 'GET', scopeA), false);
  assert.equal(await cache.write('/sites', [{ id: 'site-1' }], 'POST', scopeA), false);
  assert.equal(storage.values.size, 0);
});

test('does not persist profile authorization metadata', async () => {
  const { PersistentSanitizedMetadataCache } = loadCacheModule();
  const storage = createStorage();
  const cache = new PersistentSanitizedMetadataCache({ storage });

  assert.equal(await cache.write('/me', { permissions: ['alerts.read'] }, 'GET', scopeA), false);
  assert.equal(await cache.read('/me', scopeA), null);
  assert.equal(storage.values.size, 0);
});

test('clears only the requested tenant-principal scope', async () => {
  const { PersistentSanitizedMetadataCache } = loadCacheModule();
  const storage = createStorage();
  const cache = new PersistentSanitizedMetadataCache({ storage });

  await cache.write('/sites', [{ id: 'site-a' }], 'GET', scopeA);
  await cache.write('/sites', [{ id: 'site-b' }], 'GET', scopeB);
  await cache.clear(scopeA);

  assert.equal(await cache.read('/sites', scopeA), null);
  assert.deepEqual(plain(await cache.read('/sites', scopeB))?.data, [{ id: 'site-b' }]);
});

test('a write already in flight cannot resurrect metadata after clear', async () => {
  const { PersistentSanitizedMetadataCache } = loadCacheModule();
  const storage = createStorage();
  let releaseWrite;
  let writeStarted;
  const started = new Promise((resolve) => { writeStarted = resolve; });
  const release = new Promise((resolve) => { releaseWrite = resolve; });
  const originalSet = storage.setItem;
  storage.setItem = async (key, value) => {
    writeStarted();
    await release;
    return originalSet.call(storage, key, value);
  };
  const cache = new PersistentSanitizedMetadataCache({ storage });

  const pending = cache.write('/sites', [{ id: 'site-a' }], 'GET', scopeA);
  await started;
  await cache.clear(scopeA);
  releaseWrite();

  assert.equal(await pending, false);
  assert.equal(await cache.read('/sites', scopeA), null);
});

test('sanitizes persisted values again on read and removes invalid envelopes', async () => {
  const { PersistentSanitizedMetadataCache } = loadCacheModule();
  const storage = createStorage();
  const cache = new PersistentSanitizedMetadataCache({
    storage,
    clock: () => new Date('2026-07-10T10:00:30.000Z'),
  });

  await cache.write('/sites', [{ id: 'site-1' }], 'GET', scopeA);
  const key = [...storage.values.keys()][0];
  storage.values.set(
    key,
    JSON.stringify({
      version: 2,
      path: '/sites',
      scope: scopeA,
      cachedAt: '2026-07-10T10:00:00.000Z',
      data: [{ id: 'site-1', authorization: 'Bearer secret', videoUrl: 'https://cdn/x.mp4' }],
    }),
  );

  assert.deepEqual(plain(await cache.read('/sites', scopeA)), {
    data: [{ id: 'site-1' }],
    cachedAt: '2026-07-10T10:00:00.000Z',
    stale: true,
  });

  storage.values.set(key, '{broken-json');
  assert.equal(await cache.read('/sites', scopeA), null);
  assert.equal(storage.values.has(key), false);
});

test('partitions metadata by tenant and principal and expires stale entries', async () => {
  const { PersistentSanitizedMetadataCache } = loadCacheModule();
  const storage = createStorage();
  let now = new Date('2026-07-10T10:00:00.000Z');
  const cache = new PersistentSanitizedMetadataCache({
    storage,
    clock: () => now,
    maxAgeMs: 60_000,
  });

  assert.equal(await cache.write('/sites', [{ id: 'site-a' }], 'GET', scopeA), true);
  assert.equal(await cache.read('/sites', scopeB), null);
  assert.deepEqual(plain(await cache.read('/sites', scopeA))?.data, [{ id: 'site-a' }]);

  now = new Date('2026-07-10T10:01:01.000Z');
  assert.equal(await cache.read('/sites', scopeA), null);
  assert.equal(storage.values.size, 0);
});

test('caps payload size and clears only its metadata namespace', async () => {
  const { PersistentSanitizedMetadataCache } = loadCacheModule();
  const storage = createStorage();
  const cache = new PersistentSanitizedMetadataCache({ storage, maxBytes: 160 });

  storage.values.set('unrelated', 'keep');
  storage.values.set('veyviz.mobile.metadata.v1:%2Fsites', 'legacy');
  assert.equal(
    await cache.write('/app/config', { value: 'safe-but-not-approved' }, 'GET', scopeA),
    false,
  );
  assert.equal(await cache.write('/sites', { id: 's1' }, 'GET', scopeA), true);

  await cache.clear();

  assert.deepEqual([...storage.values.entries()], [['unrelated', 'keep']]);
});

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}
