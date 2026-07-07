type TenantResolutionInput = {
  queryTenant?: string | null | undefined;
  headerTenant?: string | null | undefined;
  cookieTenant?: string | null | undefined;
};

export function resolveStaticTenant(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const candidate =
    env.NEXT_PUBLIC_DEFAULT_TENANT ?? env.KEYCLOAK_DEFAULT_TENANT ?? env.KEYCLOAK_REALM;
  const normalized = candidate?.trim();
  return normalized ? normalized : null;
}

function resolveAllowedTenants(env: Record<string, string | undefined> = process.env): Set<string> {
  const raw = env.KEYCLOAK_ALLOWED_TENANTS ?? env.NEXT_PUBLIC_ALLOWED_TENANTS ?? '';
  return new Set(
    raw
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean),
  );
}

function normalizeTenant(value: string | null | undefined): string | null {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

export function resolveTenantFromRequestState(
  input: TenantResolutionInput,
  env: Record<string, string | undefined> = process.env,
): string {
  const staticTenant = resolveStaticTenant(env);
  const headerTenant = normalizeTenant(input.headerTenant);
  const queryTenant = normalizeTenant(input.queryTenant);
  const cookieTenant = normalizeTenant(input.cookieTenant);
  const requestTenant = queryTenant ?? cookieTenant ?? headerTenant;
  const allowedTenants = resolveAllowedTenants(env);

  if (requestTenant && allowedTenants.has(requestTenant)) {
    return requestTenant;
  }

  if (staticTenant) {
    return staticTenant;
  }

  if (requestTenant) {
    return requestTenant;
  }

  return 'master';
}
