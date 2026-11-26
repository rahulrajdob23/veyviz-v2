import { hasAccess, hasDirectAccess, OPERATIONS_LEDGER_NAV_ACCESS, type EffectiveAccessSummary } from './access-control';
import type { ResolvedTenantMenuConfig } from './menu-config';

export const TICKETING_PATH = '/dashboard/ticketing';
export const TICKETING_ROUTING_ADMIN_ACCESS = { rolesAll: ['admin'], all: ['iam.bindings.read'] };

export const TICKETING_SCREENS = [
  { id: 'command-tower', en: 'Command Tower', ar: 'برج التحكم' },
  { id: 'routing-matrix', en: 'Routing Matrix', ar: 'مصفوفة التوجيه' },
  { id: 'staff-groups', en: 'Staff Groups', ar: 'مجموعات الموظفين' },
] as const;

export type TicketingScreen = (typeof TICKETING_SCREENS)[number]['id'];

export type EnabledTicketingNavigation = {
  tenant: string;
  screens: TicketingScreen[];
};

export function resolveLiveTicketingScreens(
  enabled: EnabledTicketingNavigation | undefined,
  access: EffectiveAccessSummary,
  topLevel: Pick<ResolvedTenantMenuConfig['topLevel'], 'operationsLedger' | 'dashboard' | 'iam'>,
) {
  if (!enabled || access.principalType !== 'user' || access.tenant?.realm !== enabled.tenant) return [];
  return TICKETING_SCREENS.filter(screen => {
    if (!enabled.screens.includes(screen.id)) return false;
    switch (screen.id) {
      case 'command-tower':
        return topLevel.operationsLedger && hasAccess(access, OPERATIONS_LEDGER_NAV_ACCESS);
      case 'routing-matrix':
        return topLevel.dashboard && hasAccess(access, { all: ['alerts.response_policies.read', 'alerts.response_policies.configure'] });
      case 'staff-groups':
        return topLevel.iam && hasDirectAccess(access, { all: ['iam.bindings.read'] });
    }
  });
}
