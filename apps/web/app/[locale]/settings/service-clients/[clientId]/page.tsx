import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { ServiceClientOpsScreen } from '@/components/service-clients/service-client-ops';

export default async function SettingsServiceClientDetailPage({
  params,
}: {
  params: Promise<{ clientId: string }>;
}) {
  const { clientId } = await params;
  return (
    <MenuRouteGate menuId="settings">
      <ServiceClientOpsScreen clientId={clientId} />
    </MenuRouteGate>
  );
}
