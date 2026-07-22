import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(dir, 'mobileSessionRuntime.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
vm.runInNewContext(
  compiled,
  {
    module,
    exports: module.exports,
    Date,
    Map,
    Promise,
    require: (specifier) =>
      specifier === './mobileMetadataCache' ? { PersistentSanitizedMetadataCache: class {} } : {},
  },
  { filename: sourcePath },
);
const { NativeMobileSessionRuntime } = module.exports;

const KEY = 'veyviz.mobile.session.v1';
const now = new Date('2026-07-22T12:00:00.000Z');
const session = (overrides = {}) => ({
  accessToken: 'access-original',
  refreshToken: 'refresh-original',
  expiresAt: '2026-07-22T14:00:00.000Z',
  sessionId: 'session-a',
  deviceId: 'mob_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  tenantId: 'tenant-a',
  principalId: 'principal-a',
  authMode: 'native-credential',
  ...overrides,
});
const ok = (data) => ({ ok: true, data, meta: {} });
const fail = (code, retryable, status) => ({
  ok: false,
  error: { code, message: 'safe failure', retryable, status },
  meta: {},
});

function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    async getItemAsync(key) {
      return values.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      values.set(key, value);
    },
    async deleteItemAsync(key) {
      values.delete(key);
    },
  };
}
function api(overrides = {}) {
  return {
    async refreshSession() {
      throw new Error('unexpected refresh');
    },
    async me(value) {
      return ok({
        principalType: 'user',
        principalIds: [value.principalId],
        roles: [],
        permissions: [],
        scopedPermissions: [],
      });
    },
    async logout() {
      return ok({ revoked: true });
    },
    async logoutAll() {
      return ok({ revoked: true });
    },
    ...overrides,
  };
}
const runtime = (store, port = api()) =>
  new NativeMobileSessionRuntime({ secureStorage: store, api: port, clock: () => now });

test('restores a tenant-bound native session without persisting password material', async () => {
  const store = storage();
  const subject = runtime(store);
  await subject.saveSession(session());
  assert.doesNotMatch(store.values.get(KEY), /"password"\s*:/i);
  const result = await subject.bootstrapForLaunch();
  assert.equal(result.status, 'authenticated');
  assert.equal(result.source, 'stored');
  assert.equal(result.session.tenantId, 'tenant-a');
  assert.equal(result.session.authMode, 'native-credential');
});

test('refresh carries native auth mode and atomically replaces rotated tokens', async () => {
  const store = storage();
  let input;
  const replacement = session({ accessToken: 'access-rotated', refreshToken: 'refresh-rotated' });
  const subject = runtime(
    store,
    api({
      async refreshSession(value) {
        input = value;
        return ok(replacement);
      },
    }),
  );
  await subject.saveSession(session({ expiresAt: '2026-07-22T12:00:30.000Z' }));
  const result = await subject.bootstrapForLaunch();
  assert.equal(result.status, 'authenticated');
  assert.equal(result.source, 'refreshed');
  assert.equal(input.authMode, 'native-credential');
  assert.equal(input.tenantId, 'tenant-a');
  const stored = JSON.parse(store.values.get(KEY));
  assert.equal(stored.accessToken, 'access-rotated');
  assert.equal(stored.refreshToken, 'refresh-rotated');
  assert.equal(JSON.stringify(stored).includes('refresh-original'), false);
});

for (const [label, replacement] of [
  ['wrong tenant', session({ tenantId: 'tenant-b' })],
  ['wrong device', session({ deviceId: 'mob_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' })],
  ['wrong principal', session({ principalId: 'principal-b' })],
  ['changed auth mode', session({ authMode: 'pkce' })],
])
  test(`${label} refresh fails closed and purges authority`, async () => {
    const store = storage();
    const subject = runtime(
      store,
      api({
        async refreshSession() {
          return ok(replacement);
        },
      }),
    );
    await subject.saveSession(session({ expiresAt: '2026-07-22T12:00:30.000Z' }));
    const result = await subject.bootstrapForLaunch();
    assert.equal(result.status, 'error');
    assert.equal(result.error.code, 'MOBILE_INVALID_AUTH_SESSION');
    assert.equal(store.values.has(KEY), false);
  });

test('server principal mismatch purges stored authority', async () => {
  const store = storage();
  const subject = runtime(
    store,
    api({
      async me() {
        return ok({
          principalType: 'user',
          principalIds: ['principal-b'],
          roles: [],
          permissions: [],
          scopedPermissions: [],
        });
      },
    }),
  );
  await subject.saveSession(session());
  const result = await subject.bootstrapForLaunch();
  assert.equal(result.error.code, 'MOBILE_AUTHORITY_MISMATCH');
  assert.equal(store.values.has(KEY), false);
});

test('offline refresh preserves the bounded prior session for retry', async () => {
  const store = storage();
  const subject = runtime(
    store,
    api({
      async refreshSession() {
        return fail('NETWORK_ERROR', true);
      },
    }),
  );
  await subject.saveSession(session({ expiresAt: '2026-07-22T12:00:30.000Z' }));
  const result = await subject.bootstrapForForeground();
  assert.equal(result.status, 'error');
  assert.equal(result.error.retryable, true);
  assert.equal(result.session.tenantId, 'tenant-a');
  assert.equal(store.values.has(KEY), true);
});

test('malformed and incomplete storage are purged and treated as signed out', async () => {
  for (const value of ['{broken', JSON.stringify({ accessToken: 'only' })]) {
    const store = storage({ [KEY]: value });
    const result = await runtime(store).bootstrapForLaunch();
    assert.equal(result.status, 'signed-out');
    assert.equal(store.values.has(KEY), false);
  }
});

test('logout purges locally before remote revocation, including offline failure', async () => {
  const store = storage();
  let absent = false;
  const subject = runtime(
    store,
    api({
      async logout() {
        absent = !store.values.has(KEY);
        throw new Error('offline');
      },
    }),
  );
  await subject.saveSession(session());
  const result = await subject.logoutCurrentSession();
  assert.equal(absent, true);
  assert.equal(result.ok, false);
  assert.equal(store.values.has(KEY), false);
});

test('logout racing refresh prevents stale token restoration', async () => {
  const store = storage();
  let resolveRefresh;
  const pending = new Promise((resolve) => {
    resolveRefresh = resolve;
  });
  const subject = runtime(
    store,
    api({
      async refreshSession() {
        return pending;
      },
    }),
  );
  await subject.saveSession(session({ expiresAt: '2026-07-22T12:00:30.000Z' }));
  const refreshing = subject.refreshStoredSession();
  await Promise.resolve();
  await subject.logoutCurrentSession();
  resolveRefresh(ok(session({ accessToken: 'stale', refreshToken: 'stale' })));
  const result = await refreshing;
  assert.equal(result.error.code, 'MOBILE_SESSION_CONTEXT_CHANGED');
  assert.equal(store.values.has(KEY), false);
});
