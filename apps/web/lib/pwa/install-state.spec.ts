import { resolvePwaInstallAvailability } from './install-state';

describe('PWA install event state', () => {
  it.each([
    [{ isInstalled: true, hasDeferredPrompt: true, browserInstallSupported: true }, 'installed'],
    [{ isInstalled: false, hasDeferredPrompt: true, browserInstallSupported: true }, 'prompt'],
    [
      { isInstalled: false, hasDeferredPrompt: false, browserInstallSupported: true },
      'browser-menu',
    ],
    [
      { isInstalled: false, hasDeferredPrompt: false, browserInstallSupported: false },
      'unavailable',
    ],
  ])('resolves %j to %s', (input, expected) => {
    expect(resolvePwaInstallAvailability(input)).toBe(expected);
  });
});
