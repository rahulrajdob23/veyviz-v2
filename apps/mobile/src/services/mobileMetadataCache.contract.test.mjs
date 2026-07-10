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

  const stored = await cache.write('/me', {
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
  });

  assert.equal(stored, true);
  assert.equal(storage.values.size, 1);
  const raw = [...storage.values.values()][0];
  assert.doesNotMatch(raw, /access-secret|refresh-secret|session-secret|ExponentPushToken|rtsp|camera\.jpg/);

  const cached = await cache.read('/me');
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

  assert.equal(await cache.write('/auth/login', { ok: true }), false);
  assert.equal(await cache.write('/recordings', [{ id: 'recording-1' }]), false);
  assert.equal(await cache.write('/alerts', [{ id: 'alert-1' }]), false);
  assert.equal(await cache.write('/sites', [{ id: 'site-1' }], 'POST'), false);
  assert.equal(storage.values.size, 0);
});

test('sanitizes persisted values again on read and removes invalid envelopes', async () => {
  const { PersistentSanitizedMetadataCache } = loadCacheModule();
  const storage = createStorage();
  const cache = new PersistentSanitizedMetadataCache({ storage });

  await cache.write('/sites', [{ id: 'site-1' }]);
  const key = [...storage.values.keys()][0];
  storage.values.set(key, JSON.stringify({
    version: 1,
    path: '/sites',
    cachedAt: '2026-07-10T10:00:00.000Z',
    data: [{ id: 'site-1', authorization: 'Bearer secret', videoUrl: 'https://cdn/x.mp4' }],
  }));

  assert.deepEqual(plain(await cache.read('/sites')), {
    data: [{ id: 'site-1' }],
    cachedAt: '2026-07-10T10:00:00.000Z',
    stale: true,
  });

  storage.values.set(key, '{broken-json');
  assert.equal(await cache.read('/sites'), null);
  assert.equal(storage.values.has(key), false);
});

test('caps payload size and clears only its metadata namespace', async () => {
  const { PersistentSanitizedMetadataCache } = loadCacheModule();
  const storage = createStorage();
  const cache = new PersistentSanitizedMetadataCache({ storage, maxBytes: 160 });

  storage.values.set('unrelated', 'keep');
  assert.equal(await cache.write('/app/config', { value: 'x'.repeat(200) }), false);
  assert.equal(await cache.write('/me', { id: 'u1' }), true);

  await cache.clear();

  assert.deepEqual([...storage.values.entries()], [['unrelated', 'keep']]);
});

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}
