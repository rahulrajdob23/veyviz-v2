import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { readSelection, resolveLanguage, applyNativeDirection, DIRECTION_RESTART_KEY } = loadServiceModule('../redesign-v2/i18n/language.ts');

test('first launch follows supported device language; unsupported locales safely use English LTR', () => {
  assert.deepEqual({ ...resolveLanguage('system', 'ar-EG') }, { language: 'ar', locale: 'ar-EG', isRTL: true });
  assert.deepEqual({ ...resolveLanguage('system', 'en-GB') }, { language: 'en', locale: 'en-GB', isRTL: false });
  for (const locale of ['fa-IR', 'he-IL', 'fr-FR', 'en-', 'ar-invalid-!', undefined]) {
    assert.deepEqual({ ...resolveLanguage('system', locale) }, { language: 'en', locale: 'en-US', isRTL: false });
  }
});

test('persisted explicit override wins even against the opposite native device direction', () => {
  assert.equal(readSelection(null), 'system');
  assert.equal(readSelection('bad value'), 'system');
  assert.equal(resolveLanguage(readSelection('en'), 'ar-SA').isRTL, false);
  assert.equal(resolveLanguage(readSelection('ar'), 'en-IN').isRTL, true);
  assert.equal(resolveLanguage(readSelection('system'), 'ar-SA').language, 'ar');
});

function memoryStore() {
  const values = new Map();
  return {
    values,
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async (key) => { values.delete(key); },
  };
}

test('direction reload attempts once across launches, then asks for manual reopen without looping', async () => {
  const store = memoryStore();
  let reloads = 0;
  const configured = [];
  const params = { isRTL: true, nativeRTL: false, store, configure: (rtl) => configured.push(rtl), reload: async () => { reloads++; throw Error('reload unavailable'); } };
  assert.equal(await applyNativeDirection(params), true);
  assert.equal(store.values.get(DIRECTION_RESTART_KEY), 'rtl');
  assert.equal(await applyNativeDirection(params), true);
  assert.equal(reloads, 1);
  assert.deepEqual(configured, [true, true]);
  assert.equal(await applyNativeDirection({ ...params, nativeRTL: true }), false);
  assert.equal(store.values.has(DIRECTION_RESTART_KEY), false);
});

test('explicit English disables native RTL and completed transitions allow a later independent switch', async () => {
  const store = memoryStore();
  const configured = [];
  let reloads = 0;
  const params = { isRTL: false, nativeRTL: true, store, configure: (rtl) => configured.push(rtl), reload: async () => { reloads++; } };
  assert.equal(await applyNativeDirection(params), true);
  assert.equal(await applyNativeDirection({ ...params, nativeRTL: false }), false);
  assert.equal(await applyNativeDirection({ ...params, isRTL: true, nativeRTL: false }), true);
  assert.deepEqual(configured, [false, false, true]);
  assert.equal(reloads, 2);
});

test('direction changes refuse an automatic reload if a loop guard cannot be persisted', async () => {
  let reloaded = false;
  const store = memoryStore();
  store.setItem = async () => { throw Error('disk full'); };
  await assert.rejects(applyNativeDirection({ isRTL: true, nativeRTL: false, store, configure() {}, reload: async () => { reloaded = true; } }));
  assert.equal(reloaded, false);
});

test('navigation glyphs mirror once while media/timeline controls retain their direction', () => {
  const { directionalIconName } = loadServiceModule('../redesign-v2/i18n/direction.ts');
  assert.equal(directionalIconName('arrow-back', true), 'arrow-forward');
  assert.equal(directionalIconName('back', true), 'forward');
  assert.equal(directionalIconName('back', false), 'back');
  for (const icon of ['play', 'pause', 'fast-forward', 'replay', 'expand']) assert.equal(directionalIconName(icon, true), icon);
});

test('unreadable and corrupt saved preferences fall back truthfully without clearing other storage', async () => {
  const { readStoredSelection } = loadServiceModule('../redesign-v2/i18n/language.ts');
  assert.deepEqual({ ...await readStoredSelection({ getItem: async () => { throw Error('read failed'); } }) }, { selection: 'system', failed: true });
  assert.deepEqual({ ...await readStoredSelection({ getItem: async () => 'invalid' }) }, { selection: 'system', failed: true });
  assert.deepEqual({ ...await readStoredSelection({ getItem: async () => 'ar' }) }, { selection: 'ar', failed: false });
});

test('a hanging preference read times out and clears its timer; a late answer cannot replace fallback', async () => {
  const callbacks = new Map();
  let nextTimer = 0;
  const module = loadServiceModule('../redesign-v2/i18n/language.ts', { globals: {
    setTimeout: (callback) => { const id = ++nextTimer; callbacks.set(id, callback); return id; },
    clearTimeout: (id) => callbacks.delete(id),
  } });
  let finish;
  const result = module.readStoredSelection({ getItem: () => new Promise((resolve) => { finish = resolve; }) });
  assert.equal(callbacks.size, 1);
  [...callbacks.values()][0]();
  const fallback = await result;
  assert.deepEqual({ ...fallback }, { selection: 'system', failed: true });
  assert.equal(callbacks.size, 0);
  finish('ar');
  assert.equal(fallback.selection, 'system');
});

test('bounded guard persistence failure never calls reload, and successful reads clear deadline timers', async () => {
  const callbacks = new Map();
  let timer = 0;
  const module = loadServiceModule('../redesign-v2/i18n/language.ts', { globals: {
    setTimeout: (callback) => { callbacks.set(++timer, callback); return timer; }, clearTimeout: (id) => callbacks.delete(id),
  } });
  assert.equal((await module.readStoredSelection({ getItem: async () => 'en' })).selection, 'en');
  assert.equal(callbacks.size, 0);
  let reloads = 0;
  const transition = module.applyNativeDirection({ isRTL: true, nativeRTL: false,
    store: { getItem: () => new Promise(() => {}), setItem: async () => {}, removeItem: async () => {} },
    configure() {}, reload: async () => { reloads++; },
  });
  [...callbacks.values()][0]();
  await assert.rejects(transition, /timed out/);
  assert.equal(reloads, 0);
  assert.equal(callbacks.size, 0);
});

test('native authority migrates only an unsynchronized legacy override and respects later OS System clears', () => {
  const { selectionForNativeSync, nativeLocaleAgrees, resolveLanguage } = loadServiceModule('../redesign-v2/i18n/language.ts');
  assert.equal(selectionForNativeSync('ar', 'system', false), 'ar');
  assert.equal(selectionForNativeSync('ar', 'system', true), 'system');
  assert.equal(selectionForNativeSync('ar', 'en', false), 'en');
  assert.equal(selectionForNativeSync('system', 'ar', true), 'ar');
  assert.equal(nativeLocaleAgrees({ selection: 'ar', languageTag: 'en-US', isRTL: false }, resolveLanguage('ar', 'ar-EG')), false);
  assert.equal(nativeLocaleAgrees({ selection: 'ar', languageTag: 'ar-EG', isRTL: true }, resolveLanguage('ar', 'ar-EG')), true);
  assert.equal(nativeLocaleAgrees({ selection: 'en', languageTag: 'en-GB', isRTL: true }, resolveLanguage('en', 'en-GB')), false);
});

test('native Activity recreation claims the only restart path even when Yoga direction is stale', async () => {
  const store = memoryStore();
  let expoReloads = 0;
  const params = { isRTL: true, nativeRTL: false, store, configure() {}, reload: async () => { expoReloads++; } };
  assert.equal(await applyNativeDirection({ ...params, activityRecreationExpected: true }), true);
  assert.equal(expoReloads, 0);
  assert.equal(store.values.get(DIRECTION_RESTART_KEY), 'rtl');
  assert.equal(await applyNativeDirection(params), true);
  assert.equal(expoReloads, 0);
  assert.equal(await applyNativeDirection({ ...params, nativeRTL: true }), false);
});

test('native locale mismatch and explicit native requiresReload cannot be accepted merely because Yoga direction matches', async () => {
  for (const reason of [{ nativeLocaleMatches: false }, { requiresReload: true }]) {
    const store = memoryStore();
    let reloads = 0;
    assert.equal(await applyNativeDirection({ isRTL: false, nativeRTL: false, store, configure() {}, reload: async () => { reloads++; }, ...reason }), true);
    assert.equal(reloads, 1);
  }
});
