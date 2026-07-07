import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { OperationsLedgerWorkspace } from '@/components/operations-ledger/operations-ledger-workspace';

export default function OperationsLedgerPage() {
  return (
    <MenuRouteGate menuId="operationsLedger">
      <OperationsLedgerWorkspace />
    </MenuRouteGate>
  );
}
