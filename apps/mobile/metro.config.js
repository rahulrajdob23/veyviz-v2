const fs = require('fs');
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');
const reactNativeRoot = fs.realpathSync(
  path.join(projectRoot, 'node_modules', 'react-native'),
);
const virtualStoreRoot = path.resolve(reactNativeRoot, '../../..');
const config = getDefaultConfig(projectRoot);

config.watchFolders = Array.from(
  new Set([
    ...(config.watchFolders || []),
    workspaceRoot,
    virtualStoreRoot,
  ]),
);
config.resolver = {
  ...config.resolver,
  unstable_enableSymlinks: true,
  nodeModulesPaths: [
    path.join(projectRoot, 'node_modules'),
    path.join(workspaceRoot, 'node_modules'),
  ],
};

module.exports = config;
