import type { OperatorSiteFacts } from '@/lib/operator-facts';
import { useCallback, useEffect, useRef, useState } from 'react';

/** Re-read the current owner when the scoped history stream signals a change or resync. */
export function useCurrentEstimateRevalidation({ enabled, siteId, authorityKey, history, refetch, invalidateRetained }: {
  enabled: boolean;
  siteId: string | null;
  authorityKey: string;
  history: { siteId: string | null; selectionKey: string | null; changeGeneration?: number; authorizationGeneration?: number };
  refetch: () => Promise<boolean>;
  invalidateRetained: () => void;
}): { verified: boolean; refresh: () => Promise<boolean> } {
  const streamMatches = enabled && !!siteId && history.siteId === siteId;
  const authLatch = useRef<{ key: string; token: string | null }>({ key: authorityKey, token: null });
  if (authLatch.current.key !== authorityKey) authLatch.current = { key: authorityKey, token: null };
  if (streamMatches && (history.authorizationGeneration ?? 0) > 0)
    authLatch.current.token = JSON.stringify([authorityKey, history.selectionKey, history.authorizationGeneration]);
  const authToken = authLatch.current.token;
  const [verifiedToken, setVerifiedToken] = useState<string | null>(null);
  const invalidatedToken = useRef<string | null>(null);
  const currentKey = useRef(authorityKey);
  currentKey.current = authorityKey;
  const refresh = useCallback(async () => {
    if (!enabled || !siteId) return false;
    const key = authorityKey;
    const token = authToken;
    try {
      const success = await refetch();
      if (success && currentKey.current === key && token) setVerifiedToken(token);
      return success && currentKey.current === key;
    } catch { return false; }
  }, [enabled, siteId, authorityKey, authToken, refetch]);
  const seen = useRef<{ selectionKey: string | null; generation: number }>({ selectionKey: null, generation: 0 });
  useEffect(() => {
    if (seen.current.selectionKey !== history.selectionKey)
      seen.current = { selectionKey: history.selectionKey, generation: 0 };
    const generation = history.changeGeneration ?? 0;
    if (!streamMatches || generation <= seen.current.generation || document.visibilityState !== 'visible') return;
    seen.current.generation = generation;
    void refresh();
  }, [streamMatches, history.selectionKey, history.changeGeneration, refresh]);
  useEffect(() => {
    if (authToken && invalidatedToken.current !== authToken) {
      invalidatedToken.current = authToken;
      invalidateRetained();
    }
    if (authToken && authToken !== verifiedToken && document.visibilityState === 'visible') void refresh();
  }, [authToken, verifiedToken, refresh, invalidateRetained]);
  useEffect(() => {
    const resume = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', resume);
    return () => document.removeEventListener('visibilitychange', resume);
  }, [refresh]);
  return { verified: !authToken || authToken === verifiedToken, refresh };
}

/** The current total is a single whole-site owner fact, never a sum of areas or history. */
export function selectCurrentSiteEstimate({ facts, siteId, tenantId, authenticatedScope, permitted, loading, error, now }: {
  facts: OperatorSiteFacts | null;
  siteId: string | null;
  tenantId: string | undefined;
  authenticatedScope: string | null;
  permitted: boolean;
  loading: boolean;
  error: string | null;
  now: number;
}): { value: number; observedAt: string } | null {
  if (!permitted || !authenticatedScope || !tenantId || !siteId || loading || error ||
      !facts || facts.tenantId !== tenantId || facts.siteId !== siteId) return null;
  const matches = facts.boundaries.map(({ mallOccupancyEstimate }) => mallOccupancyEstimate).filter((fact) =>
    fact.tenantId === tenantId && ['site', 'mall'].includes(fact.scope.kind) && fact.scope.id === siteId,
  );
  if (matches.length !== 1) return null;
  const fact = matches[0];
  const observed = Date.parse(fact.observedAt ?? '');
  if (fact.status !== 'available' || fact.quality.state !== 'good' || fact.value === null ||
      !Number.isFinite(fact.value) || !Number.isFinite(observed) || observed > now || now - observed >= 5 * 60 * 1000)
    return null;
  return { value: fact.value, observedAt: fact.observedAt! };
}
