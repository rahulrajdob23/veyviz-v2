/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { SupervisionIncidents } from './supervision-incidents';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
const mockHook = jest.fn(); const mockTask = jest.fn();
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));
jest.mock('@/components/alerts/workspace/use-alerts-workspace', () => ({ useAlertsWorkspace: (...args: unknown[]) => mockHook(...args) }));
jest.mock('@/components/alerts/workspace/incident-task-entry', () => ({ IncidentTaskEntry: (props: unknown) => { mockTask(props); return <p>Owner task status</p>; } }));
let host: HTMLDivElement; let root: ReturnType<typeof createRoot>;
const result = { owner: 'owner-a', meta: {}, rows: [{ id: 'event-a', incidentId: 'incident-a', incidentSummary: 'Person needs help' }], loading: false, error: null, forbidden: false, previousFilters: false, detail: null, detailLoading: false, detailError: null, refresh: jest.fn() };
beforeEach(() => { mockHook.mockReset().mockReturnValue(result); mockTask.mockReset(); host=document.createElement('div'); root=createRoot(host); Object.defineProperty(globalThis,'IS_REACT_ACT_ENVIRONMENT',{value:true,configurable:true}); });
afterEach(async () => { await act(async () => root.unmount()); });
async function render() { await act(async () => root.render(<SupervisionIncidents cameraId="registry-a" siteId="site-a" />)); }
it('uses the owner scoped incident queue and requires a confirmed selected detail for task status', async () => {
 await render(); expect(mockHook).toHaveBeenLastCalledWith({cameraId:'registry-a',siteId:'site-a',windowMs:7_200_000},true,undefined);
 expect(host.textContent).toContain('Person needs help'); expect(mockTask).not.toHaveBeenCalled();
 await act(async () => { Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Person needs help')!.click(); });
 expect(mockHook).toHaveBeenLastCalledWith(expect.any(Object),true,'incident-a'); expect(mockTask).not.toHaveBeenCalled();
 mockHook.mockReturnValue({...result,detail:{id:'different'}}); await render(); expect(mockTask).not.toHaveBeenCalled();
 mockHook.mockReturnValue({...result,detail:{id:'incident-a',siteId:'site-a',cameraId:'foreign'}}); await render(); expect(mockTask).not.toHaveBeenCalled();
 mockHook.mockReturnValue({...result,detail:{id:'incident-a',siteId:'site-a',cameraId:'registry-a'}}); await render();
 expect(mockTask).toHaveBeenLastCalledWith({owner:'owner-a',incidentId:'incident-a',incidentSiteId:'site-a',verifiedSiteId:'site-a',verifiedCameraId:'registry-a'});
});
it('hides incident and task state on denial, stale filters, or unresolved owner reads', async () => {
 mockHook.mockReturnValue({...result,detail:{id:'incident-a',siteId:'site-a',cameraId:'registry-a'}}); await render();
 await act(async () => { Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Person needs help')!.click(); });
 expect(host.textContent).toContain('Owner task status');
 for (const change of [{forbidden:true},{previousFilters:true},{loading:true},{error:'denied'},{meta:undefined}]) {
  mockHook.mockReturnValue({...result,detail:{id:'incident-a',siteId:'site-a',cameraId:'registry-a'},...change}); await render();
  expect(host.textContent).not.toContain('Person needs help'); expect(host.textContent).not.toContain('Owner task status');
 }
});
it('does not carry one incident task into a newly selected incident', async () => {
 const rows = [...result.rows, {id:'event-b',incidentId:'incident-b',incidentSummary:'Second incident'}];
 mockHook.mockReturnValue({...result,rows,detail:{id:'incident-a',siteId:'site-a',cameraId:'registry-a'}}); await render();
 await act(async () => { Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Person needs help')!.click(); });
 expect(host.textContent).toContain('Owner task status');
 await act(async () => { Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Second incident')!.click(); });
 expect(host.textContent).not.toContain('Owner task status');
 mockHook.mockReturnValue({...result,rows,detail:{id:'incident-b',siteId:'site-a',cameraId:'registry-a'}}); await render();
 expect(mockTask).toHaveBeenLastCalledWith({owner:'owner-a',incidentId:'incident-b',incidentSiteId:'site-a',verifiedSiteId:'site-a',verifiedCameraId:'registry-a'});
});
