type SessionRouteState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'error'; failure: 'offline' | 'expired' | 'restore-failed' | 'denied' }
  | { status: 'authenticated'; session: { tenantId?: string | null } };

type ScopeRouteState = {
  status: 'loading' | 'ready' | 'empty' | 'error';
  siteId: string | null;
};

export type BootstrapRouteDecision =
  | { kind: 'loading' }
  | {
      kind: 'redirect';
      href: '/login' | '/offline' | '/session-expired' | '/tenant' | '/site' | '/(tabs)/dashboard';
    };

export function resolveBootstrapRoute(
  session: SessionRouteState,
  scope: ScopeRouteState,
): BootstrapRouteDecision {
  if (
    session.status === 'loading' ||
    (session.status === 'authenticated' && scope.status === 'loading')
  ) {
    return { kind: 'loading' };
  }
  if (session.status === 'signed-out') return { kind: 'redirect', href: '/login' };
  if (session.status === 'error') {
    return {
      kind: 'redirect',
      href: session.failure === 'offline' ? '/offline' : '/session-expired',
    };
  }
  if (!session.session.tenantId?.trim()) return { kind: 'redirect', href: '/tenant' };
  if (scope.status === 'error') return { kind: 'redirect', href: '/offline' };
  if (!scope.siteId) return { kind: 'redirect', href: '/site' };
  return { kind: 'redirect', href: '/(tabs)/dashboard' };
}
