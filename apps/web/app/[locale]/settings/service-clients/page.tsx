import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { ServiceClientOpsScreen } from '@/components/service-clients/service-client-ops';

export default function SettingsServiceClientsPage() {
  return (
    <MenuRouteGate menuId="settings">
      <ServiceClientOpsScreen />
    </MenuRouteGate>
  );
}
