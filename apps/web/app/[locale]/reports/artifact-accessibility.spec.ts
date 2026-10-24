/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { randomUUID } from 'node:crypto';
import { NextIntlClientProvider } from 'next-intl';
import ReportsPage from './page';
import en from '@/i18n/messages/en.json';
import ar from '@/i18n/messages/ar.json';
import { REPORTS_MESSAGES } from '@/i18n/messages/reports';
import { ANALYTICS_MESSAGES } from '@/i18n/messages/analytics';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated' }) }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'tenant/reader/session' }));
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }));
jest.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({
  access: { principalType: 'user', principalIds: ['reader'], roles: [], permissions: ['report.summary.read'] }, loading: false,
}) }));
let mockSiteId = 'site-a';
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({ siteId: mockSiteId, requestSiteId: mockSiteId, ready: true }) }));
jest.mock('@/hooks/use-mock-data', () => ({ useSites: () => ({ sites: [{ id: 'site-a', name: 'Site A' }, { id: 'site-b', name: 'Site B' }] }) }));

const artifacts = ['rpt-a', 'rpt-b'].map((reportId, index) => ({
  reportId, filename: `${reportId}.pdf`, contentType: 'application/pdf',
  version: String(index).repeat(64), sizeBytes: 128, generatedAt: '2026-10-11T12:00:00.000Z', siteId: 'site-a',
}));

async function mountReports(locale: 'en' | 'ar' = 'en') {
  const originalFetch = globalThis.fetch;
  const uuidDescriptor = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
  if (!globalThis.crypto.randomUUID) Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: randomUUID });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mockSiteId = 'site-a';
  let finishRequest!: (response: Response) => void;
  const fetchMock = jest.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('/web-api/reports/history?')) return Promise.resolve({ ok: true, json: async () => ({ data: mockSiteId === 'site-a' ? artifacts : [] }) } as Response);
    if (url.endsWith('/artifact/refresh')) return new Promise<Response>(resolve => { finishRequest = resolve; });
    throw new Error(`Unexpected endpoint: ${url}`);
  });
  globalThis.fetch = fetchMock;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const base = locale === 'en' ? en : ar;
  const messages = { ...base,
    reports: { ...base.reports, page: { ...base.reports.page, ...REPORTS_MESSAGES[locale].reports.page } },
    analytics: { ...base.analytics, page: { ...base.analytics.page, incidentPeriod: ANALYTICS_MESSAGES[locale].page.incidentPeriod } },
  };
  const render = () => root.render(React.createElement(NextIntlClientProvider, {
    locale, messages, timeZone: 'UTC', onError: error => { throw error; }, children: React.createElement(ReportsPage),
  }));
  await act(async () => { render(); });
  const row = (id: string) => container.querySelector<HTMLElement>(`[data-report-id="${id}"]`)!;
  const trigger = row('rpt-b').querySelector<HTMLButtonElement>('button')!;
  const status = () => row('rpt-b').querySelector<HTMLElement>('[role="status"]')!;
  return {
    container, trigger, status, fetchMock,
    async start() {
      trigger.focus();
      await act(async () => { trigger.click(); trigger.click(); });
      // Model the browser-observed body focus; jsdom cannot blur a disabled button.
      const bodyTabIndex = document.body.getAttribute('tabindex');
      try {
        document.body.setAttribute('tabindex', '-1');
        document.body.focus();
      } finally {
        if (bodyTabIndex === null) document.body.removeAttribute('tabindex');
        else document.body.setAttribute('tabindex', bodyTabIndex);
      }
      expect(document.activeElement).toBe(document.body);
    },
    async finish(ok = true) {
      await act(async () => { finishRequest({ ok, json: async () => ({ ...artifacts[1], href: '/web-api/reports/rpt-b/artifact' }) } as Response); });
    },
    async removeRows() {
      mockSiteId = 'site-b';
      await act(async () => { render(); });
    },
    async cleanup() {
      await act(async () => { root.unmount(); });
      container.remove(); globalThis.fetch = originalFetch;
      if (!uuidDescriptor) delete (globalThis.crypto as Partial<Crypto>).randomUUID;
      else Object.defineProperty(globalThis.crypto, 'randomUUID', uuidDescriptor);
    },
  };
}

it.each(['en', 'ar'] as const)('announces checking/success and restores the correct reenabled row in %s', async locale => {
  const ui = await mountReports(locale);
  try {
    await ui.start();
    expect(ui.trigger.disabled).toBe(true);
    expect(ui.trigger.getAttribute('aria-busy')).toBe('true');
    expect(ui.status().textContent).toBe(REPORTS_MESSAGES[locale].reports.page.artifactChecking);
    expect(ui.trigger.getAttribute('aria-describedby')).toBe(ui.status().id);
    expect(ui.fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/artifact/refresh'))).toHaveLength(1);
    await ui.finish();
    expect(ui.trigger.disabled).toBe(false);
    expect(ui.trigger.getAttribute('aria-busy')).toBe('false');
    expect(document.activeElement).toBe(ui.trigger);
    expect(ui.status().getAttribute('aria-live')).toBe('polite');
    expect(ui.status().getAttribute('aria-atomic')).toBe('true');
    expect(ui.status().textContent).toBe(REPORTS_MESSAGES[locale].reports.page.artifactAvailable);
    expect(ui.container.querySelector('[data-report-id="rpt-a"] [role="status"]')?.textContent).toBe('');
  } finally { await ui.cleanup(); }
});

it('preserves the unavailable error announcement and restores the row after failure', async () => {
  const ui = await mountReports();
  try {
    await ui.start(); await ui.finish(false);
    expect(ui.trigger.disabled).toBe(false);
    expect(document.activeElement).toBe(ui.trigger);
    expect(ui.status().textContent).toBe(REPORTS_MESSAGES.en.reports.page.artifactUnavailable);
    expect(ui.status().getAttribute('role')).toBe('status');
  } finally { await ui.cleanup(); }
});

it.each(['focus', 'pointer'])('does not steal focus after deliberate %s movement, even when focus ends on body', async movement => {
  const ui = await mountReports();
  try {
    await ui.start();
    if (movement === 'focus') {
      const input = ui.container.querySelector<HTMLInputElement>('input')!;
      input.focus(); input.blur();
    } else document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(document.activeElement).toBe(document.body);
    await ui.finish();
    expect(document.activeElement).toBe(document.body);
    expect(ui.status().textContent).toBe(REPORTS_MESSAGES.en.reports.page.artifactAvailable);
  } finally { await ui.cleanup(); }
});

it('ignores an old completion after a scope rerender removes the row', async () => {
  const ui = await mountReports();
  try {
    await ui.start(); await ui.removeRows();
    expect(ui.trigger.isConnected).toBe(false);
    const input = ui.container.querySelector<HTMLInputElement>('input')!;
    input.focus();
    await ui.finish();
    expect(document.activeElement).toBe(input);
    expect(ui.container.querySelectorAll('[data-report-id]')).toHaveLength(0);
    expect(ui.container.textContent).not.toContain(REPORTS_MESSAGES.en.reports.page.artifactAvailable);
    expect(ui.container.textContent).not.toContain(REPORTS_MESSAGES.en.reports.page.artifactUnavailable);
  } finally { await ui.cleanup(); }
});
