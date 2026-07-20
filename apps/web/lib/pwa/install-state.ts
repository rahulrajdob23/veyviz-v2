export type PwaInstallAvailability = 'prompt' | 'browser-menu' | 'unavailable' | 'installed';

export function resolvePwaInstallAvailability(input: {
  isInstalled: boolean;
  hasDeferredPrompt: boolean;
  browserInstallSupported: boolean;
}): PwaInstallAvailability {
  if (input.isInstalled) return 'installed';
  if (input.hasDeferredPrompt) return 'prompt';
  if (input.browserInstallSupported) return 'browser-menu';
  return 'unavailable';
}
