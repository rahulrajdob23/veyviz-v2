export type DashboardReportRunPayload = {
  site?: string;
  email: boolean;
  recipients?: string[];
  delivery: {
    email: {
      enabled: boolean;
      recipients?: string[];
      useConfiguredRecipients: boolean;
    };
  };
  context: {
    source: string;
    trigger: string;
    reason?: string;
    requestedBy?: string;
  };
};

/** Summary accepts a window only; run-only fields are rejected by the gateway. */
export function buildReportPageRequest(
  mode: 'run' | 'summary',
  input: { windowMs?: number; site?: string; email?: boolean; idempotencyKey?: string; timezone?: string },
) {
  const window = { windowMs: input.windowMs, site: input.site };
  return mode === 'summary'
    ? window
    : { ...window, email: input.email, idempotencyKey: input.idempotencyKey,
      ...(input.timezone?.trim() ? { timezone: normalizeReportTimezoneInput(input.timezone) } : {}) };
}

export function buildReportScopeLink(
  path: '/reports' | '/reports/template',
  input: { windowMs?: number; site?: string; idempotencyKey?: string; timezone?: string },
) {
  const query = new URLSearchParams();
  if (input.windowMs !== undefined) query.set('windowMs', String(input.windowMs));
  if (input.site) query.set('site', input.site);
  if (input.timezone?.trim()) query.set('timezone', input.timezone.trim());
  if (input.idempotencyKey) query.set('idempotencyKey', input.idempotencyKey);
  return `${path}?${query}`;
}

export type DashboardReportRunOptions = {
  site?: string;
  recipients?: string[];
  delivery?: {
    email?: {
      enabled?: boolean;
      recipients?: string[];
      useConfiguredRecipients?: boolean;
    };
  };
  context?: Partial<DashboardReportRunPayload['context']>;
};

export type DashboardReportTemplateRequestOptions = {
  timezone?: string;
  windowMinutes?: string | number;
  site?: string;
};

export type DashboardReportTemplateRequestPayload = {
  timezone?: string;
  windowMs?: number;
  site?: string;
};

function normalizeRecipients(values?: string[]) {
  if (!Array.isArray(values)) {
    return [];
  }

  return Array.from(
    new Set(
      values
        .map((value) => (typeof value === 'string' ? value.trim().toLowerCase() : ''))
        .filter((value) => Boolean(value)),
    ),
  );
}

export function buildDashboardReportRunPayload(
  options: DashboardReportRunOptions = {},
): DashboardReportRunPayload {
  const recipients = normalizeRecipients(options.delivery?.email?.recipients ?? options.recipients);
  const hasRecipients = recipients.length > 0;
  const enabled = options.delivery?.email?.enabled ?? true;
  const deliveryEmail = {
    enabled,
    ...(hasRecipients ? { recipients } : {}),
    useConfiguredRecipients: options.delivery?.email?.useConfiguredRecipients ?? true,
  };

  return {
    ...(normalizeOptionalSite(options.site) ? { site: normalizeOptionalSite(options.site) } : {}),
    email: enabled,
    ...(hasRecipients ? { recipients } : {}),
    delivery: { email: deliveryEmail },
    context: {
      source: options.context?.source ?? 'dashboard',
      trigger: options.context?.trigger ?? 'manual',
      ...(options.context?.reason ? { reason: options.context.reason } : {}),
      ...(options.context?.requestedBy ? { requestedBy: options.context.requestedBy } : {}),
    },
  };
}

export function normalizeReportTimezoneInput(value?: string) {
  const timezone = value?.trim();
  if (!timezone) return undefined;
  if (timezone.length > 120) throw new RangeError('Invalid report timezone');
  new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  return timezone;
}

function normalizeOptionalSite(value?: string) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return normalized || undefined;
}

function normalizeWindowMinutes(value?: string | number) {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  const raw = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(raw) || raw <= 0) {
    return undefined;
  }

  return Math.trunc(raw * 60_000);
}

export function buildDashboardReportTemplateRequest(
  options: DashboardReportTemplateRequestOptions = {},
): DashboardReportTemplateRequestPayload {
  const timezone = normalizeReportTimezoneInput(options.timezone);
  return {
    ...(timezone ? { timezone } : {}),
    ...(normalizeWindowMinutes(options.windowMinutes) !== undefined
      ? { windowMs: normalizeWindowMinutes(options.windowMinutes) }
      : {}),
    ...(normalizeOptionalSite(options.site) ? { site: normalizeOptionalSite(options.site) } : {}),
  };
}
