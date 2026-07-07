import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { sendNestTcpInternalRpc } from '../common/internal-rpc-client';
import { createInternalTcpClient } from '../common/internal-tcp-client';

export type ReportEmailDeliverySettingsPayload = {
  enabled: boolean;
  recipients: string[];
  useConfiguredRecipients: boolean;
};

export type ReportDeliverySettingsPayload = {
  email: ReportEmailDeliverySettingsPayload;
};

export type ReportSettingsPayload = {
  emails: string[];
  delivery: ReportDeliverySettingsPayload;
  locale?: string;
  timezone?: string;
  schedule?: {
    enabled?: boolean;
    cron?: string;
    timezone?: string;
  };
  templateMetadata?: Record<string, unknown>;
};

export type ReportSettingsUpdatePayload = {
  emails?: string[];
  locale?: string;
  timezone?: string;
  schedule?: {
    enabled?: boolean;
    cron?: string;
    timezone?: string;
  };
  templateMetadata?: Record<string, unknown>;
  delivery?: {
    email?: {
      enabled?: boolean;
      recipients?: string[];
      useConfiguredRecipients?: boolean;
    };
  };
};

type InternalMessage = {
  tenantId: string;
  internalToken?: string;
  emails?: string[];
  locale?: string;
  timezone?: string;
  schedule?: ReportSettingsUpdatePayload['schedule'];
  templateMetadata?: Record<string, unknown>;
  delivery?: ReportSettingsUpdatePayload['delivery'];
};

@Injectable()
export class ReportSettingsService {
  private readonly alertsClient: ClientProxy;

  constructor() {
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['REPORTS_SERVICE_HOST', 'REPORTS_HOST'],
      portEnvKeys: ['REPORTS_SERVICE_PORT', 'REPORTS_PORT'],
    });
  }

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }
    return {
      ...payload,
      internalToken: token,
    } as T;
  }

  async getSettings(tenantId: string): Promise<ReportSettingsPayload> {
    const resolvedTenantId = this.requireTenant(tenantId);
    const payload: InternalMessage = this.withInternalToken({
      tenantId: resolvedTenantId,
    });

    return sendNestTcpInternalRpc<ReportSettingsPayload>(this.alertsClient, {
      command: 'report-settings.getEmails',
      tenantId: resolvedTenantId,
      payload,
    });
  }

  async setSettings(
    tenantId: string,
    settings: ReportSettingsUpdatePayload,
  ): Promise<ReportSettingsPayload> {
    const resolvedTenantId = this.requireTenant(tenantId);
    const payload: InternalMessage = this.withInternalToken({
      tenantId: resolvedTenantId,
      emails: settings.emails,
      locale: settings.locale,
      timezone: settings.timezone,
      schedule: settings.schedule,
      templateMetadata: settings.templateMetadata,
      delivery: settings.delivery,
    });
    return firstValueFrom(
      this.alertsClient.send({ cmd: 'report-settings.setEmails' }, payload),
    );
  }

  async getEmails(tenantId: string) {
    return this.getSettings(tenantId);
  }

  async setEmails(tenantId: string, emails: string[]) {
    return this.setSettings(tenantId, { emails });
  }

  private requireTenant(tenantId: string) {
    const resolvedTenantId = tenantId?.trim();
    if (!resolvedTenantId) {
      throw new UnauthorizedException('tenantId is required');
    }
    return resolvedTenantId;
  }
}
