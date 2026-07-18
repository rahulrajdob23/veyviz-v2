const fs = require('fs');
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');
const appNodeModules = path.join(projectRoot, 'node_modules');
const reactNativeRoot = fs.realpathSync(path.join(appNodeModules, 'react-native'));
const virtualStoreRoot = path.resolve(reactNativeRoot, '../../..');
const config = getDefaultConfig(projectRoot);
const defaultResolveRequest = config.resolver.resolveRequest;

config.watchFolders = Array.from(
  new Set([...(config.watchFolders || []), workspaceRoot, virtualStoreRoot]),
);
config.resolver = {
  ...config.resolver,
  unstable_enableSymlinks: true,
  nodeModulesPaths: [appNodeModules, path.join(workspaceRoot, 'node_modules')],
  extraNodeModules: {
    ...(config.resolver.extraNodeModules || {}),
    react: path.join(appNodeModules, 'react'),
    'react-native': path.join(appNodeModules, 'react-native'),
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
