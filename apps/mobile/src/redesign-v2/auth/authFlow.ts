export type LaunchDestination = { route: 'Unlock' } | { route: 'Discovery' } | { route: 'Tabs' };

export function resolveLaunchDestination(input: {
  bootstrapStatus: 'signed-out' | 'authenticated' | 'error';
  biometricEnabled: boolean;
  biometricUsable: boolean;
  requiresUnlock: boolean;
  hasAccount: boolean;
}): LaunchDestination {
  if (input.bootstrapStatus === 'authenticated' && !input.hasAccount) {
    return { route: 'Discovery' };
  }
  if (input.biometricEnabled) {
    if (!input.biometricUsable || !input.hasAccount) return { route: 'Discovery' };
    if (input.requiresUnlock || input.bootstrapStatus !== 'authenticated') {
      return { route: 'Unlock' };
    }
    return { route: 'Tabs' };
  }

  return input.bootstrapStatus === 'authenticated' ? { route: 'Tabs' } : { route: 'Discovery' };
}
