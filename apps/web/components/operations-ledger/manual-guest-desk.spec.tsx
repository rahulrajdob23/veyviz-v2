/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ManualGuestDesk } from './manual-guest-desk';
import { createGuest, guestAreas, guestFollowUpChoices, guestFollowUpLabel, guestIdentitiesV2, guestVisits, ManualGuestError, transitionGuest } from '@/lib/manual-guest';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let currentScope = 'scope-a', currentSite = 'site-a', rights = ['operations.ledger_visits.read', 'operations.ledger_visits.write'];
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => currentScope }));
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({ ready: true, requestSiteId: currentSite }) }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: { roles: ['viewer'], permissions: rights, scopedPermissions: [] }, loading: false, error: null }) }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: { tenant: 'tenant-a' } }) }));
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));
jest.mock('@/lib/manual-guest', () => ({ ...jest.requireActual('@/lib/manual-guest'), guestAreas: jest.fn(), guestFollowUpChoices: jest.fn(), guestFollowUpLabel: jest.fn(), guestIdentitiesV2: jest.fn(), guestVisits: jest.fn(), createGuest: jest.fn(), transitionGuest: jest.fn() }));

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  jest.clearAllMocks(); currentScope = 'scope-a'; currentSite = 'site-a'; rights = ['operations.ledger_visits.read', 'operations.ledger_visits.write'];
  let sequence = 0; Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}` });
  jest.mocked(guestAreas).mockResolvedValue({ choices: [{ siteId: 'site-a', areaId: 'area-private', label: 'Reception', cameras:[{registryId:'camera-private',label:'Entrance camera',writable:true}] }], hasMore: true, cameraChoicesAvailable:true,cameraBindingAvailable:true });
  jest.mocked(guestVisits).mockResolvedValue([]);
  jest.mocked(guestIdentitiesV2).mockResolvedValue([]);
  jest.mocked(guestFollowUpChoices).mockResolvedValue({available:false,items:[],limited:false});
  jest.mocked(guestFollowUpLabel).mockResolvedValue({label:'Late guest · Visitor response'});
});

it('withholds arrival when identity classification fails and conceals the desk when access is revoked', async () => {
  const visit = { id: 'visit:private', tenantId: 'tenant-a', siteId: 'site-a', areaId: 'area-private', visitRef: `v_${'a'.repeat(32)}`,
    hostRef: null, expectedFrom: '2026-11-04T09:00:00.000Z', expectedUntil: '2026-11-04T10:00:00.000Z', updatedAt: '2026-11-04T09:00:00.000Z', state: 'expected' as const, version: 1 };
  jest.mocked(guestVisits).mockResolvedValue([visit]);
  jest.mocked(guestIdentitiesV2).mockRejectedValueOnce(new ManualGuestError(503)).mockResolvedValueOnce([]).mockRejectedValueOnce(new ManualGuestError(403));
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ManualGuestDesk />));
  const selectArea = async (value: string) => { const area = host.querySelector('select')!; await act(async () => { area.value = value; area.dispatchEvent(new Event('change', { bubbles: true })); }); };
  await selectArea('area-private');
  expect(host.textContent).toContain('Guest identity details are unavailable');
  expect(host.textContent).toContain('visit:private');
  expect(host.textContent).not.toContain('Record arrival');
  await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Retry guest details')!.click());
  expect(host.textContent).toContain('Record arrival');
  await selectArea('');
  await selectArea('area-private');
  expect(host.textContent).toContain('Guest desk access is unavailable');
  expect(host.textContent).not.toContain('visit:private');
  expect(host.textContent).not.toContain('Reception');
  expect(transitionGuest).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

it('creates a host-unassigned visit with a stable retry and never displays its private references', async () => {
  jest.mocked(createGuest).mockRejectedValueOnce(new Error('lost response')).mockResolvedValueOnce({ id: 'visit:private', state: 'expected', version: 1 });
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ManualGuestDesk />));
  expect(host.textContent).toContain('list is incomplete');
  const area = host.querySelector('select')!;
  await act(async () => { area.value = 'area-private'; area.dispatchEvent(new Event('change', { bubbles: true })); });
  const times = host.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]');
  for (const [index, value] of ['2026-11-04T09:00', '2026-11-04T10:00'].entries()) await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(times[index], value); times[index].dispatchEvent(new Event('input', { bubbles: true }));
  });
  const click = async (text: string) => { await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === text)!.click()); };
  await click('Record expected guest'); await click('Retry pending action');
  expect(jest.mocked(createGuest).mock.calls).toHaveLength(2);
  expect(jest.mocked(createGuest).mock.calls[0][1]).toEqual(jest.mocked(createGuest).mock.calls[1][1]);
  expect(jest.mocked(createGuest).mock.calls[0][1]).toMatchObject({ siteId: 'site-a', areaId: 'area-private', expectedVersion: 0, hostRef: null });
  expect(host.textContent).toContain('Host not assigned'); expect(host.textContent).not.toContain('area-private'); expect(host.textContent).toContain('Desk reference: visit:private');
  await act(async () => root.unmount());
});

it('creates and reopens a visit with an explicitly selected owner-labelled camera',async()=>{
  const host=document.createElement('div'),root=createRoot(host);
  jest.mocked(createGuest).mockImplementation(async()=>{jest.mocked(guestVisits).mockResolvedValue([{id:'visit:camera',tenantId:'tenant-a',siteId:'site-a',areaId:'area-private',visitRef:`v_${'a'.repeat(32)}`,hostRef:null,expectedFrom:'2026-11-04T09:00:00.000Z',expectedUntil:'2026-11-04T10:00:00.000Z',updatedAt:'2026-11-04T09:00:00.000Z',state:'expected',version:1,cameraRegistryId:'camera-private'}]);return {id:'visit:camera',state:'expected',version:1};});
  await act(async()=>root.render(<ManualGuestDesk/>));const area=host.querySelector('select')!;
  await act(async()=>{area.value='area-private';area.dispatchEvent(new Event('change',{bubbles:true}));});
  const camera=Array.from(host.querySelectorAll('label')).find(label=>label.textContent?.startsWith('Camera (optional)'))!.querySelector('select')!;
  await act(async()=>{camera.value='camera-private';camera.dispatchEvent(new Event('change',{bubbles:true}));});
  const times=host.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]');
  for(const [index,value] of ['2026-11-04T09:00','2026-11-04T10:00'].entries())await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(times[index],value);times[index].dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Record expected guest')!.click());
  expect(jest.mocked(createGuest).mock.calls[0][1].cameraRegistryId).toBe('camera-private');expect(host.textContent).not.toContain('camera-private');expect(host.textContent).toContain('Camera: Entrance camera');
  await act(async()=>root.unmount());
});

it('keeps legacy guest desk usable while owner camera binding is unavailable',async()=>{
  jest.mocked(guestAreas).mockResolvedValue({choices:[{siteId:'site-a',areaId:'area-private',label:'Reception',cameras:[{registryId:'camera-private',label:'Entrance camera',writable:true}]}],hasMore:false,cameraChoicesAvailable:true,cameraBindingAvailable:false});
  const host=document.createElement('div'),root=createRoot(host);await act(async()=>root.render(<ManualGuestDesk/>));const area=host.querySelector('select')!;
  await act(async()=>{area.value='area-private';area.dispatchEvent(new Event('change',{bubbles:true}));});
  expect(host.textContent).toContain('Camera binding is unavailable.');expect(host.textContent).not.toContain('Entrance camera');expect(host.textContent).toContain('Record expected guest');
  await act(async()=>root.unmount());
});

it('changes an expected visit camera using its current version and the displayed owner choice',async()=>{
  const visit={id:'visit:camera',tenantId:'tenant-a',siteId:'site-a',areaId:'area-private',visitRef:`v_${'a'.repeat(32)}`,hostRef:null,
    expectedFrom:'2026-11-04T09:00:00.000Z',expectedUntil:'2026-11-04T10:00:00.000Z',updatedAt:'2026-11-04T09:00:00.000Z',state:'expected' as const,version:1};
  jest.mocked(guestVisits).mockResolvedValue([visit]);jest.mocked(transitionGuest).mockResolvedValue({id:visit.id,state:'expected',version:2});
  const host=document.createElement('div'),root=createRoot(host);await act(async()=>root.render(<ManualGuestDesk/>));
  const area=host.querySelector('select')!;await act(async()=>{area.value='area-private';area.dispatchEvent(new Event('change',{bubbles:true}));});
  const choice=Array.from(host.querySelectorAll('label')).find(label=>label.textContent?.startsWith('Change camera'))!.querySelector('select')!;
  await act(async()=>{choice.value='camera-private';choice.dispatchEvent(new Event('change',{bubbles:true}));});
  await act(async()=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Save camera')!.click());
  expect(jest.mocked(transitionGuest)).toHaveBeenCalledWith('scope-a',expect.objectContaining({visitId:visit.id,expectedVersion:1,action:'bind_camera',cameraRegistryId:'camera-private'}),expect.any(AbortSignal));
  expect(host.textContent).not.toContain('camera-private');await act(async()=>root.unmount());
});

it('conceals a revoked scope and refreshes stale decisions without exposing visit identifiers', async () => {
  const visit = { id: 'visit:private', tenantId: 'tenant-a', siteId: 'site-a', areaId: 'area-private', visitRef: `v_${'a'.repeat(32)}`,
    hostRef: null, expectedFrom: '2026-11-04T09:00:00.000Z', expectedUntil: '2026-11-04T10:00:00.000Z', updatedAt: '2026-11-04T09:00:00.000Z', state: 'arrived' as const, version: 2 };
  jest.mocked(guestVisits).mockResolvedValue([visit]);
  jest.mocked(transitionGuest).mockRejectedValueOnce(new ManualGuestError(409)).mockRejectedValueOnce(new ManualGuestError(403));
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ManualGuestDesk />));
  const area = host.querySelector('select')!; await act(async () => { area.value = 'area-private'; area.dispatchEvent(new Event('change', { bubbles: true })); });
  const admit = () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Admit')!;
  await act(async () => admit().click());
  expect(host.textContent).toContain('visit changed');
  await act(async () => admit().click());
  expect(host.textContent).toContain('access is unavailable'); expect(host.textContent).not.toContain('visit:private');
  currentScope = 'scope-b'; currentSite = 'site-b'; rights = [];
  await act(async () => root.render(<ManualGuestDesk />));
  expect(host.textContent).not.toContain('Reception');
  await act(async () => root.unmount());
});

it('records arrival, admission and departure using server versions and never infers an exit', async () => {
  let visit = { id: 'visit:private', tenantId: 'tenant-a', siteId: 'site-a', areaId: 'area-private', visitRef: `v_${'a'.repeat(32)}`,
    hostRef: null, expectedFrom: '2026-11-04T09:00:00.000Z', expectedUntil: '2026-11-04T10:00:00.000Z', updatedAt: '2026-11-04T09:00:00.000Z',
    state: 'expected' as 'expected' | 'arrived' | 'admitted' | 'denied' | 'departed', version: 1 };
  jest.mocked(guestVisits).mockImplementation(async () => [visit]);
  jest.mocked(transitionGuest).mockImplementation(async (_scope, body) => {
    const state = ({ arrive: 'arrived', admit: 'admitted', deny: 'denied', depart: 'departed', bind_camera:'expected' } as const)[body.action];
    visit = { ...visit, state, version: visit.version + 1 }; return { id: visit.id, state, version: visit.version };
  });
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ManualGuestDesk />));
  const area = host.querySelector('select')!; await act(async () => { area.value = 'area-private'; area.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(host.textContent).not.toContain('Record departure');
  for (const text of ['Record arrival', 'Admit', 'Record departure']) await act(async () => {
    Array.from(host.querySelectorAll('button')).find(item => item.textContent === text)!.click();
  });
  expect(jest.mocked(transitionGuest).mock.calls.map(call => [call[1].action, call[1].expectedVersion])).toEqual([['arrive', 1], ['admit', 2], ['depart', 3]]);
  expect(host.textContent).toContain('Departed'); expect(host.textContent).toContain('Desk reference: visit:private');
  expect(host.textContent).not.toContain(visit.visitRef); expect(host.textContent).not.toContain('area-private');
  await act(async () => root.unmount());
});

it('keeps desk references and action targets stable when equal-window visits reorder', async () => {
  const common = { tenantId: 'tenant-a', siteId: 'site-a', areaId: 'area-private', visitRef: `v_${'a'.repeat(32)}`,
    hostRef: `h_${'b'.repeat(32)}`, expectedFrom: '2026-11-04T09:00:00.000Z', expectedUntil: '2026-11-04T10:00:00.000Z',
    updatedAt: '2026-11-04T09:00:00.000Z', state: 'expected' as const, version: 1 };
  const first = { ...common, id: 'visit:first' }, second = { ...common, id: 'visit:second' };
  jest.mocked(guestVisits).mockResolvedValueOnce([first, second]).mockResolvedValueOnce([second, first]);
  jest.mocked(transitionGuest).mockResolvedValue({ id: first.id, state: 'arrived', version: 2 });
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ManualGuestDesk />));
  const area = host.querySelector('select')!;
  await act(async () => { area.value = 'area-private'; area.dispatchEvent(new Event('change', { bubbles: true })); });
  const row = (id: string) => Array.from(host.querySelectorAll('li')).find(item => item.textContent?.includes(`Desk reference: ${id}`))!;
  await act(async () => Array.from(row(first.id).querySelectorAll('button')).find(item=>item.textContent==='Record arrival')!.click());
  expect(jest.mocked(transitionGuest).mock.calls[0][1].visitId).toBe(first.id);
  expect(Array.from(host.querySelectorAll('li')).map(item => item.textContent)).toEqual([
    expect.stringContaining('Desk reference: visit:second'), expect.stringContaining('Desk reference: visit:first')]);
  await act(async () => Array.from(row(second.id).querySelectorAll('button')).find(item=>item.textContent==='Record arrival')!.click());
  expect(jest.mocked(transitionGuest).mock.calls[1][1].visitId).toBe(second.id);
  expect(host.textContent).not.toContain(common.visitRef); expect(host.textContent).not.toContain(common.hostRef);
  expect(host.textContent).not.toContain('area-private');
  await act(async () => root.unmount());
});

it('discards an unresolved action when the authenticated scope changes', async () => {
  const visit = { id: 'visit:private', tenantId: 'tenant-a', siteId: 'site-a', areaId: 'area-private', visitRef: `v_${'a'.repeat(32)}`,
    hostRef: null, expectedFrom: '2026-11-04T09:00:00.000Z', expectedUntil: '2026-11-04T10:00:00.000Z', updatedAt: '2026-11-04T09:00:00.000Z', state: 'expected' as const, version: 1 };
  jest.mocked(guestVisits).mockResolvedValue([visit]);
  let finish!: (value: { id: string; state: 'arrived'; version: number }) => void;
  jest.mocked(transitionGuest).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ManualGuestDesk />));
  const area = host.querySelector('select')!; await act(async () => { area.value = 'area-private'; area.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Record arrival')!.click());
  currentScope = 'scope-b'; currentSite = 'site-b'; rights = [];
  await act(async () => root.render(<ManualGuestDesk />));
  await act(async () => finish({ id: 'visit:private', state: 'arrived', version: 2 }));
  expect(host.textContent).not.toContain('Staff action recorded'); expect(host.textContent).not.toContain('visit:private');
  await act(async () => root.unmount());
});

it('records an explicitly configured camera arrival deadline and reopens its state', async () => {
  jest.mocked(guestAreas).mockResolvedValue({ choices: [{ siteId: 'site-a', areaId: 'area-private', label: 'Reception', cameras: [{ registryId: 'camera-private', label: 'Entrance camera', writable: true }] }], hasMore: false, cameraChoicesAvailable: true, cameraBindingAvailable: true, arrivalFollowUpAvailable: true });
  jest.mocked(createGuest).mockImplementation(async (_scope, body) => {
    jest.mocked(guestVisits).mockResolvedValue([{ id: 'visit:follow', tenantId: 'tenant-a', siteId: 'site-a', areaId: 'area-private', visitRef: body.visitRef, hostRef: null, expectedFrom: body.expectedFrom, expectedUntil: body.expectedUntil, updatedAt: body.expectedFrom, state: 'expected', version: 1, cameraRegistryId: body.cameraRegistryId, arrivalFollowUp: { deadlineAt: body.arrivalFollowUp!.deadlineAt, status: 'pending', cycleId: body.commandId } }]);
    return { id: 'visit:follow', state: 'expected', version: 1 };
  });
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ManualGuestDesk />));
  const area = host.querySelector('select')!; await act(async () => { area.value = 'area-private'; area.dispatchEvent(new Event('change', { bubbles: true })); });
  const camera = Array.from(host.querySelectorAll('label')).find(label => label.textContent?.startsWith('Camera (optional)'))!.querySelector('select')!;
  await act(async () => { camera.value = 'camera-private'; camera.dispatchEvent(new Event('change', { bubbles: true })); host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
  const times = host.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]');
  for (const [index, value] of ['2099-11-04T09:30', '2099-11-04T09:00', '2099-11-04T10:00'].entries()) await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(times[index], value); times[index].dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Record expected guest')!.click());
  expect(jest.mocked(createGuest).mock.calls[0][1]).toMatchObject({ cameraRegistryId: 'camera-private', arrivalFollowUp: { deadlineAt: new Date('2099-11-04T09:30').toISOString() } });
  expect(host.textContent).toContain('Arrival follow-up: Pending'); expect(host.textContent).not.toContain('Save camera');
  await act(async () => root.unmount());
});

it('binds an explicitly selected approved response source to the visit deadline',async()=>{
 const binding={sourceId:'source',sourceRevision:1,sourceApprovalHash:'b'.repeat(64),policyId:'policy',policyRevision:1,policyHash:'a'.repeat(64),label:'Late guest · Visitor response',location:{kind:'camera' as const,id:'camera-private',siteId:'site-a',revision:'r'},typeKey:'visit-missed',registryId:'camera-private',registryIds:['camera-private'],siteId:'site-a'};
 jest.mocked(guestAreas).mockResolvedValue({choices:[{siteId:'site-a',areaId:'area-private',label:'Reception',cameras:[{registryId:'camera-private',label:'Entrance camera',writable:true}]}],hasMore:false,cameraChoicesAvailable:true,cameraBindingAvailable:true,arrivalFollowUpAvailable:true});
 jest.mocked(guestFollowUpChoices).mockResolvedValue({available:true,items:[{binding,label:'Late guest · Visitor response'}],limited:false});
 jest.mocked(createGuest).mockResolvedValue({id:'visit:one',state:'expected',version:1});
 const host=document.createElement('div'),root=createRoot(host);await act(async()=>root.render(<ManualGuestDesk/>));
 const area=host.querySelector('select')!;await act(async()=>{area.value='area-private';area.dispatchEvent(new Event('change',{bubbles:true}));});
 const camera=Array.from(host.querySelectorAll('label')).find(label=>label.textContent?.startsWith('Camera (optional)'))!.querySelector('select')!;
 await act(async()=>{camera.value='camera-private';camera.dispatchEvent(new Event('change',{bubbles:true}));host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();await Promise.resolve();});
 const source=Array.from(host.querySelectorAll('label')).find(label=>label.textContent?.startsWith('Response source'))!.querySelector('select')!;
 expect(source.textContent).toContain('Late guest · Visitor response');expect(host.textContent).not.toContain('sourceRevision');
 await act(async()=>{source.value=JSON.stringify(binding);source.dispatchEvent(new Event('change',{bubbles:true}));});
 const times=host.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]');
 for(const [index,value] of ['2099-11-04T09:30','2099-11-04T09:00','2099-11-04T10:00'].entries())await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(times[index],value);times[index].dispatchEvent(new Event('input',{bubbles:true}));});
 await act(async()=>Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Record expected guest')!.click());
 expect(jest.mocked(createGuest)).toHaveBeenCalledWith('scope-a',expect.objectContaining({arrivalFollowUp:expect.objectContaining({binding})}),expect.any(AbortSignal));
 await act(async()=>root.unmount());
});

it('reopens the saved source label only through the scoped owner read',async()=>{
 jest.mocked(guestVisits).mockResolvedValue([{id:'visit:one',tenantId:'tenant-a',siteId:'site-a',areaId:'area-private',visitRef:`v_${'a'.repeat(32)}`,hostRef:null,expectedFrom:'2026-11-04T09:00:00.000Z',expectedUntil:'2026-11-04T10:00:00.000Z',updatedAt:'2026-11-04T09:00:00.000Z',state:'expected',version:1,cameraRegistryId:'camera-private',arrivalFollowUp:{deadlineAt:'2026-11-04T09:30:00.000Z',status:'pending',cycleId:'cycle',responseSourceConfigured:true}}]);
 const host=document.createElement('div'),root=createRoot(host);await act(async()=>root.render(<ManualGuestDesk/>));
 const area=host.querySelector('select')!;await act(async()=>{area.value='area-private';area.dispatchEvent(new Event('change',{bubbles:true}));});
 expect(host.textContent).toContain('Response source configured');expect(host.textContent).not.toContain('Late guest · Visitor response');
 await act(async()=>{Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Show response source')!.click();await Promise.resolve();});
 expect(jest.mocked(guestFollowUpLabel)).toHaveBeenCalledWith('scope-a','site-a','area-private','visit:one',expect.any(AbortSignal));
 expect(host.textContent).toContain('Late guest · Visitor response');await act(async()=>root.unmount());
});


it('traverses scoped visit pages and can act on a later canonical visit', async () => {
  const row = (id: string) => ({id, tenantId:'tenant-a',siteId:'site-a',areaId:'area-private',visitRef:`v_${'a'.repeat(32)}`,hostRef:null,expectedFrom:'2026-11-04T09:00:00.000Z',expectedUntil:'2026-11-04T10:00:00.000Z',updatedAt:'2026-11-04T09:00:00.000Z',state:'expected' as const,version:1});
  const first=Array.from({length:100},(_,i)=>row(`visit:${String(i).padStart(3,'0')}`));
  jest.mocked(guestVisits).mockImplementation(async (_scope,_tenant,_site,_area,_signal,afterId) => afterId ? [row('visit:later')] : first);
  jest.mocked(transitionGuest).mockResolvedValue({id:'visit:later',state:'arrived',version:2});
  const host=document.createElement('div'),root=createRoot(host); await act(async()=>root.render(<ManualGuestDesk/>));
  const area=host.querySelector('select')!; await act(async()=>{area.value='area-private';area.dispatchEvent(new Event('change',{bubbles:true}));});
  await act(async()=>{Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Next page')!.click();});
  expect(jest.mocked(guestVisits).mock.calls.at(-1)?.[5]).toBe('visit:099');
  expect(host.textContent).toContain('visit:later');
  await act(async()=>{Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Record arrival')!.click();});
  expect(jest.mocked(transitionGuest).mock.calls[0][1]).toMatchObject({visitId:'visit:later',action:'arrive',expectedVersion:1});
  expect(host.textContent).toContain('Desk reference: visit:later');
  await act(async()=>root.unmount());
});


it('discards a pending page after the selected scope changes',async()=>{
 let finish!: (rows: Awaited<ReturnType<typeof guestVisits>>) => void;
 const row=(id:string)=>({id,tenantId:'tenant-a',siteId:'site-a',areaId:'area-private',visitRef:`v_${'a'.repeat(32)}`,hostRef:null,expectedFrom:'2026-11-04T09:00:00.000Z',expectedUntil:'2026-11-04T10:00:00.000Z',updatedAt:'2026-11-04T09:00:00.000Z',state:'expected' as const,version:1});
 jest.mocked(guestVisits).mockImplementation((_a,_b,_c,_d,_e,afterId)=>afterId ? new Promise(resolve=>{finish=resolve;}) : Promise.resolve(Array.from({length:100},(_,i)=>row(`visit:${String(i).padStart(3,'0')}`))));
 const host=document.createElement('div'),root=createRoot(host);await act(async()=>root.render(<ManualGuestDesk/>));
 const area=host.querySelector('select')!;await act(async()=>{area.value='area-private';area.dispatchEvent(new Event('change',{bubbles:true}));});
 await act(async()=>{Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Next page')!.click();});
 currentScope='scope-b'; rights=[];await act(async()=>root.render(<ManualGuestDesk/>));
 await act(async()=>finish([row('visit:stale')]));expect(host.textContent).not.toContain('visit:stale');
 await act(async()=>root.unmount());
});
