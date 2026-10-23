/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import SettingsPage from './page';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
const mockSession = { status: 'authenticated', data: { tenant: 'tenant-a', subject: 'actor-a', user: { email: 'actor@example.test' } } };
const mockAccess = { principalType: 'user', principalIds: ['actor-a'], roles: ['admin'], permissions: ['alerts.types.configure', 'alerts.read', 'report.recipients.read'] };
const mockCopy: Record<string, string> = { 'manager.deleteCancel': 'Cancel', 'manager.discardDraft': 'Discard draft', 'manager.draftConflict': 'This alert type changed on the server.' };
const mockTranslate = (key: string) => mockCopy[key] ?? key;
jest.mock('next-auth/react', () => ({ useSession: () => mockSession }));
jest.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => mockTranslate }));
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: mockAccess, loading: false, error: null }) }));
jest.mock('@/components/providers/menu-config-provider', () => ({ useMenuConfig: () => ({ topLevel: { lnpr: false, reports: false } }) }));
jest.mock('@/components/layout/menu-route-gate', () => ({ MenuRouteGate: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/components/pwa/pwa-install-entry', () => ({ PwaInstallEntry: () => null }));
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));
jest.mock('@/hooks/use-mock-data', () => ({ useSites: () => ({ sites: [], loading: false }), useAgents: () => ({ agents: [] }), useInventoryCameras: () => ({ cameras: [] }) }));
jest.mock('@/hooks/use-report-recipients-offline', () => ({ useReportRecipientsOffline: () => ({ emails: [], recipientSites: [], loading: false, saving: false, pendingSync: false, queueCount: 0, loadRecipients: jest.fn(), saveRecipients: jest.fn() }) }));
jest.mock('@/components/alerts/alert-scope-picker', () => ({ AlertScopePicker: () => null, summarizeAlertScope: () => 'All resources' }));
jest.mock('@/components/ui/dialog', () => {
  const runtimeReact = jest.requireActual('react');
  const Box = ({ children }: { children: React.ReactNode }) => runtimeReact.createElement('div', null, children);
  return { Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? runtimeReact.createElement('div', { role: 'dialog' }, children) : null, DialogContent: Box, DialogDescription: Box, DialogFooter: Box, DialogHeader: Box, DialogTitle: Box };
});
jest.mock('@/components/ui/select', () => {
  const runtimeReact = jest.requireActual('react');
  const Box = ({ children }: { children: React.ReactNode }) => runtimeReact.createElement('div', null, children);
  return { Select: Box, SelectContent: Box, SelectItem: Box, SelectTrigger: Box, SelectValue: () => null };
});

const savedRow = { id: 'type-a', key: 'custom_draft', label: 'Draft scenario', category: 'operational', defaultSeverity: 'medium', enabled: true, isDefault: false, description: 'Saved description', notifications: { email: [], whatsapp: [] } };
const originalFetch = globalThis.fetch;
const key = 'veyviz:settings:taxonomy-draft:v1';

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.clear();
  document.documentElement.lang = 'en';
  mockSession.data.subject = 'actor-a'; mockAccess.principalIds = ['actor-a'];
  mockAccess.permissions = ['alerts.types.configure', 'alerts.read', 'report.recipients.read'];
  globalThis.fetch = jest.fn(async (url) => ({ ok: true, json: async () => String(url).includes('/alert-types') ? [savedRow] : { recipients: [] } } as Response));
});
afterEach(() => { globalThis.fetch = originalFetch; });

async function mount() {
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(SettingsPage)); });
  return { container, root, close: async () => { await act(async () => { root.unmount(); }); container.remove(); } };
}

// Human-directed exclusion: this saved-locale fixture uses Arabic.
it.skip('retains a saved notification language and sends inherit without an explicit locale', async () => {
  let recipients = [{ id: 'recipient-a', label: 'Operator', contact: 'operator@example.test', channel: 'email', locale: 'ar' }] as Array<Record<string, string>>;
  const writes: unknown[] = [];
  globalThis.fetch = jest.fn(async (url, init) => {
    if (String(url).includes('/notification-routing')) {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        writes.push(body);
        recipients = body.recipients;
      }
      return { ok: true, json: async () => ({ recipients }) } as Response;
    }
    return { ok: true, json: async () => String(url).includes('/alert-types') ? [savedRow] : { items: [] } } as Response;
  });
  const page = await mount();
  try {
    const language = page.container.querySelector<HTMLSelectElement>('select[aria-label="Notification language: Operator"]')!;
    expect(language.value).toBe('ar');
    await act(async () => { language.value = 'en'; language.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(writes[0]).toEqual({ recipients: [{ id: 'recipient-a', label: 'Operator', contact: 'operator@example.test', channel: 'email', locale: 'en' }] });
    await act(async () => { language.value = 'inherit'; language.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(writes[1]).toEqual({ recipients: [{ id: 'recipient-a', label: 'Operator', contact: 'operator@example.test', channel: 'email' }] });
    expect(language.value).toBe('inherit');
  } finally { await page.close(); }
});

async function editDraft(container: HTMLElement) {
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Draft scenario"]')!;
  expect(trigger).not.toBeNull();
  await act(async () => { trigger.click(); });
  const description = container.querySelector<HTMLTextAreaElement>('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(description, 'Unsaved expiry marker');
    description.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(sessionStorage.getItem(key)).toContain('Unsaved expiry marker');
}

it('retains the unsaved dialog through auth unmount/remount, issues no mutation and discards on Cancel', async () => {
  const first = await mount();
  try { await editDraft(first.container); } finally { await first.close(); }
  const recovered = await mount();
  try {
    expect(recovered.container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(recovered.container.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Unsaved expiry marker');
    expect(jest.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
    const cancel = Array.from(recovered.container.querySelectorAll('button')).find((button) => button.textContent === 'Cancel')!;
    await act(async () => { cancel.click(); });
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(recovered.container.querySelector('[role="dialog"]')).toBeNull();
  } finally { await recovered.close(); }
});

it('does not open an old actor draft for another principal with stale or current grants', async () => {
  const first = await mount();
  try { await editDraft(first.container); } finally { await first.close(); }
  mockSession.data.subject = 'actor-b';
  const stale = await mount();
  try { expect(stale.container.querySelector('[role="dialog"]')).toBeNull(); } finally { await stale.close(); }
  mockAccess.principalIds = ['actor-b'];
  const current = await mount();
  try {
    expect(current.container.querySelector('[role="dialog"]')).toBeNull();
    expect(current.container.textContent).not.toContain('Unsaved expiry marker');
    expect(sessionStorage.getItem(key)).toBeNull();
  } finally { await current.close(); }
});

it('shows a changed-server-row conflict without opening or submitting the old draft', async () => {
  const first = await mount();
  try { await editDraft(first.container); } finally { await first.close(); }
  globalThis.fetch = jest.fn(async (url) => ({ ok: true, json: async () => String(url).includes('/alert-types') ? [{ ...savedRow, description: 'Concurrent server edit' }] : { recipients: [] } } as Response));
  const recovered = await mount();
  try {
    expect(recovered.container.querySelector('[role="dialog"]')).toBeNull();
    expect(recovered.container.textContent).toContain('changed on the server');
    expect(recovered.container.textContent).not.toContain('Unsaved expiry marker');
    expect(jest.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
    const discard = Array.from(recovered.container.querySelectorAll('button')).find((button) => button.textContent === 'Discard draft')!;
    await act(async () => { discard.click(); });
    expect(sessionStorage.getItem(key)).toBeNull();
  } finally { await recovered.close(); }
});

function saveButton(container: HTMLElement) {
  return Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'saveChanges')!;
}

it('rejects manual Save when the current IAM principal does not match the authenticated actor', async () => {
  mockAccess.principalIds = ['other-actor'];
  const page = await mount();
  try {
    await act(async () => { page.container.querySelector<HTMLButtonElement>('button[aria-label="Draft scenario"]')!.click(); });
    const before = jest.mocked(fetch).mock.calls.length;
    await act(async () => { saveButton(page.container).click(); });
    expect(jest.mocked(fetch).mock.calls.length).toBe(before);
    expect(jest.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  } finally { await page.close(); }
});

it.each(['principal', 'grant'])('prevents a manual write if current %s is lost during the fresh read', async (loss) => {
  const page = await mount();
  try {
    await editDraft(page.container);
    let resolveRead!: (response: Response) => void;
    const previousFetch = globalThis.fetch;
    let deferFirstRead = true;
    globalThis.fetch = jest.fn((url, init) => {
      if (deferFirstRead && String(url).includes('/alert-types') && !init?.method) {
        deferFirstRead = false;
        return new Promise<Response>((resolve) => { resolveRead = resolve; });
      }
      return previousFetch(url, init);
    });
    await act(async () => { saveButton(page.container).click(); });
    expect(resolveRead).toBeDefined();
    if (loss === 'principal') mockAccess.principalIds = ['other-actor'];
    else mockAccess.permissions = ['alerts.read', 'report.recipients.read'];
    await act(async () => {
      page.root.render(React.createElement(SettingsPage));
    });
    await act(async () => { resolveRead({ ok: true, json: async () => [savedRow] } as Response); });
    expect(jest.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  } finally { await page.close(); }
});

it('allows one fresh read and one write for two Save activations before React flushes', async () => {
  const page = await mount();
  try {
    await editDraft(page.container);
    let resolveRead!: (response: Response) => void;
    const fetchMock = jest.fn((url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      if (!init?.method) return new Promise((resolve) => { resolveRead = resolve; });
      return Promise.resolve({ ok: true, json: async () => ({ ...savedRow, description: 'Unsaved expiry marker' }) } as Response);
    });
    globalThis.fetch = fetchMock;
    const save = saveButton(page.container);
    await act(async () => { save.click(); save.click(); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => { resolveRead({ ok: true, json: async () => [savedRow] } as Response); });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sessionStorage.getItem(key)).toBeNull();
  } finally { await page.close(); }
});
