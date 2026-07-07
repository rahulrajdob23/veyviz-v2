export function resolveWebSocketUrl(
  raw: string | undefined,
  fallback: string,
): string {
  const candidate = (raw ?? fallback).trim();
  if (!candidate) {
    return fallback;
  }

  if (typeof window === 'undefined') {
    return candidate;
  }

  try {
    const parsed = new URL(candidate, `${window.location.protocol}//${window.location.host}`);
    if (parsed.protocol === 'http:') {
      parsed.protocol = 'ws:';
    }
    if (parsed.protocol === 'https:') {
      parsed.protocol = 'wss:';
    }
    if (parsed.protocol === 'ws:' && window.location.protocol === 'https:') {
      parsed.protocol = 'wss:';
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    const secureCandidate =
      candidate.startsWith('ws://') && window.location.protocol === 'https:'
        ? `wss://${candidate.slice('ws://'.length)}`
        : candidate;
    return secureCandidate.replace(/\/$/, '');
  }
}
