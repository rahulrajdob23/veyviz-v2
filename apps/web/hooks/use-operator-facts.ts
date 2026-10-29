'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import {
  OperatorFactsResponseError,
  operatorFactsRequestPath,
  parseOperatorSiteFacts,
  type OperatorSiteFacts,
} from '@/lib/operator-facts';

export function useOperatorFacts(siteId: string | null) {
  const scope = useAuthenticatedScope();
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const factsScopeRef = useRef<string | null>(null);
  const [facts, setFacts] = useState<OperatorSiteFacts | null>(null);
  const [loading, setLoading] = useState(Boolean(siteId));
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  const refetch = useCallback(async () => {
    if (scopeRef.current !== scope) return;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setFacts((current) =>
      factsScopeRef.current === scope && current?.siteId === siteId ? current : null,
    );
    setError(null);
    if (!siteId || !scope) {
      setFacts(null);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const response = await authenticatedFetch(scope, operatorFactsRequestPath(siteId), {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted || scopeRef.current !== scope) return;
      if (!response.ok) {
        const status = response.status;
        if (status >= 400 && status < 500) setFacts(null);
        throw new OperatorFactsResponseError(
          status === 403
            ? 'You do not have access to verified people counts for this site.'
            : 'Verified people counts are unavailable right now.',
        );
      }
      const nextFacts = parseOperatorSiteFacts(await response.json());
      if (nextFacts.siteId !== siteId) throw new OperatorFactsResponseError();
      if (controller.signal.aborted || scopeRef.current !== scope) return;
      factsScopeRef.current = scope;
      setFacts(nextFacts);
      setError(null);
    } catch (caught) {
      if (controller.signal.aborted || scopeRef.current !== scope) return;
      setError(
        caught instanceof OperatorFactsResponseError
          ? caught.message
          : 'Verified people counts are unavailable right now.',
      );
    } finally {
      if (!controller.signal.aborted && scopeRef.current === scope) setLoading(false);
    }
  }, [scope, siteId]);

  useEffect(() => {
    void refetch();
    return () => requestRef.current?.abort();
  }, [refetch]);

  return {
    facts: scope && factsScopeRef.current === scope && facts?.siteId === siteId ? facts : null,
    loading,
    error,
    refetch,
  };
}
