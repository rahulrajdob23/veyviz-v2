'use client';

import * as React from 'react';
import {
  useEffectiveAccessContext,
  type EffectiveAccessState,
} from '@/components/providers/effective-access-provider';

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
