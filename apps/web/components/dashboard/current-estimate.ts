import type { OperatorSiteFacts } from '@/lib/operator-facts';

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
