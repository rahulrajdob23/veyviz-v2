/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import InventoryPage from './page';
import { INVENTORY_MESSAGES } from '@/i18n/messages/inventory';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));

const mockAccess = { principalType: 'user', principalIds: ['staff-a'], roles: ['viewer'], permissions: [] as string[], scopedPermissions: ['camera.registry.read'] };
let mockSessionRoles=['viewer'];
const mockMenu = { inventoryTabs: { sites: true, agents: true, zones: true, cameras: true, analyticsData: false } };
const mockRefetch = jest.fn();
const mockPlayback = jest.fn();
const mockNoAgents: never[] = [];
const mockReadAgents = jest.fn(() => mockNoAgents);
const mockNoSites: never[] = [];
const mockNoZones: never[] = [];
const mockCurrentCamera = {
  id: 'registry-allowed', cameraId: 'camera-allowed', agentId: 'unavailable-connector',
  site: 'site-unavailable', name: 'Floor Entrance', streamStatus: 'up' as const, rtspUrl: '',
};
let mockCameras: Array<Omit<typeof mockCurrentCamera, 'streamStatus'> & {
  streamStatus: 'up' | 'down';
  streamPolicy?: { aiHdEnabled?: boolean; sdMode?: 'always' | 'on_demand'; version?: number; sdEnabled?: boolean; sdCloudEnabled?: boolean };
}> = [mockCurrentCamera];

jest.mock('next-intl', () => ({
  useLocale: () => 'en',
  useMessages: () => jest.requireActual('@/i18n/messages/inventory').INVENTORY_MESSAGES.en,
  useTranslations: () => (key: string, values?: { count?: number }) =>
    key === 'countLabel' ? `${values?.count} camera` : key,
}));
jest.mock('next-auth/react', () => ({
  useSession: () => ({ status: 'authenticated', data: { tenant: 'tenant-a', roles: mockSessionRoles } }),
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
  useAgents: () => ({ agents: mockReadAgents(), error: '403', refetch: mockRefetch }),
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

it('opens scoped preview without connector-list access and follows camera availability and removal', async () => {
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
  let agentReads = 0;
  mockReadAgents.mockImplementation(() => {
    // The real hook returns a fresh empty array on every render without connector-list permission.
    if (++agentReads > 30) throw new Error('Inventory repeatedly rendered after the connector list was denied');
    return [];
  });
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

    mockCameras = [{ ...mockCurrentCamera, streamStatus: 'down' }];
    await act(async () => { root.render(<InventoryPage />); });
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain(
      INVENTORY_MESSAGES.en.inventory.cameras.previewEmptyTitle,
    );
    expect(host.querySelector('[data-testid="scoped-preview"]')).toBeNull();

    mockCameras = [mockCurrentCamera];
    await act(async () => { root.render(<InventoryPage />); });
    expect(host.querySelector('[data-testid="scoped-preview"]')).not.toBeNull();

    mockCameras = [];
    await act(async () => { root.render(<InventoryPage />); });
    expect(host.textContent).not.toContain('Floor Entrance');
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  } finally {
    await act(async () => { root.unmount(); });
    host.remove();
    globalThis.fetch = previousFetch;
    window.history.replaceState(null, '', previousUrl);
    mockCameras = [mockCurrentCamera];
    mockReadAgents.mockImplementation(() => mockNoAgents);
    if (priorAct === undefined) delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = priorAct;
  }
});


it('shows an unavailable SD mode and prevents writing when AI-HD state is missing', async () => {
  const priorAct = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const previousUrl=window.location.href,previousFetch=globalThis.fetch,fetcher=jest.fn(async(_input:RequestInfo|URL,_init?:RequestInit)=>{throw new Error('Unexpected network request');});
  globalThis.fetch=fetcher as unknown as typeof fetch;window.history.replaceState(null,'','/en/inventory#cameras');
  mockSessionRoles=['admin'];mockAccess.permissions=['camera.registry.write'];mockCameras=[{...mockCurrentCamera,streamPolicy:{}}];
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  try{
    await act(async()=>{root.render(<InventoryPage/>);});
    const select=host.querySelector('select[aria-label="SD mode"]') as HTMLSelectElement|null;
    expect(select).not.toBeNull();expect(select!.disabled).toBe(true);expect(select!.value).toBe('');
    expect(select!.selectedOptions[0].textContent).toBe(INVENTORY_MESSAGES.en.inventory.cameras.sdUnknown);
    mockCameras=[{...mockCurrentCamera,streamPolicy:{aiHdEnabled:true,version:1}}];await act(async()=>{root.render(<InventoryPage/>);});
    const knownAi=host.querySelector('select[aria-label="SD mode"]') as HTMLSelectElement|null;
    expect(knownAi?.disabled).toBe(false);expect(knownAi?.value).toBe('');
    expect(fetcher.mock.calls.filter(([,init])=>init?.method==='PATCH')).toHaveLength(0);
  }finally{
    await act(async()=>{root.unmount();});host.remove();globalThis.fetch=previousFetch;window.history.replaceState(null,'',previousUrl);
    mockSessionRoles=['viewer'];mockAccess.permissions=[];mockCameras=[mockCurrentCamera];
    if(priorAct===undefined)delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT=priorAct;
  }
});

it.each([true,false])('preserves AI-HD=%s when changing SD mode and confirms owner readback', async enabled => {
  const priorAct = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const previousUrl=window.location.href,previousFetch=globalThis.fetch,policy={aiHdEnabled:enabled,sdMode:'always',version:2};
  const fetcher=jest.fn(async(input:RequestInfo|URL,_init?:RequestInit)=>{const url=String(input);
    if(url==='/web-api/cameras/registry')return {ok:true,json:async()=>[{id:mockCurrentCamera.id,streamPolicy:policy}]};
    if(url===`/web-api/cameras/${mockCurrentCamera.id}/stream-policy`)return {ok:true,json:async()=>({id:mockCurrentCamera.id,streamPolicy:policy})};
    throw new Error('Unexpected network request');});
  globalThis.fetch=fetcher as unknown as typeof fetch;window.history.replaceState(null,'','/en/inventory#cameras');
  mockSessionRoles=['admin'];mockAccess.permissions=['camera.registry.write'];mockCameras=[{...mockCurrentCamera,streamPolicy:{aiHdEnabled:enabled,sdMode:'on_demand',version:1}}];
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  try{
    await act(async()=>{root.render(<InventoryPage/>);});
    const select=host.querySelector('select[aria-label="SD mode"]') as HTMLSelectElement|null;expect(select).not.toBeNull();expect(select!.disabled).toBe(false);
    await act(async()=>{select!.value='always';select!.dispatchEvent(new Event('change',{bubbles:true}));});
    const patch=fetcher.mock.calls.find(([url])=>String(url).endsWith('/stream-policy'));
    expect(patch).toBeDefined();expect(JSON.parse(String((patch![1] as RequestInit).body))).toEqual({aiHdEnabled:enabled,sdMode:'always',expectedVersion:1});
    expect(fetcher).toHaveBeenCalledWith('/web-api/cameras/registry',{cache:'no-store'});
  }finally{
    await act(async()=>{root.unmount();});host.remove();globalThis.fetch=previousFetch;window.history.replaceState(null,'',previousUrl);
    mockSessionRoles=['viewer'];mockAccess.permissions=[];mockCameras=[mockCurrentCamera];
    if(priorAct===undefined)delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT=priorAct;
  }
});

it('reapplies a legacy always mode with the current policy version', async () => {
  const priorAct = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const previousUrl=window.location.href, previousFetch=globalThis.fetch;
  const policy={aiHdEnabled:false,sdMode:'always',sdEnabled:true,sdCloudEnabled:true,version:2};
  const fetcher=jest.fn(async(input:RequestInfo|URL,_init?:RequestInit)=>{const url=String(input);
    if(url==='/web-api/cameras/registry')return {ok:true,json:async()=>[{id:mockCurrentCamera.id,streamPolicy:policy}]};
    if(url===`/web-api/cameras/${mockCurrentCamera.id}/stream-policy`)return {ok:true,json:async()=>({id:mockCurrentCamera.id,streamPolicy:policy})};
    throw new Error('Unexpected network request');});
  globalThis.fetch=fetcher as unknown as typeof fetch;window.history.replaceState(null,'','/en/inventory#cameras');
  mockSessionRoles=['admin'];mockAccess.permissions=['camera.registry.write'];mockCameras=[{...mockCurrentCamera,streamPolicy:{aiHdEnabled:false,sdMode:'always',sdEnabled:false,version:1}}];
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  try {
    await act(async()=>{root.render(<InventoryPage/>);});
    const button=Array.from(host.querySelectorAll('button')).find(item=>item.textContent===INVENTORY_MESSAGES.en.inventory.cameras.sdReapply);
    expect(button).toBeDefined();expect(button!.disabled).toBe(false);
    await act(async()=>{button!.click();});
    const patch=fetcher.mock.calls.find(([url])=>String(url).endsWith('/stream-policy'));
    expect(JSON.parse(String((patch![1] as RequestInit).body))).toEqual({aiHdEnabled:false,sdMode:'always',expectedVersion:1});
  } finally {
    await act(async()=>{root.unmount();});host.remove();globalThis.fetch=previousFetch;window.history.replaceState(null,'',previousUrl);
    mockSessionRoles=['viewer'];mockAccess.permissions=[];mockCameras=[mockCurrentCamera];
    if(priorAct===undefined)delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT=priorAct;
  }
});
