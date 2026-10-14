import { NativeModules } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { createProtectedStorage } from '../../../src/redesign-v2/auth/protectedStorage';

jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  // Preserve lazy exports without loading every native module during mock setup.
  return Object.defineProperties({}, {
    ...Object.getOwnPropertyDescriptors(actual),
    Platform: { value: { ...actual.Platform, OS: 'android' }, enumerable: true },
    NativeModules: { value: Object.assign(Object.create(actual.NativeModules), {
      VeyvizSecureSession: { read: jest.fn(), write: jest.fn(), delete: jest.fn(), cancel: jest.fn(), canUseBiometrics: jest.fn(), hasSession: jest.fn() },
    }), enumerable: true },
  });
});
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));

const native = NativeModules.VeyvizSecureSession;
beforeEach(() => {
  jest.clearAllMocks();
  native.read.mockResolvedValue({ status: 'ok', value: 'protected-context', hardwareVerified: true });
  native.write.mockResolvedValue({ status: 'ok', hardwareVerified: true });
  native.delete.mockResolvedValue(undefined);
  native.cancel.mockResolvedValue(undefined);
  native.canUseBiometrics.mockResolvedValue(true);
  native.hasSession.mockResolvedValue(true);
});

describe('protected storage default native hardware boundary', () => {
  it('queries ciphertext metadata without opening a biometric read', async () => {
    expect(await createProtectedStorage().hasSession('session')).toBe(true);
    expect(native.hasSession).toHaveBeenCalledWith('session');
    expect(native.read).not.toHaveBeenCalled();
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
  });

  it('routes actual default-path reads and writes through the owned native crypto module', async () => {
    const storage = createProtectedStorage();
    expect(await storage.getItemAsync('read-key')).toBe('protected-context');
    await storage.setItemAsync('write-key', 'context');
    await storage.deleteItemAsync('delete-key');
    expect(native.read).toHaveBeenCalledWith(expect.any(String), 'read-key');
    expect(native.write).toHaveBeenCalledWith(expect.any(String), 'write-key', 'context');
    expect(native.delete).toHaveBeenCalledWith('delete-key');
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it('rejects an unverified native success without falling back to Expo storage', async () => {
    native.read.mockResolvedValue({ status: 'ok', value: 'unverified-context', hardwareVerified: false });
    native.write.mockResolvedValue({ status: 'ok', hardwareVerified: false });
    const storage = createProtectedStorage();
    await expect(storage.getItemAsync('session')).rejects.toBeDefined();
    await expect(storage.setItemAsync('session', 'context')).rejects.toBeDefined();
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
});
