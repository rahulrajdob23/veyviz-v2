import {
  buildDashboardReportRunPayload,
  buildDashboardReportTemplateRequest,
  buildReportPageRequest,
  buildReportScopeLink,
  normalizeReportTimezoneInput,
} from './report-run';

it('carries the same requested scope and run key between preview and generation', () => {
  const scope = { windowMs: 60_000, site: 'north & east', idempotencyKey: 'preview-report-123', timezone: 'America/New_York' };
  for (const path of ['/reports', '/reports/template'] as const) {
    const link = new URL(buildReportScopeLink(path, scope), 'https://example.test');
    expect(link.pathname).toBe(path);
    expect(Object.fromEntries(link.searchParams)).toEqual({ ...scope, windowMs: '60000' });
  }
});

it('sends only window fields to summary and preserves a run retry key', () => {
  const input = {
    windowMs: 60000,
    site: 'site-a',
    email: true,
    idempotencyKey: 'report-retry-123',
  };
  expect(buildReportPageRequest('summary', input)).toEqual({ windowMs: 60000, site: 'site-a' });
  expect(buildReportPageRequest('run', input)).toEqual(input);
});

describe('buildDashboardReportRunPayload', () => {
  it('always requests email delivery for dashboard-triggered reports', () => {
    expect(buildDashboardReportRunPayload()).toEqual({
      email: true,
      delivery: {
        email: {
          enabled: true,
          useConfiguredRecipients: true,
        },
      },
      context: {
        source: 'dashboard',
        trigger: 'manual',
      },
    });
  });

  it('allows explicit recipients and context metadata while preserving dashboard defaults', () => {
    expect(
      buildDashboardReportRunPayload({
        site: '  north-campus  ',
        recipients: [' Ops@example.com ', 'ops@example.com', 'alerts@example.com'],
        context: {
          reason: 'Nightly ops review',
          requestedBy: 'alice@example.com',
        },
        delivery: {
          email: {
            useConfiguredRecipients: false,
          },
        },
      }),
    ).toEqual({
      site: 'north-campus',
      email: true,
      recipients: ['ops@example.com', 'alerts@example.com'],
      delivery: {
        email: {
          enabled: true,
          recipients: ['ops@example.com', 'alerts@example.com'],
          useConfiguredRecipients: false,
        },
      },
      context: {
        source: 'dashboard',
        trigger: 'manual',
        reason: 'Nightly ops review',
        requestedBy: 'alice@example.com',
      },
    });
  });

  it('omits an empty site instead of generating a misleading cross-site people report', () => {
    expect(buildDashboardReportRunPayload({ site: '   ' })).not.toHaveProperty('site');
  });

  it('normalizes preview request inputs for the HTML template surface', () => {
    expect(
      buildDashboardReportTemplateRequest({
        windowMinutes: ' 90 ',
        site: '  north-campus  ',
      }),
    ).toEqual({
      windowMs: 5_400_000,
      site: 'north-campus',
    });
  });

  it('drops invalid preview request inputs instead of forwarding bad values', () => {
    expect(
      buildDashboardReportTemplateRequest({
        windowMinutes: 'not-a-number',
        site: '   ',
      }),
    ).toEqual({});
  });
});

it('chosen timezone stays in preview and generation, summary remains window-only and invalid timezone is not defaulted', () => {
 const input={windowMs:60000,site:'site-a',email:false,idempotencyKey:'preview-report-123',timezone:'America/New_York'};
 expect(buildReportPageRequest('run',input)).toEqual(input);
 expect(buildReportPageRequest('summary',input)).toEqual({windowMs:60000,site:'site-a'});
 expect(buildDashboardReportTemplateRequest({windowMinutes:'1',site:'site-a',timezone:' America/New_York '})).toEqual({windowMs:60000,site:'site-a',timezone:'America/New_York'});
 expect(normalizeReportTimezoneInput('')).toBeUndefined();
 expect(()=>buildDashboardReportTemplateRequest({timezone:'Invalid/Nowhere'})).toThrow(RangeError);
 expect(()=>buildReportPageRequest('run',{timezone:'Invalid/Nowhere'})).toThrow(RangeError);
});
