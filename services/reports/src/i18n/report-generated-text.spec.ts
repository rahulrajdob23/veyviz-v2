import { localizeReportGeneratedText } from './report-generated-text';
import { reportEn } from './en/report';
import { reportAr } from './ar/report';

it('localizes every generated quality warning without changing adjacent facts', () => {
  for (const key of Object.keys(reportEn.generated) as Array<keyof typeof reportEn.generated>) {
    const input = `C-001 0 / 2 50% ${reportEn.generated[key]} camera-01`;
    expect(localizeReportGeneratedText(input, 'ar')).toBe(`C-001 0 / 2 50% ${reportAr.generated[key]} camera-01`);
    expect(localizeReportGeneratedText(input, 'en')).toBe(input);
  }
});

it('does not translate unknown owner or user content', () => {
  const input = 'Tenant name Complete; owner reason_code; Report 123';
  expect(localizeReportGeneratedText(input, 'ar')).toBe(input);
});
