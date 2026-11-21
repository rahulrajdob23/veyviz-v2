import { ServiceUnavailableException } from '@nestjs/common';
import { firstValueFrom, timeout } from 'rxjs';
import {
  PLATFORM_TENANT_ID,
  TENANT_CAPABILITIES_INTERNAL_COMMANDS,
  tenantCapabilitiesResultSchema,
  type TenantCapabilitiesResult,
} from '@veyviz/contracts';
import {
  CAPABILITY_PACK_CATALOG,
  CAPABILITY_PACK_CATALOG_BY_ID,
  isHumanCapabilityPack,
} from '@veyviz/shared/dist/domain/capability-pack-catalog';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { withInternalToken } from '../common/internal-payload';
import { expandPermissionAliases } from './permission-aliases';
import { readPlatformOperatorRealm } from '../api/platform/platform-realm.guard';

const humanPacks = CAPABILITY_PACK_CATALOG.filter(isHumanCapabilityPack);
const modulePermissions = new Set<string>(humanPacks.flatMap(pack => [...pack.permissions]));
const FRESHNESS_MS = 1_000;
export const WS_SCOPE_CAPABILITIES: Readonly<Record<string, string>> = {
  dashboard: 'dashboard',
  alerts: 'alerts',
  analytics: 'analytics',
  lnpr: 'lnpr',
  forensics: 'forensics',
  'dashboard-stats': 'analytics',
  sd: 'live-video',
};

let client: ReturnType<typeof createInternalTcpClient> | undefined;
async function readCurrent(realm: string): Promise<unknown> {
  client ??= createInternalTcpClient({
    hostEnvKeys: ['TENANCY_SERVICE_HOST', 'TENANCY_HOST'],
    portEnvKeys: ['TENANCY_SERVICE_PORT', 'TENANCY_PORT'],
    defaultHost: 'tenancy-service',
    defaultPort: 7015,
  });
  return firstValueFrom(
    client.send(
      { cmd: TENANT_CAPABILITIES_INTERNAL_COMMANDS.current },
      withInternalToken({ tenantId: PLATFORM_TENANT_ID, realm }),
    ).pipe(timeout(2_000)),
  );
}

type CapabilityCacheEntry = {
  value?: TenantCapabilitiesResult;
  expires: number;
  pending?: Promise<TenantCapabilitiesResult>;
};

/** A tenant's selected modules restrict grants; they never add a user permission. */
export class TenantCapabilityAccess {
  private readonly entries = new Map<string, CapabilityCacheEntry>();

  constructor(private readonly read: (realm: string) => Promise<unknown> = readCurrent) {}

  async current(realm: string): Promise<TenantCapabilitiesResult> {
    const cached = this.entries.get(realm);
    if (cached?.value && cached.expires > Date.now()) return cached.value;
    if (cached?.pending) return cached.pending;
    const entry: CapabilityCacheEntry = { expires: 0 };
    const pending = Promise.resolve()
      .then(() => this.read(realm))
      .then(raw => {
        const result = tenantCapabilitiesResultSchema.parse(raw);
        if (result.realm !== realm || result.capabilities.some(id =>
          !Object.prototype.hasOwnProperty.call(CAPABILITY_PACK_CATALOG_BY_ID, id)
        )) {
          throw new Error('Invalid tenant capability authority');
        }
        entry.value = result;
        entry.expires = Date.now() + FRESHNESS_MS;
        return result;
      })
      .catch(() => {
        this.entries.delete(realm);
        throw new ServiceUnavailableException('Workspace features could not be verified');
      })
      .finally(() => { entry.pending = undefined; });
    entry.pending = pending;
    this.entries.set(realm, entry);
    return pending;
  }

  async filterPermissions(realm: string, principalType: string | undefined, permissions: string[]): Promise<string[]> {
    if ((principalType && principalType !== 'user') || realm === readPlatformOperatorRealm()) return permissions;
    const expanded = expandPermissionAliases(permissions);
    // A historical key may point through another alias before reaching a module permission.
    const requirements = [...expanded].map(key => {
      const implied = new Set([key]);
      if (!modulePermissions.has(key)) {
        for (const alias of implied) {
          for (const permission of expandPermissionAliases([alias])) implied.add(permission);
        }
      }
      return { key, owned: [...implied].filter(permission => modulePermissions.has(permission)) };
    });
    if (!requirements.some(({ owned }) => owned.length)) return permissions;

    const current = await this.current(realm);
    const enabled = new Set(current.capabilities);
    const allowed = new Set<string>(
      humanPacks.filter(pack => enabled.has(pack.id)).flatMap(pack => [...pack.permissions]),
    );
    const filtered = new Set(requirements
      .filter(({ owned }) => owned.every(permission => allowed.has(permission)))
      .map(({ key }) => key));
    if (filtered.size === expanded.size) return permissions;

    // Re-expanding a synthetic legacy alias can grant permissions the caller never held.
    const canRetain = (key: string) => filtered.has(key) && [...expandPermissionAliases([key])]
      .every(permission => expanded.has(permission) &&
        (!modulePermissions.has(permission) || allowed.has(permission)));
    const retained = new Set<string>();
    for (const permission of permissions) {
      const direct = permission.trim().toLowerCase();
      if (canRetain(direct)) {
        retained.add(direct);
        continue;
      }
      for (const derived of expandPermissionAliases([direct])) {
        if (canRetain(derived)) retained.add(derived);
      }
    }
    return [...retained];
  }

  async scopeAllowed(realm: string, scope: string): Promise<boolean> {
    if (!Object.prototype.hasOwnProperty.call(WS_SCOPE_CAPABILITIES, scope)) return false;
    if (realm === readPlatformOperatorRealm()) return true;
    return (await this.current(realm)).capabilities.includes(WS_SCOPE_CAPABILITIES[scope]);
  }
}

export const tenantCapabilityAccess = new TenantCapabilityAccess();
