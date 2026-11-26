import type { EffectiveAccessSummary } from './access-control';
import { resolveLiveTicketingScreens, type EnabledTicketingNavigation } from './ticketing-navigation';

const actor: EffectiveAccessSummary = {
  tenant: { realm: 'tenant-a', displayName: 'Tenant A' },
  principalType: 'user',
  principalIds: ['staff-a'],
  roles: ['admin'],
  permissions: ['iam.bindings.read', 'alerts.response_policies.read', 'alerts.response_policies.configure'],
  scopedPermissions: ['operations.ledger.read'],
};
const menu = { operationsLedger: true, dashboard: true, iam: true };
const routes: EnabledTicketingNavigation = { tenant: 'tenant-a', screens: ['command-tower', 'routing-matrix', 'staff-groups'] };
const listed = (enabled: EnabledTicketingNavigation | undefined, access = actor, features = menu) =>
  resolveLiveTicketingScreens(enabled, access, features).map(screen => screen.id);

it('shows clean Ticketing links only when each screen is enabled for the signed-in tenant', () => {
  expect(listed(routes)).toEqual(['command-tower', 'routing-matrix', 'staff-groups']);
  expect(listed({ ...routes, screens: ['staff-groups'] })).toEqual(['staff-groups']);
  expect(listed({ ...routes, tenant: 'tenant-b' })).toEqual([]);
  expect(listed(undefined)).toEqual([]);
});

it('uses the active product menus and exact screen access for clean Ticketing links', () => {
  expect(listed(routes, actor, { ...menu, dashboard: false })).toEqual(['command-tower', 'staff-groups']);
  expect(listed(routes, { ...actor, permissions: [], scopedPermissions: ['operations.ledger.read', 'iam.bindings.read'] })).toEqual(['command-tower']);
  expect(listed(routes, { ...actor, principalType: 'client' })).toEqual([]);
});
