export const SESSION_EXPIRED_NOTICE_STORAGE_KEY = 'vv_session_expired_notice';

export function sessionRecoveryLogin(
  status: 'loading' | 'authenticated' | 'unauthenticated',
  error: string | undefined,
  currentUrl: string,
  origin: string,
  locale: string,
): string | null {
  if (status === 'loading' || (status === 'authenticated' && !error)) return null;
  const fallback = `/${locale === 'ar' ? 'ar' : 'en'}`;
  let callback = fallback;
  try {
    const url = new URL(currentUrl, origin);
    if ((currentUrl.startsWith('/') || currentUrl.startsWith(`${origin}/`)) && url.origin === origin && !url.username && !url.password && !url.pathname.startsWith('//')) {
      callback = `${url.pathname}${url.search}${url.hash}`;
    }
  } catch { /* Invalid destinations return to the localized root. */ }
  return `/login?callbackUrl=${encodeURIComponent(callback)}`;
}
