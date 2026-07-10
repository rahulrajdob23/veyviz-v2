import {
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { SitesService } from '../sites/sites.service';
import type { RequestUser } from '../../auth/types';
import { MobileDashboardComposerService } from './mobile-dashboard-composer.service';
import {
  sendNestTcpInternalRpc,
  SINGLE_TRANSIENT_TCP_RETRY,
} from '../../common/internal-rpc-client';
import { createInternalTcpClient } from '../../common/internal-tcp-client';

type RequestContext = {
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

@Injectable()
export class MobileCoreService {
  private readonly topologyClient: ClientProxy;

  constructor(
    private readonly sites: SitesService,
    private readonly dashboardComposer: MobileDashboardComposerService,
  ) {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
  }

  me(user?: RequestUser) {
    return {
      data: {
        id: user?.sub,
        tenantId: user?.tenantId,
        email: user?.email,
        principalType: user?.principalType ?? 'user',
        roles: user?.roles ?? [],
        permissions: user?.permissions ?? [],
      },
      meta: {},
    };
  }

  async listSites(tenantId: string, user?: RequestUser, sourceIp?: string) {
    const result = await this.sites.list(tenantId, user, sourceIp);
    const rows = Array.isArray((result as { data?: unknown }).data)
      ? ((result as { data: unknown[] }).data)
      : Array.isArray(result)
        ? result
        : [];
    return {
      data: rows.map(toMobileSite),
      meta: { count: rows.length },
    };
  }

  async selectedSite(
    tenantId: string,
    siteId: string | undefined,
    user?: RequestUser,
    sourceIp?: string,
    context: RequestContext = {},
  ) {
    const sites = await this.listSites(tenantId, user, sourceIp);
    const hasExplicitSiteId = siteId !== undefined;
    if (hasExplicitSiteId) {
      const requestedSiteId = siteId?.trim();
      const selected = sites.data.find((site) => site.id === requestedSiteId);
      if (!selected) {
        throw new ForbiddenException('requested mobile site is not accessible');
      }
      await this.upsertPreference(
        tenantId,
        { selectedSiteId: selected.id },
        user,
        context,
      );
      return {
        data: selected,
        meta: { count: sites.data.length, selectedBy: 'request' },
      };
    }

    const preference = await this.getPreference(tenantId, user, context);
    const preferredSiteId = preference.selectedSiteId ?? undefined;
    const selected =
      sites.data.find((site) => site.id === preferredSiteId) ??
      sites.data[0] ??
      null;
    return {
      data: selected,
      meta: {
        count: sites.data.length,
        selectedBy: preference.selectedSiteId ? 'preference' : 'default',
      },
    };
  }

  async preferences(tenantId: string, user?: RequestUser, context: RequestContext = {}) {
    return { data: await this.getPreference(tenantId, user, context), meta: {} };
  }

  async updatePreferences(
    tenantId: string,
    body: Record<string, unknown>,
    user?: RequestUser,
    context: RequestContext = {},
  ) {
    const data = await this.upsertPreference(tenantId, body, user, context);
    return { data, meta: { action: 'mobile_preferences_updated' } };
  }

  async listPins(
    tenantId: string,
    query: Record<string, unknown>,
    user?: RequestUser,
    context: RequestContext = {},
  ) {
    const result = await this.sendTopology('mobile.pins.list', tenantId, {
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      query: { principalSub: requirePrincipal(user), targetType: query.targetType },
    });
    return {
      data: Array.isArray((result as { data?: unknown }).data)
        ? (result as { data: unknown[] }).data.map(scrubPin)
        : [],
      meta: object((result as { meta?: unknown }).meta),
    };
  }

  async upsertPin(
    tenantId: string,
    body: Record<string, unknown>,
    user?: RequestUser,
    context: RequestContext = {},
  ) {
    const result = await this.sendTopology('mobile.pin.upsert', tenantId, {
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      body: { ...body, principalSub: requirePrincipal(user) },
    });
    return {
      data: scrubPin((result as { data?: unknown }).data),
      meta: { action: 'mobile_pin_upserted' },
    };
  }

  async deletePin(
    tenantId: string,
    body: Record<string, unknown>,
    user?: RequestUser,
    context: RequestContext = {},
  ) {
    const result = await this.sendTopology('mobile.pin.delete', tenantId, {
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      body: { ...body, principalSub: requirePrincipal(user) },
    });
    return {
      data: object((result as { data?: unknown }).data),
      meta: { action: 'mobile_pin_deleted' },
    };
  }

  async dashboardSummary(tenantId: string, user?: RequestUser, sourceIp?: string) {
    return this.dashboardComposer.compose(tenantId, user, sourceIp);
  }

  private async getPreference(
    tenantId: string,
    user?: RequestUser,
    context: RequestContext = {},
  ) {
    const result = await this.sendTopology('mobile.preference.get', tenantId, {
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      query: { principalSub: requirePrincipal(user) },
    });
    return scrubPreference((result as { data?: unknown }).data);
  }

  private async upsertPreference(
    tenantId: string,
    body: Record<string, unknown>,
    user?: RequestUser,
    context: RequestContext = {},
  ) {
    const result = await this.sendTopology('mobile.preference.upsert', tenantId, {
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      body: { ...body, principalSub: requirePrincipal(user) },
    });
    return scrubPreference((result as { data?: unknown }).data);
  }

  private async sendTopology(
    command: string,
    tenantId: string,
    payload: Record<string, unknown>,
  ) {
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      throw new ServiceUnavailableException(
        'INTERNAL_SERVICE_TOKEN is required for mobile preference calls',
      );
    }
    return sendNestTcpInternalRpc(
      this.topologyClient,
      {
        tenantId,
        command,
        payload: { ...payload, tenantId, internalToken },
      },
      SINGLE_TRANSIENT_TCP_RETRY,
    );
  }
}

function toMobileSite(site: unknown) {
  const row = site && typeof site === 'object' ? (site as Record<string, unknown>) : {};
  return {
    id: stringField(row, 'id') ?? stringField(row, 'siteId') ?? '',
    name: stringField(row, 'name') ?? 'Site',
    status: stringField(row, 'status') ?? 'unknown',
    timezone: stringField(row, 'timezone'),
    cameraCount: numberField(row, 'cameraCount'),
    alertCount: numberField(row, 'alertCount'),
  };
}

function stringField(row: Record<string, unknown>, key: string) {
  const value = row[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function numberField(row: Record<string, unknown>, key: string) {
  const value = row[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function requirePrincipal(user?: RequestUser) {
  const principalSub = user?.sub?.trim();
  if (!principalSub) {
    throw new ServiceUnavailableException('authenticated mobile principal is required');
  }
  return principalSub;
}

function scrubPreference(row: unknown) {
  const record = object(row);
  return {
    selectedSiteId: stringValue(record.selectedSiteId),
    selectedFloorId: stringValue(record.selectedFloorId),
    notificationPrefs: object(record.notificationPrefs),
    updatedAt: record.updatedAt,
  };
}

function scrubPin(row: unknown) {
  const record = object(row);
  return {
    targetType: stringValue(record.targetType),
    targetId: stringValue(record.targetId),
    displayOrder: numberValue(record.displayOrder),
    updatedAt: record.updatedAt,
  };
}

function object(value: unknown) {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function numberValue(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
