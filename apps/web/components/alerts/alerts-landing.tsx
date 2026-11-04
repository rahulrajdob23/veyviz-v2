import type { ReactNode } from 'react';

export function AlertsLanding({ loading, error, canReadAlerts, canReadPolicies, alerts, policies, unavailable }: {
  loading: boolean; error: boolean; canReadAlerts: boolean; canReadPolicies: boolean;
  alerts: ReactNode; policies: ReactNode; unavailable: ReactNode;
}) {
  if (loading || error) return <>{unavailable}</>;
  if (canReadAlerts) return <>{alerts}</>;
  if (canReadPolicies) return <>{policies}</>;
  return <>{unavailable}</>;
}
