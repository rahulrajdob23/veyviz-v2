import { reportEn } from './en/report';
import { reportAr } from './ar/report';

// Translate only known generated copy; identifiers, numbers and owner/user text stay intact.
export function localizeReportGeneratedText(text: string, locale: string): string {
  if (locale !== 'ar') return text;
  let result = text;
  for (const key of Object.keys(reportEn.generated) as Array<keyof typeof reportEn.generated>) {
    result = result.split(reportEn.generated[key]).join(reportAr.generated[key]);
  }
  return result;
}
