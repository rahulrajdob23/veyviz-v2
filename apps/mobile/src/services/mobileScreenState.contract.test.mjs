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

function loadTypeScriptModule(sourcePath, cache = new Map()) {
  const resolvedPath = path.resolve(sourcePath);
  if (cache.has(resolvedPath)) {
    return cache.get(resolvedPath).exports;
  }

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
    if (!specifier.startsWith('.')) {
      return nodeRequire(specifier);
    }

    const candidate = path.resolve(path.dirname(resolvedPath), specifier);
    const candidatePath = fs.existsSync(candidate) ? candidate : `${candidate}.ts`;
    return loadTypeScriptModule(candidatePath, cache);
  };

  const context = vm.createContext({
    module,
    exports: module.exports,
    require: localRequire,
    console,
    Date,
    process: { env: {} },
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}

const stateModule = loadTypeScriptModule(path.join(currentDir, 'mobileScreenState.ts'));

const session = {
  accessToken: 'access-token-1',
  refreshToken: 'refresh-token-1',
  sessionId: 'session-1',
  deviceId: 'device-1',
  tenantId: 'tenant-a',
};

function ok(data, meta = { requestId: 'req-1' }) {
  return { ok: true, data, meta };
}

test('maps exact screens to mobile BFF resources', () => {
  assert.equal(stateModule.resourceForScreen('c01-dashboard-operator-center'), 'dashboard');
  assert.equal(stateModule.resourceForScreen('d01-live-grid-high-visibility'), 'live-groups');
  assert.equal(stateModule.resourceForScreen('d05-camera-detail'), 'live-groups');
  assert.equal(stateModule.resourceForScreen('d06-fullscreen-live-camera'), 'live-groups');
  assert.equal(stateModule.resourceForScreen('e01-alert-inbox-live-queue'), 'alerts');
  assert.equal(stateModule.resourceForScreen('e03-alert-detail-investigation'), 'alerts');
  assert.equal(stateModule.resourceForScreen('e04-evidence-viewer-sector-a-breach'), 'alerts');
  assert.equal(stateModule.resourceForScreen('f01-lnpr-visit-list'), 'lnpr-visits');
  assert.equal(stateModule.resourceForScreen('g01-recordings-browser'), 'recordings');
  assert.equal(stateModule.resourceForScreen('g07-export-setup'), 'recordings');
  assert.equal(stateModule.resourceForScreen('a02-sign-in-redesigned'), 'static');
});

test('returns signed-out state without calling BFF when session is missing', async () => {
  const calls = [];
  const runtime = new stateModule.MobileScreenStateRuntime({
    api: {
      getDashboard: async () => {
        calls.push('dashboard');
        return ok({});
      },
    },
    sessionRuntime: { loadSession: async () => null },
    clock: () => new Date('2026-07-08T00:00:00.000Z'),
  });

  const result = await runtime.load('c01-dashboard-operator-center');

  assert.equal(result.status, 'signed-out');
  assert.equal(result.error.code, 'MOBILE_UNAUTHENTICATED');
  assert.deepEqual(calls, []);
});

test('loads dashboard state through the Mobile BFF session boundary', async () => {
  const calls = [];
  const runtime = new stateModule.MobileScreenStateRuntime({
    api: {
      getDashboard: async (receivedSession) => {
        calls.push(receivedSession);
        return ok({
          summary: { activeAlerts: 2, camerasOffline: 1 },
          sections: {
            activeAlerts: [{ id: 'alert-1', title: 'Critical alert' }],
          },
          accessToken: 'must-not-cross',
          streamUrl: 'rtsp://internal-camera',
          plateText: 'KA01AB1234',
        });
      },
    },
    sessionRuntime: { loadSession: async () => session },
    clock: () => new Date('2026-07-08T00:00:00.000Z'),
  });

  const result = await runtime.load('c01-dashboard-operator-center');

  assert.equal(result.status, 'ready');
  assert.equal(result.resource, 'dashboard');
  assert.equal(calls[0], session);
  assert.equal(result.meta.requestId, 'req-1');
  assert.equal(result.data.summary.activeAlerts, 2);
  assert.equal(result.data.accessToken, undefined);
  assert.equal(result.data.streamUrl, undefined);
  assert.equal(result.data.plateText, '[masked]');
  assert.equal(result.data.plateMasked, true);
});

test('loads site selection with persisted mobile preferences', async () => {
  const calls = [];
  const runtime = new stateModule.MobileScreenStateRuntime({
    api: {
      listSites: async (_session, query) => {
        calls.push(['sites', query]);
        return ok([{ id: 'site-1', name: 'HQ' }]);
      },
      getPreferences: async () => {
        calls.push(['preferences']);
        return ok({ selectedSiteId: 'site-1' });
      },
    },
    sessionRuntime: { loadSession: async () => session },
  });

  const result = await runtime.load('a07-site-selection');

  assert.equal(result.status, 'ready');
  assert.equal(result.resource, 'sites');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['sites', { limit: 50 }], ['preferences']]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    sites: [{ id: 'site-1', name: 'HQ' }],
    preferences: { selectedSiteId: 'site-1' },
  });
});

test('loads site selection when optional preferences are unavailable', async () => {
  const runtime = new stateModule.MobileScreenStateRuntime({
    api: {
      listSites: async () => ok([{ id: 'site-1', name: 'HQ' }]),
      getPreferences: async () => {
        throw new Error('preference backend down with refreshToken=secret');
      },
    },
    sessionRuntime: { loadSession: async () => session },
  });

  const result = await runtime.load('a07-site-selection');

  assert.equal(result.status, 'ready');
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    sites: [{ id: 'site-1', name: 'HQ' }],
    preferences: null,
  });
  assert.equal(result.error, undefined);
});

test('requires native site selection success before dashboard entry', async () => {
  const calls = [];
  let cacheClears = 0;
  const runtime = new stateModule.MobileScreenStateRuntime({
    api: {
      selectSite: async (activeSession, siteId) => {
        calls.push([activeSession, siteId]);
        return ok({ selected: true });
      },
    },
    sessionRuntime: {
      loadSession: async () => session,
      clearCachedMetadata: async () => {
        cacheClears += 1;
      },
    },
  });
  const state = {
    screenId: 'a07-site-selection',
    status: 'ready',
    resource: 'sites',
    data: {
      sites: [{ id: 'site-1' }, { id: 'site-2' }],
      preferences: { selectedSiteId: 'site-2' },
    },
    meta: { generatedAt: '2026-07-08T00:00:00.000Z' },
  };

  const result = await runtime.selectSiteForDashboard(state, 1);
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [[session, 'site-2']]);
  assert.equal(cacheClears, 1);
});

test('fails closed when A07 has no valid site or selectSite fails', async () => {
  let calls = 0;
  const runtime = new stateModule.MobileScreenStateRuntime({
    api: {
      selectSite: async () => {
        calls += 1;
        throw new Error('offline');
      },
    },
    sessionRuntime: { loadSession: async () => session },
  });
  const invalid = await runtime.selectSiteForDashboard({
    screenId: 'a07-site-selection',
    status: 'ready',
    resource: 'sites',
    data: { sites: [{ id: '../unsafe' }] },
    meta: {},
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.code, 'MOBILE_VALIDATION_FAILED');
  assert.equal(calls, 0);

  const unavailable = await runtime.selectSiteForDashboard({
    screenId: 'a07-site-selection',
    status: 'ready',
    resource: 'sites',
    data: { sites: [{ id: 'site-1' }] },
    meta: {},
  });
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.error.code, 'MOBILE_UPSTREAM_UNAVAILABLE');
  assert.equal(calls, 1);
});

test('routes mobile failures deterministically to the required I screens', () => {
  const route = (code) => stateModule.mobileErrorScreen({ code, retryable: false });
  assert.equal(route('NETWORK_UNAVAILABLE'), 'i01-offline-global-state');
  assert.equal(route('MOBILE_VALIDATION_FAILED'), 'i04-api-error-retry');
  assert.equal(route('MOBILE_PERMISSION_DENIED'), 'i05-permission-denied');
  assert.equal(route('MOBILE_SESSION_EXPIRED'), 'i06-session-expired');
  assert.equal(route('HTTP_503'), 'i10-maintenance-mode');
  assert.equal(route('ENOSPC'), 'i14-device-storage-full');
});

test('native App uses the React Native coordinator instead of the Stitch WebView host', () => {
  const source = fs.readFileSync(path.resolve(currentDir, '../../App.tsx'), 'utf8');
  // Lazily required rather than imported at the top: the interface reaches
  // expo-video and react-native-webrtc, and both throw on import wherever no
  // native module is present - which is every render test that mounts this file.
  assert.match(source, /require\('\.\/src\/redesign-v2\/RedesignV2App'\)/);
  assert.doesNotMatch(
    source,
    /^import \{ RedesignV2App \} from '\.\/src\/redesign-v2\/RedesignV2App'/m,
  );
  assert.match(source, /<SafeAreaProvider>/);
  // The bottom edge is deliberately absent: @react-navigation/bottom-tabs already
  // adds insets.bottom itself (BottomTabBar.js:236,252), so consuming it here too
  // counted it twice - the tab bar floated a full inset above the true bottom of
  // the screen, with a strip of frame colour showing underneath it.
  assert.match(source, /<SafeAreaView\s+edges=\{\['top', 'right', 'left'\]\}/);
  assert.match(source, /<RedesignV2App \/>/);
  // v2 is the only interface, so there is no longer a branch that can fall back
  // to the retired v1 shell or to the Stitch WebView host.
  assert.doesNotMatch(
    source,
    /NativeApp|WebView|iframe|buildExactScreenSource|runtimeScreenAssets/,
  );
});

test('selects the right BFF port for live, alerts, LNPR, recordings, notifications, and profile screens', async () => {
  const calls = [];
  const api = {
    getLiveGroups: async (_session, query) => {
      calls.push(['live', query]);
      return ok({ sites: [] });
    },
    listPins: async (_session, query) => {
      calls.push(['pins', query]);
      return ok([{ targetType: 'camera', targetId: 'camera-1' }]);
    },
    getAlerts: async () => {
      calls.push(['alerts']);
      return ok([]);
    },
    getLnprVisits: async () => {
      calls.push(['lnpr']);
      return ok([]);
    },
    getRecordings: async () => {
      calls.push(['recordings']);
      return ok([]);
    },
    listNotifications: async (_session, query) => {
      calls.push(['notifications', query]);
      return ok([]);
    },
    me: async () => {
      calls.push(['me']);
      return ok({ name: 'Operator' });
    },
  };
  const runtime = new stateModule.MobileScreenStateRuntime({
    api,
    sessionRuntime: { loadSession: async () => session },
  });

  await runtime.load('d01-live-grid-high-visibility');
  await runtime.load('e01-alert-inbox-live-queue');
  await runtime.load('f01-lnpr-visit-list');
  await runtime.load('g01-recordings-browser');
  await runtime.load('b05-notification-center');
  await runtime.load('h02-profile-detail-redesigned');

  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['live', { limit: 200 }],
    ['pins', { targetType: 'camera' }],
    ['alerts'],
    ['lnpr'],
    ['recordings'],
    ['notifications', { limit: 25 }],
    ['me'],
  ]);
});

test('loads live groups when optional pins are unavailable', async () => {
  const runtime = new stateModule.MobileScreenStateRuntime({
    api: {
      getLiveGroups: async () => ok({ sites: [{ id: 'site-1' }] }),
      listPins: async () => ({
        ok: false,
        error: {
          code: 'MOBILE_UPSTREAM_UNAVAILABLE',
          message: 'pins unavailable',
          retryable: true,
        },
        meta: {},
      }),
    },
    sessionRuntime: { loadSession: async () => session },
  });

  const result = await runtime.load('d01-live-grid-high-visibility');

  assert.equal(result.status, 'ready');
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    liveGroups: { sites: [{ id: 'site-1' }] },
    pins: [],
  });
  assert.equal(result.error, undefined);
});

test('loads live groups when optional pins throw', async () => {
  const runtime = new stateModule.MobileScreenStateRuntime({
    api: {
      getLiveGroups: async () => ok({ sites: [{ id: 'site-1' }] }),
      listPins: async () => {
        throw new Error('pins failed with streamToken=secret');
      },
    },
    sessionRuntime: { loadSession: async () => session },
  });

  const result = await runtime.load('d01-live-grid-high-visibility');

  assert.equal(result.status, 'ready');
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    liveGroups: { sites: [{ id: 'site-1' }] },
    pins: [],
  });
  assert.equal(result.error, undefined);
});

test('caches allowed metadata screen state after successful loads', async () => {
  const cached = [];
  const runtime = new stateModule.MobileScreenStateRuntime({
    api: {
      listSites: async () => ok([{ id: 'site-1', name: 'HQ' }]),
      getPreferences: async () => ok({ selectedSiteId: 'site-1' }),
      me: async () => ok({ name: 'Operator' }),
    },
    sessionRuntime: {
      loadSession: async () => session,
      cacheMetadata: async (path, data) => {
        cached.push([path, data]);
        return true;
      },
    },
  });

  await runtime.load('a07-site-selection');
  await runtime.load('h02-profile-detail-redesigned');

  assert.deepEqual(JSON.parse(JSON.stringify(cached)), [
    [
      '/sites',
      {
        sites: [{ id: 'site-1', name: 'HQ' }],
        preferences: { selectedSiteId: 'site-1' },
      },
    ],
    ['/me', { name: 'Operator' }],
  ]);
});

test('uses stale cached metadata only for retryable allowed screen failures', async () => {
  const requestedCachePaths = [];
  const runtime = new stateModule.MobileScreenStateRuntime({
    api: {
      listSites: async () => ({
        ok: false,
        error: {
          code: 'MOBILE_UPSTREAM_UNAVAILABLE',
          message: 'Temporary failure',
          requestId: 'req-failed',
          retryable: true,
        },
        meta: {},
      }),
      getPreferences: async () => ok({}),
      getDashboard: async () => ({
        ok: false,
        error: {
          code: 'MOBILE_UPSTREAM_UNAVAILABLE',
          message: 'Dashboard failure',
          retryable: true,
        },
        meta: {},
      }),
    },
    sessionRuntime: {
      loadSession: async () => session,
      readCachedMetadata: async (path) => {
        requestedCachePaths.push(path);
        return {
          data: { sites: [{ id: 'cached-site', name: 'Cached HQ' }], accessToken: 'secret' },
          cachedAt: '2026-07-07T00:00:00.000Z',
          stale: true,
        };
      },
    },
    clock: () => new Date('2026-07-08T00:00:00.000Z'),
  });

  const staleSites = await runtime.load('a07-site-selection');
  const dashboard = await runtime.load('c01-dashboard-operator-center');

  assert.equal(staleSites.status, 'ready');
  assert.equal(staleSites.meta.stale, true);
  assert.equal(staleSites.meta.retryable, true);
  assert.equal(staleSites.meta.requestId, 'req-failed');
  assert.deepEqual(JSON.parse(JSON.stringify(staleSites.data)), {
    sites: [{ id: 'cached-site', name: 'Cached HQ' }],
  });
  assert.equal(dashboard.status, 'error');
  assert.deepEqual(requestedCachePaths, ['/sites']);
});
test('sanitizes sensitive nested mobile screen data before WebView exposure', () => {
  const sanitized = stateModule.sanitizeMobileScreenData({
    nested: {
      sessionId: 'session-secret',
      codeVerifier: 'pkce-secret',
      refreshToken: 'secret-refresh',
      signedUrl: 'https://storage.example/video.mp4?x-goog-signature=abc',
      downloadUrl: 'https://cdn.example/export.mp4?X-Amz-Signature=abc',
      href: 'https://storage.googleapis.com/bucket/object.mp4',
      gcsUri: 'gs://bucket/object.mp4',
      storagePath: 'tenants/a/media/object.mp4',
      objectRef: 'bucket/object.mp4',
      mediaUrl: 'https://storage.example/video.mp4',
      playback: 'Bearer abc.def',
      vehiclePlate: 'MH01AA0001',
      title: 'Watchlist hit KA01AB1234 at Gate 1',
      safeTitle: 'Critical alert',
    },
  });

  assert.deepEqual(JSON.parse(JSON.stringify(sanitized)), {
    nested: {
      playback: '[redacted]',
      vehiclePlate: '[masked]',
      plateMasked: true,
      title: 'Watchlist hit [masked-plate] at Gate 1',
      safeTitle: 'Critical alert',
    },
  });
});

test('injects only state for the current screen', () => {
  const staleState = {
    screenId: 'c01-dashboard-operator-center',
    status: 'ready',
    resource: 'dashboard',
    data: { protected: true },
    meta: { generatedAt: '2026-07-08T00:00:00.000Z' },
  };
  const initialSignIn = {
    screenId: 'a02-sign-in-redesigned',
    status: 'static',
    resource: 'static',
    meta: { generatedAt: '2026-07-08T00:00:01.000Z' },
  };

  assert.equal(
    stateModule.screenStateForInjection('a02-sign-in-redesigned', staleState, initialSignIn),
    initialSignIn,
  );
  assert.equal(
    stateModule.screenStateForInjection('c01-dashboard-operator-center', staleState, initialSignIn),
    staleState,
  );
});

test('returns stable sanitized error state when session storage or BFF errors expose sensitive text', async () => {
  const storageFailureRuntime = new stateModule.MobileScreenStateRuntime({
    api: {},
    sessionRuntime: {
      loadSession: async () => {
        throw new Error('SecureStore failed for rtsp://internal/session');
      },
    },
    clock: () => new Date('2026-07-08T00:00:00.000Z'),
  });
  const bffFailureRuntime = new stateModule.MobileScreenStateRuntime({
    api: {
      getDashboard: async () => ({
        ok: false,
        error: {
          code: 'MOBILE_UPSTREAM_UNAVAILABLE',
          message: 'Failed https://cdn.example/video.mp4?X-Amz-Signature=abc',
          retryable: true,
        },
        meta: {},
      }),
    },
    sessionRuntime: { loadSession: async () => session },
  });

  const storageFailure = await storageFailureRuntime.load('c01-dashboard-operator-center');
  const bffFailure = await bffFailureRuntime.load('c01-dashboard-operator-center');

  assert.equal(storageFailure.status, 'error');
  assert.equal(storageFailure.error.message, 'Mobile screen data request failed.');
  assert.doesNotMatch(storageFailure.error.message, /rtsp|internal|session/i);
  assert.equal(bffFailure.status, 'error');
  assert.equal(bffFailure.error.message, '[redacted]');
});
