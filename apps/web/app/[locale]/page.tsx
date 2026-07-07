'use client';

import HubDashboardExperience from '@/components/dashboard/hub-dashboard';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';

export default function IndexPage() {
  return (
    <MenuRouteGate menuId="dashboard">
      <HubDashboardExperience />
    </MenuRouteGate>
  );
}
