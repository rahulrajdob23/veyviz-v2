import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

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
    if (specifier === 'expo-crypto') {
      return { getRandomValues: (bytes) => crypto.getRandomValues(bytes) };
    }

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
    Math,
    crypto: globalThis.crypto,
    process: { env: {} },
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}

const bridgeRuntime = loadTypeScriptModule(path.join(currentDir, 'bridgeRuntime.ts'));
const screenHost = loadTypeScriptModule(path.join(currentDir, 'screenHost.ts'));
const screenRegistry = loadTypeScriptModule(path.join(currentDir, 'screenRegistry.ts'));
const screenStateBindings = loadTypeScriptModule(path.join(currentDir, 'screenStateBindings.ts'));
const runtimeAssets = loadTypeScriptModule(
  path.join(currentDir, 'runtimeScreenAssets.generated.ts'),
);

const actions = [
  {
    key: 'dashboard.open',
    target: 'c01-dashboard-operator-center',
    behavior: 'navigate',
  },
  {
    key: 'go.back',
    behavior: 'back',
  },
  {
    key: 'alert.acknowledge',
    behavior: 'disabled',
    note: 'Backend action pending',
  },
  {
    key: 'sign-in.submit',
    behavior: 'native',
    nativeAction: 'auth.startPkceLogin',
  },
];

test('accepts only current-screen messages with a matching nonce and registered action', () => {
  const parsed = bridgeRuntime.parseVeyvizWebViewMessage(
    JSON.stringify({
      type: 'navigate',
      actionKey: 'dashboard.open',
      screenId: 'a07-site-selection',
      nonce: 'nonce-1',
      target: 'c01-dashboard-operator-center',
    }),
    'a07-site-selection',
    'nonce-1',
    actions,
  );

  assert.equal(parsed.type, 'navigate');
  assert.equal(parsed.target, 'c01-dashboard-operator-center');
});

test('rejects malformed, wrong-screen, missing-nonce, and unknown-action messages', () => {
  assert.equal(
    bridgeRuntime.parseVeyvizWebViewMessage('not-json', 'a07-site-selection', 'nonce-1', actions),
    null,
  );
  assert.equal(
    bridgeRuntime.parseVeyvizWebViewMessage(
      JSON.stringify({
        type: 'navigate',
        actionKey: 'dashboard.open',
        screenId: 'a02-sign-in-redesigned',
        nonce: 'nonce-1',
        target: 'c01-dashboard-operator-center',
      }),
      'a07-site-selection',
      'nonce-1',
      actions,
    ),
    null,
  );
  assert.equal(
    bridgeRuntime.parseVeyvizWebViewMessage(
      JSON.stringify({
        type: 'navigate',
        actionKey: 'dashboard.open',
        screenId: 'a07-site-selection',
        target: 'c01-dashboard-operator-center',
      }),
      'a07-site-selection',
      'nonce-1',
      actions,
    ),
    null,
  );
  assert.equal(
    bridgeRuntime.parseVeyvizWebViewMessage(
      JSON.stringify({
        type: 'navigate',
        actionKey: 'admin.open',
        screenId: 'a07-site-selection',
        nonce: 'nonce-1',
        target: 'h14-user-role-management',
      }),
      'a07-site-selection',
      'nonce-1',
      actions,
    ),
    null,
  );
});

test('rejects forged targets that do not match the registered action target', () => {
  const parsed = bridgeRuntime.parseVeyvizWebViewMessage(
    JSON.stringify({
      type: 'navigate',
      actionKey: 'dashboard.open',
      screenId: 'a07-site-selection',
      nonce: 'nonce-1',
      target: 'h14-user-role-management',
    }),
    'a07-site-selection',
    'nonce-1',
    actions,
  );

  assert.equal(parsed, null);
});

test('accepts disabled and back actions only when registered with that behavior', () => {
  const disabled = bridgeRuntime.parseVeyvizWebViewMessage(
    JSON.stringify({
      type: 'disabled',
      actionKey: 'alert.acknowledge',
      screenId: 'e03-alert-detail-investigation',
      nonce: 'nonce-2',
      reason: 'Backend action pending',
    }),
    'e03-alert-detail-investigation',
    'nonce-2',
    actions,
  );
  const back = bridgeRuntime.parseVeyvizWebViewMessage(
    JSON.stringify({
      type: 'back',
      actionKey: 'go.back',
      screenId: 'e03-alert-detail-investigation',
      nonce: 'nonce-2',
    }),
    'e03-alert-detail-investigation',
    'nonce-2',
    actions,
  );

  assert.equal(disabled.type, 'disabled');
  assert.equal(back.type, 'back');
});

test('rejects disabled messages for registered non-disabled actions', () => {
  const parsed = bridgeRuntime.parseVeyvizWebViewMessage(
    JSON.stringify({
      type: 'disabled',
      actionKey: 'go.back',
      screenId: 'e03-alert-detail-investigation',
      nonce: 'nonce-2',
    }),
    'e03-alert-detail-investigation',
    'nonce-2',
    actions,
  );

  assert.equal(parsed, null);
});

test('creates nonce with web crypto bytes', () => {
  const nonce = bridgeRuntime.createBridgeNonce();

  assert.match(nonce, /^[0-9a-f]{32}$/);
});

test('accepts native actions only when registered as native actions', () => {
  const parsed = bridgeRuntime.parseVeyvizWebViewMessage(
    JSON.stringify({
      type: 'native',
      actionKey: 'sign-in.submit',
      screenId: 'a02-sign-in-redesigned',
      nonce: 'nonce-3',
    }),
    'a02-sign-in-redesigned',
    'nonce-3',
    actions,
  );
  const forged = bridgeRuntime.parseVeyvizWebViewMessage(
    JSON.stringify({
      type: 'native',
      actionKey: 'dashboard.open',
      screenId: 'a02-sign-in-redesigned',
      nonce: 'nonce-3',
    }),
    'a02-sign-in-redesigned',
    'nonce-3',
    actions,
  );

  assert.equal(parsed.type, 'native');
  assert.equal(parsed.nativeAction, 'auth.startPkceLogin');
  assert.equal(forged, null);
});

test('accepts only bounded integer selection indexes on nonce-bound actions', () => {
  const selected = bridgeRuntime.parseVeyvizWebViewMessage(
    JSON.stringify({
      type: 'native',
      actionKey: 'sign-in.submit',
      screenId: 'a02-sign-in-redesigned',
      nonce: 'nonce-3',
      selectionIndex: 2,
    }),
    'a02-sign-in-redesigned',
    'nonce-3',
    actions,
  );
  assert.equal(selected.selectionIndex, 2);
  for (const selectionIndex of [-1, 1.5, 200, '0']) {
    assert.equal(
      bridgeRuntime.parseVeyvizWebViewMessage(
        JSON.stringify({
          type: 'native',
          actionKey: 'sign-in.submit',
          screenId: 'a02-sign-in-redesigned',
          nonce: 'nonce-3',
          selectionIndex,
        }),
        'a02-sign-in-redesigned',
        'nonce-3',
        actions,
      ),
      null,
    );
  }
});

test('registry wires media and export taps as native actions', () => {
  const expected = [
    ['d05-camera-detail', 'camera.open-live', 'media.prepareLivePlayback'],
    ['e03-alert-detail-investigation', 'alert.recordings', 'media.prepareRecordingPlayback'],
    ['e03-alert-detail-investigation', 'alert.acknowledge', 'alert.acknowledge'],
    [
      'e04-evidence-viewer-sector-a-breach',
      'evidence.open-recording',
      'media.prepareRecordingPlayback',
    ],
    ['e04-evidence-viewer-sector-a-breach', 'evidence.open-live', 'media.prepareLivePlayback'],
    ['f04-plate-hit-triage-critical-hit', 'triage.record-decision', 'lnpr.triage'],
    ['g07-export-setup', 'export.initiate', 'recording.startExport'],
    ['g08-export-job-progress', 'export.refresh', 'recording.refreshExportStatus'],
    ['g08-export-job-progress', 'export.complete', 'recording.completeExport'],
    ['g09-export-complete-share', 'export.download', 'recording.downloadExport'],
    ['g09-export-complete-share', 'export.share', 'recording.shareExport'],
    ['h10-clear-local-cache', 'cache.clear-selected', 'cache.clearLocalState'],
    ['h13-security-settings', 'security.sign-out-all', 'session.logoutAll'],
  ];

  for (const [screenId, actionKey, nativeAction] of expected) {
    const action = screenRegistry
      .getScreenActions(screenId)
      .find((candidate) => candidate.key === actionKey);
    assert.equal(action?.behavior, 'native');
    assert.equal(action?.nativeAction, nativeAction);
    assert.equal(action?.target, undefined);
  }

  const exportAction = screenRegistry
    .getScreenActions('g07-export-setup')
    .find((candidate) => candidate.key === 'export.initiate');
  assert.equal(exportAction.hotspots.length, 1);
});

test('navigation bridge script emits action key, screen id, and nonce context', () => {
  const script = screenHost.buildNavigationBridgeScript(actions, 'a07-site-selection', 'nonce-1');

  assert.match(script, /actionKey/);
  assert.match(script, /a07-site-selection/);
  assert.match(script, /nonce-1/);
  assert.match(script, /target: action.target/);
  assert.match(script, /data-veyviz-action/);
  assert.match(script, /data-veyviz-selection-index/);
  assert.match(script, /__VEYVIZ_NATIVE_NAV_BRIDGE__/);
  assert.match(script, /action\.key === actionKey/);
});

test('screen state bridge exposes sanitized state through a global and event', () => {
  const script = screenHost.buildScreenStateBridgeScript({
    screenId: 'c01-dashboard-operator-center',
    status: 'ready',
    resource: 'dashboard',
    data: {
      summary: { activeAlerts: 1, camerasTotal: 1, camerasOffline: 0, camerasDegraded: 0 },
      sections: {
        criticalEvents: [
          {
            title: '<critical-alert>',
            siteName: 'HQ',
            cameraName: 'Entrance',
            idToken: 'must-not-cross',
          },
        ],
      },
      arbitrarySecretAlias: 'must-not-cross',
    },
    meta: { generatedAt: '2026-07-08T00:00:00.000Z', requestId: 'req-1' },
  });

  assert.match(script, /__VEYVIZ_MOBILE_SCREEN_STATE__/);
  assert.match(script, /veyviz:mobile-screen-state/);
  assert.match(script, /\\u003ccritical-alert>/);
  assert.doesNotMatch(script, /idToken|arbitrarySecretAlias|must-not-cross/);
  assert.match(script, /var publicState/);
  assert.doesNotMatch(script, /data: \{/);
});

test('screen state bindings populate situation-first dashboard slots from BFF data', () => {
  const bindings = screenStateBindings.buildScreenTextBindings({
    screenId: 'c01-dashboard-operator-center',
    status: 'ready',
    resource: 'dashboard',
    data: {
      summary: {
        activeAlerts: 4,
        camerasTotal: 20,
        camerasOffline: 2,
        camerasDegraded: 1,
      },
      sections: {
        criticalEvents: [
          {
            title: 'Critical access alert',
            siteName: 'North Campus',
            floorLabel: 'Floor 3',
            zoneLabel: 'Vault',
            cameraName: 'Vault Door',
          },
        ],
        quickLive: [{ cameraName: 'Main Gate' }, { cameraName: 'Loading Bay' }],
        recentIncidents: [{ title: 'Door forced', zoneLabel: 'Vault' }],
        lnprHits: [{ plateMasked: 'KA ** 1234' }],
      },
    },
    meta: { generatedAt: '2026-07-10T00:00:00.000Z' },
  });
  const byKey = new Map(bindings.map((binding) => [binding.key, binding.value]));

  assert.equal(byKey.get('dashboard.scope'), 'NORTH CAMPUS > FLOOR 3');
  assert.equal(byKey.get('dashboard.alert-count'), '4 Alerts');
  assert.equal(byKey.get('dashboard.alert-camera'), 'Vault Door');
  assert.equal(byKey.get('dashboard.online'), '17');
  assert.equal(byKey.get('dashboard.offline'), '3');
  assert.equal(byKey.get('dashboard.feed-1'), 'Main Gate');
  assert.equal(byKey.get('dashboard.lnpr-1'), 'KA ** 1234');

  const alertCameraBinding = bindings.find((binding) => binding.key === 'dashboard.alert-camera');
  assert.equal(alertCameraBinding?.anchor, '');
  assert.equal(
    alertCameraBinding?.selector,
    'main > section:first-of-type > div:nth-child(2) > div:nth-child(2) > div:first-child > div:last-child > span',
  );
});

test('live bindings keep BFF stable grouping separate from the attention shortcut rail', () => {
  const bindings = screenStateBindings.buildScreenTextBindings({
    screenId: 'd01-live-grid-high-visibility',
    status: 'ready',
    resource: 'live-groups',
    data: {
      liveGroups: {
        needsAttention: [
          { cameraId: 'critical-1', cameraName: 'Vault', status: 'critical' },
          { cameraId: 'offline-1', cameraName: 'Loading Dock', status: 'offline' },
        ],
        pinned: [{ cameraId: 'pinned-1', cameraName: 'Front Gate', status: 'online' }],
        totals: { cameras: 4, online: 2, offline: 2, degraded: 0 },
        sites: [
          {
            id: 'site-1',
            label: 'HQ',
            floors: [
              {
                id: 'floor-1',
                label: 'Ground',
                zones: [
                  {
                    id: 'zone-1',
                    label: 'Lobby',
                    cameras: [
                      { cameraId: 'stable-1', cameraName: 'Atrium', status: 'online' },
                      { cameraId: 'stable-2', cameraName: 'Reception', status: 'online' },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      pins: [],
    },
    meta: { generatedAt: '2026-07-10T00:00:00.000Z' },
  });
  const byKey = new Map(bindings.map((binding) => [binding.key, binding.value]));

  assert.equal(byKey.get('live.rail-title'), 'Needs Attention');
  assert.equal(byKey.get('live.shortcut-1'), 'Vault');
  assert.equal(byKey.get('live.shortcut-2'), 'Loading Dock');
  assert.equal(byKey.get('live.stable-title'), 'Zone: Lobby');
  assert.equal(byKey.get('live.stable-1'), 'Atrium');
  assert.equal(byKey.get('live.stable-2'), 'Reception');
});

test('state bridge updates fixed DOM text slots without innerHTML or selector input from BFF data', () => {
  const attributes = new Map();
  const textNode = { nodeType: 3, nodeValue: '124' };
  const element = {
    childNodes: [textNode],
    get textContent() {
      return textNode.nodeValue;
    },
    set textContent(value) {
      textNode.nodeValue = value;
    },
    hasAttribute: (name) => attributes.has(name),
    setAttribute: (name, value) => attributes.set(name, value),
  };
  const document = {
    querySelector(selector) {
      const match = selector.match(/data-veyviz-binding="([^"]+)"/);
      return match && attributes.get('data-veyviz-binding') === match[1] ? element : null;
    },
    querySelectorAll() {
      return [element];
    },
  };
  const window = {
    dispatchEvent() {},
    CustomEvent: class CustomEvent {
      constructor(_name, options) {
        this.detail = options.detail;
      }
    },
  };
  const state = (camerasTotal) => ({
    screenId: 'c01-dashboard-operator-center',
    status: 'ready',
    resource: 'dashboard',
    data: {
      summary: { activeAlerts: 0, camerasTotal, camerasOffline: 0, camerasDegraded: 0 },
      sections: {},
    },
    meta: { generatedAt: '2026-07-10T00:00:00.000Z' },
  });

  const firstScript = screenHost.buildScreenStateBridgeScript(state(18));
  assert.doesNotMatch(firstScript, /innerHTML/);
  assert.match(firstScript, /node\.textContent = binding\.value/);
  assert.doesNotMatch(firstScript, /<img src=x onerror/);
  vm.runInNewContext(firstScript, { window, document });
  assert.equal(textNode.nodeValue, '18');
  assert.equal(attributes.get('data-veyviz-binding'), 'dashboard.online');

  vm.runInNewContext(screenHost.buildScreenStateBridgeScript(state(19)), { window, document });
  assert.equal(textNode.nodeValue, '19');
});

test('binding values are bounded and HTML-like BFF text is escaped in the injected script', () => {
  const script = screenHost.buildScreenStateBridgeScript({
    screenId: 'e01-alert-inbox-live-queue',
    status: 'ready',
    resource: 'alerts',
    data: [{ title: '<img src=x onerror=alert(1)>', severity: 'critical' }],
    meta: { generatedAt: '2026-07-10T00:00:00.000Z' },
  });

  assert.match(script, /\\u003cimg src=x onerror=alert\(1\)>/);
  assert.doesNotMatch(script, /innerHTML|insertAdjacentHTML|eval\(/);
});

test('bundled Stitch runtime assets are inert, CSP-restricted, and hash-bound to exact sources', () => {
  const sourceRoot = path.resolve(currentDir, '..', '..', 'assets', 'stitch-source');
  const entries = Object.entries(runtimeAssets.RUNTIME_SCREEN_HTML);
  assert.equal(entries.length, Object.keys(screenRegistry.SCREENS).length);

  for (const [assetPath, html] of entries) {
    assert.match(html, /Content-Security-Policy/);
    assert.match(html, /script-src 'none'/);
    assert.match(html, /data-veyviz-runtime-css/);
    assert.doesNotMatch(html, /<script\b/i);
    assert.doesNotMatch(html, /\son[a-z][a-z0-9_-]*\s*=/i);
    assert.doesNotMatch(html, /javascript\s*:/i);
    assert.doesNotMatch(html, /<(?:form|iframe|frame|object|embed)\b/i);
    assert.doesNotMatch(html, /(?:https?|file|content):\/\//i);
    const source = fs.readFileSync(path.join(sourceRoot, assetPath));
    assert.equal(
      crypto.createHash('sha256').update(source).digest('hex'),
      runtimeAssets.RUNTIME_SCREEN_SOURCE_SHA256[assetPath],
    );
    assert.equal(
      crypto.createHash('sha256').update(html).digest('hex'),
      runtimeAssets.RUNTIME_SCREEN_SHA256[assetPath],
    );
  }
});

test('both immutable Stitch source manifests match every declared byte and digest', () => {
  const sourceRoot = path.resolve(currentDir, '..', '..', 'assets', 'stitch-source');
  const manifestPaths = [
    path.join(sourceRoot, 'asset-manifest.generated.json'),
    path.join(sourceRoot, 'additional_screens', 'asset-manifest.generated.json'),
  ];

  for (const manifestPath of manifestPaths) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const manifestRoot = path.dirname(manifestPath);
    assert.equal(manifest.files.length, manifest.count);
    let totalBytes = 0;
    for (const entry of manifest.files) {
      const content = fs.readFileSync(path.join(manifestRoot, entry.path));
      totalBytes += content.length;
      assert.equal(content.length, entry.bytes, entry.path);
      assert.equal(
        crypto.createHash('sha256').update(content).digest('hex'),
        entry.sha256,
        entry.path,
      );
    }
    assert.equal(totalBytes, manifest.totalBytes);
  }
});

test('stable action slots are source-hash-bound and embedded without runtime discovery', () => {
  for (const [screenId, screen] of Object.entries(screenRegistry.SCREENS)) {
    const stableMap = runtimeAssets.RUNTIME_SCREEN_ACTION_SLOTS[screenId];
    assert.ok(stableMap, screenId);
    assert.equal(stableMap.sourceBundlePath, screen.asset.sourceBundlePath);
    assert.equal(
      stableMap.sourceSha256,
      runtimeAssets.RUNTIME_SCREEN_SOURCE_SHA256[screen.asset.sourceBundlePath],
    );
    for (const slot of stableMap.slots) {
      assert.match(
        runtimeAssets.RUNTIME_SCREEN_HTML[screen.asset.sourceBundlePath],
        new RegExp(`data-veyviz-action-slot="${slot.slot}"`),
      );
    }
  }

  const hostSource = fs.readFileSync(path.join(currentDir, 'screenHost.ts'), 'utf8');
  const navigationBridge = hostSource.slice(
    hostSource.indexOf('export function buildNavigationBridgeScript'),
    hostSource.indexOf('export function buildScreenStateBridgeScript'),
  );
  assert.match(navigationBridge, /RUNTIME_SCREEN_ACTION_SLOTS/);
  assert.doesNotMatch(navigationBridge, /actionFromText|querySelectorAll|innerText|textContent/);
  assert.doesNotMatch(
    hostSource,
    /EXPO_PUBLIC_STITCH_ASSET_BASE_URL|localhost:3000|return \{ uri:/,
  );
});

test('Expo branding uses approved source assets with theme-correct contain semantics', () => {
  const mobileRoot = path.resolve(currentDir, '..', '..');
  const appConfig = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8')).expo;
  assert.equal(appConfig.icon, './assets/branding/app-icon.png');
  assert.equal(appConfig.splash.image, './assets/branding/splash-dark.png');
  assert.equal(appConfig.splash.resizeMode, 'contain');
  assert.equal(
    appConfig.android.adaptiveIcon.foregroundImage,
    './assets/branding/adaptive-icon-light.png',
  );
  assert.ok(appConfig.plugins.includes('@config-plugins/react-native-webrtc'));
  assert.ok(appConfig.plugins.includes('./plugins/withAndroidSecurity.js'));
  const notificationsPlugin = appConfig.plugins.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-notifications',
  );
  assert.deepEqual(notificationsPlugin, [
    'expo-notifications',
    {
      icon: './assets/branding/notification-icon.png',
      color: '#4D9EFF',
    },
  ]);

  const brandingRoot = path.join(mobileRoot, 'assets', 'branding');
  const pairs = [
    ['adaptive-icon-light.png', 'source/veyviz-icon-light-512.png'],
    ['splash-dark.png', 'source/veyviz-icon-dark-512.png'],
  ];
  for (const [runtimeAsset, approvedSource] of pairs) {
    assert.deepEqual(
      fs.readFileSync(path.join(brandingRoot, runtimeAsset)),
      fs.readFileSync(path.join(brandingRoot, approvedSource)),
    );
  }
});

test('mobile entrypoint mounts the native coordinator without a WebView host', () => {
  const appSource = fs.readFileSync(path.resolve(currentDir, '..', '..', 'App.tsx'), 'utf8');
  // Required, not statically imported. NativeApp reaches expo-video through its
  // recording surface, and that module throws on import wherever no native module
  // exists - which is every render test that mounts this file. The eager import is
  // also what dragged 200KB of the v1 interface into builds that only ever show v2.
  // What matters here is that the entrypoint resolves the native coordinator from
  // that module, not which syntax reaches it.
  assert.match(appSource, /require\('\.\/src\/native\/NativeApp'\)/);
  assert.doesNotMatch(appSource, /^import \{ NativeApp \} from '\.\/src\/native\/NativeApp'/m);
  assert.match(appSource, /<SafeAreaProvider>[\s\S]*<SafeAreaView[\s\S]*<NativeApp \/>/);
  assert.doesNotMatch(appSource, /WebView|react-native-webview|originWhitelist|injectedJavaScript/);
});
