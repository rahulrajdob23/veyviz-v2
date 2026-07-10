#!/usr/bin/env node
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import ts from 'typescript';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const nodeRequire = createRequire(import.meta.url);

function loadTypeScriptModule(relativePath, cache = new Map()) {
  const resolvedPath = path.join(repoRoot, relativePath);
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
    const relativeCandidate = path.relative(repoRoot, candidatePath);
    return loadTypeScriptModule(relativeCandidate, cache);
  };

  const context = vm.createContext({
    module,
    exports: module.exports,
    require: localRequire,
    console,
    Date,
    Math,
    process: { env: {} },
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));
}

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}
function sha256File(relativePath) {
  return createHash('sha256').update(fs.readFileSync(path.join(repoRoot, relativePath))).digest('hex');
}

function normalizeAssetPath(sourceBundlePath) {
  const normalized = sourceBundlePath.replaceAll('\\', '/');
  if (normalized.includes('..') || path.posix.isAbsolute(normalized)) {
    throw new Error(`Unsafe Stitch asset path in screen registry: ${sourceBundlePath}`);
  }
  return normalized;
}

function manifestEntryForAsset(rootManifest, additionalManifest, sourceBundlePath) {
  const normalized = normalizeAssetPath(sourceBundlePath);
  if (normalized.startsWith('additional_screens/')) {
    return {
      manifest: additionalManifest,
      manifestPath: normalized.slice('additional_screens/'.length),
      filePath: `apps/web/public/mobile-preview/stitch/${normalized}`,
    };
  }
  return {
    manifest: rootManifest,
    manifestPath: normalized,
    filePath: `apps/web/public/mobile-preview/stitch/${normalized}`,
  };
}

export function runMobileV1NativeScreenBridgeCheck() {
  const screenRegistry = loadTypeScriptModule('apps/mobile/src/stitch/screenRegistry.ts');
  const screenHost = loadTypeScriptModule('apps/mobile/src/stitch/screenHost.ts');
  const screenState = loadTypeScriptModule('apps/mobile/src/services/mobileScreenState.ts');
  const runtimeAssets = loadTypeScriptModule('apps/mobile/src/stitch/runtimeScreenAssets.generated.ts');
  const packageJson = readJson('package.json');
  const mobilePackageJson = readJson('apps/mobile/package.json');
  const mobileAppConfig = readJson('apps/mobile/app.json');
  const rootAssetManifest = readJson('apps/web/public/mobile-preview/stitch/asset-manifest.generated.json');
  const additionalAssetManifest = readJson('apps/web/public/mobile-preview/stitch/additional_screens/asset-manifest.generated.json');
  const releaseReadiness = read('docs/mobile-release-readiness.md');
  const executionTracker = read('docs/mobile-v1/execution-tracker.md');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const nativeAppSource = read('apps/mobile/App.tsx');
  const metroConfigSource = read('apps/mobile/metro.config.js');

  const screens = Object.values(screenRegistry.SCREENS);
  const screenById = screenRegistry.SCREENS;
  const dirtyStateData = {
    safeText: '<state-proof>',
    accessToken: 'access-secret-local-proof',
    nested: {
      streamUrl: 'rtsp://camera.local/tenant-stream',
      mediaUrl: 'https://storage.local/clip.mp4?x-goog-signature=abc',
      bucketName: 'tenant-private-bucket',
      plateText: 'KA 01 AB 1234',
      visibleSummary: 'Operator safe summary KA 01 AB 1234',
    },
  };
  let checks = 0;

  assert(
    !nativeAppSource.includes('exportStatusOverlay'),
    'Native host must not add visible overlays on top of exact Stitch screens.',
  );  assert(
    nativeAppSource.includes('registerCurrentDevice(result.data)'),
    'Native PKCE login must register the current device through the Mobile BFF before entering the app.',
  );
  assert(
    nativeAppSource.includes('createOptionalExpoPushTokenProvider'),
    'Native device registration must use the optional Expo push token provider boundary.',
  );
  assert(
    nativeAppSource.includes("mobileMutationKey('ack', alertId)"),
    'Native alert acknowledge must reuse a stable idempotency key per alert while the screen is active.',
  );
  assert(
    !nativeAppSource.includes('<View') && !nativeAppSource.includes('<Text'),
    'Native host must not render visible React Native replacement UI around exact Stitch screens.',
  );
  assert(
    !/from 'react-native';[\s\S]*\b(Text|View)\b/.test(nativeAppSource.split('\n').slice(0, 10).join('\n')),
    'Native host must not import visible React Native primitives for screen overlays.',
  );
  for (const wiring of [
    'createAsyncStorageMetadataStorage',
    'bootstrapForLaunch',
    'bootstrapForForeground',
    'NativeNotificationTapRuntime',
    'getLastNotificationResponseAsync',
    'selectionIndex',
    'NativeMediaSelectionRuntime',
  ]) {
    assert(nativeAppSource.includes(wiring), `Native App must retain runtime wiring: ${wiring}.`);
  }
  for (const dependency of [
    '@react-native-async-storage/async-storage',
    'expo-asset',
    'expo-notifications',
    'expo-dev-client',
    'react-native-webrtc',
  ]) {
    assert(mobilePackageJson.dependencies?.[dependency], `Mobile package must include ${dependency}.`);
  }
  for (const plugin of ['expo-notifications', '@config-plugins/react-native-webrtc']) {
    assert(mobileAppConfig.expo?.plugins?.includes(plugin), `Mobile Expo config must include ${plugin}.`);
  }
  assert(
    mobilePackageJson.devDependencies?.['@react-native/gradle-plugin'],
    'Mobile package must explicitly include the React Native Gradle plugin for pnpm native builds.',
  );
  assert(
    packageJson.pnpm?.overrides?.['@expo/config-plugins@8.0.11>glob'] === '7.2.3',
    'Expo SDK 51 config plugins must retain the Windows-compatible scoped glob override.',
  );
  assert(
    metroConfigSource.includes('fs.realpathSync') &&
      metroConfigSource.includes('virtualStoreRoot') &&
      metroConfigSource.includes('unstable_enableSymlinks: true'),
    'Metro must follow and watch the pnpm virtual store used by the mobile workspace.',
  );
  checks += 23;

  assert(!nativeAppSource.includes("originWhitelist={['*']}"), 'Native WebView must not trust every origin.');
  assert(nativeAppSource.includes('onShouldStartLoadWithRequest'), 'Native WebView must enforce exact top-level navigation.');
  assert(nativeAppSource.includes('mixedContentMode="never"'), 'Native WebView must reject mixed content.');
  assert(nativeAppSource.includes('allowFileAccess={false}'), 'Native WebView must disable file access.');
  assert(nativeAppSource.includes('screenLoadGenerationRef'), 'Native screen loads must use a monotonic generation guard.');
  assert(!nativeAppSource.includes('resolvePrimaryIdFromScreenState'), 'Native mutations must not recursively select the first nested id.');
  checks += 6;

  const runtimeEntries = Object.entries(runtimeAssets.RUNTIME_SCREEN_HTML);
  assert(runtimeEntries.length >= 20, 'Expected bundled inert runtime HTML for every Stitch HTML screen.');
  checks += 1;
  for (const [assetPath, html] of runtimeEntries) {
    assert(html.includes('Content-Security-Policy'), `${assetPath} runtime must include CSP.`);
    assert(html.includes("script-src 'none'"), `${assetPath} runtime must block asset scripts.`);
    assert(html.includes('data-veyviz-runtime-css'), `${assetPath} runtime must inline compiled CSS.`);
    assert(!/<script\b/i.test(html), `${assetPath} runtime must not retain script tags.`);
    assert(!/\son[a-z][a-z0-9_-]*\s*=/i.test(html), `${assetPath} runtime must not retain inline handlers.`);
    assert(
      sha256File(`apps/web/public/mobile-preview/stitch/${assetPath}`) ===
        runtimeAssets.RUNTIME_SCREEN_SOURCE_SHA256[assetPath],
      `${assetPath} runtime must remain hash-bound to the exact source asset.`,
    );
    assert(
      createHash('sha256').update(html).digest('hex') === runtimeAssets.RUNTIME_SCREEN_SHA256[assetPath],
      `${assetPath} runtime hash must match generated content.`,
    );
    checks += 7;
  }

  assert(screens.length >= 40, 'Expected exact Stitch screen registry to include the imported mobile screen set.');
  checks += 1;
  assert(rootAssetManifest.sourceZip === 'stitch_screen_upload_manager.zip', 'Root Stitch asset manifest must identify stitch_screen_upload_manager.zip.');
  assert(additionalAssetManifest.sourceZip === 'additional_screens.zip', 'Additional Stitch asset manifest must identify additional_screens.zip.');
  assert(rootAssetManifest.count >= 80, 'Root Stitch asset manifest must include the imported screen set.');
  assert(additionalAssetManifest.count >= 13, 'Additional Stitch asset manifest must include imported additional screens.');
  checks += 4;

  const rootAssetEntries = new Map(rootAssetManifest.files.map((entry) => [entry.path, entry]));
  const additionalAssetEntries = new Map(additionalAssetManifest.files.map((entry) => [entry.path, entry]));

  assert(screenRegistry.START_SCREEN_ID === 'a02-sign-in-redesigned', 'A02 sign-in must remain the native entry screen.');
  checks += 1;

  const bottomTabs = ['Live', 'Alerts', 'Dashboard', 'LNPR', 'Recordings'];
  for (const tab of bottomTabs) {
    const root = screenRegistry.resolveBottomTab(tab);
    assert(root, `Bottom tab ${tab} must resolve to a screen.`);
    assert(screenById[root]?.phase === 'phase-1', `Bottom tab ${tab} must point at a phase-1 screen.`);
    checks += 1;
  }
  assert(screenRegistry.resolveBottomTab('h14-user-role-management') === undefined, 'Phase-2 admin screens must not be tab roots.');
  checks += 1;

  const phaseTwoIds = new Set(
    screens
      .filter((screen) => screen.phase === 'phase-2-reference')
      .map((screen) => screen.id),
  );
  for (const screen of screens) {
    if (screen.phase !== 'phase-2-reference') {
      assert(screen.asset.kind !== 'missing', `${screen.id} must use an exact imported asset or explicit image/html host.`);
      checks += 1;
    }
    if (screen.asset.kind !== 'missing') {
      const manifestLookup = manifestEntryForAsset(rootAssetManifest, additionalAssetManifest, screen.asset.sourceBundlePath);
      const entries = manifestLookup.manifest === additionalAssetManifest ? additionalAssetEntries : rootAssetEntries;
      const entry = entries.get(manifestLookup.manifestPath);
      assert(entry, `${screen.id} asset ${screen.asset.sourceBundlePath} must exist in the generated Stitch asset manifest.`);
      assert(typeof entry.sha256 === 'string' && /^[a-f0-9]{64}$/.test(entry.sha256), `${screen.id} manifest entry must include a SHA-256 hash.`);
      assert(fs.existsSync(path.join(repoRoot, manifestLookup.filePath)), `${screen.id} asset file must exist on disk.`);
      assert(fs.statSync(path.join(repoRoot, manifestLookup.filePath)).size === entry.bytes, `${screen.id} asset byte size must match the generated manifest.`);
      assert(sha256File(manifestLookup.filePath) === entry.sha256, `${screen.id} asset hash must match the generated manifest.`);
      checks += 5;
    }

    const actions = screenRegistry.getScreenActions(screen.id);
    const navScript = screenHost.buildNavigationBridgeScript(actions, screen.id, 'nonce-local-proof');
    assert(navScript.includes(screen.id), `${screen.id} navigation bridge must bind the current screen id.`);
    assert(navScript.includes('nonce-local-proof'), `${screen.id} navigation bridge must bind the nonce.`);
    assert(navScript.includes('actionKey'), `${screen.id} navigation bridge must emit registered action keys.`);
    checks += 6;

    const initial = {
      screenId: screen.id,
      status: screen.phase === 'phase-2-reference' ? 'static' : screenState.resourceForScreen(screen.id) === 'static' ? 'static' : 'loading',
      resource: screenState.resourceForScreen(screen.id),
      data: screenState.sanitizeMobileScreenData(dirtyStateData),
      meta: { generatedAt: '2026-07-09T00:00:00.000Z', requestId: 'req-local-proof' },
    };
    const stateScript = screenHost.buildScreenStateBridgeScript(initial);
    assert(stateScript.includes('__VEYVIZ_MOBILE_SCREEN_STATE__'), `${screen.id} must expose native-owned screen state.`);
    assert(stateScript.includes('veyviz:mobile-screen-state'), `${screen.id} must dispatch the screen-state event.`);
    assert(!stateScript.includes('state-proof'), `${screen.id} state bridge must not expose arbitrary BFF fields.`);
    assert(!stateScript.includes('access-secret-local-proof'), `${screen.id} state bridge must not expose access tokens.`);
    assert(!stateScript.includes('rtsp://camera.local'), `${screen.id} state bridge must not expose RTSP URLs.`);
    assert(!stateScript.includes('x-goog-signature'), `${screen.id} state bridge must not expose signed media URLs.`);
    assert(!stateScript.includes('tenant-private-bucket'), `${screen.id} state bridge must not expose bucket names.`);
    assert(!stateScript.includes('KA 01 AB 1234'), `${screen.id} state bridge must not expose raw plate text.`);
    assert(!stateScript.includes('req-local-proof'), `${screen.id} state bridge must not expose request correlation internals.`);
    checks += 9;
  }

  const forbiddenTargets = ['h14-user-role-management', 'h16-watchlist-admin', 'h17-audit-log', 'f12-lpr-export'];
  for (const [screenId, actions] of Object.entries(screenRegistry.SCREEN_ACTIONS)) {
    for (const action of actions) {
      assert(!phaseTwoIds.has(action.target), `${screenId}.${action.key} must not navigate to phase-2 reference screen ${action.target}.`);
      checks += 1;
    }
  }
  for (const target of forbiddenTargets) {
    assert(phaseTwoIds.has(target), `${target} must remain registered as a phase-2 reference.`);
    checks += 1;
  }

  const settingsActions = screenRegistry.getScreenActions('h01-settings-home');
  for (const key of ['settings.roles', 'settings.watchlist', 'settings.audit']) {
    const action = settingsActions.find((candidate) => candidate.key === key);
    assert(action?.target === 'i05-permission-denied', `${key} must be blocked to permission denied in mobile v1.`);
    assert(action?.phase === 'backend-pending', `${key} must remain backend-pending in mobile v1.`);
    checks += 2;
  }

  const alertAcknowledge = screenRegistry
    .getScreenActions('e03-alert-detail-investigation')
    .find((candidate) => candidate.key === 'alert.acknowledge');
  assert(alertAcknowledge?.behavior === 'native', 'Alert acknowledge must be a native action, not a blocked preview navigation.');
  assert(alertAcknowledge?.nativeAction === 'alert.acknowledge', 'Alert acknowledge must dispatch the alert.acknowledge native handler.');
  assert(alertAcknowledge?.target === undefined, 'Alert acknowledge native action must not navigate directly before backend confirmation.');
  const lnprTriage = screenRegistry
    .getScreenActions('f04-plate-hit-triage-critical-hit')
    .find((candidate) => candidate.key === 'triage.record-decision');
  assert(lnprTriage?.behavior === 'native', 'LNPR triage decision must be a native action, not a blocked preview navigation.');
  assert(lnprTriage?.nativeAction === 'lnpr.triage', 'LNPR triage must dispatch the lnpr.triage native handler.');
  assert(lnprTriage?.target === undefined, 'LNPR triage native action must not navigate directly before backend confirmation.');
  checks += 6;
  const nativeActions = new Set([
    'auth.startPkceLogin',
    'session.logout',
    'session.logoutAll',
    'cache.clearLocalState',
    'alert.acknowledge',
    'lnpr.triage',
    'media.prepareLivePlayback',
    'media.prepareRecordingPlayback',
    'recording.startExport',
    'recording.refreshExportStatus',
    'recording.completeExport',
    'recording.downloadExport',
    'recording.shareExport',
  ]);
  for (const [screenId, actions] of Object.entries(screenRegistry.SCREEN_ACTIONS)) {
    for (const action of actions.filter((candidate) => candidate.behavior === 'native')) {
      assert(nativeActions.has(action.nativeAction), `${screenId}.${action.key} uses an unapproved native action.`);
      assert(action.target === undefined, `${screenId}.${action.key} native actions must not include a direct navigation target.`);
      checks += 2;
    }
  }

  const resourceExpectations = {
    'a07-site-selection': 'sites',
    'c01-dashboard-operator-center': 'dashboard',
    'd01-live-grid-high-visibility': 'live-groups',
    'e01-alert-inbox-live-queue': 'alerts',
    'f01-lnpr-visit-list': 'lnpr-visits',
    'g01-recordings-browser': 'recordings',
    'b05-notification-center': 'notifications',
    'h02-profile-detail-redesigned': 'profile',
  };
  for (const [screenId, resource] of Object.entries(resourceExpectations)) {
    assert(screenState.resourceForScreen(screenId) === resource, `${screenId} must map to ${resource}.`);
    checks += 1;
  }
  const nativeScreenProofManifest = read('artifacts/screens/android-emulator/native-phase1-manifest.md');
  for (const proof of [
    'veyviz-custom-dev-a02-final-20260710.png',
    'veyviz-custom-c01-dashboard-20260710.png',
    'veyviz-custom-d01-live-grid-20260710.png',
    'veyviz-custom-e01-alerts-20260710.png',
    'veyviz-custom-f01-lnpr-20260710.png',
    'veyviz-custom-g01-recordings-20260710.png',
  ]) {
    assert(nativeScreenProofManifest.includes(proof), `Android native proof manifest must reference ${proof}.`);
    const proofPath = `artifacts/screens/android-emulator/${proof}`;
    assert(fs.existsSync(path.join(repoRoot, proofPath)), `Android native proof screenshot ${proof} must exist.`);
    assert(fs.statSync(path.join(repoRoot, proofPath)).size > 10_000, `Android native proof screenshot ${proof} must be non-empty.`);
    checks += 6;
  }


  assert(
    Object.prototype.hasOwnProperty.call(packageJson.scripts ?? {}, 'check:mobile-v1:native-screen-bridge'),
    'Package scripts must expose check:mobile-v1:native-screen-bridge.',
  );
  assert(
    releaseReadiness.includes('check:mobile-v1:native-screen-bridge'),
    'Release readiness must include the native screen bridge gate.',
  );
  assert(
    executionTracker.includes('check:mobile-v1:native-screen-bridge'),
    'Execution tracker must mention the native screen bridge gate.',
  );
  assert(
    releaseGates.includes('check:mobile-v1:native-screen-bridge'),
    'Release gates must include the native screen bridge gate.',
  );
  checks += 4;

  return { status: 'passed', checks };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1NativeScreenBridgeCheck();
    console.log(`mobile-v1-native-screen-bridge PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-native-screen-bridge FAILED: ${error.message}`);
    process.exit(1);
  }
}
