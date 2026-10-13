import * as SecureStore from 'expo-secure-store';

import {
  createProtectedStorage,
  PROTECTED_OPTIONS,
} from '../../../src/redesign-v2/auth/protectedStorage';

jest.mock('expo-secure-store', () => ({
  __esModule: true,
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
  deleteItemAsync: jest.fn(() => Promise.resolve()),
  canUseBiometricAuthentication: jest.fn(() => true),
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 7,
}));

const mockGetItemAsync = jest.mocked(SecureStore.getItemAsync);
const mockSetItemAsync = jest.mocked(SecureStore.setItemAsync);
const mockDeleteItemAsync = jest.mocked(SecureStore.deleteItemAsync);

async function exerciseDefaultStoragePath() {
  const storage = createProtectedStorage();
  await storage.getItemAsync('read-key');
  await storage.setItemAsync('write-key', 'value');
  await storage.deleteItemAsync('delete-key');
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('protected storage default Expo module boundary', () => {
  it('forwards the authenticated keychain options through every default-path call', async () => {
    await exerciseDefaultStoragePath();

    // Catches removing protected options from the production get call.
    expect(mockGetItemAsync).toHaveBeenCalledWith(
      'read-key',
      expect.objectContaining({
        requireAuthentication: true,
        keychainService: PROTECTED_OPTIONS.keychainService,
      }),
    );
    // Catches removing protected options from the production set call.
    expect(mockSetItemAsync).toHaveBeenCalledWith(
      'write-key',
      'value',
      expect.objectContaining({
        requireAuthentication: true,
        keychainService: PROTECTED_OPTIONS.keychainService,
      }),
    );
    // Catches removing protected options from the production delete call.
    expect(mockDeleteItemAsync).toHaveBeenCalledWith(
      'delete-key',
      expect.objectContaining({
        requireAuthentication: true,
        keychainService: PROTECTED_OPTIONS.keychainService,
      }),
    );
  });

  it('has no default-path module call with a missing or disabled gate', async () => {
    await exerciseDefaultStoragePath();

    const boundaryOptions = [
      mockGetItemAsync.mock.calls[0]?.[1],
      mockSetItemAsync.mock.calls[0]?.[2],
      mockDeleteItemAsync.mock.calls[0]?.[1],
    ];
    // Mutation guard: catches deleting the flag or changing it to false on any call.
    expect(
      boundaryOptions.filter((options) => options?.requireAuthentication !== true),
    ).toHaveLength(0);
  });
});
