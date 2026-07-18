export function assertLegacyVmAdapterMode(env = process.env) {
  const enabled = String(env.RUNTIME_CONFIG_LEGACY_VM_ADAPTER_ENABLED ?? '')
    .trim()
    .toLowerCase();
  const profile = String(env.VEYVIZ_RUNTIME_PROFILE ?? env.RUNTIME_PROFILE ?? '')
    .trim()
    .toLowerCase();
  const production =
    String(env.NODE_ENV ?? '')
      .trim()
      .toLowerCase() === 'production';

  if (production || enabled !== 'true' || !['local-vm', 'legacy-vm'].includes(profile)) {
    throw new Error(
      'runtime-config-refresher is a local VM compatibility adapter; production authority is runtime-config-controller',
    );
  }
  return { authority: 'runtime-config-controller', adapter: 'legacy-vm' };
}
