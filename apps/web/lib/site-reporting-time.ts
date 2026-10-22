export type SiteReportingTimeForm = {
  ianaTimezone: string;
  businessDayStartsAt: string;
  expectedPolicyVersion: number;
};

export function siteSaveErrorKey(status: number) {
  if (status === 401) return 'errorSession' as const;
  if (status === 403) return 'errorPermission' as const;
  if (status === 409) return 'errorConflict' as const;
  if (status === 400 || status === 422) return 'errorValidation' as const;
  if (status >= 500) return 'errorUnavailable' as const;
  return 'errorSave' as const;
}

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
