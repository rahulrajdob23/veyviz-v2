export type SiteReportingTimeForm = {
  ianaTimezone: string;
  businessDayStartsAt: string;
  expectedPolicyVersion: number;
};

export function isValidIanaTimezone(value: string) {
  const timezone = value.trim();
  if (!timezone || /^[+-]/.test(timezone)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone }).format(0);
    return true;
  } catch {
    return false;
  }
}

export function isValidBusinessDayStart(value: string) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function buildSiteReportingTimeInput(form: SiteReportingTimeForm) {
  if (
    !isValidIanaTimezone(form.ianaTimezone) ||
    !isValidBusinessDayStart(form.businessDayStartsAt)
  ) {
    return null;
  }
  return {
    ianaTimezone: form.ianaTimezone.trim(),
    businessDayStartsAt: form.businessDayStartsAt,
    boundaryDisambiguation: 'reject' as const,
    expectedPolicyVersion: form.expectedPolicyVersion,
  };
}
