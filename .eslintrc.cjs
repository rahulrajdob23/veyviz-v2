module.exports = {
  root: true,
  ignorePatterns: [
    'node_modules',
    'dist',
    '.next',
    'coverage',
    'pnpm-lock.yaml',
    'prettier.config.mjs',
  ],
  env: {
    es2021: true,
  },
  settings: {
    next: {
      rootDir: [require('node:path').join(__dirname, 'apps/web')],
    },
  },
  overrides: [
    {
      files: ['apps/web/**/*.{ts,tsx}'],
      extends: ['next/core-web-vitals', 'plugin:@typescript-eslint/recommended', 'prettier'],
      parser: '@typescript-eslint/parser',
      parserOptions: {
        project: 'apps/web/tsconfig.json',
        tsconfigRootDir: __dirname,
      },
      rules: {},
    },
    {
      files: ['services/**/*.{ts,tsx}', 'libs/**/*.{ts,tsx}', 'apps/mobile/**/*.{ts,tsx}'],
      excludedFiles: ['**/*.d.ts'],
      extends: ['plugin:@typescript-eslint/recommended', 'prettier'],
      parser: '@typescript-eslint/parser',
      parserOptions: {
        tsconfigRootDir: __dirname,
        // Keep typed parsing in each workspace's own tsconfig without loading unrelated programs.
        project: true,
      },
      env: {
        node: true,
      },
      rules: {
        '@typescript-eslint/no-unused-vars': [
          'warn',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
        ],
        '@typescript-eslint/no-explicit-any': 'warn',
        '@typescript-eslint/no-unsafe-function-type': 'warn',
      },
    },
    {
      files: ['services/iam/src/**/*.spec.ts'],
      rules: {
        '@typescript-eslint/no-explicit-any': 'off',
      },
    },
    {
      // Plain-Node ES-module scripts under tools/. No override matched them, so any
      // commit that staged one failed the pre-commit hook with "'import' and 'export'
      // may appear only with 'sourceType: module'" regardless of the change being
      // committed — a long-recorded gap, first seen on tools/deploy/*.mjs.
      files: ['tools/**/*.{js,mjs}', 'services/**/test/**/*.mjs', 'libs/**/test/**/*.mjs'],
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: 'module',
      },
      env: {
        node: true,
      },
    },
    {
      // TypeScript fixtures under tools/ (e.g. compile-time assignability proofs). They are
      // typechecked by a node:test that spawns tsc against a temp tsconfig, NOT by any workspace
      // build, so they belong to no `project` list. Parsed with the TS parser for module syntax
      // but deliberately WITHOUT `project`: naming a project the file is not part of makes the
      // parser throw "file not found in any of the provided projects" — the same trap the .mjs
      // override above documents. No override matched .ts here before, so espree rejected
      // `import type` with "'import' may appear only with 'sourceType: module'".
      files: ['tools/**/*.ts'],
      extends: ['plugin:@typescript-eslint/recommended', 'prettier'],
      parser: '@typescript-eslint/parser',
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: 'module',
      },
      env: {
        node: true,
      },
    },
  ],
};
