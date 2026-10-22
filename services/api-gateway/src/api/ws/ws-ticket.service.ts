import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { RequestUser } from '../../auth/types';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { RevocationsResolverService } from '../../auth/revocations-resolver.service';
import { issueWsTicket } from '../../ws/ws-ticket-store';
import { fetchWithTimeoutAndRetry } from '../../common/internal-fetch';
import { MQTT_BRIDGE_INTERNAL_ALLOWED_BASE_URLS } from '../../common/mqtt-bridge-target-policy';
import { resolveAllowlistedBaseUrl } from '../../common/outbound-target-policy';
import { LiveService } from '../live/live.service';
import { readViewerDeliveryPolicy } from '@veyviz/shared/dist/domain/viewer-delivery-policy';

type SdTicketTarget = {
  agentId?: string;
  cameraId?: string;
};

@Injectable()
export class WsTicketService {
  constructor(
    private readonly revocations: RevocationsResolverService,
    private readonly permissionsResolver: PermissionsResolverService,
    @Optional()
    private readonly liveService?: LiveService,
  ) {}

  async issue(
    user: RequestUser | undefined,
    scope:
      | 'alerts'
      | 'dashboard'
      | 'analytics'
      | 'dashboard-stats'
      | 'forensics'
      | 'lnpr'
      | 'sd',
    ttlMs?: number,
    sourceIp?: string,
    target?: SdTicketTarget,
  ) {
    if (!user) {
      throw new UnauthorizedException('unauthorized');
    }

    if (scope === 'dashboard-stats') {
      const trialScope = process.env.DASHBOARD_STATS_TRIAL_SCOPE?.trim();
      const [trialTenantId, trialSiteId] = trialScope?.split(':') ?? [];
      if (
        !trialScope ||
        trialScope !== process.env.DASHBOARD_STATS_TRIAL_SCOPE ||
        !trialTenantId ||
        !trialSiteId ||
        trialScope.split(':').length !== 2 ||
        trialTenantId !== user.tenantId
      )
        throw new ForbiddenException('dashboard stats access denied');
    }

    const revoked = await this.revocations.isRevoked(
      user.tenantId,
      user.sid,
      user.jti,
    );
    if (revoked) {
      throw new UnauthorizedException('session revoked');
    }

    if (scope === 'dashboard') {
      await this.assertPermissionScopeAllowed(
        user,
        ['dashboard.events.read'],
        'dashboard websocket access denied',
        sourceIp,
      );
    }

    if (scope === 'sd') {
      return this.issueSdTicket(user, ttlMs, sourceIp, target);
    }

    if (scope === 'analytics') {
      await this.assertPermissionScopeAllowed(
        user,
        ['analytics.perimeters.read'],
        'analytics websocket access denied',
        sourceIp,
      );
    }

    if (scope === 'forensics') {
      await this.assertPermissionScopeAllowed(
        user,
        ['forensics.searches.read'],
        'forensics websocket access denied',
        sourceIp,
      );
    }

    if (scope === 'lnpr') {
      await this.assertPermissionScopeAllowed(
        user,
        ['analytics.lnpr.read'],
        'lnpr websocket access denied',
        sourceIp,
      );
    }
    if (scope === 'dashboard-stats') {
      await this.assertPermissionScopeAllowed(
        user,
        ['analytics.global_kpis.read', 'analytics.history.read'],
        'dashboard stats access denied',
        sourceIp,
      );
    }

    const issue = await issueWsTicket(user, scope, ttlMs, sourceIp);

    return { ticket: issue.ticket, expiresInMs: issue.expiresInMs };
  }

  private async assertPermissionScopeAllowed(
    user: RequestUser,
    permissionIds: string[],
    deniedMessage: string,
    sourceIp?: string,
  ) {
    const principalIds = Array.from(
      new Set(
        [user.sub, ...(user.principalIds ?? [])]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
    if (!principalIds.length) {
      throw new ForbiddenException(deniedMessage);
    }

    const principalType = user.principalType ?? 'user';
    const allowed = (
      await Promise.all(
        principalIds.map((principalId) =>
          this.permissionsResolver.hasAnyScopedPermission(
            user.tenantId,
            principalType,
            principalId,
            permissionIds,
            sourceIp?.trim() || undefined,
          ),
        ),
      )
    ).some(Boolean);

    if (!allowed) {
      throw new ForbiddenException(deniedMessage);
    }
  }

  private async issueSdTicket(
    user: RequestUser,
    ttlMs?: number,
    sourceIp?: string,
    target?: SdTicketTarget,
  ) {
    const agentId = target?.agentId?.trim() || '';
    const cameraId = target?.cameraId?.trim() || '';
    if (!agentId || !cameraId) {
      throw new BadRequestException(
        'agentId and cameraId are required for sd tickets',
      );
    }
    if (!this.liveService) {
      throw new BadGatewayException('sd ticket authorization is unavailable');
    }
    await this.liveService.authorizeStreamAccess(
      user.tenantId,
      user,
      sourceIp,
      { agentId, cameraId },
    );
    if ((user.principalType ?? 'user') === 'user') {
      let policy;
      try {
        policy = readViewerDeliveryPolicy(process.env.LIVE_VIEWER_DELIVERY_POLICY);
      } catch {
        throw new ServiceUnavailableException('viewer delivery policy unavailable');
      }
      if (!policy.variants.sd.includes('jpeg')) {
        throw new ForbiddenException('JPEG delivery is disabled by product policy');
      }
    }

    const bridgeBase = resolveAllowlistedBaseUrl(
      'mqtt bridge websocket ticket',
      [process.env.MQTT_BRIDGE_INTERNAL_BASE, process.env.MQTT_BRIDGE_API_BASE],
      'http://mqtt-bridge:4000',
      MQTT_BRIDGE_INTERNAL_ALLOWED_BASE_URLS,
    );
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      throw new Error('INTERNAL_SERVICE_TOKEN is required');
    }

    let response: Response;
    try {
      response = await fetchWithTimeoutAndRetry(`${bridgeBase}/api/ws/ticket`, {
        method: 'POST',
        policy: {
          label: 'mqtt bridge websocket ticket',
          allowedBaseUrls: [bridgeBase],
        },
        headers: {
          'content-type': 'application/json',
          'x-internal-token': internalToken,
        },
        body: JSON.stringify({
          scope: 'sd',
          ttlMs,
          sub: user.sub,
          tenantId: user.tenantId,
          roles: user.roles ?? [],
          agentId,
          cameraId,
        }),
        cache: 'no-store',
        timeoutMs: Number(process.env.WS_TICKET_INTERNAL_TIMEOUT_MS ?? 3500),
        retries: Number(process.env.WS_TICKET_INTERNAL_RETRIES ?? 1),
      });
    } catch {
      throw new BadGatewayException('failed to issue sd ticket');
    }
    const text = await response.text();
    if (!response.ok) {
      throw new BadGatewayException(
        `failed to issue sd ticket (${response.status})`,
      );
    }
    try {
      return JSON.parse(text) as { ticket: string; expiresInMs: number };
    } catch {
      throw new BadGatewayException('invalid sd ticket response');
    }
  }
}
