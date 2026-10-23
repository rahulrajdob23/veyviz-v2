import { Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { sendNestTcpInternalRpc } from '../common/internal-rpc-client';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { withInternalToken } from '../common/internal-payload';
import { requireTenant } from '../common/request-principal';

export type ReportEmailDeliverySettingsPayload = {
  enabled: boolean;
  recipients: string[];
  useConfiguredRecipients: boolean;
  recipientSites?: { email: string; siteIds: string[] }[];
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
      recipientSites?: { email: string; siteIds: string[] }[];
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

  async getSettings(tenantId: string): Promise<ReportSettingsPayload> {
    const resolvedTenantId = requireTenant(tenantId);
    const payload: InternalMessage = withInternalToken({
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
    const resolvedTenantId = requireTenant(tenantId);
    const payload: InternalMessage = withInternalToken({
      tenantId: resolvedTenantId,
      emails: settings.emails,
      locale: settings.locale,
      timezone: settings.timezone,
      schedule: settings.schedule,
      templateMetadata: settings.templateMetadata,
      delivery: settings.delivery,
    });
    return firstValueFrom(
      // Asserted, not validated - same standing claim `getSettings` makes through
      // `sendNestTcpInternalRpc<ReportSettingsPayload>`. Reports owns this shape.
      this.alertsClient.send<ReportSettingsPayload>(
        { cmd: 'report-settings.setEmails' },
        payload,
      ),
    );
  }

  async getEmails(tenantId: string) {
    return this.getSettings(tenantId);
  }

  async setEmails(tenantId: string, emails: string[]) {
    return this.setSettings(tenantId, { emails });
  }
}
