module.exports = {
  preset: 'jest-expo',
  clearMocks: true,
  setupFiles: ['<rootDir>/../../tools/mobile-next/jest-build-environment.cjs'],
  collectCoverageFrom: ['src/**/*.{ts,tsx}', '!src/**/*.test.{ts,tsx}', '!src/**/*.d.ts'],
  testMatch: ['<rootDir>/src/**/*.unit.test.{ts,tsx}'],
  moduleNameMapper: {
    '^@veyviz/mobile-runtime$': '<rootDir>/../../libs/mobile-runtime/src/index.ts',
    '^@veyviz/contracts$': '<rootDir>/../../libs/contracts/src/index.ts',
  },
};
