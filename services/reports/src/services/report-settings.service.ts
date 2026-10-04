import { BadRequestException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  ReportSettingsDocument,
  ReportSettingsEntity,
} from '../models/report-settings.model';

const REPORT_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_TEMPLATE_METADATA_KEYS = 20;
const MAX_TEMPLATE_METADATA_BYTES = 4096;

export type ReportRecipientSites = { email: string; siteIds: string[] };
export const ReportRecipientSitesSchema = z.array(z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  siteIds: z.array(z.string().trim().min(1).max(256)
    .regex(/^[^\s/\\\u0000-\u001f\u007f]+$/).refine(id => id !== 'all' && id !== '*'))
    .max(500).transform(ids => [...new Set(ids)].sort()),
}).strict()).max(100).refine(rows => new Set(rows.map(row => row.email)).size === rows.length,
  'Each report recipient may have only one site assignment');

export function normalizeReportRecipientSites(value: unknown, emails: string[], strict = false): ReportRecipientSites[] {
  const parsed = ReportRecipientSitesSchema.safeParse(value ?? []);
  if (!parsed.success || parsed.data.some(row => !emails.includes(row.email))) {
    if (strict) throw new BadRequestException('Report recipient site assignments require configured emails and explicit site IDs');
    return [];
  }
  return parsed.data;
}

export type ReportEmailDeliverySettings = {
  enabled: boolean;
  recipients: string[];
  useConfiguredRecipients: boolean;
  recipientSites?: ReportRecipientSites[];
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
      recipientSites?: ReportRecipientSites[];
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
        recipientSites: normalizeReportRecipientSites(value?.delivery?.email?.recipientSites, emails),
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
    const assignments = value.delivery?.email?.recipientSites;
    const preserveEnabled = assignments !== undefined && value.delivery?.email?.enabled === undefined;
    const preserveSelection = assignments !== undefined && value.delivery?.email?.useConfiguredRecipients === undefined;
    const update: Record<string, unknown> = {
      emails: settings.emails,
      ...(!preserveEnabled ? { 'delivery.email.enabled': settings.delivery.email.enabled } : {}),
      'delivery.email.recipients': settings.emails,
      ...(!preserveSelection ? { 'delivery.email.useConfiguredRecipients': settings.delivery.email.useConfiguredRecipients } : {}),
      ...(assignments !== undefined ? { 'delivery.email.recipientSites':
        normalizeReportRecipientSites(assignments, settings.emails, true) } : {}),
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

    const saved = await this.model
      .findOneAndUpdate(
        { tenantId },
        {
          $set: update,
          ...(preserveEnabled || preserveSelection ? { $setOnInsert: {
            ...(preserveEnabled ? { 'delivery.email.enabled': false } : {}),
            ...(preserveSelection ? { 'delivery.email.useConfiguredRecipients': true } : {}),
          } } : {}),
          ...(assignments === undefined ? {
            $pull: { 'delivery.email.recipientSites': { email: { $nin: settings.emails } } },
          } : {}),
        },
        { upsert: true, new: true },
      )
      .lean()
      .exec();
    return toReportSettingsValue(saved);
  }

  async getEmails(tenantId: string) {
    return (await this.getSettings(tenantId)).emails;
  }

  async setEmails(tenantId: string, emails: string[]) {
    return (await this.setSettings(tenantId, { emails })).emails;
  }
}
