import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  ReportSettingsDocument,
  ReportSettingsEntity,
} from '../models/report-settings.model';

const REPORT_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_TEMPLATE_METADATA_KEYS = 20;
const MAX_TEMPLATE_METADATA_BYTES = 4096;

export type ReportEmailDeliverySettings = {
  enabled: boolean;
  recipients: string[];
  useConfiguredRecipients: boolean;
};

export type ReportDeliverySettings = {
  email: ReportEmailDeliverySettings;
};

export type ReportScheduleSettings = {
  enabled?: boolean;
  cron?: string;
  timezone?: string;
};

export type ReportSettingsValue = {
  emails: string[];
  delivery: ReportDeliverySettings;
  locale?: string;
  timezone?: string;
  schedule?: ReportScheduleSettings;
  templateMetadata?: Record<string, unknown>;
};

export type ReportSettingsInput = {
  emails?: string[];
  locale?: string;
  timezone?: string;
  schedule?: ReportScheduleSettings;
  templateMetadata?: Record<string, unknown>;
  delivery?: {
    email?: {
      enabled?: boolean;
      recipients?: string[];
      useConfiguredRecipients?: boolean;
    };
  };
};

function normalizeOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }

  const normalized = value.trim();
  return normalized ? normalized : undefined;
}

function normalizeScheduleSettings(value: unknown): ReportScheduleSettings | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }

  const schedule = value as Record<string, unknown>;
  const cron = normalizeOptionalString(schedule.cron);
  const timezone = normalizeOptionalString(schedule.timezone);
  const normalized: ReportScheduleSettings = {
    ...(typeof schedule.enabled === 'boolean' ? { enabled: schedule.enabled } : {}),
    ...(cron ? { cron } : {}),
    ...(timezone ? { timezone } : {}),
  };

  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

function normalizeTemplateMetadata(
  value: unknown,
): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }

  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_TEMPLATE_METADATA_KEYS) {
    return undefined;
  }

  const metadata = Object.fromEntries(entries);
  const serialized = JSON.stringify(metadata);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_TEMPLATE_METADATA_BYTES) {
    return undefined;
  }

  return metadata;
}

export function normalizeReportRecipientEmails(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return Array.from(
    new Set(
      value
        .map((entry) => (typeof entry === 'string' ? entry.trim().toLowerCase() : ''))
        .filter((entry) => REPORT_EMAIL_PATTERN.test(entry)),
    ),
  );
}

function toReportSettingsValue(value?: ReportSettingsInput | null): ReportSettingsValue {
  const deliveryRecipients = normalizeReportRecipientEmails(value?.delivery?.email?.recipients);
  const emails = deliveryRecipients.length
    ? deliveryRecipients
    : normalizeReportRecipientEmails(value?.emails);
  const enabled = value?.delivery?.email?.enabled ?? emails.length > 0;
  const useConfiguredRecipients = value?.delivery?.email?.useConfiguredRecipients ?? true;
  const locale = normalizeOptionalString(
    (value as Record<string, unknown> | null | undefined)?.locale,
  );
  const timezone = normalizeOptionalString(
    (value as Record<string, unknown> | null | undefined)?.timezone,
  );
  const schedule = normalizeScheduleSettings(
    (value as Record<string, unknown> | null | undefined)?.schedule,
  );
  const templateMetadata = normalizeTemplateMetadata(
    (value as Record<string, unknown> | null | undefined)?.templateMetadata,
  );

  return {
    emails,
    delivery: {
      email: {
        enabled,
        recipients: emails,
        useConfiguredRecipients,
      },
    },
    ...(locale ? { locale } : {}),
    ...(timezone ? { timezone } : {}),
    ...(schedule ? { schedule } : {}),
    ...(templateMetadata ? { templateMetadata } : {}),
  };
}

@Injectable()
export class ReportSettingsService {
  constructor(
    @InjectModel(ReportSettingsEntity.name)
    private readonly model: Model<ReportSettingsDocument>,
  ) {}

  async hasSettings(tenantId: string): Promise<boolean> {
    const existing = await this.model.exists({ tenantId }).exec();
    return Boolean(existing);
  }

  async getSettings(tenantId: string): Promise<ReportSettingsValue> {
    const doc = await this.model.findOne({ tenantId }).lean().exec();
    return toReportSettingsValue(doc);
  }

  async setSettings(tenantId: string, value: ReportSettingsInput): Promise<ReportSettingsValue> {
    const settings = toReportSettingsValue(value);
    const update: Record<string, unknown> = {
      emails: settings.emails,
      delivery: settings.delivery,
    };

    if (settings.locale !== undefined) {
      update.locale = settings.locale;
    }
    if (settings.timezone !== undefined) {
      update.timezone = settings.timezone;
    }
    if (settings.schedule !== undefined) {
      update.schedule = settings.schedule;
    }
    if (settings.templateMetadata !== undefined) {
      update.templateMetadata = settings.templateMetadata;
    }

    await this.model
      .findOneAndUpdate(
        { tenantId },
        {
          $set: update,
        },
        { upsert: true, new: true },
      )
      .lean()
      .exec();
    return settings;
  }

  async getEmails(tenantId: string) {
    return (await this.getSettings(tenantId)).emails;
  }

  async setEmails(tenantId: string, emails: string[]) {
    return (await this.setSettings(tenantId, { emails })).emails;
  }
}
