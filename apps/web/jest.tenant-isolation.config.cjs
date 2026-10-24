const base = require('./jest.config.cjs');

module.exports = {
  ...base,
  // Real translation providers ship ESM, including through pnpm's nested package paths.
  transformIgnorePatterns: [
    '/node_modules/(?!\\.pnpm/|next-intl/|use-intl/|intl-messageformat/|@formatjs/)',
    '/node_modules/\\.pnpm/(?!(?:next-intl|use-intl|intl-messageformat|@formatjs\\+)[^/]+/)',
  ],
};
