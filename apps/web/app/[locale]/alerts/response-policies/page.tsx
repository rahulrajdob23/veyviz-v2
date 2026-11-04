'use client';

import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { ResponsePolicyCameraPage } from '@/components/alerts/response-policy/response-policy-camera-page';

export default function ResponsePoliciesPage() {
  return <MenuRouteGate menuId="alerts"><ResponsePolicyCameraPage /></MenuRouteGate>;
}
