module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  testMatch: ['<rootDir>/tests/render/**/*.render.test.tsx'],
  transformIgnorePatterns: [
    'node_modules/.pnpm/(?!(?:@expo(?:\\+|_)|expo(?:@|-|_)|@react-native(?:\\+|_)|react-native(?:@|-|_)))',
    'node_modules/(?!\\.pnpm|(?:@expo|expo(?:$|[-/])|@react-native|react-native(?:$|[-/])))',
  ],
};
