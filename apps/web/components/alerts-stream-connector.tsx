'use client';

import { useEffect } from 'react';
import { useAlertsStream } from '@/store/alertsStream';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { hasDirectAccess } from '@/lib/access-control';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';

export default function AlertsStreamConnector() {
  const scope = useAuthenticatedScope();
  const { access, loading } = useEffectiveAccess();
  const canUseRealtime = hasDirectAccess(access, { any: ['ws.tickets.execute'] });
  const connect = useAlertsStream((state) => state.connect);
  const disconnect = useAlertsStream((state) => state.disconnect);

  useEffect(() => {
    if (!scope || loading || !canUseRealtime) return;
    connect(scope);
    return () => {
      disconnect(scope);
    };
  }, [scope, loading, canUseRealtime, connect, disconnect]);

  return null;
}
