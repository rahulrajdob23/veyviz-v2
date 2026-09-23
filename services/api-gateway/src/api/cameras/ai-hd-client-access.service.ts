import { ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { CamerasService } from './cameras.service';
import { ServiceClientsService } from '../service-clients/service-clients.service';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { expandPermissionAliases } from '../../auth/permission-aliases';
import type { RequestUser } from '../../auth/types';

type Reason = 'inactive' | 'missing_stream_permission' | 'camera_scope_denied' | 'identity_unavailable';

/** Composes owner answers for an admin; never infers access from registration. */
@Injectable()
export class AiHdClientAccessService {
  constructor(
    private readonly cameras: CamerasService,
    private readonly clients: ServiceClientsService,
    private readonly permissions: PermissionsResolverService,
  ) {}

  async list(tenantId: string, cameraId: string, user?: RequestUser, sourceIp?: string) {
    const registry = await this.cameras.registry(tenantId, user, sourceIp) as { items?: Array<Record<string, unknown>> };
    const camera = registry.items?.find((row) => row.id === cameraId);
    if (!camera) throw new NotFoundException('camera not found');
    const { data } = await this.clients.listServiceClientPrincipalOptions(tenantId);
    const context = {
      cameraId,
      siteId: typeof camera.siteId === 'string' ? camera.siteId : typeof camera.site === 'string' ? camera.site : undefined,
      zoneId: typeof camera.zoneId === 'string' ? camera.zoneId : undefined,
    };
    const items: Array<{ clientId: string; displayName: string; eligible: boolean; ineligibilityReason?: Reason }> = [];
    // Bound concurrent IAM work without imposing a tenant-size eligibility limit.
    for (let offset = 0; offset < data.length; offset += 4) {
      items.push(...await Promise.all(data.slice(offset, offset + 4).map(async (client) => {
        let reason: Reason | undefined;
        if (client.adminStatus !== 'active') reason = 'inactive';
        else {
          try {
            const scoped = await this.permissions.resolvePermissions(tenantId, 'client', client.clientId, context);
            if (!expandPermissionAliases(scoped).has('camera.streams.read')) {
              const anyScope = await this.permissions.resolveScopedPermissionsInAnyScope(
                tenantId, 'client', client.clientId, ['camera.streams.read']);
              reason = expandPermissionAliases(anyScope).has('camera.streams.read')
                ? 'camera_scope_denied' : 'missing_stream_permission';
            }
          } catch { reason = 'identity_unavailable'; }
        }
        return { clientId: client.clientId, displayName: client.displayName, eligible: !reason,
          ...(reason ? { ineligibilityReason: reason } : {}) };
      })));
    }
    return { items, camera };
  }

  async validateSave(tenantId: string, cameraId: string, body: {
    aiHdEnabled: boolean; aiHdDelivery?: 'cloud' | 'direct'; aiHdAllowedClients?: string[];
  }, user?: RequestUser, sourceIp?: string) {
    if (!body.aiHdEnabled || body.aiHdDelivery === 'cloud') return;
    const { items, camera } = await this.list(tenantId, cameraId, user, sourceIp);
    const stored = camera.streamPolicy as { aiHdDelivery?: string; aiHdAllowedClients?: string[] } | undefined;
    if ((body.aiHdDelivery ?? stored?.aiHdDelivery) !== 'direct') return;
    const selected = body.aiHdAllowedClients ?? stored?.aiHdAllowedClients;
    if (!Array.isArray(selected) || !selected.length || selected.length > 16) {
      throw new ForbiddenException('select between one and sixteen eligible AI services');
    }
    for (const clientId of selected) {
      const client = items.find((item) => item.clientId === clientId);
      if (client?.ineligibilityReason === 'identity_unavailable') {
        throw new ServiceUnavailableException('AI service authorization unavailable');
      }
      if (!client?.eligible) throw new ForbiddenException('AI service is not eligible for this camera');
    }
  }
}
