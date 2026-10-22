'use client';

import * as React from 'react';

import { createTabId, leaseErrorMessage, readJson } from '@/lib/live/lease-client';

type SdH264LeaseTarget = {
  agentId?: string | null;
  cameraId?: string | null;
  surfaceId?: string;
};

type NormalizedSdH264LeaseTarget = {
  agentId: string;
  cameraId: string;
  surfaceId: string;
};

type ActiveSdH264Lease = {
  leaseId: string;
  target: NormalizedSdH264LeaseTarget;
  owner?: object;
};

export type SdH264LeaseStopReason =
  | 'camera_changed'
  | 'route_changed'
  | 'page_unload'
  | 'tab_hidden_timeout'
  | 'playback_failed'
  | 'lease_owner_replaced';

const TTL_SEC_ENV = process.env.NEXT_PUBLIC_SD_H264_TTL_SEC;
const CONFIGURED_TTL_SEC = Number(TTL_SEC_ENV || 90);
const SD_H264_TTL_SEC = Math.max(
  30,
  Math.min(180, Number.isFinite(CONFIGURED_TTL_SEC) ? CONFIGURED_TTL_SEC : 90),
);
const RENEW_INTERVAL_MS = Math.max(
  10_000,
  Math.min(30_000, Math.floor((SD_H264_TTL_SEC * 1000) / 3)),
);

function normalizeTarget(target: SdH264LeaseTarget): NormalizedSdH264LeaseTarget | null {
  const agentId = target.agentId?.trim();
  const cameraId = target.cameraId?.trim();
  if (!agentId || !cameraId) {
    return null;
  }
  return {
    agentId,
    cameraId,
    surfaceId: target.surfaceId?.trim() || `sd-h264:${agentId}:${cameraId}`,
  };
}

function sameTarget(left: NormalizedSdH264LeaseTarget | null, right: NormalizedSdH264LeaseTarget) {
  return (
    left?.agentId === right.agentId &&
    left.cameraId === right.cameraId &&
    left.surfaceId === right.surfaceId
  );
}

function targetKey(target: NormalizedSdH264LeaseTarget) {
  return `${target.agentId}:${target.cameraId}:${target.surfaceId}`;
}

const SD_H264_FALLBACK_ERROR = 'Compatible stream is unavailable while the backend prepares video.';

const controlledError = (payload: Record<string, unknown>) =>
  leaseErrorMessage(payload, SD_H264_FALLBACK_ERROR);

async function createSdH264Lease(
  target: NormalizedSdH264LeaseTarget,
  reason: string,
  tabId: string,
): Promise<string> {
  const payload: Record<string, unknown> = {
    agentId: target.agentId,
    cameraId: target.cameraId,
    surfaceId: target.surfaceId,
    tabId,
    idempotencyKey: `${tabId}:${target.surfaceId}:sd_h264`,
    reason,
    ttlSec: SD_H264_TTL_SEC,
  };
  const response = await fetch('/web-api/live/sd-h264-leases', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(3000),
  });
  const body = await readJson(response);
  if (!response.ok || typeof body.leaseId !== 'string' || !body.leaseId.trim()) {
    throw new Error(controlledError(body));
  }
  return body.leaseId.trim();
}

async function renewSdH264Lease(leaseId: string) {
  const response = await fetch(`/web-api/live/sd-h264-leases/${encodeURIComponent(leaseId)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      reason: 'sd_h264_renew',
      ttlSec: SD_H264_TTL_SEC,
    }),
    signal: AbortSignal.timeout(3000),
  });
  const body = await readJson(response);
  if (!response.ok || body.state !== 'active' || body.leaseId !== leaseId) {
    throw new Error(controlledError(body));
  }
}

async function releaseSdH264Lease(leaseId: string, reason: SdH264LeaseStopReason) {
  const response = await fetch(`/web-api/live/sd-h264-leases/${encodeURIComponent(leaseId)}`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({ reason }),
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) {
    throw new Error(controlledError(await readJson(response)));
  }
}

/**
 * Wires the browser's page-teardown events to a lease release.
 *
 * React's unmount cleanup does not run when the tab is closed or hard-refreshed,
 * so without this the lease sat until its TTL expired and the cloud transcoder
 * kept running for a viewer who had already gone. Both events are wired for the
 * same reason `use-viewer-hd-lease.ts` wires both: `beforeunload` never fires
 * when a backgrounded tab is discarded, and `pagehide` is the one browsers
 * agree on, so neither alone catches every way a page ends.
 *
 * Exported so the wiring itself is testable — the web suite runs in a node
 * environment with no DOM.
 */
export function installSdH264LeaseUnloadRelease(target: Window, release: () => void) {
  const handlePageHide = (event: PageTransitionEvent) => {
    // A bfcache'd page can come straight back with its video intact.
    if (event.persisted) {
      return;
    }
    release();
  };
  const handleBeforeUnload = () => {
    release();
  };
  target.addEventListener('pagehide', handlePageHide);
  target.addEventListener('beforeunload', handleBeforeUnload);
  return () => {
    target.removeEventListener('pagehide', handlePageHide);
    target.removeEventListener('beforeunload', handleBeforeUnload);
  };
}

export function useSdH264Lease() {
  const activeLeasesRef = React.useRef<Map<string, ActiveSdH264Lease>>(new Map());
  const renewTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const commandQueueRef = React.useRef<Promise<unknown>>(Promise.resolve());
  const disposedRef = React.useRef(false);
  const tabIdRef = React.useRef<string | null>(null);

  const enqueue = React.useCallback(<T>(task: () => Promise<T>) => {
    const run = commandQueueRef.current.then(task, task);
    commandQueueRef.current = run.catch(() => undefined);
    return run;
  }, []);

  const clearRenewTimer = React.useCallback(() => {
    if (renewTimerRef.current) {
      clearInterval(renewTimerRef.current);
      renewTimerRef.current = null;
    }
  }, []);

  const ensureRenewTimer = React.useCallback(() => {
    if (disposedRef.current || renewTimerRef.current) {
      return;
    }
    renewTimerRef.current = setInterval(() => {
      const leases = Array.from(activeLeasesRef.current.values());
      if (!leases.length) {
        clearRenewTimer();
        return;
      }
      void enqueue(async () => {
        for (const lease of leases) {
          const active = activeLeasesRef.current.get(targetKey(lease.target));
          if (!active || active.leaseId !== lease.leaseId) {
            continue;
          }
          try {
            await renewSdH264Lease(lease.leaseId);
          } catch {
            activeLeasesRef.current.delete(targetKey(lease.target));
            await releaseSdH264Lease(lease.leaseId, 'lease_owner_replaced').catch(() => undefined);
          }
        }
        if (!activeLeasesRef.current.size) {
          clearRenewTimer();
        }
      });
    }, RENEW_INTERVAL_MS);
  }, [clearRenewTimer, enqueue]);

  const start = React.useCallback(
    async (target: SdH264LeaseTarget, reason = 'browser_compatibility', options?: { owner?: object; signal?: AbortSignal }) => {
      const normalized = normalizeTarget(target);
      if (!normalized) {
        return false;
      }
      return enqueue(async () => {
        if (disposedRef.current || options?.signal?.aborted) {
          return false;
        }
        const key = targetKey(normalized);
        const existing = activeLeasesRef.current.get(key);
        if (existing && sameTarget(existing.target, normalized)) {
          try {
            await renewSdH264Lease(existing.leaseId);
            if (options?.signal?.aborted) return false;
            activeLeasesRef.current.set(key, { ...existing, owner: options?.owner });
            ensureRenewTimer();
            return true;
          } catch {
            activeLeasesRef.current.delete(key);
            await releaseSdH264Lease(existing.leaseId, 'lease_owner_replaced').catch(
              () => undefined,
            );
          }
        }
        if (disposedRef.current || options?.signal?.aborted) return false;
        if (!tabIdRef.current) {
          tabIdRef.current = createTabId();
        }
        const leaseId = await createSdH264Lease(normalized, reason, tabIdRef.current);
        if (disposedRef.current || options?.signal?.aborted) {
          await releaseSdH264Lease(leaseId, 'route_changed').catch(() => undefined);
          return false;
        }
        activeLeasesRef.current.set(key, { leaseId, target: normalized, owner: options?.owner });
        ensureRenewTimer();
        return true;
      });
    },
    [enqueue, ensureRenewTimer],
  );

  const stop = React.useCallback(
    async (reason: SdH264LeaseStopReason, target?: SdH264LeaseTarget, owner?: object) => {
      return enqueue(async () => {
        const normalized = target ? normalizeTarget(target) : null;
        const leases = normalized
          ? (() => {
              const active = activeLeasesRef.current.get(targetKey(normalized));
              return active ? [active] : [];
            })()
          : Array.from(activeLeasesRef.current.values());
        for (const lease of leases) {
          const key = targetKey(lease.target);
          const active = activeLeasesRef.current.get(key);
          if (!active || active.leaseId !== lease.leaseId || (owner !== undefined && active.owner !== owner)) {
            continue;
          }
          activeLeasesRef.current.delete(key);
          await releaseSdH264Lease(lease.leaseId, reason).catch(() => undefined);
        }
        if (!activeLeasesRef.current.size) {
          clearRenewTimer();
        }
        return leases.length > 0;
      });
    },
    [clearRenewTimer, enqueue],
  );

  const releaseAllForPageUnload = React.useCallback(() => {
    const leases = Array.from(activeLeasesRef.current.values());
    // Clearing first makes the second teardown event a no-op, so no once-flag is
    // needed. Released outside the command queue and never awaited: an unload
    // handler that waits on anything either delays the page or is killed
    // mid-flight. releaseSdH264Lease already sends keepalive, which is what lets
    // the DELETE outlive the document.
    activeLeasesRef.current.clear();
    clearRenewTimer();
    for (const lease of leases) {
      void releaseSdH264Lease(lease.leaseId, 'page_unload').catch(() => undefined);
    }
  }, [clearRenewTimer]);

  React.useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    return installSdH264LeaseUnloadRelease(window, releaseAllForPageUnload);
  }, [releaseAllForPageUnload]);

  React.useEffect(() => {
    disposedRef.current = false;
    const activeLeases = activeLeasesRef.current;
    return () => {
      disposedRef.current = true;
      clearRenewTimer();
      void enqueue(async () => {
        const leases = Array.from(activeLeases.values());
        activeLeases.clear();
        for (const lease of leases) {
          await releaseSdH264Lease(lease.leaseId, 'route_changed').catch(() => undefined);
        }
      });
    };
  }, [clearRenewTimer, enqueue]);

  return React.useMemo(() => ({ start, stop }), [start, stop]);
}
