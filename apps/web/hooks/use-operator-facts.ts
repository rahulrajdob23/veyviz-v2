'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  OperatorFactsResponseError,
  operatorFactsRequestPath,
  parseOperatorSiteFacts,
  type OperatorSiteFacts,
} from '@/lib/operator-facts';

export function useOperatorFacts(siteId: string | null) {
  const [facts, setFacts] = useState<OperatorSiteFacts | null>(null);
  const [loading, setLoading] = useState(Boolean(siteId));
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  const refetch = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setFacts(null);
    setError(null);
    if (!siteId) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const response = await fetch(operatorFactsRequestPath(siteId), {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) {
        const status = response.status;
        throw new OperatorFactsResponseError(
          status === 403
            ? 'You do not have access to verified people counts for this site.'
            : 'Verified people counts are unavailable right now.',
        );
      }
      const nextFacts = parseOperatorSiteFacts(await response.json());
      if (controller.signal.aborted) return;
      setFacts(nextFacts);
      setError(null);
    } catch (caught) {
      if (controller.signal.aborted) return;
      setFacts(null);
      setError(
        caught instanceof OperatorFactsResponseError
          ? caught.message
          : 'Verified people counts are unavailable right now.',
      );
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [siteId]);

  useEffect(() => {
    void refetch();
    return () => requestRef.current?.abort();
  }, [refetch]);

  return { facts: facts?.siteId === siteId ? facts : null, loading, error, refetch };
}
