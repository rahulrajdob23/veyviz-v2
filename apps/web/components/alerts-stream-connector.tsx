'use client';

import { useEffect } from 'react';
import { useAlertsStream } from '@/store/alertsStream';

export default function AlertsStreamConnector() {
  const connect = useAlertsStream((state) => state.connect);
  const disconnect = useAlertsStream((state) => state.disconnect);

  useEffect(() => {
    connect();
    return () => {
      disconnect();
    };
  }, [connect, disconnect]);

  return null;
}
