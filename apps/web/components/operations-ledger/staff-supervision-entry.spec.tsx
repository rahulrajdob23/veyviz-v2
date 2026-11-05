/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { OperationsLedgerEntry } from './operations-ledger-entry';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockPermissions = ['operations.ledger.read', 'topology.supervision.read', 'camera.streams.read', 'alerts.alerts.write'];
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: { tenant: 'tenant' } }) }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'tenant:actor' }));
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({ siteId: 'site', ready: true }) }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: { roles: ['viewer'], permissions: [], scopedPermissions: mockPermissions }, loading: false, error: null }) }));
jest.mock('@/hooks/use-mock-data', () => ({ useCameras: () => ({ cameras: [{ id: 'camera', site: 'site', name: 'Entrance' }, { id: 'foreign', site: 'other', name: 'Foreign camera' }], loading: false, error: null }) }));
jest.mock('@/i18n/navigation', () => ({ Link: ({ children }: { children: React.ReactNode }) => <>{children}</>, useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/components/live/live-grid', () => ({ LiveGrid: ({ allowedCameraIds, requiredSiteId, renderCurrentPage }: {
  allowedCameraIds: string[]; requiredSiteId: string;
  renderCurrentPage: (cameras: Array<{id:string;name:string;site:string}>) => React.ReactNode;
}) => {
  expect(allowedCameraIds).toEqual(['camera']);expect(requiredSiteId).toBe('site');
  const current=[{id:'camera',name:'Entrance',site:'site'}];
  return <><p>Live: {current.map(camera=>camera.id).join(',')}</p>{renderCurrentPage(current)}</>;
} }));
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
jest.mock('./operations-ledger-workspace', () => ({ OperationsLedgerWorkspace: () => <p>Ledger</p> }));
jest.mock('./alerts-triage-audit', () => ({ AlertsTriageAudit: () => null }));
jest.mock('./manual-guest-desk', () => ({ ManualGuestDesk: () => null }));
jest.mock('./linked-incident-task', () => ({ LinkedIncidentTask: () => null }));
const saved = { configuration: { configId: 'config', name: 'Day desk', siteId: 'site', cameras: [{ registryId: 'camera', geometryRevisionId: 'revision' }], policyId: 'policy', workflowId: 'workflow' }, revision: 1, state: 'draft', cameras: [{ registryId: 'camera', geometry: 'observed_active_at_snapshot', observedAt: '2026-01-01T00:00:00.000Z' }], references: { policy: 'unverified', workflow: 'unverified' }, activation: 'unverified', runtimeAvailable: false };
it('opens current scoped supervision for non-admin staff without editor requests and conceals it on revocation', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const fetchMock=jest.mocked(authenticatedFetch); fetchMock.mockImplementation(async (_scope,url) => {
    if (url === '/web-api/topology/supervision-configurations/list') return { ok:true, json:async()=>({items:[saved],nextCursor:null,runtimeAvailable:false}) } as Response;
    if (url === '/web-api/topology/supervision-configurations/read') return { ok:true, json:async()=>saved } as Response;
    return {ok:false,status:403} as Response;
  });
  const host=document.createElement('div'),root=createRoot(host);
  try {
    await act(async()=>root.render(<OperationsLedgerEntry hasIncident={false}/>));
    expect(host.textContent).toContain('Day desk');
    await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Open')!.click());
    expect(host.textContent).toContain('Live: camera'); expect(host.textContent).toContain('Entrance');
    expect(host.textContent).toContain('Automation status is unavailable in this view'); expect(host.textContent).toContain('Create manual incident');
    expect(host.textContent).not.toContain('Foreign camera'); expect(host.textContent).not.toContain('Save new configuration');
    expect(fetchMock.mock.calls.map(call=>call[1])).toEqual(['/web-api/topology/supervision-configurations/list','/web-api/topology/supervision-configurations/read']);
    mockPermissions=['operations.ledger.read']; await act(async()=>root.render(<OperationsLedgerEntry hasIncident={false}/>));
    expect(host.textContent).not.toContain('Day desk'); expect(host.textContent).not.toContain('Entrance'); expect(host.textContent).not.toContain('Create manual incident');
  } finally { await act(async()=>root.unmount()); fetchMock.mockReset(); mockPermissions=['operations.ledger.read','topology.supervision.read','camera.streams.read','alerts.alerts.write']; }
});

it('does not open a returned configuration from a different site', async () => {
  const fetchMock=jest.mocked(authenticatedFetch); fetchMock.mockImplementation(async (_scope,url) => {
    if (url === '/web-api/topology/supervision-configurations/list') return {ok:true,json:async()=>({items:[saved],nextCursor:null,runtimeAvailable:false})} as Response;
    return {ok:true,json:async()=>({...saved,configuration:{...saved.configuration,siteId:'foreign-site'}})} as Response;
  });
  const host=document.createElement('div'),root=createRoot(host);
  try {
    await act(async()=>root.render(<OperationsLedgerEntry hasIncident={false}/>));
    await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Open')!.click());
    expect(host.textContent).toContain('Supervision is unavailable'); expect(host.textContent).not.toContain('Live: camera'); expect(host.textContent).not.toContain('Create manual incident');
  } finally { await act(async()=>root.unmount()); fetchMock.mockReset(); }
});

it('discards a late owner read after supervision access is revoked', async () => {
  let finish!: (response: Response) => void; const fetchMock = jest.mocked(authenticatedFetch);
  fetchMock.mockImplementation(async (_scope,url) => {
    if (url === '/web-api/topology/supervision-configurations/list') return {ok:true,json:async()=>({items:[saved],nextCursor:null,runtimeAvailable:false})} as Response;
    return new Promise<Response>(resolve => { finish = resolve; });
  });
  const host=document.createElement('div'),root=createRoot(host);
  try {
    await act(async()=>root.render(<OperationsLedgerEntry hasIncident={false}/>));
    await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Open')!.click());
    mockPermissions=['operations.ledger.read']; await act(async()=>root.render(<OperationsLedgerEntry hasIncident={false}/>));
    await act(async()=>finish({ok:true,json:async()=>saved} as Response));
    expect(host.textContent).not.toContain('Day desk'); expect(host.textContent).not.toContain('Live: camera'); expect(host.textContent).not.toContain('Create manual incident');
  } finally { await act(async()=>root.unmount()); fetchMock.mockReset(); mockPermissions=['operations.ledger.read','topology.supervision.read','camera.streams.read','alerts.alerts.write']; }
});
