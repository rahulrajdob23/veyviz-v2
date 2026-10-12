/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MenuRouteGate } from './menu-route-gate';
import { mergeTenantMenuConfig, TOP_LEVEL_MENU_IDS } from '@/lib/menu-config';
import { sessionRecoveryLogin } from '@/lib/auth/session-recovery';
import type { EffectiveAccessSummary } from '@/lib/access-control';

// Use the web renderer's React 18 in the shared web/mobile install.
jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
const mockTranslate = (key: string) => key;
const mockRouter = { replace: jest.fn() };
let mockStatus: 'loading' | 'authenticated' | 'unauthenticated' = 'loading';
let mockLoading = true;
let mockError: string | null = null;
const mockRefresh = jest.fn<Promise<void>, []>();
let mockAccess: EffectiveAccessSummary | null = null;
let mockMenuConfig = mergeTenantMenuConfig('demo');
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: mockStatus }) }));
jest.mock('next-intl', () => ({ useTranslations: () => mockTranslate }));
jest.mock('@/i18n/navigation', () => ({ useRouter: () => mockRouter, Link: 'a' }));
jest.mock('@/components/providers/effective-access-provider', () => ({ useEffectiveAccessContext: () => ({ access: mockAccess, loading: mockLoading, error: mockError, refresh: mockRefresh }) }));
jest.mock('@/components/providers/menu-config-provider', () => ({ useMenuConfig: () => mockMenuConfig }));

function ProtectedChild() {
  React.useEffect(() => { void fetch('/web-api/operations/ledger'); }, []);
  return React.createElement('p', null, 'Protected ledger');
}

// AppShell owns authentication recovery; exercise its existing helper alongside the gate.
function ShellRecovery() {
  React.useEffect(() => {
    const target = sessionRecoveryLogin(mockStatus, undefined, window.location.href, window.location.origin, 'en');
    if (target) mockRouter.replace(target);
  }, [mockStatus]);
  return React.createElement(MenuRouteGate, { menuId: 'operationsLedger', children: React.createElement(ProtectedChild) });
}

describe('MenuRouteGate pending access', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let originalFetch: typeof fetch;
  const render = async (shellRecovery = false) => {
    await act(async () => {
      root.render(shellRecovery
        ? React.createElement(ShellRecovery)
        : React.createElement(MenuRouteGate, { menuId: 'operationsLedger', children: React.createElement(ProtectedChild) }));
    });
  };
  const resolveAccess = (permissions: string[]) => {
    mockStatus = 'authenticated';
    mockLoading = false;
    mockAccess = { principalType: 'user', principalIds: ['reader'], roles: [], permissions };
  };

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    mockStatus = 'loading';
    mockLoading = true;
    mockError = null;
    mockRefresh.mockReset().mockResolvedValue(undefined);
    mockAccess = null;
    mockMenuConfig = mergeTenantMenuConfig('demo');
    mockRouter.replace.mockReset();
    originalFetch = globalThis.fetch;
    globalThis.fetch = jest.fn(async () => ({ ok: true } as Response));
    window.history.replaceState(null, '', '/en/operations-ledger');
  });
  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    globalThis.fetch = originalFetch;
  });

  it('makes zero child requests from session loading through pending access to denial', async () => {
    await render();
    expect(container.textContent).toBe('');
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    mockStatus = 'authenticated';
    await render();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    resolveAccess(['dashboard.snapshots.read']);
    await render();
    expect(container.textContent).toBe('');
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mockRouter.replace).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).toHaveBeenCalledWith('/');
  });

  it('mounts an allowed child only after access resolves', async () => {
    await render();
    mockStatus = 'authenticated';
    mockAccess = { principalType: 'user', principalIds: ['reader'], roles: [], permissions: ['operations.ledger.read'] };
    await render();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(container.textContent).toBe('');
    mockLoading = false;
    await render();
    expect(container.textContent).toBe('Protected ledger');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).toHaveBeenCalledWith('/web-api/operations/ledger');
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('keeps the original recording query and protected children closed when access lookup fails', async () => {
    const originalUrl = '/en/recordings?recordingId=owned-clip&cameraId=owned-camera&from=1000&to=6000';
    window.history.replaceState(null, '', originalUrl);
    mockStatus = 'authenticated';
    mockLoading = false;
    mockError = 'Request failed with status 503';
    await render();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(container.textContent).toContain('accessUnavailableTitle');
    expect(container.textContent).not.toContain(mockError);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(window.location.pathname + window.location.search).toBe(originalUrl);
  });

  it('keeps stale allowed access closed throughout retry and resumes the original page after fresh access', async () => {
    const originalUrl = '/en/recordings?recordingId=owned-clip&cameraId=owned-camera&from=1000&to=6000';
    window.history.replaceState(null, '', originalUrl);
    resolveAccess(['operations.ledger.read']);
    mockError = 'Request failed with status 503';
    let finishRetry!: () => void;
    const pendingRetry = new Promise<void>((resolve) => { finishRetry = resolve; });
    mockRefresh.mockReturnValue(pendingRetry);
    await render();
    await act(async () => { container.querySelector('button')!.click(); });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    mockError = null;
    await render();
    expect(container.querySelector('button')?.disabled).toBe(true);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    await act(async () => { finishRetry(); await pendingRetry; });
    expect(container.textContent).toBe('Protected ledger');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(window.location.pathname + window.location.search).toBe(originalUrl);
  });

  it('keeps signed-out children unmounted while preserving the shell login redirect', async () => {
    await render(true);
    expect(mockRouter.replace).not.toHaveBeenCalled();
    mockStatus = 'unauthenticated';
    mockLoading = false;
    mockAccess = { principalType: 'user', principalIds: ['reader'], roles: [], permissions: ['operations.ledger.read'] };
    await render(true);
    expect(container.textContent).toBe('');
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mockRouter.replace).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).toHaveBeenCalledWith('/login?callbackUrl=%2Fen%2Foperations-ledger');
  });

  it('preserves the first enabled redirect when resolved access grants no menus', async () => {
    resolveAccess([]);
    await render();
    expect(container.textContent).toBe('');
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mockRouter.replace).toHaveBeenCalledWith('/');
  });

  it('never mounts IAM for a Viewer with stale management reads but mounts an entitled admin', async () => {
    resolveAccess(['iam.roles.read']);
    mockAccess!.roles = ['viewer'];
    await act(async () => root.render(React.createElement(MenuRouteGate, { menuId: 'iam', children: React.createElement(ProtectedChild) })));
    expect(globalThis.fetch).not.toHaveBeenCalled();
    mockAccess = { ...mockAccess!, roles: ['admin'] };
    await act(async () => root.render(React.createElement(MenuRouteGate, { menuId: 'iam', children: React.createElement(ProtectedChild) })));
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('preserves the access-denied fallback when no menu is enabled', async () => {
    mockMenuConfig = mergeTenantMenuConfig('demo', {
      topLevel: Object.fromEntries(TOP_LEVEL_MENU_IDS.map(id => [id, false])),
    });
    resolveAccess([]);
    await render();
    expect(container.textContent).toContain('title');
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/login');
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});
