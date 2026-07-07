import { z } from 'zod';

function optionalTrimmedString() {
  return z.preprocess((value) => {
    if (typeof value !== 'string') {
      return value;
    }

    const normalized = value.trim();
    return normalized ? normalized : undefined;
  }, z.string().trim().min(1).optional());
}

function normalizeTrimmedString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }

  const normalized = value.trim();
  return normalized ? normalized : undefined;
}

export function createReportRunId(tenantId: string, timestampMs: number) {
  const tenantSegment =
    tenantId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '')
      .slice(0, 10) || 'tenant';
  const isoStamp = new Date(timestampMs).toISOString().replace(/[-:]/g, '').replace(/\..+$/, '');
  const millisSuffix = String(timestampMs % 1000).padStart(3, '0');
  return `RPT-${tenantSegment}-${isoStamp}-${millisSuffix}`;
}

function normalizePassthroughRecord<T extends Record<string, unknown>>(
  value: T | undefined,
  fields: readonly string[],
): T | undefined {
  if (!value) {
    return undefined;
  }

  const normalized: Record<string, unknown> = { ...value };
  for (const field of fields) {
    const current = normalized[field];
    const trimmed = normalizeTrimmedString(current);
    if (trimmed) {
      normalized[field] = trimmed;
    } else {
      delete normalized[field];
    }
  }

  return Object.keys(normalized).length > 0 ? (normalized as T) : undefined;
}

const OptionalLocaleHintSchema = optionalTrimmedString();
const ReportLocaleHintFields = ['locale', 'preferredLanguage', 'language'] as const;
const ReportTenantLocaleHintFields = [
  ...ReportLocaleHintFields,
  'defaultLocale',
  'defaultLanguage',
] as const;

const ReportLocaleContextFieldsSchema = z
  .object({
    locale: OptionalLocaleHintSchema,
    preferredLanguage: OptionalLocaleHintSchema,
    language: OptionalLocaleHintSchema,
  })
  .passthrough();

export const ReportUserLocaleContextSchema = ReportLocaleContextFieldsSchema;

export const ReportTenantLocaleContextSchema = ReportLocaleContextFieldsSchema.extend({
  defaultLocale: OptionalLocaleHintSchema,
  defaultLanguage: OptionalLocaleHintSchema,
}).passthrough();

export const ReportLocaleContextSchema = ReportLocaleContextFieldsSchema.extend({
  user: ReportUserLocaleContextSchema.optional(),
  tenant: ReportTenantLocaleContextSchema.optional(),
}).passthrough();

export const ReportRunContextSchema = ReportLocaleContextSchema.extend({
  reportRunId: OptionalLocaleHintSchema,
  tenantId: OptionalLocaleHintSchema,
  site: OptionalLocaleHintSchema,
  siteName: OptionalLocaleHintSchema,
  siteLocation: OptionalLocaleHintSchema,
  preparedFor: OptionalLocaleHintSchema,
  timezone: OptionalLocaleHintSchema,
  from: OptionalLocaleHintSchema,
  to: OptionalLocaleHintSchema,
  generatedAt: OptionalLocaleHintSchema,
  internalToken: OptionalLocaleHintSchema,
  source: OptionalLocaleHintSchema,
  trigger: OptionalLocaleHintSchema,
  reason: OptionalLocaleHintSchema,
  requestedBy: OptionalLocaleHintSchema,
}).passthrough();

export type ReportUserLocaleContext = z.infer<typeof ReportUserLocaleContextSchema>;
export type ReportTenantLocaleContext = z.infer<typeof ReportTenantLocaleContextSchema>;
export type ReportLocaleContext = z.infer<typeof ReportLocaleContextSchema>;
export type ReportRunContext = z.infer<typeof ReportRunContextSchema>;

export function normalizeReportRunContext(input?: unknown): ReportRunContext {
  const parsed = ReportRunContextSchema.safeParse(input ?? {});
  if (!parsed.success) {
    return {};
  }

  const context: Record<string, unknown> = { ...parsed.data };
  for (const field of [
    'reportRunId',
    'tenantId',
    'site',
    'siteName',
    'siteLocation',
    'preparedFor',
    'timezone',
    'from',
    'to',
    'generatedAt',
    'internalToken',
    'locale',
    'preferredLanguage',
    'language',
    'source',
    'trigger',
    'reason',
    'requestedBy',
  ] as const) {
    const trimmed = normalizeTrimmedString(context[field]);
    if (trimmed) {
      context[field] = trimmed;
    } else {
      delete context[field];
    }
  }

  if (context.user && typeof context.user === 'object' && !Array.isArray(context.user)) {
    const normalizedUser = normalizePassthroughRecord(
      context.user as ReportUserLocaleContext,
      ReportLocaleHintFields,
    );
    if (normalizedUser) {
      context.user = normalizedUser;
    } else {
      delete context.user;
    }
  } else {
    delete context.user;
  }

  if (context.tenant && typeof context.tenant === 'object' && !Array.isArray(context.tenant)) {
    const normalizedTenant = normalizePassthroughRecord(
      context.tenant as ReportTenantLocaleContext,
      ReportTenantLocaleHintFields,
    );
    if (normalizedTenant) {
      context.tenant = normalizedTenant;
    } else {
      delete context.tenant;
    }
  } else {
    delete context.tenant;
  }

  return context as ReportRunContext;
}

export function toReportLocaleContext(input?: unknown): ReportLocaleContext {
  const context = normalizeReportRunContext(input);
  const localeContext: Record<string, unknown> = {};

  const locale = normalizeTrimmedString(
    context.locale ??
      context.user?.locale ??
      context.tenant?.locale ??
      context.tenant?.defaultLocale,
  );
  if (locale) {
    localeContext.locale = locale;
  }

  const preferredLanguage = normalizeTrimmedString(
    context.preferredLanguage ??
      context.user?.preferredLanguage ??
      context.tenant?.preferredLanguage ??
      context.tenant?.defaultLanguage,
  );
  if (preferredLanguage) {
    localeContext.preferredLanguage = preferredLanguage;
  }

  const language = normalizeTrimmedString(
    context.language ?? context.user?.language ?? context.tenant?.language,
  );
  if (language) {
    localeContext.language = language;
  }

  if (context.user) {
    localeContext.user = context.user;
  }

  if (context.tenant) {
    localeContext.tenant = context.tenant;
  }

  return localeContext as ReportLocaleContext;
}
