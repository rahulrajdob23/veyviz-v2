import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { OperationsLedgerEntry } from '@/components/operations-ledger/operations-ledger-entry';

export default async function OperationsLedgerPage({ searchParams }: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = searchParams ? await searchParams : undefined;
  const hasIncident = Boolean(query && Object.prototype.hasOwnProperty.call(query, 'incidentId'));
  return (
    <MenuRouteGate menuId="operationsLedger">
      <OperationsLedgerEntry hasIncident={hasIncident} incidentId={query?.incidentId} eventId={query?.eventId} />
    </MenuRouteGate>
  );
}
