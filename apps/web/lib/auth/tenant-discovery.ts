export type TenantDiscoveryTenant = {
  realm: string;
  displayName: string;
  emails?: string[];
  emailDomains?: string[];
};

export type TenantDiscoveryConfig = {
  tenants: TenantDiscoveryTenant[];
};

export type TenantDiscoveryMatch = {
  realm: string;
  displayName: string;
};

export type TenantDiscoveryResult =
  | { status: 'single'; tenant: TenantDiscoveryMatch }
  | { status: 'multiple'; tenants: TenantDiscoveryMatch[] }
  | { status: 'none' };

const SAFE_REALM_PATTERN = /^[A-Za-z0-9._-]+$/u;

export function normalizeDiscoveryEmail(email: unknown): string | null {
  if (typeof email !== 'string') {
    return null;
  }
  const normalized = email.trim().toLowerCase();
  if (!normalized || /\s/u.test(normalized)) {
    return null;
  }
  const atIndex = normalized.indexOf('@');
  if (atIndex <= 0 || atIndex !== normalized.lastIndexOf('@')) {
    return null;
  }
  const domain = normalized.slice(atIndex + 1);
  if (!domain || domain.startsWith('.') || domain.endsWith('.') || !domain.includes('.')) {
    return null;
  }
  return normalized;
}

export function parseTenantDiscoveryConfig(raw: string | null | undefined): TenantDiscoveryConfig {
  if (!raw?.trim()) {
    return { tenants: [] };
  }

  try {
    const parsed = JSON.parse(raw) as Partial<TenantDiscoveryConfig>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.tenants)) {
      return { tenants: [] };
    }
    return {
      tenants: parsed.tenants
        .filter((tenant): tenant is TenantDiscoveryTenant => {
          if (!tenant || typeof tenant !== 'object') return false;
          return typeof tenant.realm === 'string' && typeof tenant.displayName === 'string';
        })
        .map((tenant) => ({
          realm: tenant.realm.trim(),
          displayName: tenant.displayName.trim() || tenant.realm.trim(),
          emails: normalizeList(tenant.emails),
          emailDomains: normalizeList(tenant.emailDomains),
        })),
    };
  } catch {
    return { tenants: [] };
  }
}

export function discoverTenantForEmail(
  email: string,
  config: TenantDiscoveryConfig,
  allowedTenantCsv: string | null | undefined,
): TenantDiscoveryResult {
  const normalizedEmail = normalizeDiscoveryEmail(email);
  if (!normalizedEmail) {
    return { status: 'none' };
  }

  const domain = normalizedEmail.slice(normalizedEmail.indexOf('@') + 1);
  const candidates = listTenantDiscoveryTenantEntries(config, allowedTenantCsv);

  const exactMatches = candidates.filter((tenant) =>
    normalizeList(tenant.emails).includes(normalizedEmail),
  );
  const matches =
    exactMatches.length > 0
      ? exactMatches
      : candidates.filter((tenant) => normalizeList(tenant.emailDomains).includes(domain));

  const deduped = dedupeMatches(matches);
  if (deduped.length === 0) {
    return { status: 'none' };
  }
  if (deduped.length === 1) {
    return { status: 'single', tenant: deduped[0] };
  }
  return { status: 'multiple', tenants: deduped };
}

export function listTenantDiscoveryCandidates(
  config: TenantDiscoveryConfig,
  allowedTenantCsv: string | null | undefined,
): TenantDiscoveryMatch[] {
  return dedupeMatches(listTenantDiscoveryTenantEntries(config, allowedTenantCsv));
}

function listTenantDiscoveryTenantEntries(
  config: TenantDiscoveryConfig,
  allowedTenantCsv: string | null | undefined,
): TenantDiscoveryTenant[] {
  const allowedTenants = parseAllowedTenants(allowedTenantCsv);
  return config.tenants
    .filter((tenant) => isSafeRealm(tenant.realm))
    .filter((tenant) => allowedTenants.size === 0 || allowedTenants.has(tenant.realm));
}

export function parseAllowedTenants(raw: string | null | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry && isSafeRealm(entry)),
  );
}

function normalizeList(values: unknown): string[] {
  if (!Array.isArray(values)) {
    return [];
  }
  return values
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

function isSafeRealm(realm: string): boolean {
  return SAFE_REALM_PATTERN.test(realm.trim());
}

function dedupeMatches(tenants: TenantDiscoveryTenant[]): TenantDiscoveryMatch[] {
  const seen = new Set<string>();
  const matches: TenantDiscoveryMatch[] = [];
  for (const tenant of tenants) {
    if (seen.has(tenant.realm)) {
      continue;
    }
    seen.add(tenant.realm);
    matches.push({
      realm: tenant.realm,
      displayName: tenant.displayName || tenant.realm,
    });
  }
  return matches;
}
