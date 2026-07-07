'use client';

import * as React from 'react';
import type { EffectiveAccessSummary } from '@/lib/access-control';
import { useEffectiveAccessContext } from '@/components/providers/effective-access-provider';

export function useEffectiveAccess(): EffectiveAccessState {
  const { access, loading, error } = useEffectiveAccessContext();
  return React.useMemo(
    () => ({
      access,
      loading,
      error,
    }),
    [access, error, loading],
  );
}

type EffectiveAccessState = {
  access: EffectiveAccessSummary | null;
  loading: boolean;
  error: string | null;
};
