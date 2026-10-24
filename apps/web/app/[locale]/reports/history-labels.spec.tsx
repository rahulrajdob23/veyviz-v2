/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { randomUUID } from 'node:crypto';
import ReportsPage from './page';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated' }) }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'tenant/reader/session' }));
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }));
jest.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({
  access: { principalType: 'user', principalIds: ['reader'], roles: [], permissions: ['report.summary.read'] }, loading: false,
}) }));
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({ siteId: 'site-a', requestSiteId: 'site-a', ready: true }) }));
let mockUnavailable = false;
jest.mock('@/hooks/use-mock-data', () => ({ useSites: () => ({
  sites: [{ id: 'site-a', name: '  Renamed-site_01  ' }], loading: false, error: mockUnavailable ? 'Read failed' : null, stale: mockUnavailable,
}) }));

it('shows current authorized site and generation time instead of an internal filename, retaining original artifact navigation', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = global.fetch;
  const uuidDescriptor = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
  if (!globalThis.crypto.randomUUID) Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: randomUUID });
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ data: [{
    reportId: 'internal-run-a', filename: 'Veyviz_Report_internal-run-a.pdf', contentType: 'application/pdf',
    version: '0'.repeat(64), sizeBytes: 128, generatedAt: '2026-10-20T12:00:00.000Z', siteId: 'site-a', siteName: 'Old snapshot name',
  }, {
    reportId: 'aggregate-run', filename: 'aggregate.pdf', contentType: 'application/pdf',
    version: '1'.repeat(64), sizeBytes: 128, generatedAt: '2026-10-20T12:00:00.000Z', siteId: 'all',
  }, {
    reportId: 'legacy-run', filename: 'legacy.pdf', contentType: 'application/pdf',
    version: '2'.repeat(64), sizeBytes: 128, generatedAt: '2026-10-20T12:00:00.000Z',
  }] }) } as Response));
  const host = document.createElement('div');
  const root = createRoot(host);
  const render = () => root.render(<ReportsPage />);
  try {
    mockUnavailable = false;
    await act(async () => { render(); });
    const row = host.querySelector('[data-report-id="internal-run-a"]')!;
    expect(row.textContent).toContain('  Renamed-site_01  ');
    expect(row.textContent).not.toMatch(/Old snapshot name|internal-run-a|Veyviz_Report/);
    expect(row.querySelector('time')?.getAttribute('datetime')).toBe('2026-10-20T12:00:00.000Z');
    expect(row.querySelector('a')?.getAttribute('href')).toBe('/web-api/reports/internal-run-a/artifact');
    const aggregate = host.querySelector('[data-report-id="aggregate-run"]')!;
    const legacy = host.querySelector('[data-report-id="legacy-run"]')!;
    expect(aggregate.textContent).toContain('allSites');
    expect(aggregate.textContent).not.toContain('Site name unavailable');
    expect(legacy.textContent).toContain('Site name unavailable');
    expect(legacy.textContent).not.toContain('allSites');
    mockUnavailable = true;
    await act(async () => { render(); });
    expect(row.textContent).toContain('Site name unavailable');
    expect(row.textContent).not.toContain('Renamed-site_01');
    expect(aggregate.textContent).toContain('allSites');
    expect(legacy.textContent).toContain('Site name unavailable');
  } finally {
    await act(async () => { root.unmount(); });
    global.fetch = originalFetch;
    if (!uuidDescriptor) delete (globalThis.crypto as Partial<Crypto>).randomUUID;
    else Object.defineProperty(globalThis.crypto, 'randomUUID', uuidDescriptor);
  }
});
