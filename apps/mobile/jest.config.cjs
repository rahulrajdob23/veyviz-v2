module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  // Jest escapes the separator before .codex in Windows absolute globs.
  testMatch: ['**/tests/render/**/*.render.test.tsx'],
  // Transform everything. A name-based .pnpm whitelist cannot work here: the
  // repo's .npmrc sets virtual-store-dir-max-length=40, which truncates store
  // folder names mid-word ("@react-native+virtualized-lists@..." becomes
  // "@react-native_dbvg52..."), so any prefix regex silently stops matching on
  // the next version bump. The branch this suite was proven green on used an
  // external virtual store, where nothing was ignored either - an empty ignore
  // list reproduces that proven behavior; babel-jest's cache absorbs the cost
  // after the first run.
  transformIgnorePatterns: [],
};
