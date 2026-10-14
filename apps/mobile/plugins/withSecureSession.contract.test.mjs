import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from './withSecureSession.js';

test('native secure session registration survives repeated prebuild and rejects missing anchors', () => {
  const settings = plugin.registerLibrary('rootProject.name = "Veyviz"');
  assert.match(settings, /project\(':veyviz-secure-session'\)\.projectDir/);
  assert.equal(plugin.registerLibrary(settings), settings);
  const dependency = plugin.registerDependency('dependencies {\n implementation("com.facebook.react:react-android")\n}');
  assert.match(dependency, /implementation project\(':veyviz-secure-session'\)/);
  assert.equal(plugin.registerDependency(dependency), dependency);
  const main = 'package ai.veyviz.mobile.v1\nclass MainApplication {\n val packages = PackageList(this).packages.apply { }\n}';
  const registered = plugin.registerPackage(main, 'kt');
  assert.match(registered, /import ai\.veyviz\.securesession\.VeyvizSecureSessionPackage/);
  assert.match(registered, /add\(VeyvizSecureSessionPackage\(\)\)/);
  assert.equal(plugin.registerPackage(registered, 'kt'), registered);
  assert.throws(() => plugin.registerPackage('package ai.veyviz.mobile.v1\n', 'kt'), /anchor missing/);
  assert.throws(() => plugin.registerDependency('android {}'), /anchor missing/);
});


test('manual secure-session package metadata disables duplicate Android autolinking', async () => {
  const moduleRoot = fileURLToPath(new URL('../modules/veyviz-secure-session/', import.meta.url));
  const descriptor = JSON.parse(await readFile(join(moduleRoot, 'package.json'), 'utf8'));
  assert.equal(descriptor.name, 'veyviz-secure-session');
  assert.equal(descriptor.private, true);
  assert.match(descriptor.version, /^\d+\.\d+\.\d+$/);

  // Exercise the installed SDK's actual config loader and Android resolver.
  // The existing registration test above keeps manual Gradle/package linking authoritative.
  const require = createRequire(import.meta.url);
  const expoRequire = createRequire(require.resolve('expo/package.json'));
  const autolinkingRoot = dirname(expoRequire.resolve('expo-modules-autolinking/package.json'));
  const { loadConfigAsync } = require(join(autolinkingRoot, 'build/reactNativeConfig/config.js'));
  const { resolveDependencyConfigImplAndroidAsync } = require(join(autolinkingRoot, 'build/reactNativeConfig/androidResolver.js'));
  const config = await loadConfigAsync(moduleRoot);
  assert.equal(config?.dependency?.platforms?.android, null);
  assert.equal(config?.dependency?.platforms?.ios, null);
  assert.equal(await resolveDependencyConfigImplAndroidAsync(moduleRoot, config.dependency.platforms.android), null);
});
