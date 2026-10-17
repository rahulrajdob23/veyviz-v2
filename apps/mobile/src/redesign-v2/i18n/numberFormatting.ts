export function numberFormatLocale(requested: string | undefined, activeLocale: string): string {
  const locale = requested || activeLocale;
  return (locale === 'en' || locale === 'ar') && activeLocale.toLowerCase().startsWith(`${locale}-`)
    ? activeLocale : locale;
}

// Arabic display digits are explicit across ICU versions; retain an explicit locale numbering preference.
export function localeNumbering(locale: string): { numberingSystem?: string } {
  return /^ar(?:-|$)/i.test(locale) && !/-u-(?:.*-)?nu-/i.test(locale) ? { numberingSystem: 'arab' } : {};
}
