const fs = require('fs');
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

// Gradle passes the entry path relative to this Expo project. Keep Metro's
// server root aligned in the monorepo while watchFolders expose shared code.
process.env.EXPO_NO_METRO_WORKSPACE_ROOT = '1';

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');
const appNodeModules = path.join(projectRoot, 'node_modules');
const packageRoot = (name) =>
  fs.realpathSync(
    path.dirname(
      require.resolve(`${name}/package.json`, {
        paths: [projectRoot, workspaceRoot],
      }),
    ),
  );
const reactRoot = packageRoot('react');
const reactNativeRoot = packageRoot('react-native');
const expoRoot = packageRoot('expo');
const externalPackageStoreCandidate = fs.realpathSync(path.resolve(expoRoot, '../../..'));
const externalPackageStoreRoot =
  externalPackageStoreCandidate === path.parse(externalPackageStoreCandidate).root
    ? fs.realpathSync(path.join(workspaceRoot, 'node_modules'))
    : externalPackageStoreCandidate;
const expoCliRoot = fs.realpathSync(
  path.resolve(
    path.dirname(
      require.resolve('@expo/cli/build/metro-require/require', {
        paths: [expoRoot],
      }),
    ),
    '../..',
  ),
);
const expoModulesCoreRoot = fs.realpathSync(
  path.dirname(require.resolve('expo-modules-core/package.json', { paths: [expoRoot] })),
);
const config = getDefaultConfig(projectRoot);
const defaultResolveRequest = config.resolver.resolveRequest;

config.watchFolders = Array.from(
  new Set([
    ...(config.watchFolders || []),
    workspaceRoot,
    externalPackageStoreRoot,
    expoRoot,
    expoCliRoot,
    expoModulesCoreRoot,
  ]),
);
config.resolver = {
  ...config.resolver,
  unstable_enableSymlinks: true,
  nodeModulesPaths: [appNodeModules, path.join(workspaceRoot, 'node_modules')],
  extraNodeModules: {
    ...(config.resolver.extraNodeModules || {}),
    'expo-modules-core': expoModulesCoreRoot,
    react: reactRoot,
    'react-native': reactNativeRoot,
  },
};

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'react' || moduleName.startsWith('react/')) {
    return {
      type: 'sourceFile',
      filePath: require.resolve(moduleName, { paths: [projectRoot] }),
    };
  }
  return defaultResolveRequest
    ? defaultResolveRequest(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
