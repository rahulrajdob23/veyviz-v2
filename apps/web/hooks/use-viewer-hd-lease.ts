'use client';

import * as React from 'react';

type ViewerHdLeaseTarget = {
  agentId?: string | null;
  cameraId?: string | null;
};

export type ViewerHdStartReason = 'user_selected_hd' | 'fullscreen_open' | 'camera_changed';
export type ViewerHdStopReason =
  | 'user_selected_sd'
  | 'camera_changed'
  | 'fullscreen_closed'
  | 'route_changed'
  | 'page_unload'
  | 'tab_hidden_timeout'
  | 'playback_failed'
  | 'lease_owner_replaced';

type NormalizedViewerHdLeaseTarget = {
  agentId: string;
  cameraId: string;
};

type ActiveViewerHdLease = {
  leaseId: string;
  target: NormalizedViewerHdLeaseTarget;
};

export type ViewerHdLeaseLostEvent = NormalizedViewerHdLeaseTarget & {
  reason: 'renew_failed';
};

type ViewerHdLeaseOptions = {
  onLeaseLost?: (event: ViewerHdLeaseLostEvent) => void;
};

const HD_TTL_SEC_ENV = process.env.NEXT_PUBLIC_HD_TTL_SEC;
const CONFIGURED_HD_TTL_SEC = Number(HD_TTL_SEC_ENV || 45);
const HD_TTL_SEC = Math.max(
  30,
  Math.min(60, Number.isFinite(CONFIGURED_HD_TTL_SEC) ? CONFIGURED_HD_TTL_SEC : 45),
);
const HD_LEASE_RENEW_INTERVAL_MS = Math.max(
  10_000,
  Math.min(20_000, Math.floor((HD_TTL_SEC * 1000) / 3)),
);

function normalizeTarget(target: ViewerHdLeaseTarget): NormalizedViewerHdLeaseTarget | null {
  const agentId = target.agentId?.trim();
  const cameraId = target.cameraId?.trim();
  if (!agentId || !cameraId) {
    return null;
  }
  return { agentId, cameraId };
}

function sameTarget(
  left: NormalizedViewerHdLeaseTarget | null,
  right: NormalizedViewerHdLeaseTarget,
) {
  return left?.agentId === right.agentId && left.cameraId === right.cameraId;
}

function targetKey(target: NormalizedViewerHdLeaseTarget) {
  return `${target.agentId}:${target.cameraId}`;
}

function createTabId() {
  const fallback = `tab-${Math.random().toString(36).slice(2)}`;
  if (typeof window === 'undefined') {
    return fallback;
  }
  try {
    const existing = window.sessionStorage.getItem('veyviz-live-tab-id')?.trim();
    if (existing) {
      return existing;
    }
    const next =
      typeof window.crypto?.randomUUID === 'function'
        ? `tab-${window.crypto.randomUUID()}`
        : fallback;
    window.sessionStorage.setItem('veyviz-live-tab-id', next);
    return next;
  } catch {
    return fallback;
  }
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function controlledHdError(payload: Record<string, unknown>) {
  return typeof payload.error === 'string' && payload.error.trim()
    ? payload.error.trim()
    : 'HD is unavailable while the backend prepares the stream.';
}

async function createViewerHdLease(
  target: NormalizedViewerHdLeaseTarget,
  reason: string,
  tabId: string,
): Promise<string> {
  const surfaceId = `live-grid:${target.agentId}:${target.cameraId}`;
  const payload: Record<string, unknown> = {
    agentId: target.agentId,
    cameraId: target.cameraId,
    surfaceId,
    tabId,
    idempotencyKey: `${tabId}:${surfaceId}:hd`,
    purpose: reason === 'fullscreen_open' ? 'warm_fullscreen' : 'active_playback',
    targetWarmLevel: 'hevc',
    reason,
    ttlSec: HD_TTL_SEC,
  };
  const response = await fetch('/web-api/live/hd-leases', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const body = await readJson(response);
  if (!response.ok || typeof body.leaseId !== 'string' || !body.leaseId.trim()) {
    throw new Error(controlledHdError(body));
  }
  return body.leaseId.trim();
}

async function renewViewerHdLease(leaseId: string) {
  const payload: Record<string, unknown> = {
    reason: 'viewer_hd_renew',
    ttlSec: HD_TTL_SEC,
  };
  const response = await fetch(`/web-api/live/hd-leases/${encodeURIComponent(leaseId)}`, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const body = await readJson(response);
  if (!response.ok) {
    throw new Error(controlledHdError(body));
  }
  if (body.state !== 'active' || body.leaseId !== leaseId) {
    throw new Error(controlledHdError(body));
  }
}

async function releaseViewerHdLease(
  leaseId: string,
  reason: ViewerHdStopReason,
  options?: { keepalive?: boolean },
) {
  const payload = JSON.stringify({ reason });
  const url = `/web-api/live/hd-leases/${encodeURIComponent(leaseId)}`;
  if (
    options?.keepalive === true &&
    typeof navigator !== 'undefined' &&
    typeof navigator.sendBeacon === 'function'
  ) {
    const accepted = navigator.sendBeacon(
      url,
      new Blob([payload], { type: 'application/json' }),
    );
    if (accepted) {
      return;
    }
  }
  const response = await fetch(`/web-api/live/hd-leases/${encodeURIComponent(leaseId)}`, {
    method: options?.keepalive === true ? 'POST' : 'DELETE',
    headers: {
      'content-type': 'application/json',
    },
    keepalive: options?.keepalive === true,
    body: payload,
  });
  if (!response.ok) {
    throw new Error(controlledHdError(await readJson(response)));
  }
}

async function releaseViewerHdLeasesBatch(
  leases: ActiveViewerHdLease[],
  reason: ViewerHdStopReason,
  options?: { keepalive?: boolean },
) {
  if (leases.length === 0) {
    return;
  }
  const payload = JSON.stringify({
    reason,
    leaseIds: leases.map((lease) => lease.leaseId),
  });
  const url = '/web-api/live/hd-leases/release-batch';
  if (
    options?.keepalive === true &&
    typeof navigator !== 'undefined' &&
    typeof navigator.sendBeacon === 'function'
  ) {
    const accepted = navigator.sendBeacon(
      url,
      new Blob([payload], { type: 'application/json' }),
    );
    if (accepted) {
      return;
    }
  }
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    keepalive: options?.keepalive === true,
    body: payload,
  });
  if (!response.ok) {
    throw new Error(controlledHdError(await readJson(response)));
  }
}

export function useViewerHdLease(options?: ViewerHdLeaseOptions) {
  const activeLeasesRef = React.useRef<Map<string, ActiveViewerHdLease>>(new Map());
  const renewTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const commandQueueRef = React.useRef<Promise<unknown>>(Promise.resolve());
  const disposedRef = React.useRef(false);
  const pageUnloadReleasedRef = React.useRef(false);
  const tabIdRef = React.useRef<string | null>(null);
  const onLeaseLostRef = React.useRef(options?.onLeaseLost);

  React.useEffect(() => {
    onLeaseLostRef.current = options?.onLeaseLost;
  }, [options?.onLeaseLost]);

  const enqueue = React.useCallback(<T,>(task: () => Promise<T>) => {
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

  const ensureRenewTimer = React.useCallback(
    () => {
      if (disposedRef.current) {
        return;
      }
      if (renewTimerRef.current) {
        return;
      }
      clearRenewTimer();
      renewTimerRef.current = setInterval(() => {
        if (disposedRef.current) {
          clearRenewTimer();
          return;
        }
        const activeLeases = Array.from(activeLeasesRef.current.values());
        if (activeLeases.length === 0) {
          clearRenewTimer();
          return;
        }
        void enqueue(async () => {
          if (disposedRef.current) {
            return;
          }
          for (const lease of activeLeases) {
            const active = activeLeasesRef.current.get(targetKey(lease.target));
            if (
              !active ||
              active.leaseId !== lease.leaseId ||
              !sameTarget(active.target, lease.target)
            ) {
              continue;
            }
            try {
              await renewViewerHdLease(lease.leaseId);
            } catch {
              if (activeLeasesRef.current.get(targetKey(lease.target))?.leaseId === lease.leaseId) {
                activeLeasesRef.current.delete(targetKey(lease.target));
              }
              await releaseViewerHdLease(lease.leaseId, 'lease_owner_replaced').catch(
                () => undefined,
              );
              if (disposedRef.current) {
                continue;
              }
              if (!tabIdRef.current) {
                tabIdRef.current = createTabId();
              }
              try {
                const replacementLeaseId = await createViewerHdLease(
                  lease.target,
                  'viewer_hd_recover',
                  tabIdRef.current,
                );
                if (!disposedRef.current) {
                  activeLeasesRef.current.set(targetKey(lease.target), {
                    leaseId: replacementLeaseId,
                    target: lease.target,
                  });
                } else {
                  await releaseViewerHdLease(replacementLeaseId, 'route_changed').catch(
                    () => undefined,
                  );
                }
              } catch {
                onLeaseLostRef.current?.({ ...lease.target, reason: 'renew_failed' });
              }
            }
          }
          if (activeLeasesRef.current.size === 0) {
            clearRenewTimer();
          }
        });
      }, HD_LEASE_RENEW_INTERVAL_MS);
    },
    [clearRenewTimer, enqueue],
  );

  const start = React.useCallback(
    async (target: ViewerHdLeaseTarget, reason: ViewerHdStartReason = 'user_selected_hd') => {
      const normalized = normalizeTarget(target);
      if (!normalized) {
        return false;
      }

      return enqueue(async () => {
        if (disposedRef.current) {
          return false;
        }
        const key = targetKey(normalized);
        const existing = activeLeasesRef.current.get(key);
        if (existing && sameTarget(existing.target, normalized)) {
          try {
            await renewViewerHdLease(existing.leaseId);
            ensureRenewTimer();
            return true;
          } catch {
            if (activeLeasesRef.current.get(key)?.leaseId === existing.leaseId) {
              activeLeasesRef.current.delete(key);
            }
            await releaseViewerHdLease(existing.leaseId, 'lease_owner_replaced').catch(
              () => undefined,
            );
          }
        }

        if (disposedRef.current) {
          return false;
        }
        if (!tabIdRef.current) {
          tabIdRef.current = createTabId();
        }
        const leaseId = await createViewerHdLease(normalized, reason, tabIdRef.current);
        const activeLease = { leaseId, target: normalized };
        activeLeasesRef.current.set(key, activeLease);
        const currentLease = activeLeasesRef.current.get(key);
        if (
          disposedRef.current ||
          !currentLease ||
          currentLease.leaseId !== leaseId ||
          !sameTarget(currentLease.target, normalized)
        ) {
          await releaseViewerHdLease(leaseId, 'route_changed').catch(() => undefined);
          if (activeLeasesRef.current.get(key)?.leaseId === leaseId) {
            activeLeasesRef.current.delete(key);
          }
          return false;
        }
        ensureRenewTimer();
        return true;
      });
    },
    [enqueue, ensureRenewTimer],
  );

  const stop = React.useCallback(
    async (reason: ViewerHdStopReason, target?: ViewerHdLeaseTarget) => {
      return enqueue(async () => {
        const normalized = target ? normalizeTarget(target) : null;
        const leases = normalized
          ? (() => {
              const active = activeLeasesRef.current.get(targetKey(normalized));
              return active ? [active] : [];
            })()
          : Array.from(activeLeasesRef.current.values());
        if (leases.length === 0) {
          if (activeLeasesRef.current.size === 0) {
            clearRenewTimer();
          }
          return false;
        }

        for (const lease of leases) {
          const key = targetKey(lease.target);
          const active = activeLeasesRef.current.get(key);
          if (!active || active.leaseId !== lease.leaseId) {
            continue;
          }
          activeLeasesRef.current.delete(key);
          await releaseViewerHdLease(lease.leaseId, reason).catch(() => undefined);
        }
        if (activeLeasesRef.current.size === 0) {
          clearRenewTimer();
        }
        return true;
      });
    },
    [clearRenewTimer, enqueue],
  );

  const releaseAllForPageUnload = React.useCallback(() => {
    if (pageUnloadReleasedRef.current) {
      return;
    }
    pageUnloadReleasedRef.current = true;
    const activeLeases = Array.from(activeLeasesRef.current.values());
    activeLeasesRef.current.clear();
    clearRenewTimer();
    void releaseViewerHdLeasesBatch(activeLeases, 'page_unload', { keepalive: true }).catch(
      () => undefined,
    );
  }, [clearRenewTimer]);

  React.useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const handlePageHide = (event: PageTransitionEvent) => {
      if (event.persisted) {
        return;
      }
      releaseAllForPageUnload();
    };
    const handleBeforeUnload = () => {
      releaseAllForPageUnload();
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [releaseAllForPageUnload]);

  React.useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      clearRenewTimer();
      void enqueue(async () => {
        const activeLeases = Array.from(activeLeasesRef.current.values());
        activeLeasesRef.current.clear();
        for (const activeLease of activeLeases) {
          await releaseViewerHdLease(activeLease.leaseId, 'route_changed').catch(() => undefined);
        }
      });
    };
  }, [clearRenewTimer, enqueue]);

  return React.useMemo(() => ({ start, stop }), [start, stop]);
}
