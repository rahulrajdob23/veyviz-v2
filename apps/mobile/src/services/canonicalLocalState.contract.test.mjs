import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

function loadTypeScriptModule(sourcePath, env, cache = new Map()) {
  const resolvedPath = path.resolve(sourcePath);
  if (cache.has(resolvedPath)) return cache.get(resolvedPath).exports;
  const source = fs.readFileSync(resolvedPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: resolvedPath,
  }).outputText;
  const module = { exports: {} };
  cache.set(resolvedPath, module);
  const localRequire = (specifier) => {
    if (!specifier.startsWith('.')) return nodeRequire(specifier);
    const candidate = path.resolve(path.dirname(resolvedPath), specifier);
    return loadTypeScriptModule(
      fs.existsSync(candidate) ? candidate : `${candidate}.ts`,
      env,
      cache,
    );
  };
  const context = vm.createContext({
    module,
    exports: module.exports,
    require: localRequire,
    Response,
    URL,
    fetch,
    AbortController,
    setTimeout,
    clearTimeout,
    process: { env },
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}

const BASE_URL = 'https://hub.veyviz.com';
const TENANT = 'kgf-studio';
const PRINCIPAL = 'owner-1';
const SESSION = { tenantId: TENANT, principalId: PRINCIPAL, sessionId: 'session-1' };

const V1_KEY = `veyviz.mobile.canonical.v1:${TENANT}`;
const V2_KEY = `veyviz.mobile.canonical.v2:${TENANT}:${PRINCIPAL}`;
const V3_KEY = `veyviz.mobile.canonical.v3:${encodeURIComponent(BASE_URL)}:${TENANT}:${PRINCIPAL}`;

const OLD_STATE = JSON.stringify({
  preferences: { selectedSiteId: 'site-4' },
  pins: [
    { targetType: 'camera', targetId: 'cam-gate', displayOrder: 1 },
    { targetType: 'site', targetId: 'site-4', displayOrder: 2 },
  ],
});

// A phone, not a mock of one: the port only ever gets, sets and removes by exact key, so
// a Map is the whole contract. `onSet` is how the last test makes the phone refuse a write.
function createStore(seed = {}, onSet) {
  const values = new Map(Object.entries(seed));
  return {
    values,
    async getItem(key) {
      return values.get(key) ?? null;
    },
    async setItem(key, value) {
      onSet?.(key);
      values.set(key, value);
    },
    async removeItem(key) {
      values.delete(key);
    },
  };
}

// Through the real port, not the store class directly - listPins is what a screen calls,
// and the failure being guarded against is only visible from there. `fetchImpl` refuses
// every request so that any test passing here has also proved pins never leave the phone.
function createApi(store) {
  const { createMobileVeyvizApi } = loadTypeScriptModule(path.join(currentDir, 'veyvizPorts.ts'), {
    EXPO_PUBLIC_API_BASE_URL: BASE_URL,
  });
  const requests = [];
  return {
    requests,
    api: createMobileVeyvizApi({
      baseUrl: BASE_URL,
      localStore: store,
      fetchImpl: async (input) => {
        requests.push(String(input));
        throw new Error('device-local state must not reach the network');
      },
    }),
  };
}

function pinIds(result) {
  return result.data.map((pin) => pin.targetId).join(',');
}

test('pins written before the key changed are still listed after the upgrade', async () => {
  const store = createStore({ [V2_KEY]: OLD_STATE });
  const { api, requests } = createApi(store);

  const listed = await api.listPins(SESSION);
  // The launch after the one that upgraded: a second ports object over the same phone,
  // holding nothing in memory from the first. Reading through one instance proves only
  // that the old value was found once - this proves it was kept.
  const afterRestart = await createApi(store).api.listPins(SESSION);

  assert.equal(listed.ok, true);
  // Joined rather than deep-compared: the ports module runs in its own vm realm, so an
  // array it built is never reference-equal to one built here however alike they look.
  assert.equal(pinIds(listed), 'cam-gate,site-4');
  assert.equal(pinIds(afterRestart), 'cam-gate,site-4');
  assert.equal(requests.length, 0);
  // Moved, not copied: the old key is gone and the new one holds what it held.
  assert.equal(store.values.has(V2_KEY), false);
  assert.deepEqual([...store.values.keys()], [V3_KEY]);
  assert.deepEqual(JSON.parse(store.values.get(V3_KEY)), JSON.parse(OLD_STATE));
});

test('a pin added after the upgrade keeps the ones that came from the old key', async () => {
  const store = createStore({ [V2_KEY]: OLD_STATE });
  const { api } = createApi(store);

  const upserted = await api.upsertPin(SESSION, {
    targetType: 'camera',
    targetId: 'cam-yard',
    displayOrder: 3,
  });
  const listed = await api.listPins(SESSION);

  assert.equal(upserted.ok, true);
  assert.equal(listed.ok, true);
  assert.equal(pinIds(listed), 'cam-gate,site-4,cam-yard');
});

test('the tenant-only v1 key is dropped rather than handed to whoever signs in', async () => {
  // v1 held one entry per business, shared by every account on the phone. Adopting it into
  // an account-scoped key would show one person the other's pinned cameras.
  const store = createStore({ [V1_KEY]: OLD_STATE });
  const { api } = createApi(store);

  const listed = await api.listPins(SESSION);

  assert.equal(listed.ok, true);
  assert.equal(listed.data.length, 0);
  assert.equal(store.values.has(V1_KEY), false);
});

test('a phone that cannot take the copy keeps the old key to try again', async () => {
  const store = createStore({ [V2_KEY]: OLD_STATE }, () => {
    throw new Error('storage full');
  });
  const { api } = createApi(store);

  const listed = await api.listPins(SESSION);

  assert.equal(listed.ok, false);
  assert.equal(store.values.get(V2_KEY), OLD_STATE);
});
