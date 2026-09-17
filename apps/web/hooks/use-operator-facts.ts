'use client';

import { useCallback, useEffect, useState } from 'react';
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

  const refetch = useCallback(async () => {
    if (!siteId) {
      setFacts(null);
      setError(null);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const response = await fetch(operatorFactsRequestPath(siteId), {
        cache: 'no-store',
      });
      if (!response.ok) {
        const status = response.status;
        throw new OperatorFactsResponseError(
          status === 403
            ? 'You do not have access to verified people counts for this site.'
            : 'Verified people counts are unavailable right now.',
        );
      }
      setFacts(parseOperatorSiteFacts(await response.json()));
      setError(null);
    } catch (caught) {
      setFacts(null);
      setError(
        caught instanceof OperatorFactsResponseError
          ? caught.message
          : 'Verified people counts are unavailable right now.',
      );
    } finally {
      setLoading(false);
    }
  }, [siteId]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  return { facts, loading, error, refetch };
}
