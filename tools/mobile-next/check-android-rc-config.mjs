import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const appRoot = resolve(repoRoot, 'apps/mobile-next');
const requireFromApp = createRequire(resolve(appRoot, 'package.json'));

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
const runtimePackage = await readJson(resolve(repoRoot, 'libs/mobile-runtime/package.json'));
const requireFromRuntime = createRequire(resolve(repoRoot, 'libs/mobile-runtime/package.json'));
const appPackage = await readJson(resolve(appRoot, 'package.json'));
const appConfig = await readJson(resolve(appRoot, 'app.json'));
const easConfig = await readJson(resolve(appRoot, 'eas.json'));
const bundledModules = await readJson(requireFromApp.resolve('expo/bundledNativeModules.json'));
const metroSource = await readFile(resolve(appRoot, 'metro.config.cjs'), 'utf8');
const npmrcSource = await readFile(resolve(repoRoot, '.npmrc'), 'utf8');
const dynamicConfigSource = await readFile(resolve(appRoot, 'app.config.js'), 'utf8');
const androidBuildSource = await readFile(
  resolve(repoRoot, 'tools/mobile-next/build-android-candidate.mjs'),
  'utf8',
);
const androidSecuritySource = await readFile(
  resolve(appRoot, 'plugins/withAndroidSecurity.js'),
  'utf8',
);

const failures = [];
const requireEqual = (label, actual, expected) => {
  if (actual !== expected) {
    failures.push(
      `${label}: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`,
    );
  }
};

for (const dependency of ['@expo/metro-runtime', 'expo-router', 'react-native-screens']) {
  requireEqual(
    `${dependency} Expo SDK alignment`,
    appPackage.dependencies?.[dependency],
    bundledModules[dependency],
  );
}

requireEqual(
  'Async Storage mobile-runtime ownership',
  runtimePackage.dependencies?.['@react-native-async-storage/async-storage'],
  bundledModules['@react-native-async-storage/async-storage'],
);
await readJson(
  requireFromRuntime.resolve('@react-native-async-storage/async-storage/package.json'),
);

requireEqual(
  'Expo autolinking/Metro module-resolution alignment',
  appConfig.expo?.experiments?.autolinkingModuleResolution,
  true,
);

requireEqual('Preview URL scheme', appConfig.expo?.scheme, 'veyviz-next-preview');
requireEqual('Android backup policy', appConfig.expo?.android?.allowBackup, false);
requireEqual(
  'Preview Android package',
  appConfig.expo?.android?.package,
  'ai.veyviz.mobile.next.preview',
);
requireEqual(
  'Preview iOS bundle',
  appConfig.expo?.ios?.bundleIdentifier,
  'ai.veyviz.mobile.next.preview',
);

// A generated android/ tree is what Gradle actually builds from, so verifying
// app.json alone would pass while the APK shipped a different identity. Only
// `expo prebuild --clean` keeps the two aligned; a stale tree carries the
// scaffold applicationId and would collide with, or be mistaken for, the frozen
// ai.veyviz.mobile.v1 shell. See MOBILE-001 in context/DECISIONS.md.
const generatedGradle = await readFile(resolve(appRoot, 'android/app/build.gradle'), 'utf8').catch(
  () => null,
);
if (generatedGradle) {
  requireEqual(
    'Generated Android applicationId matches app.json',
    /^\s*applicationId\s+["']([^"']+)["']/mu.exec(generatedGradle)?.[1],
    appConfig.expo?.android?.package,
  );
}
if (appConfig.expo?.ios?.associatedDomains?.length) {
  failures.push('Preview app must not claim production associated domains.');
}

const notificationIntent = appConfig.expo?.android?.intentFilters?.find(
  (intent) =>
    intent.action === 'VIEW' &&
    intent.autoVerify === true &&
    intent.category?.includes('BROWSABLE') &&
    intent.category?.includes('DEFAULT') &&
    intent.data?.some(
      (entry) =>
        entry.scheme === 'https' &&
        entry.host === 'hub.veyviz.com' &&
        entry.pathPrefix === '/mobile/notifications',
    ),
);
if (notificationIntent) {
  failures.push('Preview app must not claim the production notification app link.');
}

for (const plugin of [
  'expo-router',
  './plugins/withIosPrivacyManifest',
  './plugins/withAndroidSecurity.js',
]) {
  if (!appConfig.expo?.plugins?.includes(plugin)) {
    failures.push(`Expo config must register ${plugin}.`);
  }
}

await readFile(requireFromApp.resolve('expo/config-plugins'), 'utf8');
for (const [pluginName, dependencyName] of [
  ['@config-plugins/react-native-webrtc', '@config-plugins/react-native-webrtc'],
  ['expo-notifications', 'expo-notifications'],
]) {
  if (
    appConfig.expo?.plugins?.some(
      (plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) === pluginName,
    ) &&
    !appPackage.dependencies?.[dependencyName]
  ) {
    failures.push(`${pluginName} must not be configured without a direct app dependency.`);
  }
}

for (const contract of [
  /android:allowBackup'\] = 'false'/u,
  /android:fullBackupContent'\] = 'false'/u,
  /android:usesCleartextTraffic'\] = 'false'/u,
  /WindowManager\.LayoutParams\.FLAG_SECURE/u,
  /android\.permission\.CAMERA/u,
  /android\.permission\.RECORD_AUDIO/u,
  /android\.permission\.MODIFY_AUDIO_SETTINGS/u,
  /android\.permission\.READ_EXTERNAL_STORAGE/u,
  /android\.permission\.WRITE_EXTERNAL_STORAGE/u,
]) {
  if (!contract.test(androidSecuritySource)) {
    failures.push(`Android security config is missing ${contract}.`);
  }
}
if (/VeyvizLiveTrace|traceLifecycle/u.test(androidSecuritySource)) {
  failures.push('Customer security config must not restore temporary lifecycle tracing.');
}

requireEqual('EAS committed-source gate', easConfig.cli?.requireCommit, true);
requireEqual('EAS version authority', easConfig.cli?.appVersionSource, 'remote');
if (easConfig.build?.production || easConfig.submit?.production) {
  failures.push('Preview app must not expose a production build or submission profile.');
}
requireEqual('Preview EAS distribution', easConfig.build?.preview?.distribution, 'internal');
requireEqual(
  'Development iOS simulator profile',
  easConfig.build?.['development-simulator']?.ios?.simulator,
  true,
);
for (const [profileName, profile] of Object.entries(easConfig.build ?? {})) {
  requireEqual(
    `${profileName} export compliance declaration`,
    profile.env?.VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION,
    'false',
  );
  requireEqual(`${profileName} iOS image`, profile.ios?.image, 'sdk-54');
  requireEqual(`${profileName} Android image`, profile.android?.image, 'sdk-54');
  requireEqual(
    `${profileName} tenant-bound callback`,
    profile.env?.EXPO_PUBLIC_MOBILE_AUTH_ALLOWED_REDIRECT_URIS,
    'veyviz-next-preview://auth/callback',
  );
}
if (
  /appleId|ascAppId|ascApiKey|password|privateKey|provisioningProfile|keystore|secret|token/iu.test(
    JSON.stringify(easConfig),
  )
) {
  failures.push('EAS configuration must not embed credentials or fabricated signing material.');
}
for (const contract of [
  /EXPO_PUBLIC_API_BASE_URL/u,
  /VEYVIZ_MOBILE_BUILD_COMMIT_SHA/u,
  /VEYVIZ_MOBILE_BUILD_PROFILE/u,
  /absolute HTTPS origin/u,
]) {
  if (!contract.test(dynamicConfigSource)) {
    failures.push(`Dynamic Expo config is missing the release input contract ${contract}.`);
  }
}
for (const contract of [
  /resolveBuildEnvironment/u,
  /VEYVIZ_MOBILE_BUILD_COMMIT_SHA/u,
  /expo['",\s]+prebuild/u,
  /assemble\$\{variant/u,
]) {
  if (!contract.test(androidBuildSource)) {
    failures.push(`Android candidate builder is missing ${contract}.`);
  }
}

const rootGuardIndex = metroSource.search(
  /process\.env\.EXPO_NO_METRO_WORKSPACE_ROOT\s*=\s*['"]1['"]/u,
);
const defaultConfigIndex = metroSource.indexOf('getDefaultConfig(projectRoot)');
if (rootGuardIndex < 0 || defaultConfigIndex < 0 || rootGuardIndex > defaultConfigIndex) {
  failures.push('Metro must bind its app root before creating the Expo SDK configuration.');
}

const metroConfig = requireFromApp('./metro.config.cjs');
const metroServerRoot = resolve(metroConfig.server?.unstable_serverRoot ?? '');
requireEqual('Metro server root', metroServerRoot, appRoot);
requireEqual('Metro symlink resolution', metroConfig.resolver?.unstable_enableSymlinks, true);
if (!metroConfig.watchFolders?.some((watchFolder) => resolve(watchFolder) === repoRoot)) {
  failures.push('Metro must watch the workspace root for local mobile-runtime source.');
}
if (metroConfig.resolver?.disableHierarchicalLookup === true) {
  failures.push('Metro hierarchical lookup must remain enabled for isolated pnpm dependencies.');
}

const requireFromExpo = createRequire(requireFromApp.resolve('expo/package.json'));
const { resolveEntryPoint } = requireFromExpo('@expo/config/paths');
const absoluteEntry = resolveEntryPoint(appRoot, { platform: 'android' });
const gradleRelativeEntry = relative(appRoot, absoluteEntry);
requireEqual(
  'Gradle/Metro Android entry root',
  resolve(metroServerRoot, gradleRelativeEntry),
  resolve(absoluteEntry),
);

const metroRuntime = await readJson(requireFromApp.resolve('@expo/metro-runtime/package.json'));
if (metroRuntime.version !== bundledModules['@expo/metro-runtime'].replace(/^~/u, '')) {
  failures.push('The directly resolvable Metro runtime must match the Expo SDK bundled version.');
}

const maxVirtualStoreMatch = npmrcSource.match(/^virtual-store-dir-max-length\s*=\s*(\d+)\s*$/mu);
const maxVirtualStoreLength = Number(maxVirtualStoreMatch?.[1]);
if (!Number.isInteger(maxVirtualStoreLength) || maxVirtualStoreLength > 40) {
  failures.push(
    'Windows RC builds require virtual-store-dir-max-length at or below 40 to keep Prefab helpers launchable.',
  );
}

if (failures.length > 0) {
  console.error('Android RC configuration gate failed:');
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exit(1);
}

console.log(
  `Android RC configuration is aligned with Expo SDK ${appPackage.dependencies.expo}; ` +
    `preview-only identity, no production app links, privacy/security plugins, and ` +
    `pnpm virtual-store paths capped at ${maxVirtualStoreLength} characters are verified.`,
);
