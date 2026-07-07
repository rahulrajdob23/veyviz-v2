const SAFE_FALLBACK_PATH = '/';

function resolveBaseOrigin(baseUrl?: string): string | undefined {
  if (!baseUrl) {
    return undefined;
  }

  try {
    return new URL(baseUrl).origin;
  } catch {
    return undefined;
  }
}

export function normalizeInternalRedirectPath(
  candidate: string | null | undefined,
  fallbackPath = SAFE_FALLBACK_PATH,
): string {
  if (!candidate || typeof candidate !== 'string') {
    return fallbackPath;
  }

  const trimmed = candidate.trim();
  if (!trimmed) {
    return fallbackPath;
  }

  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) {
      return fallbackPath;
    }
    return trimmed;
  }

  return fallbackPath;
}

export function normalizeRedirectForBaseUrl(
  candidate: string | null | undefined,
  baseUrl: string,
  fallbackPath = SAFE_FALLBACK_PATH,
): string {
  const safePath = normalizeInternalRedirectPath(candidate, fallbackPath);
  const expectedOrigin = resolveBaseOrigin(baseUrl);

  if (!expectedOrigin) {
    return safePath;
  }

  try {
    const resolved = new URL(candidate ?? safePath, baseUrl);
    if (resolved.origin !== expectedOrigin) {
      return safePath;
    }
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return safePath;
  }
}
