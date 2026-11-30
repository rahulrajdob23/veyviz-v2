'use client';

import * as React from 'react';

const DEFAULT_VISIBLE_THRESHOLD = 0.25;
const DEFAULT_ACTIVATE_DELAY_MS = 1000;
const DEFAULT_RELEASE_GRACE_MS = 3000;
const DEFAULT_TAB_HIDDEN_RELEASE_GRACE_MS = 120000;

export function resolveStreamDemandNumber(value: string | undefined, fallback: number) {
  const normalized = value?.trim();
  if (!normalized) return fallback;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const VISIBLE_THRESHOLD = Math.min(
  1,
  Math.max(
    0,
    resolveStreamDemandNumber(
      process.env.NEXT_PUBLIC_STREAM_VISIBLE_THRESHOLD,
      DEFAULT_VISIBLE_THRESHOLD,
    ),
  ),
);
const ACTIVATE_DELAY_MS = Math.max(
  0,
  resolveStreamDemandNumber(
    process.env.NEXT_PUBLIC_STREAM_VISIBILITY_ACTIVATE_DELAY_MS,
    DEFAULT_ACTIVATE_DELAY_MS,
  ),
);
const RELEASE_GRACE_MS = Math.max(
  0,
  resolveStreamDemandNumber(
    process.env.NEXT_PUBLIC_STREAM_VISIBILITY_RELEASE_GRACE_MS,
    DEFAULT_RELEASE_GRACE_MS,
  ),
);
const TAB_HIDDEN_RELEASE_GRACE_MS = Math.max(
  RELEASE_GRACE_MS,
  resolveStreamDemandNumber(
    process.env.NEXT_PUBLIC_STREAM_TAB_HIDDEN_RELEASE_GRACE_MS,
    DEFAULT_TAB_HIDDEN_RELEASE_GRACE_MS,
  ),
);

type Options = {
  enabled?: boolean;
  forceActive?: boolean;
  canStartImmediately?: () => boolean;
};

export function useStreamViewportDemand<TElement extends Element>(
  targetRef: React.RefObject<TElement | null>,
  { enabled = true, forceActive = false, canStartImmediately }: Options = {},
) {
  const [active, setActive] = React.useState(forceActive && enabled);

  React.useEffect(() => {
    let activationTimer: ReturnType<typeof setTimeout> | null = null;
    let releaseTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;
    let currentlyVisible = false;
    let sawIntersection = false;

    const clearActivation = () => {
      if (activationTimer) {
        clearTimeout(activationTimer);
        activationTimer = null;
      }
    };
    const clearRelease = () => {
      if (releaseTimer) {
        clearTimeout(releaseTimer);
        releaseTimer = null;
      }
    };
    const scheduleRelease = (delayMs: number, options?: { keepActivation?: boolean }) => {
      if (!options?.keepActivation) {
        clearActivation();
      }
      if (delayMs === 0) {
        setActive(false);
      } else if (!releaseTimer) {
        releaseTimer = setTimeout(() => {
          releaseTimer = null;
          setActive(false);
        }, delayMs);
      }
    };

    const scheduleActivation = (immediate: boolean) => {
      clearRelease();
      if (immediate || ACTIVATE_DELAY_MS === 0) {
        clearActivation();
        setActive(true);
      } else if (!activationTimer) {
        activationTimer = setTimeout(() => {
          activationTimer = null;
          setActive(true);
        }, ACTIVATE_DELAY_MS);
      }
    };

    const applyDemand = (nextVisible: boolean, immediate = false) => {
      if (disposed) return;
      const tabHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const nextActive = enabled && (forceActive || nextVisible);

      if (nextActive) {
        scheduleActivation(immediate && !tabHidden);
        if (tabHidden && !forceActive) {
          scheduleRelease(TAB_HIDDEN_RELEASE_GRACE_MS, { keepActivation: true });
        }
        return;
      }

      scheduleRelease(RELEASE_GRACE_MS);
    };

    if (!enabled) {
      setActive(false);
      return () => undefined;
    }
    if (forceActive) {
      setActive(true);
      return () => undefined;
    }

    const node = targetRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setActive(true);
      return () => undefined;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        const initialViewport = !sawIntersection && canStartImmediately?.() === true;
        sawIntersection = true;
        currentlyVisible =
          entry.isIntersecting && entry.intersectionRatio >= VISIBLE_THRESHOLD;
        applyDemand(currentlyVisible, initialViewport);
      },
      { threshold: [0, VISIBLE_THRESHOLD, 1] },
    );
    observer.observe(node);

    const handleVisibilityChange = () => {
      applyDemand(currentlyVisible);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      disposed = true;
      observer.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearActivation();
      clearRelease();
    };
  }, [canStartImmediately, enabled, forceActive, targetRef]);

  return active;
}
