/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import WatchlistWorkspace from './watchlist-workspace';
import WatchlistPersonEditorSheet from './watchlist-person-editor-sheet';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
const mockTranslate = (key: string) => key;
const mockRefetch = jest.fn();
const mockSearch = new URLSearchParams();
const mockPerson = { id: 'person-1', name: 'Owned Person', riskLevel: 'high', enabled: true, faces: [], tags: [] };
jest.mock('next-intl', () => ({ useTranslations: () => mockTranslate }));
jest.mock('next/navigation', () => ({ useSearchParams: () => mockSearch }));
jest.mock('@/i18n/navigation', () => ({ Link: 'a', useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) }));
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({ siteId: 'all', requestSiteId: undefined }) }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: { principalType: 'user', principalIds: ['owner'], roles: [], permissions: ['watchlist.people.read', 'watchlist.people.write'] }, loading: false }) }));
jest.mock('@/components/providers/menu-config-provider', () => ({ useMenuConfig: () => ({ topLevel: { forensics: true }, forensicsFeatures: { watchlistManagement: true, search: false } }) }));
jest.mock('@/components/layout/menu-route-gate', () => ({ MenuRouteGate: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock('@/hooks/use-mock-data', () => ({ useSites: () => ({ sites: [] }), useAgents: () => ({ agents: [] }), useInventoryCameras: () => ({ cameras: [] }), useWatchlist: () => ({ people: [mockPerson], matches: [], summary: {}, loading: false, error: null, refetch: mockRefetch }) }));
jest.mock('./person-face-photo', () => ({ PersonFacePhoto: () => null }));

describe('Watchlist caller focus recovery with real Radix dialogs', () => {
  let root: ReturnType<typeof createRoot>;
  let container: HTMLDivElement;
  let originalFetch: typeof fetch;
  const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); }); };
  beforeEach(async () => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.matchMedia = jest.fn(() => ({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() })) as unknown as typeof window.matchMedia;
    originalFetch = globalThis.fetch;
    globalThis.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ data: null }) } as Response));
    container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  });
  afterEach(async () => { await act(async () => { root.unmount(); }); await settle(); container.remove(); globalThis.fetch = originalFetch; });
  const renderWorkspace = async () => { await act(async () => { root.render(React.createElement(WatchlistWorkspace)); }); await settle(); };
  const trigger = () => container.querySelector<HTMLElement>('[aria-label="people.detailsAria"]')!;
  const escape = async () => { await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }); await settle(); };

  it.each(['click', 'Enter', ' '])('returns details focus to its invoking action after %s entry and Escape', async (entry) => {
    await renderWorkspace(); const invoke = trigger(); invoke.focus();
    await act(async () => { if (entry === 'click') invoke.click(); else invoke.dispatchEvent(new KeyboardEvent('keydown', { key: entry, bubbles: true })); }); await settle();
    expect(document.querySelector('[data-testid="watchlist-person-context"]')).not.toBeNull();
    expect(document.querySelector('[role="dialog"]')!.contains(document.activeElement)).toBe(true);
    await escape(); expect(document.activeElement).toBe(invoke);
  });

  it('restores Close to the invoking action and uses the workspace heading if it disappeared', async () => {
    await renderWorkspace(); const invoke = trigger(); invoke.focus();
    await act(async () => { invoke.click(); }); await settle();
    const dialog = document.querySelector('[data-testid="watchlist-person-context"]')!;
    const close = Array.from(dialog.querySelectorAll('button')).find(button => button.textContent === 'Close')!;
    await act(async () => { close.click(); }); await settle(); expect(document.activeElement).toBe(invoke);
    await act(async () => { invoke.click(); }); await settle();
    const parent = invoke.parentElement!; parent.removeChild(invoke);
    await escape(); expect(document.activeElement).toBe(container.querySelector('h1'));
    parent.append(invoke); // keep the React-owned tree intact for cleanup
  });

  it('transfers details to the editor Name, traps focus and returns to the original action on Escape', async () => {
    await renderWorkspace(); const invoke = trigger(); invoke.focus();
    await act(async () => { invoke.click(); }); await settle();
    const details = document.querySelector('[data-testid="watchlist-person-context"]')!;
    const edit = Array.from(details.querySelectorAll('button')).find(button => button.textContent === 'actions.editProfile')!;
    await act(async () => { edit.click(); }); await settle();
    expect(document.querySelector('[data-testid="watchlist-person-context"]')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('#watchlist-person-name'));
    const outside = document.createElement('button'); document.body.append(outside);
    await act(async () => { outside.focus(); });
    expect(document.querySelector('[role="dialog"]')!.contains(document.activeElement)).toBe(true);
    outside.remove(); await escape(); expect(document.activeElement).toBe(invoke);
  });

  it('focuses the editor heading when the Name field is disabled', async () => {
    await act(async () => { root.render(React.createElement(WatchlistPersonEditorSheet, { open: true, mode: 'create', person: null, canManage: false, onOpenChange: jest.fn(), onSubmit: jest.fn(), scopeOptions: { sites: [], agents: [], cameras: [] }, recipientOptions: [] })); }); await settle();
    expect(document.activeElement?.textContent).toBe('personEditor.titleCreate');
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
  });
});
