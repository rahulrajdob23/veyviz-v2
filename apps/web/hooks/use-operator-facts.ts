'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { performLogout } from '@/lib/logout';
import { activateOperatorReadingScope, operatorReadingEpoch, readOperatorSnapshot, removeOperatorSnapshot, writeOperatorSnapshot } from '@/lib/operator-reading-cache';
import {
  OperatorFactsResponseError,
  operatorFactsRequestPath,
  parseOperatorSiteFacts,
  type OperatorSiteFacts,
} from '@/lib/operator-facts';

export function useOperatorFacts(siteId: string | null, accessPolicy: string | null = '', expectedTenantId?: string) {
  const scope = useAuthenticatedScope();
  const tenantId = typeof expectedTenantId === 'string' && expectedTenantId.length > 0 && expectedTenantId.trim() === expectedTenantId ? expectedTenantId : null;
  activateOperatorReadingScope(scope, accessPolicy);
  const cacheEpoch = operatorReadingEpoch();
  const cacheKey = JSON.stringify(['operator-facts', siteId, accessPolicy, tenantId]);
  const selection = JSON.stringify([scope, cacheKey, cacheEpoch]);
  const stored = readOperatorSnapshot<OperatorSiteFacts>(scope, accessPolicy, cacheKey);
  const retained = tenantId && stored?.tenantId === tenantId && stored.siteId === siteId ? stored : null;
  const scopeRef = useRef(selection);
  scopeRef.current = selection;
  const factsScopeRef = useRef<string | null>(retained ? selection : null);
  const [facts, setFacts] = useState<OperatorSiteFacts | null>(retained);
  const [loading, setLoading] = useState(Boolean(siteId));
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef<{ selection: string; controller: AbortController | null; pending: boolean; denied: boolean; promise: Promise<boolean> | null }>({
    selection, controller: null, pending: false, denied: false, promise: null,
  });
  const invalidateRetained = useCallback(() => removeOperatorSnapshot(cacheKey), [cacheKey]);

  const refetch = useCallback(async () => {
    const isCurrent = () => scopeRef.current === selection && operatorReadingEpoch() === cacheEpoch;
    if (!isCurrent()) return false;
    if (requestRef.current.selection !== selection) {
      requestRef.current.controller?.abort();
      requestRef.current = { selection, controller: null, pending: false, denied: false, promise: null };
    }
    const request = requestRef.current;
    if (request.denied) return false;
    if (request.promise) { request.pending = true; return request.promise; }
    if (!siteId || !scope || !tenantId || accessPolicy === null) {
      setFacts(null); setLoading(false); return false;
    }
    request.promise = (async () => {
      let succeeded = false;
      do {
        request.pending = false;
        succeeded = false;
        const controller = new AbortController(); request.controller = controller;
        const sameReadingScope = factsScopeRef.current === selection;
        setFacts((current) => sameReadingScope && current?.siteId === siteId ? current : retained);
        if (!sameReadingScope) { setLoading(true); setError(null); }
        if (retained) factsScopeRef.current = selection;
        try {
          const response = await authenticatedFetch(scope, operatorFactsRequestPath(siteId), {
            cache: 'no-store', signal: controller.signal,
          });
          if (controller.signal.aborted || !isCurrent()) return false;
          if (!response.ok) {
            if (response.status === 401) void performLogout({ preserveTaxonomyDraft: true });
            if (response.status >= 400 && response.status < 500) {
              setFacts(null); removeOperatorSnapshot(cacheKey); request.pending = false;
              request.denied = response.status === 401 || response.status === 403;
            }
            throw new OperatorFactsResponseError(response.status === 403
              ? 'You do not have access to verified people counts for this site.'
              : 'Verified people counts are unavailable right now.');
          }
          const nextFacts = parseOperatorSiteFacts(await response.json());
          if (controller.signal.aborted || !isCurrent()) return false;
          if (nextFacts.siteId !== siteId || nextFacts.tenantId !== tenantId) {
            setFacts(null); factsScopeRef.current = null; removeOperatorSnapshot(cacheKey);
            throw new OperatorFactsResponseError();
          }
          if (controller.signal.aborted || !isCurrent()) return false;
          factsScopeRef.current = selection;
          writeOperatorSnapshot(scope, accessPolicy, cacheKey, nextFacts, cacheEpoch);
          setFacts(nextFacts); setError(null); succeeded = true;
        } catch (caught) {
          if (controller.signal.aborted || !isCurrent()) return false;
          setError(caught instanceof OperatorFactsResponseError ? caught.message : 'Verified people counts are unavailable right now.');
        } finally {
          if (!controller.signal.aborted && isCurrent()) setLoading(false);
        }
      } while (request.pending && isCurrent());
      return succeeded && isCurrent();
    })().finally(() => { request.promise = null; });
    return request.promise;
  }, [scope, siteId, accessPolicy, selection, tenantId]);

  useEffect(() => {
    void refetch();
    const request = requestRef.current;
    return () => request.controller?.abort();
  }, [refetch]);

  return {
    authenticatedScope: scope,
    invalidateRetained,
    facts: scope && tenantId && factsScopeRef.current === selection && facts?.siteId === siteId && facts.tenantId === tenantId ? facts : null,
    loading,
    error,
    refetch,
  };
}
