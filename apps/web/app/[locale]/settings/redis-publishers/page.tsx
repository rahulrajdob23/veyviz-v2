import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { RedisPublisherOpsScreen } from '@/components/redis-publishers/redis-publisher-ops';

export default function SettingsRedisPublishersPage() {
  return (
    <MenuRouteGate menuId="settings">
      <RedisPublisherOpsScreen />
    </MenuRouteGate>
  );
}
