const Module = require('node:module');

const originalResolveFilename = Module._resolveFilename;
const legacyGlobPath = require.resolve('glob7');

Module._resolveFilename = function resolveExpo51Dependency(request, parent, isMain, options) {
  const parentFile = parent && typeof parent.filename === 'string' ? parent.filename : '';
  const isExpoConfigPlugin =
    /@expo(?:\+|[\\/])config-plugins@8\.0\.11|@expo[\\/]config-plugins/.test(parentFile);

  if (request === 'glob' && isExpoConfigPlugin) {
    return legacyGlobPath;
  }

  return originalResolveFilename.call(this, request, parent, isMain, options);
};
