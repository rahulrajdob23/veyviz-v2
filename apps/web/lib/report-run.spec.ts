import {
  buildDashboardReportRunPayload,
  buildDashboardReportTemplateRequest,
} from './report-run';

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
