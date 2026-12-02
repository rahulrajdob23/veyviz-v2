export const SESSION_EXPIRED_NOTICE_STORAGE_KEY = 'vv_session_expired_notice';

export function sessionReturnPath(candidate: string | null | undefined, origin: string): string | null {
  if (!candidate || (!candidate.startsWith('/') && !candidate.startsWith(origin + '/'))) {
    return null;
  }

  try {
    const url = new URL(candidate, origin);
    const path = decodeURIComponent(url.pathname).replace(/^\/(?:ar|en)(?=\/|$)/i, '');
    if (
      url.origin !== origin || url.username || url.password ||
      path.startsWith('//') || path.includes('\\') ||
      /^\/(?:login|api\/auth)(?:\/|$)/i.test(path)
    ) {
      return null;
    }
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}

export function sessionRecoveryLogin(
  status: 'loading' | 'authenticated' | 'unauthenticated',
  error: string | undefined,
  currentUrl: string,
  origin: string,
  locale: string,
): string | null {
  if (status === 'loading' || (status === 'authenticated' && !error)) return null;
  const fallback = `/${locale === 'ar' ? 'ar' : 'en'}`;
  const callback = sessionReturnPath(currentUrl, origin) ?? fallback;
  return `/login?callbackUrl=${encodeURIComponent(callback)}`;
}
