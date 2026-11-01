import { Injectable } from '@nestjs/common';
import { PermissionsResolverService } from '../auth/permissions-resolver.service';
import { RevocationsResolverService } from '../auth/revocations-resolver.service';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { withInternalToken } from '../common/internal-payload';
import { firstValueFrom, timeout } from 'rxjs';
import { isDashboardStatsSiteEnabled } from './dashboard-stats-trial-scope';

export type StatsIdentity = {
  tenantId: string;
  sub: string;
  principalIds: string[];
  expiresAt: number;
  sourceIp?: string;
  sid?: string;
  jti?: string;
};

export type StatsSection = 'areas' | 'area-history' | 'site-estimate-history';

export type StatsScope = {
  tenantId: string;
  siteId: string;
  principalIds: string[];
  camerasBySection: Record<StatsSection, string[]>;
  sections: StatsSection[];
  expiresAt: number;
};

const PERMISSION: Record<StatsSection, string> = {
  areas: 'analytics.global_kpis.read',
  'area-history': 'analytics.history.read',
  'site-estimate-history': 'analytics.history.read',
};

@Injectable()
export class DashboardStatsAuthorizer {
  private readonly topology = createInternalTcpClient({
    hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
    portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
  });
  constructor(
    private readonly permissions: PermissionsResolverService,
    private readonly revocations: RevocationsResolverService,
  ) {}

  async authorize(
    identity: StatsIdentity,
    siteId: string,
    sections: StatsSection[],
  ): Promise<StatsScope | null> {
    if (!isDashboardStatsSiteEnabled(identity.tenantId, siteId))
      return null;
    if (
      !identity.tenantId ||
      !identity.sub ||
      (!identity.sid?.trim() && !identity.jti?.trim()) ||
      Date.now() >= identity.expiresAt ||
      !siteId ||
      siteId.length > 128 ||
      siteId.trim() !== siteId ||
      /[\u0000-\u001f\u007f]/.test(siteId) ||
      !sections.length ||
      sections.length > 3 ||
      new Set(sections).size !== sections.length ||
      sections.some(
        (section) => !Object.prototype.hasOwnProperty.call(PERMISSION, section),
      )
    )
      return null;

    if (await this.isRevoked(identity)) return null;

    const principalIds = [
      ...new Set([identity.sub, ...identity.principalIds]),
    ].sort();
    if (principalIds.length > 32) return null;
    const camerasBySection = {} as Record<StatsSection, string[]>;
    for (const section of sections) {
      const permission = PERMISSION[section];
      // IAM's camera resolution is the same object boundary used by the HTTP analytics routes.
      const [granted, cameras, registry] = await Promise.all([
        Promise.all(
          principalIds.map((id) =>
            this.permissions.hasAnyScopedPermission(
              identity.tenantId,
              'user',
              id,
              [permission],
              identity.sourceIp,
            ),
          ),
        ),
        this.permissions.resolveAllowedCameraIds(
          identity.tenantId,
          'user',
          principalIds,
          permission,
          identity.sourceIp,
        ),
        firstValueFrom(
          this.topology
            .send<{
              items?: Array<{ id?: string; cameraId?: string; site?: string }>;
            }>(
              { cmd: 'cameras.registry' },
              withInternalToken({
                tenantId: identity.tenantId,
                authContext: {
                  principalType: 'user',
                  principalIds,
                  permissionId: permission,
                  sourceIp: identity.sourceIp,
                },
              }),
            )
            .pipe(timeout(5_000)),
        ),
      ]);
      if (
        !granted.some(Boolean) ||
        !cameras.length ||
        !Array.isArray(registry?.items)
      )
        return null;
      const cameraSet = new Set(cameras);
      const scoped = registry.items
        .filter(
          (camera) =>
            camera.site === siteId &&
            (cameraSet.has(camera.id ?? '') ||
              cameraSet.has(camera.cameraId ?? '')),
        )
        .map((camera) => camera.id)
        .filter((id): id is string => Boolean(id));
      if (!scoped.length) return null;
      camerasBySection[section] = [...new Set(scoped)].sort();
    }
    if (Date.now() >= identity.expiresAt || (await this.isRevoked(identity)))
      return null;
    return {
      tenantId: identity.tenantId,
      siteId,
      principalIds,
      camerasBySection,
      sections,
      expiresAt: identity.expiresAt,
    };
  }

  private async isRevoked(identity: StatsIdentity) {
    let timer: NodeJS.Timeout | undefined;
    return Promise.race([
      this.revocations.isRevoked(identity.tenantId, identity.sid, identity.jti),
      new Promise<boolean>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('revocation check timed out')),
          3_000,
        );
      }),
    ]).finally(() => clearTimeout(timer));
  }
}
