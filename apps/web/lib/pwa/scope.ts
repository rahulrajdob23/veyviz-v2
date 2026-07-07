export function buildPwaScope(tenant?: string | null, userId?: string | null) {
  const resolvedTenant = (tenant ?? 'global').trim().toLowerCase() || 'global';
  const resolvedUser = (userId ?? 'anonymous').trim().toLowerCase() || 'anonymous';
  return `${resolvedTenant}::${resolvedUser}`;
}
