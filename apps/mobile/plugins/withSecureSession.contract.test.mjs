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
