import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import Module, { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(currentDir, '..');
const pluginPath = path.join(currentDir, 'withIosPrivacyManifest.js');
const require = createRequire(import.meta.url);

function loadPlugin() {
  const originalLoad = Module._load;
  Module._load = function mockConfigPlugins(request, parent, isMain) {
    if (request === 'expo/config-plugins') {
      return {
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
          const result = action({ modResults: { ...(config.infoPlist ?? {}) } });
          return { ...config, infoPlist: result.modResults };
        },
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[require.resolve(pluginPath)];
    return require(pluginPath);
  } finally {
    Module._load = originalLoad;
  }
}

test('EAS profiles bind the local Android release version, export compliance, and no secrets', () => {
  const eas = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'eas.json'), 'utf8'));
  const app = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8')).expo;

  assert.equal(eas.cli.appVersionSource, 'local');
  assert.equal(app.android.versionCode, 4);
  assert.equal(eas.build['release-apk'].env.EXPO_PUBLIC_MOBILE_APP_VERSION, app.version);
  assert.equal(eas.cli.requireCommit, true);
  assert.equal(eas.build.production.autoIncrement, true);
  assert.equal(eas.build.production.distribution, 'store');
  assert.equal(eas.build.preview.distribution, 'internal');
  assert.equal(eas.build['development-simulator'].ios.simulator, true);

  for (const [name, profile] of Object.entries(eas.build)) {
    assert.equal(profile.env.VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION, 'false');
    if (name === 'release-apk') {
      assert.equal(profile.ios, undefined, 'the APK release profile is Android only');
    } else {
      assert.equal(profile.ios.image, 'sdk-54');
    }
    assert.equal(profile.android.image, 'sdk-54');
  }

  const serialized = JSON.stringify(eas);
  assert.doesNotMatch(
    serialized,
    /appleId|ascAppId|ascApiKey|password|privateKey|provisioningProfile|secret|token/i,
  );
});

test('privacy manifest contains only evidenced required-reason API categories', () => {
  const plugin = loadPlugin();
  const manifest = plugin.VEYVIZ_IOS_PRIVACY_MANIFEST;
  const byCategory = Object.fromEntries(
    manifest.NSPrivacyAccessedAPITypes.map((entry) => [
      entry.NSPrivacyAccessedAPIType,
      entry.NSPrivacyAccessedAPITypeReasons,
    ]),
  );

  assert.deepEqual(Object.keys(byCategory).sort(), [
    'NSPrivacyAccessedAPICategoryDiskSpace',
    'NSPrivacyAccessedAPICategoryFileTimestamp',
    'NSPrivacyAccessedAPICategorySystemBootTime',
    'NSPrivacyAccessedAPICategoryUserDefaults',
  ]);
  assert.deepEqual(byCategory.NSPrivacyAccessedAPICategoryFileTimestamp, [
    '0A2A.1',
    '3B52.1',
    'C617.1',
  ]);
  assert.deepEqual(byCategory.NSPrivacyAccessedAPICategoryDiskSpace, ['85F4.1', 'E174.1']);
  assert.deepEqual(byCategory.NSPrivacyAccessedAPICategoryUserDefaults, ['CA92.1']);
  assert.deepEqual(byCategory.NSPrivacyAccessedAPICategorySystemBootTime, ['35F9.1']);
  assert.deepEqual(manifest.NSPrivacyCollectedDataTypes, []);
  assert.equal(manifest.NSPrivacyTracking, false);
  assert.deepEqual(manifest.NSPrivacyTrackingDomains, []);
});

test('plugin writes privacy and export compliance without public environment variables', () => {
  const plugin = loadPlugin();
  const previous = process.env.VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION;
  process.env.VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION = 'false';
  try {
    const result = plugin({ name: 'Veyviz Mobile', ios: {} });
    assert.equal(result.privacyModRegistered, true);
    assert.equal(result.infoPlist.ITSAppUsesNonExemptEncryption, false);
    assert.equal(result.ios.privacyManifests.NSPrivacyTracking, false);
  } finally {
    if (previous === undefined) {
      delete process.env.VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION;
    } else {
      process.env.VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION = previous;
    }
  }

  const source = fs.readFileSync(pluginPath, 'utf8');
  assert.doesNotMatch(source, /EXPO_PUBLIC_/);
});

test('export compliance parser rejects ambiguous values', () => {
  const { resolveUsesNonExemptEncryption } = loadPlugin();
  assert.equal(resolveUsesNonExemptEncryption({}), false);
  assert.equal(
    resolveUsesNonExemptEncryption({ VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION: 'true' }),
    true,
  );
  assert.equal(
    resolveUsesNonExemptEncryption({ VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION: 'false' }),
    false,
  );
  assert.throws(
    () =>
      resolveUsesNonExemptEncryption({
        VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION: 'False',
      }),
    /must be exactly/,
  );
});

test('store configuration targets the canonical mobile bundle identifier', () => {
  const app = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8'));
  assert.equal(app.expo.ios.bundleIdentifier, 'ai.veyviz.mobile.v1');
  assert.equal(app.expo.newArchEnabled, false);

  const manifest = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'package.json'), 'utf8'));
  assert.match(manifest.dependencies.expo, /^~54\./);
  assert.equal(manifest.dependencies.react, '19.1.0');
  assert.equal(manifest.dependencies['react-native'], '0.81.5');
  assert.equal(manifest.dependencies['expo-file-system'], '~18.0.12');
  assert.equal(manifest.dependencies['@config-plugins/react-native-webrtc'], '13.0.0');
  assert.deepEqual(manifest.expo.install.exclude, ['expo-file-system']);
  assert.deepEqual(manifest.expo.doctor.reactNativeDirectoryCheck.exclude, [
    'react-native-webrtc',
  ]);
});

test('store and notification icons use the approved generated artifacts', () => {
  const brandingRoot = path.join(mobileRoot, 'assets', 'branding');
  const expectations = [
    ['app-icon.png', 1024, 1024, '6b712a078a25a304336f9b81922807e0994886af16a35c77d127a9ca16ce749c'],
    ['notification-icon.png', 96, 96, 'aafab033349710ea932f69957aef3e03d379e19084da7921c202955a94a33634'],
  ];

  for (const [name, width, height, sha256] of expectations) {
    const png = fs.readFileSync(path.join(brandingRoot, name));
    assert.deepEqual(png.subarray(1, 4).toString('ascii'), 'PNG');
    assert.equal(png.readUInt32BE(16), width);
    assert.equal(png.readUInt32BE(20), height);
    assert.equal(createHash('sha256').update(png).digest('hex'), sha256);
  }
});
