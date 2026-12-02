/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { randomUUID } from 'node:crypto';
import ReportsPage from './page';
import ReportTemplatePage from './template/page';
import { enterpriseReportFixture } from '@/tests/e2e/helpers/enterprise-report-fixture';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
let mockStatus = 'authenticated';
let mockScope: string | null = 'tenant-a/user-a/session-a';
let mockSite = 'site-a';
let mockSiteReady = true;
const mockToast = jest.fn();
const mockRecoverSavedRun = jest.fn();
let mockReportAiAvailable = false;
const mockBrowserRequests: Record<string, unknown>[] = [];
jest.mock('@/lib/report-browser-summary', () => {
  const actual = jest.requireActual('@/lib/report-browser-summary');
  return { ...actual, supportsBrowserReportAi: () => mockReportAiAvailable,
    populateBrowserReport: (input: { request: Record<string, unknown> }) => {
      if (!mockReportAiAvailable) return actual.populateBrowserReport(input);
      mockBrowserRequests.push(input.request);
      return Promise.resolve(null);
    } };
});
jest.mock('@/lib/report-run-recovery', () => ({ recoverSavedReportRun: (...args: unknown[]) => mockRecoverSavedRun(...args) }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { tenant: 'tenant-a' }, status: mockStatus }) }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }));
jest.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mockToast }) }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({
  access: { principalType: 'user', principalIds: ['reader'], roles: [], permissions: [
    'report.summary.read', 'report.jobs.execute', 'report.template_data.read', 'report.recipients.read',
  ] }, loading: false,
}) }));
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({
  siteId: mockSite, requestSiteId: mockSite, ready: mockSiteReady,
}) }));
jest.mock('@/hooks/use-mock-data', () => ({ useSites: () => ({
  sites: [{ id: 'site-a', name: 'Site A' }, { id: 'site-b', name: 'Site B' }], loading: false,
}) }));

const artifact = {
  reportId: 'old-report', filename: 'old-report.pdf', contentType: 'application/pdf',
  version: 'a'.repeat(64), sizeBytes: 128, generatedAt: '2026-10-24T00:00:00.000Z', siteId: 'site-a',
};
const preview = (id: string) => ({ data: {
  ...enterpriseReportFixture, meta: { ...enterpriseReportFixture.meta, reportId: id },
}, html: `<html><body>${id}</body></html>` });

async function mount(Page: typeof ReportsPage) {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mockStatus = 'authenticated'; mockScope = 'tenant-a/user-a/session-a'; mockSite = 'site-a'; mockSiteReady = true;
  mockToast.mockClear();
  mockRecoverSavedRun.mockReset().mockResolvedValue(null);
  mockReportAiAvailable = false; mockBrowserRequests.length = 0;
  const originalFetch = globalThis.fetch;
  const uuidDescriptor = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
  if (!globalThis.crypto.randomUUID) Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: randomUUID });
  const requests: { url: string; body?: string; signal?: AbortSignal | null; finish: (payload: unknown, ok?: boolean, status?: number, raw?: string) => void }[] = [];
  globalThis.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>(resolve => {
    // Deliberately ignore cancellation to exercise the captured-lifetime response guard.
    requests.push({ url: String(input), body: typeof init?.body === 'string' ? init.body : undefined, signal: init?.signal, finish: (payload, ok = true, status = ok ? 200 : 403, raw) => resolve({
      ok, status, json: async () => payload, text: async () => raw ?? JSON.stringify(payload),
    } as Response) });
  }));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const render = async () => { await act(async () => { root.render(<Page />); }); };
  await render();
  const request = (suffix: string) => requests.filter(row => row.url.includes(suffix)).at(-1)!;
  const finish = async (row: ReturnType<typeof request>, payload: unknown, ok = true, status?: number, raw?: string) => {
    await act(async () => { row.finish(payload, ok, status, raw); });
  };
  const click = async (label: string) => {
    const button = Array.from(container.querySelectorAll('button')).find(row => row.textContent === label)!;
    expect(button).toBeDefined();
    await act(async () => { button.click(); });
  };
  return { container, requests, request, finish, click, render, async cleanup() {
    await act(async () => { root.unmount(); });
    container.remove(); globalThis.fetch = originalFetch;
    if (!uuidDescriptor) delete (globalThis.crypto as Partial<Crypto>).randomUUID;
    else Object.defineProperty(globalThis.crypto, 'randomUUID', uuidDescriptor);
  } };
}

const changes = [
  ['tenant change', 'tenant-b/user-a/session-b'],
  ['same-tenant user change', 'tenant-a/user-b/session-b'],
  ['same-account new session', 'tenant-a/user-a/session-b'],
] as const;

it('keeps a failed device summary and subsequent PDF generation on the same frozen run key', async () => {
  const ui = await mount(ReportsPage);
  try {
    mockReportAiAvailable = true;
    await ui.click('loadSummary');
    const fallback = ui.request('/template-data?');
    const query = new URL(fallback.url, 'https://staging.veyviz.com').searchParams;
    const preparedKey = mockBrowserRequests[0].idempotencyKey;
    expect(query.get('idempotencyKey')).toBe(preparedKey);
    expect(query.get('site')).toBe('site-a');
    expect(query.get('windowMs')).toBe(String(mockBrowserRequests[0].windowMs));
    expect(ui.requests.some(row => row.url.endsWith('/summary'))).toBe(false);
    await ui.finish(fallback, preview('prepared-run'));
    expect(ui.container.textContent).toContain(enterpriseReportFixture.summary.text);
    await ui.click('run');
    const run = ui.request('/run');
    expect(JSON.parse(run.body!).idempotencyKey).toBe(preparedKey);
    await ui.finish(run, { reportId: 'prepared-run', delivery: { email: { requested: false } } });
    expect(ui.container.textContent).toContain('stateReady');
  } finally { await ui.cleanup(); }
});

it('ignores a late frozen summary fallback after the authenticated scope changes', async () => {
  const ui = await mount(ReportsPage);
  try {
    mockReportAiAvailable = true;
    await ui.click('loadSummary');
    const fallback = ui.request('/template-data?');
    mockScope = 'tenant-b/user-a/session-b';
    await ui.render();
    expect(fallback.signal?.aborted).toBe(true);
    await ui.finish(fallback, preview('old-prepared-run'));
    expect(ui.container.textContent).not.toContain(enterpriseReportFixture.summary.text);
  } finally { await ui.cleanup(); }
});

it('recovers a committed run after a plain-text 504 without another POST or a delivery claim', async () => {
  const ui = await mount(ReportsPage);
  try {
    mockRecoverSavedRun.mockResolvedValue(artifact);
    await ui.click('run');
    await ui.finish(ui.request('/run'), {}, false, 504, 'upstream request timeout');
    expect(mockRecoverSavedRun).toHaveBeenCalledWith('tenant-a', expect.any(String), 'site-a', expect.any(Function), expect.any(AbortSignal));
    expect(ui.requests.filter(row => row.url.endsWith('/run'))).toHaveLength(1);
    expect(ui.container.textContent).toContain('stateReady');
    expect(ui.container.textContent).not.toContain('runFailed');
    expect(mockToast).not.toHaveBeenCalled();
  } finally { await ui.cleanup(); }
});

it('keeps an ambiguous result unconfirmed if the recovery read fails', async () => {
  const ui = await mount(ReportsPage);
  try {
    mockRecoverSavedRun.mockRejectedValue(new Error('history unavailable'));
    await ui.click('run');
    await ui.finish(ui.request('/run'), {}, false, 504, 'upstream request timeout');
    expect(ui.container.textContent).toContain('runUnconfirmed');
    expect(ui.container.textContent).not.toMatch(/stateCouldNotSend|stateReady/);
    expect(ui.requests.filter(row => row.url.endsWith('/run'))).toHaveLength(1);
  } finally { await ui.cleanup(); }
});

it('ignores recovery from a previous authenticated scope and never recovers an authorization refusal', async () => {
  const ui = await mount(ReportsPage);
  try {
    let complete!: (value: typeof artifact) => void;
    mockRecoverSavedRun.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
    await ui.click('run');
    await ui.finish(ui.request('/run'), {}, false, 504, 'upstream request timeout');
    mockScope = 'tenant-b/user-a/session-b';
    await ui.render();
    await act(async () => { complete(artifact); });
    expect(ui.container.textContent).not.toMatch(/old-report|stateReady/);
    mockRecoverSavedRun.mockClear();
    await ui.click('run');
    await ui.finish(ui.request('/run'), {}, false, 403, 'denied');
    expect(mockRecoverSavedRun).not.toHaveBeenCalled();
    expect(ui.container.textContent).toContain('runFailed');
  } finally { await ui.cleanup(); }
});

it.each(changes)('clears PDF history and summary and ignores prior-login actions on %s', async (_, nextScope) => {
  const ui = await mount(ReportsPage);
  try {
    await ui.finish(ui.request('/history?'), { data: [artifact] });
    await ui.click('loadSummary');
    await ui.finish(ui.request('/summary'), { display: { text: 'old summary' } });
    expect(ui.container.textContent).toContain('old summary');
    await ui.click('loadSummary');
    const oldSummary = ui.request('/summary');
    await ui.click('refreshArtifact');
    const oldArtifact = ui.request('/artifact/refresh');
    mockScope = nextScope;
    await ui.render();
    expect(ui.container.querySelector('[data-report-id="old-report"]')).toBeNull();
    expect(ui.container.textContent).not.toContain('old summary');
    expect(oldSummary.signal?.aborted).toBe(true);
    expect(oldArtifact.signal?.aborted).toBe(true);
    await ui.finish(oldSummary, { display: { text: 'late old summary' } });
    await ui.finish(oldArtifact, { ...artifact, href: '/web-api/reports/old-report/artifact' });
    expect(ui.container.textContent).not.toMatch(/late old summary|artifactAvailable/);
    await ui.finish(ui.request('/history?'), { data: [] });
    await ui.click('loadSummary');
    await ui.finish(ui.request('/summary'), { display: { text: 'current summary' } });
    expect(ui.container.textContent).toContain('current summary');
  } finally { await ui.cleanup(); }
});

it('prints only the loaded current preview', async () => {
  const ui = await mount(ReportTemplatePage);
  const printButtons = () => Array.from(ui.container.querySelectorAll('button')).filter(row => row.textContent === 'print');
  const printIsDisabled = () => expect(printButtons().map(button => button.disabled)).toEqual([true, true]);
  const selectTab = async (label: string) => {
    const tab = Array.from(ui.container.querySelectorAll('[role="tab"]')).find(row => row.textContent === label)!;
    await act(async () => { tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); });
    expect(tab.getAttribute('aria-selected')).toBe('true');
  };
  const loadFrame = async (frame: HTMLIFrameElement) => {
    const print = jest.spyOn(frame.contentWindow!, 'print').mockImplementation(() => {});
    await act(async () => { frame.dispatchEvent(new Event('load')); });
    expect(printButtons().map(button => button.disabled)).toEqual([false, false]);
    return print;
  };
  try {
    printIsDisabled();
    await ui.finish(ui.request('/template-data'), preview('first-report'));
    const firstFrame = ui.container.querySelector('iframe')!;
    const firstPrint = await loadFrame(firstFrame);
    await ui.click('print');
    expect(firstPrint).toHaveBeenCalledTimes(1);

    await selectTab('reviewTab');
    expect(ui.container.querySelector('iframe')).toBeNull();
    printIsDisabled();
    await ui.click('print');
    expect(firstPrint).toHaveBeenCalledTimes(1);

    await selectTab('previewTab');
    const reopenedFrame = ui.container.querySelector('iframe')!;
    expect(reopenedFrame).not.toBe(firstFrame);
    const reopenedPrint = await loadFrame(reopenedFrame);

    await ui.click('refresh');
    printIsDisabled();
    await act(async () => { reopenedFrame.dispatchEvent(new Event('load')); });
    printIsDisabled();
    await ui.click('print');
    expect(reopenedPrint).not.toHaveBeenCalled();

    await ui.finish(ui.request('/template-data'), preview('next-report'));
    const nextFrame = ui.container.querySelector('iframe')!;
    expect(nextFrame).not.toBe(reopenedFrame);
    expect(nextFrame.getAttribute('srcdoc')).toContain('next-report');
    const nextPrint = await loadFrame(nextFrame);
    await ui.click('print');
    expect(nextPrint).toHaveBeenCalledTimes(1);
    expect(reopenedPrint).not.toHaveBeenCalled();
  } finally {
    await ui.cleanup();
  }
});

it.each(changes)('removes preview HTML/facts/print state and rejects a late preview on %s', async (_, nextScope) => {
  const ui = await mount(ReportTemplatePage);
  try {
    await ui.finish(ui.request('/template-data'), preview('old-preview'));
    expect(ui.container.querySelector('iframe')?.getAttribute('srcdoc')).toContain('old-preview');
    await ui.click('refresh');
    const oldRequest = ui.request('/template-data');
    mockScope = nextScope;
    await ui.render();
    expect(ui.container.querySelector('iframe')).toBeNull();
    expect(ui.container.textContent).not.toContain('old-preview');
    expect(Array.from(ui.container.querySelectorAll('button')).filter(row => row.textContent === 'print').every(row => row.disabled)).toBe(true);
    expect(oldRequest.signal?.aborted).toBe(true);
    await ui.finish(ui.request('/template-data'), preview('current-preview'));
    await ui.finish(oldRequest, preview('late-old-preview'));
    expect(ui.container.querySelector('iframe')?.getAttribute('srcdoc')).toContain('current-preview');
    expect(ui.container.textContent).not.toContain('late-old-preview');
    await ui.click('refresh');
    await ui.finish(ui.request('/template-data'), {}, false);
    expect(ui.container.querySelector('iframe')).toBeNull();
    expect(ui.container.textContent).not.toContain('current-preview');
  } finally { await ui.cleanup(); }
});

it('keeps history hidden through logout and rejects a delayed response after returning to the same lifetime key', async () => {
  const ui = await mount(ReportsPage);
  try {
    const oldHistory = ui.request('/history?');
    mockStatus = 'unauthenticated'; mockScope = null;
    await ui.render();
    expect(ui.container.querySelector('[data-testid="report-artifact-history"]')).toBeNull();
    mockStatus = 'authenticated'; mockScope = 'tenant-a/user-a/session-a';
    await ui.render();
    await ui.finish(ui.request('/history?'), { data: [] });
    await ui.finish(oldHistory, { data: [artifact] });
    expect(ui.container.querySelector('[data-report-id="old-report"]')).toBeNull();
    expect(oldHistory.signal?.aborted).toBe(true);
    expect(mockToast).not.toHaveBeenCalled();
  } finally { await ui.cleanup(); }
});

it('discards a pending generation result and its toast after same-account reauthentication', async () => {
  const ui = await mount(ReportsPage);
  try {
    await ui.click('run');
    const oldRun = ui.request('/run');
    mockScope = 'tenant-a/user-a/session-b';
    await ui.render();
    await ui.finish(oldRun, { reportId: 'prior-login-run', delivery: { email: { requested: false } } });
    expect(oldRun.signal?.aborted).toBe(true);
    expect(ui.container.textContent).not.toMatch(/prior-login-run|stateReady/);
    expect(mockToast).not.toHaveBeenCalled();
    await ui.click('run');
    await ui.finish(ui.request('/run'), { reportId: 'current-run', delivery: { email: { requested: false } } });
    expect(ui.container.textContent).toContain('current-run');
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'reportCreatedTitle' }));
  } finally { await ui.cleanup(); }
});

it.each([ReportsPage, ReportTemplatePage])('suspends requests while authenticated identity or site authority is unresolved', async Page => {
  const ui = await mount(Page);
  try {
    mockScope = null;
    await ui.render();
    const count = ui.requests.length;
    expect(ui.container.querySelector('iframe, [data-testid="report-artifact-history"]')).toBeNull();
    mockScope = 'tenant-a/user-a/session-a'; mockSite = 'unverified-site'; mockSiteReady = false;
    await ui.render();
    expect(ui.requests).toHaveLength(count);
    expect(ui.container.querySelector('iframe, [data-testid="report-artifact-history"]')).toBeNull();
  } finally { await ui.cleanup(); }
});
