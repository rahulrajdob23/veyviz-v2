import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const appRoot = resolve(repoRoot, 'apps/mobile-next');
const require = createRequire(import.meta.url);

function loadPlugin(relativePath, configPluginMocks) {
  const pluginPath = resolve(appRoot, relativePath);
  const originalLoad = Module._load;
  Module._load = function mockConfigPlugins(request, parent, isMain) {
    if (request === 'expo/config-plugins') return configPluginMocks;
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve(pluginPath)];
    return require(pluginPath);
  } finally {
    Module._load = originalLoad;
  }
}

test('focused gate owns security, deep-link, privacy, and signing-material checks', () => {
  const source = readFileSync(
    resolve(repoRoot, 'tools/mobile-next/check-android-rc-config.mjs'),
    'utf8',
  );
  assert.match(source, /Android backup policy/);
  assert.match(source, /Preview app must not claim the production notification app link/);
  assert.match(
    source,
    /EAS configuration must not embed credentials or fabricated signing material/,
  );
});

test('mobile-next is isolated from the customer application identity', () => {
  const app = require(resolve(appRoot, 'app.json'));
  const eas = require(resolve(appRoot, 'eas.json'));
  assert.equal(app.expo.name, 'Veyviz Mobile Next Preview');
  assert.equal(app.expo.scheme, 'veyviz-next-preview');
  assert.equal(app.expo.android.package, 'ai.veyviz.mobile.next.preview');
  assert.equal(app.expo.ios.bundleIdentifier, 'ai.veyviz.mobile.next.preview');
  assert.equal(app.expo.android.intentFilters, undefined);
  assert.equal(app.expo.ios.associatedDomains, undefined);
  assert.equal(eas.build.production, undefined);
  assert.equal(eas.submit, undefined);
});

test('app config states the backup policy and references only owned plugins', () => {
  const app = require(resolve(appRoot, 'app.json'));
  const manifest = require(resolve(appRoot, 'package.json'));
  assert.equal(app.expo.android.allowBackup, false);
  assert.equal(app.expo.plugins.includes('@config-plugins/react-native-webrtc'), false);
  assert.equal(app.expo.plugins.includes('expo-notifications'), false);
  assert.equal(manifest.dependencies?.['@config-plugins/react-native-webrtc'], undefined);
  assert.equal(manifest.dependencies?.['expo-notifications'], undefined);
});

test('Android plugin disables backup, cleartext, screenshots, and unused WebRTC permissions', () => {
  const mocks = {
    withAndroidManifest(config, action) {
      const result = action({ modResults: { manifest: structuredClone(config.manifest) } });
      return { ...config, manifest: result.modResults.manifest };
    },
    withMainActivity(config, action) {
      const result = action({
        modResults: { contents: config.mainActivity, language: 'kt' },
      });
      return { ...config, mainActivity: result.modResults.contents };
    },
  };
  const plugin = loadPlugin('plugins/withAndroidSecurity.js', mocks);
  const result = plugin({
    manifest: {
      $: {},
      application: [{ $: {} }],
      'uses-permission': [{ $: { 'android:name': 'android.permission.CAMERA' } }],
    },
    mainActivity:
      'package ai.veyviz.mobile.next.preview\n\nclass MainActivity {\n  fun onCreate(savedInstanceState: Any?) {\n    super.onCreate(savedInstanceState)\n  }\n}\n',
  });

  const application = result.manifest.application[0].$;
  assert.equal(application['android:allowBackup'], 'false');
  assert.equal(application['android:fullBackupContent'], 'false');
  assert.equal(application['android:usesCleartextTraffic'], 'false');
  assert.match(result.mainActivity, /WindowManager\.LayoutParams\.FLAG_SECURE/);

  const byName = Object.fromEntries(
    result.manifest['uses-permission'].map((permission) => [
      permission.$['android:name'],
      permission.$['tools:node'],
    ]),
  );
  for (const permission of [
    'android.permission.CAMERA',
    'android.permission.RECORD_AUDIO',
    'android.permission.MODIFY_AUDIO_SETTINGS',
    'android.permission.READ_EXTERNAL_STORAGE',
    'android.permission.WRITE_EXTERNAL_STORAGE',
  ]) {
    assert.equal(byName[permission], 'remove');
  }
  assert.doesNotMatch(result.mainActivity, /VeyvizLiveTrace|traceLifecycle/);
});

test('iOS plugin declares only evidenced privacy APIs and deterministic export compliance', () => {
  const mocks = {
    IOSConfig: {
      PrivacyInfo: {
        mergePrivacyInfo(existing, required) {
          return { ...existing, ...required };
        },
        withPrivacyInfo(config) {
          return { ...config, privacyModRegistered: true };
        },
      },
    },
    withInfoPlist(config, action) {
      const result = action({ modResults: {} });
      return { ...config, infoPlist: result.modResults };
    },
  };
  const plugin = loadPlugin('plugins/withIosPrivacyManifest.js', mocks);
  const previous = process.env.VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION;
  process.env.VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION = 'false';
  try {
    const result = plugin({ ios: {} });
    assert.equal(result.privacyModRegistered, true);
    assert.equal(result.infoPlist.ITSAppUsesNonExemptEncryption, false);
    assert.equal(result.ios.privacyManifests.NSPrivacyTracking, false);
    assert.deepEqual(result.ios.privacyManifests.NSPrivacyCollectedDataTypes, []);
    assert.deepEqual(
      result.ios.privacyManifests.NSPrivacyAccessedAPITypes.map(
        (entry) => entry.NSPrivacyAccessedAPIType,
      ).sort(),
      [
        'NSPrivacyAccessedAPICategoryDiskSpace',
        'NSPrivacyAccessedAPICategoryFileTimestamp',
        'NSPrivacyAccessedAPICategorySystemBootTime',
        'NSPrivacyAccessedAPICategoryUserDefaults',
      ],
    );
    assert.throws(
      () =>
        plugin.resolveUsesNonExemptEncryption({ VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION: 'False' }),
      /must be exactly/,
    );
  } finally {
    if (previous === undefined) delete process.env.VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION;
    else process.env.VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION = previous;
  }
});
