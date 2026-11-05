/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import InventoryPage from './page';
import { INVENTORY_MESSAGES } from '@/i18n/messages/inventory';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));

const mockAccess = { principalType: 'user', principalIds: ['staff-a'], roles: ['viewer'], permissions: [], scopedPermissions: ['camera.registry.read'] };
const mockMenu = { inventoryTabs: { sites: true, agents: true, zones: true, cameras: true, analyticsData: false } };
const mockRefetch = jest.fn();
const mockPlayback = jest.fn();
const mockNoAgents: never[] = [];
const mockNoSites: never[] = [];
const mockNoZones: never[] = [];
const mockCurrentCamera = {
  id: 'registry-allowed', cameraId: 'camera-allowed', agentId: 'unavailable-connector',
  site: 'site-unavailable', name: 'Floor Entrance', streamStatus: 'up', rtspUrl: '',
};
let mockCameras = [mockCurrentCamera];

jest.mock('next-intl', () => ({
  useLocale: () => 'en',
  useMessages: () => jest.requireActual('@/i18n/messages/inventory').INVENTORY_MESSAGES.en,
  useTranslations: () => (key: string, values?: { count?: number }) =>
    key === 'countLabel' ? `${values?.count} camera` : key,
}));
jest.mock('next-auth/react', () => ({
  useSession: () => ({ status: 'authenticated', data: { tenant: 'tenant-a', roles: ['viewer'] } }),
}));
jest.mock('@/hooks/use-effective-access', () => ({
  useEffectiveAccess: () => ({ access: mockAccess, loading: false }),
}));
jest.mock('@/hooks/use-global-site-scope', () => ({
  useGlobalSiteScope: () => ({ siteId: 'all', requestSiteId: undefined }),
}));
jest.mock('@/components/providers/menu-config-provider', () => ({ useMenuConfig: () => mockMenu }));
jest.mock('@/components/layout/menu-route-gate', () => ({ MenuRouteGate: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/hooks/use-mock-data', () => ({
  useAgents: () => ({ agents: mockNoAgents, error: '403', refetch: mockRefetch }),
  useSites: () => ({ sites: mockNoSites, loading: false, error: '403', refetch: mockRefetch }),
  useZonesRegistry: () => ({ zones: mockNoZones, refetch: mockRefetch }),
  useInventoryCameras: () => ({ cameras: mockCameras, loading: false, error: null, refetch: mockRefetch }),
}));
jest.mock('@/components/live/sd-playback-surface', () => ({
  __esModule: true,
  default: (props: { camera: { id: string }; cameraId: string; agentId: string }) => {
    mockPlayback(props);
    return <div data-testid="scoped-preview" />;
  },
}));
jest.mock('@/components/ui/dialog', () => {
  const Box = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return {
    Dialog: ({ children, open }: { children?: React.ReactNode; open?: boolean }) => open ? <div role="dialog">{children}</div> : null,
    DialogContent: Box, DialogDescription: Box, DialogFooter: Box, DialogHeader: Box, DialogTitle: Box,
  };
});

it('keeps the scoped camera discoverable without site or connector permission and opens its preview', async () => {
  const priorAct = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const previousUrl = window.location.href;
  const previousFetch = globalThis.fetch;
  globalThis.fetch = jest.fn(async () => { throw new Error('Unexpected network request'); });
  window.history.replaceState(null, '', '/en/inventory#cameras');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mockPlayback.mockClear();
  mockCameras = [mockCurrentCamera];
  try {
    await act(async () => { root.render(<InventoryPage />); });
    const text = host.textContent ?? '';
    expect(text).toContain('Floor Entrance');
    expect(text).toContain('Floor unavailable');
    expect(text).toContain('Site name unavailable');
    expect(text).not.toContain('Foreign Camera');
    const buttons = Array.from(host.querySelectorAll('button'));
    const add = buttons.find(button => button.textContent?.trim() === INVENTORY_MESSAGES.en.inventory.cameras.add);
    expect(add?.disabled).toBe(true);
    const view = buttons.find(button => button.textContent?.trim() === INVENTORY_MESSAGES.en.inventory.cameras.view);
    expect(view).toBeDefined();
    await act(async () => { view!.click(); });
    expect(host.querySelector('[data-testid="scoped-preview"]')).not.toBeNull();
    expect(mockPlayback).toHaveBeenCalledWith(expect.objectContaining({
      camera: expect.objectContaining({ id: 'registry-allowed' }),
      cameraId: 'camera-allowed', agentId: 'unavailable-connector',
    }));
    mockCameras = [];
    await act(async () => { root.render(<InventoryPage />); });
    expect(host.textContent).not.toContain('Floor Entrance');
    expect(host.querySelector('[data-testid="scoped-preview"]')).toBeNull();
  } finally {
    await act(async () => { root.unmount(); });
    host.remove();
    globalThis.fetch = previousFetch;
    window.history.replaceState(null, '', previousUrl);
    mockCameras = [mockCurrentCamera];
    if (priorAct === undefined) delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = priorAct;
  }
});
