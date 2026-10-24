import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { OperationsLedgerWorkspace } from '@/components/operations-ledger/operations-ledger-workspace';
import { AlertsTriageAudit } from '@/components/operations-ledger/alerts-triage-audit';

export default async function OperationsLedgerPage({ searchParams }: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const query = searchParams ? await searchParams : undefined;
  const hasIncident = Boolean(query && Object.prototype.hasOwnProperty.call(query, 'incidentId'));
  return (
    <MenuRouteGate menuId="operationsLedger">
      {hasIncident ? <AlertsTriageAudit incidentId={query?.incidentId} /> : <OperationsLedgerWorkspace />}
    </MenuRouteGate>
  );
}
