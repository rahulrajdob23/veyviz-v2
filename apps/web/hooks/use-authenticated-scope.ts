'use client';

import { useSession } from 'next-auth/react';
import { authenticatedScope } from '@/lib/authenticated-scope';

export function useAuthenticatedScope() {
  const { data: session, status } = useSession();
  return authenticatedScope(session, status);
}
