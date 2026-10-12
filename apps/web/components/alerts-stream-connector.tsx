'use client';

import { useEffect } from 'react';
import { useAlertsStream } from '@/store/alertsStream';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { hasDirectAccess } from '@/lib/access-control';

export default function AlertsStreamConnector() {
  const { access, loading } = useEffectiveAccess();
  const canUseRealtime = hasDirectAccess(access, { any: ['ws.tickets.execute'] });
  const connect = useAlertsStream((state) => state.connect);
  const disconnect = useAlertsStream((state) => state.disconnect);

  useEffect(() => {
    if (loading || !canUseRealtime) return;
    connect();
    return () => {
      disconnect();
    };
  }, [loading, canUseRealtime, connect, disconnect]);

  return null;
}
