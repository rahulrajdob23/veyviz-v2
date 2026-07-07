'use client';

/**
 * useIdleLogout — logs the user out after `idleMs` of inactivity.
 *
 * Idle is defined as no mouse movement, keypress, click, scroll, or touch.
 * Default: 10 minutes (600_000 ms).
 *
 * The hook reads NEXT_PUBLIC_IDLE_TIMEOUT_MINUTES from the env so it can be
 * overridden without a code rebuild (just set the env var + rebuild image).
 */

import { useEffect, useRef } from 'react';
import { signOut, useSession } from 'next-auth/react';
import { performLogout } from '@/lib/logout';

const ACTIVITY_EVENTS = [
    'mousemove',
    'mousedown',
    'keydown',
    'scroll',
    'touchstart',
    'click',
] as const;

const DEFAULT_IDLE_MINUTES = 10;

export function useIdleLogout() {
    const { data: session, status } = useSession();
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        if (status !== 'authenticated') return;

        const idleMinutes =
            Number(process.env.NEXT_PUBLIC_IDLE_TIMEOUT_MINUTES) || DEFAULT_IDLE_MINUTES;
        const idleMs = idleMinutes * 60 * 1000;

        const handleLogout = async () => {
            try {
                await performLogout({
                    tenant: session?.tenant ?? undefined,
                    idToken: session?.idToken ?? undefined,
                });
            } catch {
                await signOut({ redirect: true, callbackUrl: '/login' });
            }
        };

        const resetTimer = () => {
            if (timerRef.current) clearTimeout(timerRef.current);
            timerRef.current = setTimeout(() => {
                void handleLogout();
            }, idleMs);
        };

        // Start the timer
        resetTimer();

        // Attach all activity listeners
        ACTIVITY_EVENTS.forEach((evt) => window.addEventListener(evt, resetTimer, { passive: true }));

        return () => {
            if (timerRef.current) clearTimeout(timerRef.current);
            ACTIVITY_EVENTS.forEach((evt) => window.removeEventListener(evt, resetTimer));
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [status]);
}
