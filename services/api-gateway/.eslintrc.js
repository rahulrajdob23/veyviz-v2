module.exports = {
  parser: '@typescript-eslint/parser',
  parserOptions: {
    project: 'tsconfig.json',
    tsconfigRootDir: __dirname,
    sourceType: 'module',
  },
  plugins: ['@typescript-eslint/eslint-plugin'],
  extends: [
    'plugin:@typescript-eslint/recommended',
    'plugin:prettier/recommended',
  ],
  root: true,
  env: {
    node: true,
    jest: true,
  },
  ignorePatterns: ['.eslintrc.js'],
  rules: {
    '@typescript-eslint/interface-name-prefix': 'off',
    '@typescript-eslint/explicit-function-return-type': 'off',
    '@typescript-eslint/explicit-module-boundary-types': 'off',
    '@typescript-eslint/no-explicit-any': 'off',
    // A leading underscore marks a parameter that is deliberately unused. The
    // root .eslintrc.cjs already exempts that convention for every other
    // service; this package is `root: true`, so it never inherited the
    // exemption and errored on the convention the rest of the tree follows.
    //
    // Not cosmetic, and renaming is not an alternative: Express identifies
    // error-handling middleware by ARITY 4 - `(err, req, res, next)` - so
    // deleting an unused `_next` silently demotes the handler to ordinary
    // middleware and errors stop being caught at all. Kept at `error`, not
    // downgraded to `warn`: this narrows which names are exempt, it does not
    // weaken the severity of the rule.
    '@typescript-eslint/no-unused-vars': [
      'error',
      { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
    ],
  },
};
