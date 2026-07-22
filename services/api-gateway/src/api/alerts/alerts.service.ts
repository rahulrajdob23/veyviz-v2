import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { AlertCreateInput, AlertsListQuery } from '../../dto/common';
import type { RequestUser } from '../../auth/types';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { AppI18nService } from '../../i18n/app-i18n.service';
import type { AlertTaxonomyEntry, AppLocale } from '@veyviz/shared';
import type {
  DeliveryChannel,
  DeliveryJobStatus,
  DeliveryProvider,
} from '@veyviz/shared';
import { AlertTypesService } from '../../services/alert-types.service';
import {
  ALERTS_OBJECT_INTERNAL_COMMANDS,
  API_GATEWAY_INTERNAL_COMMANDS,
  type InternalCommandName,
  parseApiGatewayCommandPayload,
} from '@veyviz/contracts';
import { sanitizeDeliveryProofResponse } from '../../common/delivery-proof-sanitization';

export type NotificationRoutingRecipient = {
  id: string;
  label: string;
  contact: string;
  channel: 'email' | 'whatsapp';
};

export type NotificationRoutingSettings = {
  recipients: NotificationRoutingRecipient[];
};

type InternalMessage = {
  tenantId: string;
  internalToken?: string;
  locale?: AppLocale;
  [key: string]: unknown;
};

type ProviderCallbackEnvelope = {
  rawBody: string;
  signature: string;
  timestamp: string;
};

@Injectable()
export class AlertsService {
  private readonly alertsClient: ClientProxy;

  constructor(
    private readonly permissionsResolver: PermissionsResolverService,
    private readonly appI18n: AppI18nService,
    private readonly alertTypesService: AlertTypesService,
  ) {
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['ALERTS_SERVICE_HOST'],
      portEnvKeys: ['ALERTS_SERVICE_PORT'],
    });
  }

  ingestProviderDeliveryCallback(input: ProviderCallbackEnvelope) {
    return firstValueFrom(
      this.alertsClient.send(
        { cmd: 'alerts.notification-deliveries.callback.ingest.v1' },
        this.withInternalToken(input),
      ),
    );
  }

  async create(dto: AlertCreateInput, tenantId: string) {
    return firstValueFrom(
      this.alertsClient.send(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.alerts.create },
        this.withContractPayload(API_GATEWAY_INTERNAL_COMMANDS.alerts.create, {
          tenantId: this.requireTenant(tenantId),
          body: dto as unknown as Record<string, unknown>,
          locale: this.appI18n.currentLocale(),
        }),
      ),
    );
  }

  async list(
    query: AlertsListQuery,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'alerts.alerts.read',
      user,
      sourceIp,
    );
    if (allowedCameraIds && query.cameraId) {
      const normalizedRequestedCameraId = query.cameraId.trim();
      if (!allowedCameraIds.includes(normalizedRequestedCameraId)) {
        return {
          data: [],
          meta: {
            page: query.page,
            limit: query.limit,
            total: 0,
          },
        };
      }
    }
    const response = await firstValueFrom(
      this.alertsClient.send(
        { cmd: 'alerts.list' },
        this.withInternalToken({
          tenantId: this.requireTenant(tenantId),
          query: {
            ...query,
            cameraIds: allowedCameraIds,
          },
          locale: this.appI18n.currentLocale(),
        }),
      ),
    );
    return this.sanitizeAlertMediaUrls(response);
  }

  async detail(
    id: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'alerts.alerts.read',
      user,
      sourceIp,
    );
    return firstValueFrom(
      this.alertsClient.send(
        { cmd: ALERTS_OBJECT_INTERNAL_COMMANDS.detail },
        this.withContractPayload(ALERTS_OBJECT_INTERNAL_COMMANDS.detail, {
          tenantId: this.requireTenant(tenantId),
          id,
          permissionId: 'alerts.alerts.read',
          allowedCameraIds: allowedCameraIds ?? [],
        }),
      ),
    );
  }

  async acknowledge(
    id: string,
    tenantId: string,
    input: { idempotencyKey: string; note?: string },
    user?: RequestUser,
    context?: { sourceIp?: string; requestId?: string; userAgent?: string },
  ) {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'alerts.alerts.write',
      user,
      context?.sourceIp,
    );
    return firstValueFrom(
      this.alertsClient.send(
        { cmd: ALERTS_OBJECT_INTERNAL_COMMANDS.acknowledge },
        this.withContractPayload(ALERTS_OBJECT_INTERNAL_COMMANDS.acknowledge, {
          tenantId: this.requireTenant(tenantId),
          id,
          permissionId: 'alerts.alerts.write',
          allowedCameraIds: allowedCameraIds ?? [],
          idempotencyKey: input.idempotencyKey,
          note: input.note,
          actorId: user?.sub ?? '',
          actorType: user?.principalType ?? 'user',
          actorRole: user?.roles?.[0],
          requestId: context?.requestId,
          sourceIp: context?.sourceIp,
          userAgent: context?.userAgent,
        }),
      ),
    );
  }

  async stats({
    tenantId,
    from,
    to,
    severity,
    user,
    sourceIp,
  }: {
    tenantId: string;
    from?: number | string;
    to?: number | string;
    severity?: string;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'alerts.stats.read',
      user,
      sourceIp,
    );
    return firstValueFrom(
      this.alertsClient.send(
        { cmd: 'alerts.stats' },
        this.withInternalToken({
          tenantId: this.requireTenant(tenantId),
          from: this.parseNumber(from),
          to: this.parseNumber(to),
          severity,
          cameraIds: allowedCameraIds,
          locale: this.appI18n.currentLocale(),
        }),
      ),
    );
  }

  async taxonomy(tenantId: string): Promise<AlertTaxonomyEntry[]> {
    const entries = await this.alertTypesService.list(
      this.requireTenant(tenantId),
    );
    return entries.map((entry) => ({
      key: entry.key,
      label: entry.label,
      category: entry.category,
      enabled: entry.enabled ?? true,
      isDefault: entry.isDefault ?? false,
    }));
  }

  async getNotificationRouting(
    tenantId: string,
  ): Promise<NotificationRoutingSettings> {
    const resolvedTenantId = this.requireTenant(tenantId);
    return firstValueFrom(
      this.alertsClient.send(
        { cmd: 'notification-routing.get' },
        this.withInternalToken({
          tenantId: resolvedTenantId,
        }),
      ),
    );
  }

  async setNotificationRouting(
    tenantId: string,
    body: NotificationRoutingSettings,
  ): Promise<NotificationRoutingSettings> {
    const resolvedTenantId = this.requireTenant(tenantId);
    return firstValueFrom(
      this.alertsClient.send(
        { cmd: 'notification-routing.set' },
        this.withInternalToken({
          tenantId: resolvedTenantId,
          body,
        }),
      ),
    );
  }

  async listDeliveries(
    tenantId: string,
    input: {
      sourceId: string;
      channel?: DeliveryChannel;
      provider?: DeliveryProvider;
      status?: DeliveryJobStatus;
    },
  ) {
    const response = await firstValueFrom(
      this.alertsClient.send(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.list },
        this.withContractPayload(
          API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.list,
          {
            tenantId: this.requireTenant(tenantId),
            sourceDomain: 'alerts',
            sourceId: input.sourceId,
            channel: input.channel,
            provider: input.provider,
            status: input.status,
          },
        ),
      ),
    );
    return sanitizeDeliveryProofResponse(response);
  }

  private withInternalToken<
    T extends InternalMessage | Record<string, unknown>,
  >(payload: T) {
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }

    return {
      ...(payload as InternalMessage),
      internalToken,
    };
  }

  private withContractPayload<T extends Record<string, unknown>>(
    command: InternalCommandName,
    payload: T,
  ): T {
    return parseApiGatewayCommandPayload(
      command,
      this.withInternalToken(payload),
    ) as T;
  }

  private requireTenant(tenantId: string) {
    const resolvedTenantId = tenantId?.trim();
    if (!resolvedTenantId) {
      throw new UnauthorizedException('tenantId is required');
    }
    return resolvedTenantId;
  }

  private parseNumber(value?: number | string) {
    if (value === undefined) {
      return undefined;
    }
    return Number(value);
  }

  private async resolveAllowedCameraIds(
    tenantId: string,
    permissionId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<string[] | undefined> {
    const principalIds = this.getPrincipalIds(user);
    if (!user || principalIds.length === 0) {
      return undefined;
    }
    return this.permissionsResolver.resolveAllowedCameraIds(
      this.requireTenant(tenantId),
      user.principalType ?? 'user',
      principalIds,
      permissionId,
      sourceIp?.trim() || undefined,
    );
  }

  private getPrincipalIds(user?: RequestUser): string[] {
    if (!user) return [];
    return Array.from(
      new Set(
        [user.sub, ...(user.principalIds ?? [])]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
  }

  private sanitizeAlertMediaUrls(response: unknown): unknown {
    if (!response || typeof response !== 'object') {
      return response;
    }
    const data = (response as { data?: unknown }).data;
    if (!Array.isArray(data)) {
      return response;
    }
    return {
      ...(response as Record<string, unknown>),
      data: data.map((item) => this.sanitizeAlertListItem(item)),
    };
  }

  private sanitizeAlertListItem(item: unknown): unknown {
    if (!item || typeof item !== 'object') {
      return item;
    }
    const row = item as Record<string, unknown>;
    const id =
      typeof row.id === 'string' && row.id.trim() ? row.id.trim() : undefined;
    const sanitized: Record<string, unknown> = { ...row };
    const hasSnapshot = typeof row.snapshotUrl === 'string';
    const hasRecording = typeof row.alertRecordingUrl === 'string';
    if (id && hasSnapshot) {
      sanitized.snapshotUrl = this.alertMediaPath(id, 'preview');
    } else if (hasSnapshot) {
      delete sanitized.snapshotUrl;
    }
    if (id && hasRecording) {
      sanitized.alertRecordingUrl = this.alertMediaPath(id, 'clip');
    } else if (hasRecording) {
      delete sanitized.alertRecordingUrl;
    }
    if (
      row.payload &&
      typeof row.payload === 'object' &&
      !Array.isArray(row.payload)
    ) {
      sanitized.payload = this.sanitizeAlertPayloadMedia(
        row.payload as Record<string, unknown>,
        id,
      );
    }
    return sanitized;
  }

  private sanitizeAlertPayloadMedia(
    payload: Record<string, unknown>,
    alertId?: string,
  ) {
    const sanitized: Record<string, unknown> = { ...payload };
    if (alertId && typeof sanitized.snapshotUrl === 'string') {
      sanitized.snapshotUrl = this.alertMediaPath(alertId, 'preview');
    } else {
      delete sanitized.snapshotUrl;
    }
    if (alertId && typeof sanitized.alertRecordingUrl === 'string') {
      sanitized.alertRecordingUrl = this.alertMediaPath(alertId, 'clip');
    } else {
      delete sanitized.alertRecordingUrl;
    }
    delete sanitized.signedUrl;
    delete sanitized.signedReadUrl;
    return sanitized;
  }

  private alertMediaPath(
    alertId: string,
    kind: 'preview' | 'clip' | 'download',
  ) {
    return `/web-api/media/alerts/${encodeURIComponent(alertId)}/${kind}`;
  }
}
