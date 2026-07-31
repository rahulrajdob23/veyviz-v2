module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  testMatch: ['<rootDir>/tests/render/**/*.render.test.tsx'],
  // @react-navigation ships ESM. Without it here, every suite that mounts a
  // navigator dies on "Unexpected token 'export'" (revision R8 Step 5).
  transformIgnorePatterns: [
    'node_modules/.pnpm/(?!(?:@expo\\+|expo(?:@|-)|@react-native\\+|@react-navigation\\+|react-native(?:@|-)))',
    'node_modules/(?!\\.pnpm|(?:@expo|expo(?:$|[-/])|@react-native|@react-navigation|react-native(?:$|[-/])))',
  ],
};
