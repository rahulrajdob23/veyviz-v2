export type MobileBuildInformation = Readonly<{
  version: string;
  build: string;
}>;

export function buildInformation(version: unknown, build: unknown): MobileBuildInformation {
  return {
    version: bounded(version) ?? 'Unavailable',
    build: bounded(build) ?? 'Unavailable',
  };
}

/** Existing notification preferences never imply that a push provider is configured. */
export function pushPreferencesSupported(capability: unknown) {
  if (!record(capability)) return false;
  return capability.providerBacked === true && capability.preferencesSupported === true;
}

export function approvedExternalUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 500) return undefined;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password && url.hostname
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

function bounded(value: unknown) {
  return typeof value === 'string' && value.trim() && value.length <= 80 ? value.trim() : undefined;
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
