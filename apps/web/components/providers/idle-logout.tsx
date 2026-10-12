'use client';

import * as React from 'react';
import { useSession } from 'next-auth/react';
import { performLogout } from '@/lib/logout';
import { sessionRecoveryLogin } from '@/lib/auth/session-recovery';
import { getBrowserLocale } from '@/lib/i18n';

const DEFAULT_IDLE_MINUTES = 10;
const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'] as const;

export function IdleLogout() {
  const { data: session, status } = useSession();
  const timeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const loggedOutRef = React.useRef(false);
  const lastActivityRef = React.useRef(Date.now());

  const handleLogout = React.useCallback(() => {
    if (loggedOutRef.current) return;
    loggedOutRef.current = true;
    void performLogout({
      redirectTo: sessionRecoveryLogin(
        'unauthenticated',
        undefined,
        window.location.href,
        window.location.origin,
        getBrowserLocale(),
      ) ?? undefined,
      tenant: session?.tenant ?? undefined,
      idToken: session?.idToken ?? undefined,
      preserveTaxonomyDraft: true,
    });
  }, [session?.tenant, session?.idToken]);

  React.useEffect(() => {
    if (status !== 'authenticated') return undefined;
    const idleMinutes =
      Number(process.env.NEXT_PUBLIC_IDLE_TIMEOUT_MINUTES) || DEFAULT_IDLE_MINUTES;
    const idleMs = idleMinutes * 60 * 1000;
    loggedOutRef.current = false;

    const shouldLogoutForIdle = () => Date.now() - lastActivityRef.current >= idleMs;

    const schedule = () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      const remainingMs = Math.max(0, idleMs - (Date.now() - lastActivityRef.current));
      timeoutRef.current = setTimeout(() => {
        handleLogout();
      }, remainingMs);
    };

    const onActivity = () => {
      lastActivityRef.current = Date.now();
      schedule();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (shouldLogoutForIdle()) {
          handleLogout();
          return;
        }
        schedule();
      }
    };
    ACTIVITY_EVENTS.forEach((event) =>
      window.addEventListener(event, onActivity, { passive: true }),
    );
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onVisibilityChange);

    lastActivityRef.current = Date.now();
    schedule();

    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      ACTIVITY_EVENTS.forEach((event) => window.removeEventListener(event, onActivity));
      window.removeEventListener('focus', onVisibilityChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [handleLogout, status]);

  return null;
}
