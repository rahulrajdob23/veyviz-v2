import regionsByTimezone from './site-timezone-regions.json';
import { isValidIanaTimezone } from './site-reporting-time';

// Country metadata: IANA tzdb zone1970.tab (public domain), retrieved 2026-10-22.
// https://data.iana.org/time-zones/tzdb/zone1970.tab
// Keep stored IANA identifiers intact; never replace them with a fixed UTC offset.
export function getSiteTimezoneOptions(locale: string) {
  const regions = new Intl.DisplayNames([locale], { type: 'region' });
  const supported = (Intl as typeof Intl & {
    supportedValuesOf?: (key: 'timeZone') => string[];
  }).supportedValuesOf?.('timeZone') ?? [];
  const countryAliases: Record<string, string> = { GB: 'UK', AE: 'UAE', US: 'USA' };
  const metadata = regionsByTimezone as Record<string, string[]>;
  return [...new Set(['UTC', ...Object.keys(metadata), ...supported])]
    .filter(isValidIanaTimezone)
    .map((value) => {
      const countries = (metadata[value] ?? [])
        .map((code) => `${regions.of(code) ?? code}${countryAliases[code] ? ` (${countryAliases[code]})` : ''}`)
        .join(', ');
      const city = value.split('/').slice(1).join(' / ').replaceAll('_', ' ');
      return { value, label: [countries, city, value].filter(Boolean).join(' — ') };
    })
    .sort((a, b) => a.label.localeCompare(b.label, locale));
}
