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
const bundledModules = await readJson(requireFromApp.resolve('expo/bundledNativeModules.json'));
const metroSource = await readFile(resolve(appRoot, 'metro.config.cjs'), 'utf8');
const npmrcSource = await readFile(resolve(repoRoot, '.npmrc'), 'utf8');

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
  `Android RC configuration is aligned with Expo SDK ${appPackage.dependencies.expo}, ` +
    `and pnpm virtual-store paths are capped at ${maxVirtualStoreLength} characters.`,
);
