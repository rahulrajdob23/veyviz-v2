import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import plugin from './withAppLocales.js';

const mobileRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(mobileRoot, '../..');
const read = (file) => fs.readFileSync(path.join(mobileRoot, file), 'utf8');

test('AppCompat locale persistence metadata survives repeated prebuild and preserves unrelated services', () => {
  const manifest = { manifest: { application: [{ $: { 'android:name': '.MainApplication' }, service: [{ $: { 'android:name': 'existing.Service' } }] }] } };
  plugin.configureAppLocales(manifest);
  const once = structuredClone(manifest);
  plugin.configureAppLocales(manifest);
  assert.deepEqual(manifest, once);
  assert.equal(manifest.manifest.application[0].service.length, 2);
  const service = manifest.manifest.application[0].service[1];
  assert.equal(service.$['android:name'], 'androidx.appcompat.app.AppLocalesMetadataHolderService');
  assert.equal(service.$['android:enabled'], 'false');
  assert.equal(service.$['android:exported'], 'false');
  assert.deepEqual(service['meta-data'], [{ $: { 'android:name': 'autoStoreLocales', 'android:value': 'true' } }]);
});

test('existing locale metadata is repaired without duplication or discarding other metadata', () => {
  const service = { $: { 'android:name': 'androidx.appcompat.app.AppLocalesMetadataHolderService', 'android:exported': 'true' }, 'meta-data': [
    { $: { 'android:name': 'autoStoreLocales', 'android:value': 'false' } },
    { $: { 'android:name': 'other', 'android:value': 'keep' } },
  ] };
  const manifest = { manifest: { application: [{ $: { 'android:name': '.MainApplication' }, service: [service] }] } };
  plugin.configureAppLocales(manifest);
  assert.equal(manifest.manifest.application[0].service.length, 1);
  assert.equal(service['meta-data'].length, 2);
  assert.equal(service['meta-data'][0].$['android:value'], 'true');
  assert.equal(service['meta-data'][1].$['android:value'], 'keep');
});

test('app locale persistence is registered in the durable Expo configuration', () => {
  const config = JSON.parse(read('app.json'));
  assert.ok(config.expo.plugins.includes('./plugins/withAppLocales.js'));
});

test('native app locale operations stay independent of secure-session keys and use the Activity lifecycle', () => {
  const source = read('modules/veyviz-secure-session/android/src/main/java/ai/veyviz/securesession/VeyvizLocaleModule.kt');
  assert.match(source, /UiThreadUtil\.runOnUiThread/);
  assert.match(source, /AppCompatDelegate\.setApplicationLocales\(requested\)/);
  assert.match(source, /getSystemService\(LocaleManager::class\.java\)\.applicationLocales/);
  assert.match(source, /getSystemService\(LocaleManager::class\.java\)\.systemLocales/);
  assert.match(source, /putString\("systemLanguageTag", systemLocales\(activity\)/);
  assert.match(source, /selection == "system"\) LocaleListCompat\.getEmptyLocaleList\(\)/);
  assert.match(source, /previous\.get\(0\)\?\.language == selection\) previous/);
  assert.match(source, /activity\.resources\.configuration/);
  assert.match(source, /activity\.isFinishing \|\| activity\.isDestroyed/);
  assert.match(source, /CONFIG_LOCALE/);
  assert.match(source, /CONFIG_LAYOUT_DIRECTION/);
  assert.match(source, /putBoolean\("requiresReload", changed && !recreationExpected\)/);
  assert.doesNotMatch(source, /SharedPreferences|KeyStore|BiometricPrompt|clearSession|updateConfiguration|reloadAppAsync/);
  const registration = read('modules/veyviz-secure-session/android/src/main/java/ai/veyviz/securesession/VeyvizSecureSessionPackage.kt');
  assert.match(registration, /VeyvizSecureSessionModule\(context\), VeyvizLocaleModule\(context\)/);
});

test('native locale calls are bounded and reject an unavailable Android bridge', () => {
  const source = read('src/redesign-v2/i18n/nativeLocale.ts');
  assert.match(source, /withDeadline\(bridge\(\)\.getApplicationLocale\(\)\)/);
  assert.match(source, /withDeadline\(native\.setApplicationLocale\(selection\)\)/);
  assert.match(source, /throw new Error\('Native application locale bridge is unavailable'\)/);
});

test('locale session continuity has one live process slot bound to the owned restart', () => {
  const source = read('modules/veyviz-secure-session/android/src/main/java/ai/veyviz/securesession/VeyvizLocaleModule.kt');
  const consume = source.slice(source.indexOf('@ReactMethod fun consumeApplicationLocaleSession'), source.indexOf('@ReactMethod fun restartApplicationLocaleActivity'));
  for (const guard of ['activity !== pending.activity', 'activity.componentName == pending.activity.componentName',
    'activity.taskId == pending.activity.taskId', 'pending.activity.isChangingConfigurations', 'pending.activity.isDestroyed',
    'pending.recipient === reactApplicationContext', 'SystemClock.elapsedRealtime() < pending.expiresAt',
    'isDeviceLocked == false', 'applicationLocales(activity).toLanguageTags() == pending.targetTags']) {
    assert.ok(consume.includes(guard), guard);
  }
  assert.ok(consume.indexOf('discard(pending)') < consume.indexOf('promise.resolve(if (valid) value else null)'));
  assert.match(source, /postDelayed\(\{ discard\(session\) \}, localeSessionTtlMs\)/);
  assert.match(source, /ON_PAUSE && \(!activityRecreation \|\| !activity\.isChangingConfigurations\)/);
  assert.match(source, /handoff\?\.recipient = newContext/);
  assert.doesNotMatch(source, /getSharedPreferences|openFileOutput|setItemAsync|Log\.\w+\([^\n]*(sessionValue|pending\.value)/);
});

test('native Paper locale restart unloads once and rebuilds through the original delegate after one reload', () => {
  const source = read('modules/veyviz-secure-session/android/src/main/java/ai/veyviz/securesession/VeyvizLocaleModule.kt');
  const restart = source.slice(source.indexOf('@ReactMethod fun restartApplicationLocaleActivity'), source.indexOf('@ReactMethod fun setApplicationLocale'));
  assert.equal((restart.match(/delegate\.reload\(\)/g) ?? []).length, 1);
  assert.equal((restart.match(/delegate\.unloadApp\(\)/g) ?? []).length, 1);
  assert.equal((restart.match(/delegate\.loadApp\(\)/g) ?? []).length, 1);
  assert.ok(restart.indexOf('manager.addReactInstanceEventListener') < restart.indexOf('delegate.unloadApp()'));
  assert.ok(restart.indexOf('delegate.unloadApp()') < restart.indexOf('delegate.reload()'));
  assert.match(restart, /if \(mutated\) "E_LOCALE_RESTART_UNCERTAIN" else "E_LOCALE_RESTART_REJECTED"/);
  assert.doesNotMatch(restart, /\.recreate\(|setContentView|removeAllViews|killProcess|System\.exit|delegate\.loadApp\("/);
});

test('native locale root replacement is bound to the original parent and a different current context', () => {
  const source = read('modules/veyviz-secure-session/android/src/main/java/ai/veyviz/securesession/VeyvizLocaleModule.kt');
  const restart = source.slice(source.indexOf('@ReactMethod fun restartApplicationLocaleActivity'), source.indexOf('@ReactMethod fun setApplicationLocale'));
  for (const guard of ['oldContext === reactApplicationContext', 'oldRoot.reactInstanceManager === manager',
    'newContext !== oldContext', 'manager.currentReactContext === newContext', 'contextActivity == null || contextActivity === activity',
    'activity.reactDelegate === delegate', 'delegate.reactRootView == null', 'oldRoot.parent === parent',
    'parent.indexOfChild(oldRoot) == index', 'oldRoot.layoutParams === params',
    'parent === activity.findViewById<ViewGroup>(android.R.id.content)', 'newRoot !== oldRoot && newRoot.parent == null']) {
    assert.ok(restart.includes(guard), guard);
  }
  assert.ok(restart.indexOf('parent.removeViewAt(index)') < restart.indexOf('parent.addView(newRoot, index, params)'));
});

test('native locale restart cleans one-shot listeners on completion, Activity destruction and dispatch failure', () => {
  const source = read('modules/veyviz-secure-session/android/src/main/java/ai/veyviz/securesession/VeyvizLocaleModule.kt');
  const restart = source.slice(source.indexOf('@ReactMethod fun restartApplicationLocaleActivity'), source.indexOf('@ReactMethod fun setApplicationLocale'));
  assert.match(restart, /if \(cleaned\) return/);
  assert.match(restart, /manager\.removeReactInstanceEventListener/);
  assert.match(restart, /lifecycle\.removeObserver/);
  assert.match(restart, /event == Lifecycle\.Event\.ON_DESTROY\) cleanup\(\)/);
  assert.match(restart, /cancel\?\.invoke\(\)/);
  const callback = restart.slice(restart.indexOf('listener = object : ReactInstanceEventListener'), restart.indexOf('restartInFlight = true'));
  assert.ok(callback.indexOf('newContext !== oldContext') < callback.indexOf('cleanup()'));
  assert.ok(callback.indexOf('manager.currentReactContext === newContext') < callback.indexOf('cleanup()'));
  assert.ok(callback.indexOf('cleanup()') < callback.indexOf('delegate.loadApp()'));
  assert.doesNotMatch(source, /override fun invalidate/);
});

test('the installed Expo SDK selects only patched Expo Video for Android source compilation', async () => {
  const require = createRequire(import.meta.url);
  const expoRequire = createRequire(require.resolve('expo/package.json'));
  const sdkRoot = path.dirname(expoRequire.resolve('expo-modules-autolinking/package.json'));
  const sdk = JSON.parse(fs.readFileSync(path.join(sdkRoot, 'package.json'), 'utf8'));
  assert.equal(sdk.version, '3.0.26');
  const { createAutolinkingOptionsLoader } = require(path.join(sdkRoot, 'build/commands/autolinkingOptions.js'));
  const options = await createAutolinkingOptionsLoader({ projectRoot: mobileRoot, platform: 'android' }).getPlatformOptions();
  assert.deepEqual(options.buildFromSource, ['expo-video']);
  const { getConfiguration } = require(path.join(sdkRoot, 'build/autolinking/getConfiguration.js'));
  assert.deepEqual(getConfiguration({ autolinkingOptions: options }), { buildFromSource: ['expo-video'] });
});

test('locked Expo Video patch uses Activity-localized native controls and matches pnpm integrity', () => {
  const rootPackage = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const patchPath = rootPackage.pnpm.patchedDependencies['expo-video@3.0.16'];
  const patch = fs.readFileSync(path.join(repoRoot, patchPath), 'utf8').replaceAll('\r\n', '\n');
  assert.match(patch, /^-.*LayoutInflater\.from\(context\.applicationContext\)/m);
  assert.match(patch, /^\+.*LayoutInflater\.from\(localizedPlayerContext\(appContext\.throwingActivity\)\)/m);
  assert.match(patch, /^\+.*if \(configuration\.locales\[0\]\?\.language in listOf\("en", "ar"\)\) return activity/m);
  assert.match(patch, /^\+.*ContextThemeWrapper\(activity, activity\.theme\)/m);
  assert.match(patch, /^\+.*applyOverrideConfiguration\(Configuration\(configuration\)\.apply/m);
  assert.match(patch, /^\+.*setLocale\(Locale\.ENGLISH\)/m);
  assert.match(patch, /^\+.*setLayoutDirection\(Locale\.ENGLISH\)/m);
  assert.doesNotMatch(patch, /updateConfiguration|setApplicationLocales|LocaleManager/);
  // pnpm 9 hashes normalized patch text using unpadded lowercase base32 MD5.
  const bits = [...createHash('md5').update(patch).digest()].map((byte) => byte.toString(2).padStart(8, '0')).join('');
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  const hash = bits.match(/.{1,5}/g).map((chunk) => alphabet[parseInt(chunk.padEnd(5, '0'), 2)]).join('');
  const lock = fs.readFileSync(path.join(repoRoot, 'pnpm-lock.yaml'), 'utf8');
  assert.ok(lock.includes(`hash: ${hash}\n    path: ${patchPath}`));
  assert.equal(lock.split(`patch_hash=${hash}`).length - 1, 2);
  const installed = JSON.parse(read('node_modules/expo-video/package.json'));
  assert.equal(installed.version, '3.0.16');
  const videoSource = read('node_modules/expo-video/android/src/main/java/expo/modules/video/VideoView.kt');
  assert.match(videoSource, /LayoutInflater\.from\(localizedPlayerContext\(appContext\.throwingActivity\)\)/);
  assert.match(videoSource, /if \(configuration\.locales\[0\]\?\.language in listOf\("en", "ar"\)\) return activity/);
  assert.match(videoSource, /ContextThemeWrapper\(activity, activity\.theme\)/);
  assert.match(videoSource, /setLocale\(Locale\.ENGLISH\)/);
  assert.match(videoSource, /setLayoutDirection\(Locale\.ENGLISH\)/);
  assert.doesNotMatch(videoSource, /LayoutInflater\.from\(context\.applicationContext\)/);
});
