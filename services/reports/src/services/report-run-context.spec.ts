import { normalizeReportRunContext, toReportLocaleContext } from './report-run-context';
import { ReportDataSchema, ReportTemplateDataSchema } from './report-contract';

describe('report-run-context', () => {
  it('normalizes legacy locale hints across root, user, and tenant fields', () => {
    const context = toReportLocaleContext({
      locale: '  ',
      preferredLanguage: '  ',
      language: '  ',
      user: {
        locale: ' ar ',
        preferredLanguage: ' ar-EG ',
        language: ' ar ',
      },
      tenant: {
        locale: '  ',
        preferredLanguage: '  ',
        language: '  ',
        defaultLocale: ' en-US ',
        defaultLanguage: ' en-US ',
      },
    });

    expect(context).toEqual({
      locale: 'ar',
      preferredLanguage: 'ar-EG',
      language: 'ar',
      user: {
        locale: 'ar',
        preferredLanguage: 'ar-EG',
        language: 'ar',
      },
      tenant: {
        defaultLocale: 'en-US',
        defaultLanguage: 'en-US',
      },
    });
  });

  it('prefers explicit top-level locale fields when both old and new forms are present', () => {
    const context = toReportLocaleContext({
      locale: 'en',
      preferredLanguage: 'en-US',
      language: 'en',
      user: {
        locale: 'ar',
        preferredLanguage: 'ar-EG',
        language: 'ar',
      },
      tenant: {
        locale: 'ar',
        defaultLocale: 'ar-EG',
      },
    });

    expect(context.locale).toBe('en');
    expect(context.preferredLanguage).toBe('en-US');
    expect(context.language).toBe('en');
  });

  it('trims identifiers and drops empty nested locale objects', () => {
    const context = normalizeReportRunContext({
      tenantId: ' tenant-1 ',
      internalToken: ' token-1 ',
      user: {
        locale: '   ',
      },
      tenant: {
        locale: '   ',
        defaultLanguage: '   ',
      },
    });

    expect(context).toEqual({
      tenantId: 'tenant-1',
      internalToken: 'token-1',
    });
  });

  it('preserves passthrough metadata while normalizing report context fields', () => {
    const context = normalizeReportRunContext({
      reportRunId: ' rpt-20260417-01 ',
      tenantId: ' tenant-1 ',
      site: ' site-a ',
      siteName: ' Site A Campus ',
      siteLocation: ' Level 1 ',
      preparedFor: ' Operations Team ',
      locale: ' en-US ',
      timezone: ' Asia/Calcutta ',
      from: ' 2026-04-17T01:00:00.000Z ',
      to: ' 2026-04-17T02:00:00.000Z ',
      generatedAt: ' 2026-04-17T02:00:00.000Z ',
      user: {
        locale: ' ar ',
        timezone: ' Asia/Calcutta ',
      },
      tenant: {
        locale: ' en-US ',
        defaultLocale: '  ',
        defaultLanguage: ' en-GB ',
        region: ' apac ',
      },
      correlationId: ' corr-123 ',
    });

    expect(context).toEqual({
      reportRunId: 'rpt-20260417-01',
      tenantId: 'tenant-1',
      site: 'site-a',
      siteName: 'Site A Campus',
      siteLocation: 'Level 1',
      preparedFor: 'Operations Team',
      locale: 'en-US',
      timezone: 'Asia/Calcutta',
      from: '2026-04-17T01:00:00.000Z',
      to: '2026-04-17T02:00:00.000Z',
      generatedAt: '2026-04-17T02:00:00.000Z',
      user: {
        locale: 'ar',
        timezone: ' Asia/Calcutta ',
      },
      tenant: {
        locale: 'en-US',
        defaultLanguage: 'en-GB',
        region: ' apac ',
      },
      correlationId: ' corr-123 ',
    });
  });

  it('keeps the canonical report data schema aliased to the template schema', () => {
    expect(ReportDataSchema).toBe(ReportTemplateDataSchema);
  });

  it('accepts optional report evidence metadata in the canonical report data schema', () => {
    const parsed = ReportDataSchema.pick({ evidence: true }).parse({
      evidence: {
        schemaVersion: 'veyviz.reportEvidence.v1',
        sources: [
          {
            id: 'E-001',
            label: 'Camera health snapshot',
            kind: 'aggregate',
            generatedAt: '2026-04-17T12:00:00.000Z',
            tenantId: 'tenant-1',
            site: 'site-a',
            fields: ['cameraId', 'status'],
            recordCount: 2,
          },
        ],
        claims: [
          {
            id: 'C-001',
            text: '1 of 2 cameras were offline at report end.',
            type: 'metric',
            evidenceIds: ['E-001'],
            status: 'supported',
          },
        ],
        coverage: {
          supported: 1,
          partial: 0,
          unavailable: 0,
        },
        warnings: [],
      },
    });

    expect(parsed.evidence?.sources[0].id).toBe('E-001');
  });
});
