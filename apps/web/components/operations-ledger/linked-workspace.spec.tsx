/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { OperationsLedgerWorkspace } from './operations-ledger-workspace';
import { OperationsLedgerRequestError, readLinkedIncidentEvent, readLinkedTaskCapabilities, readOperationsTaskAssignees, readOperationsException, readOperationsTaskCapabilities, listOperationsExceptions, sendLinkedOperationsTask } from '@/lib/operations-ledger';
jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));
jest.mock('@/i18n/navigation', () => ({ Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: {}, loading: false, error: null }) }));
jest.mock('@/lib/access-control', () => ({ hasAccess: () => true, OPERATIONS_CAMERA_CAPABILITY_WRITE_ACCESS: {}, OPERATIONS_CONTEXT_WRITE_ACCESS: {}, OPERATIONS_EVENT_REVIEW_ACCESS: {}, OPERATIONS_REPORT_RUN_ACCESS: {} }));
jest.mock('@/components/ui/button', () => ({ Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props}>{children}</button> }));
jest.mock('@/components/ui/badge', () => ({ Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
jest.mock('@/components/ui/sheet', () => ({ Sheet: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? <div>{children}</div> : null, SheetContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, SheetDescription: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, SheetHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, SheetTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2> }));
jest.mock('@/lib/operations-ledger', () => {
 const actual = jest.requireActual('@/lib/operations-ledger'); const empty = () => Promise.resolve([]);
 return { ...actual, readLinkedIncidentEvent: jest.fn(), readLinkedTaskCapabilities: jest.fn(), readOperationsTaskAssignees: jest.fn(), readOperationsException: jest.fn(), readOperationsTaskCapabilities: jest.fn(), sendLinkedOperationsTask: jest.fn(),
  listOperationsExceptions: jest.fn(empty), listOperationsAreas: jest.fn(empty), listOperationsRuleTemplates: jest.fn(empty), listOperationsRuleInstances: jest.fn(empty),
  listOperationsContexts: jest.fn(empty), listOperationsCameraCapabilities: jest.fn(empty), listOperationsAreaCameraMappings: jest.fn(empty), listOperationsEvidenceHealth: jest.fn(empty) };
});
const event = { id:'event-a', tenantId:'tenant-a', siteId:'site-a', areaId:'area-a',  rulePackId:'pack-a', cameraId:'camera-a', title:'Private staff response', plainLanguageIssue:'Incident', limitation:'Review required', status:'open', occurredAt:'2026-11-04T00:00:00Z', version:1, i5Managed:true };
const linked = { id:'event-a', scope:'scope-a', tenant:'tenant-a', siteId:'site-a' };
let host: HTMLDivElement; let root: ReturnType<typeof createRoot>; let originalRandomUUID: PropertyDescriptor | undefined;
beforeEach(() => { jest.clearAllMocks();jest.mocked(readOperationsTaskAssignees).mockReset().mockResolvedValue({items:[],limited:false});sessionStorage.clear();originalRandomUUID=Object.getOwnPropertyDescriptor(globalThis.crypto,'randomUUID');host=document.createElement('div');root=createRoot(host);Object.defineProperty(globalThis,'IS_REACT_ACT_ENVIRONMENT',{value:true,configurable:true}); });
afterEach(async () => { try { await act(async () => root.unmount()); } finally { if (originalRandomUUID) Object.defineProperty(globalThis.crypto,'randomUUID',originalRandomUUID); else Reflect.deleteProperty(globalThis.crypto,'randomUUID'); } });
async function render(value = linked) { await act(async () => { root.render(<OperationsLedgerWorkspace linkedEvent={value} />); await Promise.resolve(); await Promise.resolve(); }); }
it('opens the exact authorized event outside the queue and only current capability actions', async () => {
 jest.mocked(readLinkedIncidentEvent).mockResolvedValue(event);jest.mocked(readLinkedTaskCapabilities).mockResolvedValue({ available:true, actions:[{action:'accept',evidenceRefs:{}}] });
 await render(); await act(async () => { await Promise.resolve(); await Promise.resolve(); });
 expect(host.textContent).toContain('Private staff response');expect(host.textContent).toContain('accept');
 expect(host.textContent).toContain('Manual staff review. Automation status is unavailable in this view.');
 expect(host.textContent).toContain('Evidence health unavailable.');
 for (const label of ['Assign Action', 'Lock Incident', 'Mark Authorized', 'Resolve', 'False Alert'])
  expect(Array.from(host.querySelectorAll('button')).some(button => button.textContent === label)).toBe(false);
 expect(jest.mocked(readLinkedTaskCapabilities)).toHaveBeenCalledWith('scope-a','event-a',expect.any(AbortSignal));
});
it('does not render actions if capabilities are unavailable', async () => {
 jest.mocked(readLinkedIncidentEvent).mockResolvedValue(event);jest.mocked(readLinkedTaskCapabilities).mockResolvedValue({ available:false, actions:[] });
 await render(); await act(async () => { await Promise.resolve(); await Promise.resolve(); });
 expect(host.textContent).toContain('Task actions are unavailable');expect(Array.from(host.querySelectorAll('button')).some(button => button.textContent === 'accept')).toBe(false);
});
it('renders the generic source and reported clock limits without an invented rule or area',async()=>{
 const {areaId:_area,rulePackId:_pack,...base}=event;
 jest.mocked(readLinkedIncidentEvent).mockResolvedValue({...base,sourceKind:'generic_alert',registryId:'camera-a',sourceEventIds:['source'],
  sourceTimeAssurance:'unverified',sourceReceivedAt:'2026-11-04T00:00:01Z',genericSource:{incidentId:'incident',openingAlertId:'source',sourceEventId:'source',
    sourceActionableId:'SOURCE',sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)}});
 jest.mocked(readLinkedTaskCapabilities).mockResolvedValue({available:false,actions:[]});
 await render();await act(async()=>{await Promise.resolve();await Promise.resolve();});
 expect(host.textContent).toContain('Configured alert response');
 expect(host.textContent).toContain('Producer-reported event time; clock accuracy is unverified.');
 expect(host.textContent).toContain('Received:');expect(host.textContent).toContain('Private staff response');
 expect(host.textContent).not.toContain('pack-a');expect(host.textContent).toContain('Task actions are unavailable');
});
it('discards a late event after the selected scope changes', async () => {
 let finish!: (value: typeof event) => void;
 jest.mocked(readLinkedIncidentEvent).mockImplementationOnce(() => new Promise(resolve => { finish=resolve; })).mockRejectedValueOnce(new Error('unavailable'));
 await render(); await render({ ...linked, id:'event-b', scope:'scope-b' });
 await act(async () => { finish(event); await Promise.resolve(); await Promise.resolve(); });
 expect(host.textContent).not.toContain('Private staff response');expect(host.textContent).toContain('Staff response is unavailable');
});

it('preserves an actual evidence-health warning on the authorized selected case', async () => {
 jest.mocked(readLinkedIncidentEvent).mockResolvedValue({ ...event, evidenceHealth: { status: 'warning', message: 'Lighting needs review' } });
 jest.mocked(readLinkedTaskCapabilities).mockResolvedValue({ available:false, actions:[] });
 await render(); await act(async () => { await Promise.resolve(); await Promise.resolve(); });
 expect(host.textContent).toContain('Lighting needs review');
 expect(host.textContent).not.toContain('Evidence health unavailable.');
 expect(host.textContent).toContain('Manual staff review.');
});

it('refreshes the same scoped incident and current capabilities after a competing task action', async () => {
 Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable:true, value:() => '00000000-0000-4000-8000-000000000001' });
 jest.mocked(readLinkedIncidentEvent).mockResolvedValueOnce({ ...event, task: { state:'assigned' } })
   .mockResolvedValueOnce({ ...event, version:2, task: { state:'accepted' } });
 jest.mocked(readLinkedTaskCapabilities).mockResolvedValueOnce({ available:true, actions:[{action:'accept',evidenceRefs:{}}] })
   .mockResolvedValueOnce({ available:true, actions:[{action:'attend',evidenceRefs:{}}] });
 jest.mocked(sendLinkedOperationsTask).mockRejectedValueOnce(new OperationsLedgerRequestError(409));
 await render(); await act(async () => { await Promise.resolve(); await Promise.resolve(); });
 const accept=Array.from(host.querySelectorAll('button')).find(button => button.textContent==='accept'); expect(accept).toBeDefined();
 await act(async () => { accept!.click(); for(let i=0;i<8;i++) await Promise.resolve(); });
 expect(jest.mocked(sendLinkedOperationsTask)).toHaveBeenCalledWith('scope-a','event-a',expect.objectContaining({action:'accept',expectedVersion:1}));
 expect(jest.mocked(readLinkedIncidentEvent)).toHaveBeenLastCalledWith('scope-a','event-a','tenant-a','site-a',expect.any(AbortSignal));
 expect(jest.mocked(readLinkedTaskCapabilities)).toHaveBeenLastCalledWith('scope-a','event-a',expect.any(AbortSignal));
 expect(host.textContent).toContain('accepted'); expect(host.textContent).toContain('attend');
 expect(Array.from(host.querySelectorAll('button')).some(button => button.textContent==='accept')).toBe(false);
 expect(host.textContent).toContain('The task action could not be saved.');
});

it('removes stale detail when the owner denies the post-conflict scoped reread', async () => {
 Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable:true, value:() => '00000000-0000-4000-8000-000000000001' });
 jest.mocked(readLinkedIncidentEvent).mockResolvedValueOnce({ ...event, task: { state:'assigned' } }).mockRejectedValueOnce(new Error('unavailable'));
 jest.mocked(readLinkedTaskCapabilities).mockResolvedValue({ available:true, actions:[{action:'accept',evidenceRefs:{}}] });
 jest.mocked(sendLinkedOperationsTask).mockRejectedValueOnce(new OperationsLedgerRequestError(409));
 await render(); await act(async () => { await Promise.resolve(); await Promise.resolve(); });
 const accept=Array.from(host.querySelectorAll('button')).find(button => button.textContent==='accept'); expect(accept).toBeDefined();
 await act(async () => { accept!.click(); for(let i=0;i<8;i++) await Promise.resolve(); });
 expect(host.textContent).toContain('Staff response is unavailable');
 expect(host.textContent).not.toContain('Private staff response');
 expect(Array.from(host.querySelectorAll('button')).some(button => button.textContent==='accept')).toBe(false);
});

it('assigns only a current named eligible staff choice and holds assignment when choices fail', async () => {
 Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable:true, value:() => '00000000-0000-4000-8000-000000000001' });
 jest.mocked(readLinkedIncidentEvent).mockResolvedValue(event);
 jest.mocked(readLinkedTaskCapabilities).mockResolvedValue({ available:true, actions:[{action:'assign',evidenceRefs:{}}] });
 jest.mocked(readOperationsTaskAssignees).mockResolvedValueOnce({ items:[{id:'private-worker-id',label:'Worker Name'}],limited:false }).mockRejectedValueOnce(new Error('unavailable'));
 jest.mocked(sendLinkedOperationsTask).mockResolvedValue({ ...event, version:2, task:{state:'assigned'} } as never);
 await render(); await act(async () => { await Promise.resolve(); await Promise.resolve(); });
 expect(host.textContent).toContain('Worker Name'); expect(host.textContent).not.toContain('private-worker-id'); expect(host.textContent).not.toContain('Assignee ID');
 const assign=Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='assign')!;expect(assign.disabled).toBe(true);
 const select=Array.from(host.querySelectorAll('label')).find(label=>label.textContent?.startsWith('Assignee'))!.querySelector('select')!;
 await act(async()=>{select.value='private-worker-id';select.dispatchEvent(new Event('change',{bubbles:true}));});
 expect(assign.disabled).toBe(false);await act(async()=>{assign.click();for(let i=0;i<8;i++)await Promise.resolve();});
 expect(jest.mocked(sendLinkedOperationsTask)).toHaveBeenCalledWith('scope-a','event-a',expect.objectContaining({action:'assign',assigneeId:'private-worker-id',expectedVersion:1}));
 expect(host.textContent).toContain('Eligible staff choices are unavailable.');
 expect(Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='assign')?.disabled).toBe(true);
});

it('reads back the real acceptance deadline, overdue state, reminder and backup without exposing identifiers as names', async () => {
 jest.mocked(readLinkedIncidentEvent).mockResolvedValue({ ...event, task: { state:'assigned', assigneeId:'private-owner', backupId:'private-backup', acceptanceDueAt:'2026-11-04T00:01:00.000Z', acceptanceOverdueAt:'2026-11-04T00:02:00.000Z', acceptanceReminderMs:1500 } });
 jest.mocked(readLinkedTaskCapabilities).mockResolvedValue({ available:true, actions:[] });
 await render(); await act(async () => { await Promise.resolve(); await Promise.resolve(); });
 expect(host.textContent).toContain('Acceptance due'); expect(host.textContent).toContain('Acceptance overdue since'); expect(host.textContent).toContain('Acceptance reminder interval'); expect(host.textContent).toContain('1.5 seconds');
 expect(host.textContent).toContain('Backup'); expect(host.textContent).toContain('Staff name unavailable'); expect(host.textContent).not.toContain('private-owner'); expect(host.textContent).not.toContain('private-backup');
});

it('conceals eligible staff immediately when the linked authorization scope changes', async () => {
 let finish!: (value: {items:Array<{id:string;label:string}>;limited:boolean}) => void;
 jest.mocked(readLinkedIncidentEvent).mockResolvedValue(event);
 jest.mocked(readLinkedTaskCapabilities).mockResolvedValue({ available:true, actions:[{action:'assign',evidenceRefs:{}}] });
 jest.mocked(readOperationsTaskAssignees).mockImplementation((_id,_query,_signal,scope)=>scope==='scope-a' ? Promise.resolve({items:[{id:'staff-a',label:'Private Name'}],limited:false}) : new Promise(resolve=>{finish=resolve;}));
 await render(); await act(async()=>{await Promise.resolve();await Promise.resolve();}); expect(host.textContent).toContain('Private Name');
 await render({ ...linked, scope:'scope-b' }); expect(host.textContent).not.toContain('Private Name');
 await act(async()=>{finish({items:[{id:'staff-b',label:'New Name'}],limited:false});await Promise.resolve();});
 expect(host.textContent).toContain('New Name'); expect(host.textContent).not.toContain('Private Name');
});

it('shows event-owned responsible labels to non-assigners independently of the assignee search', async () => {
 jest.mocked(readLinkedIncidentEvent).mockResolvedValue({ ...event, task:{state:'assigned',assigneeId:'owner',backupId:'backup'}, taskLabels:[{id:'owner',label:'Owner Name'},{id:'backup',label:'Backup Name'}] });
 jest.mocked(readLinkedTaskCapabilities).mockResolvedValue({available:true,actions:[{action:'accept',evidenceRefs:{}}]});
 await render(); await act(async()=>{await Promise.resolve();await Promise.resolve();});
 expect(host.textContent).toContain('Owner Name');expect(host.textContent).toContain('Backup Name');expect(readOperationsTaskAssignees).not.toHaveBeenCalled();
});
it('retains event-owned responsible labels when the assignment search changes', async () => {
 jest.mocked(readLinkedIncidentEvent).mockResolvedValue({ ...event, task:{state:'assigned',assigneeId:'private-owner'},taskLabels:[{id:'private-owner',label:'Owner Name'}] });
 jest.mocked(readLinkedTaskCapabilities).mockResolvedValue({available:true,actions:[{action:'assign',evidenceRefs:{}}]});
 jest.mocked(readOperationsTaskAssignees).mockResolvedValue({items:[{id:'other',label:'Other Name'}],limited:false});
 await render(); await act(async()=>{await Promise.resolve();await Promise.resolve();});
 const search=Array.from(host.querySelectorAll('label')).find(label=>label.textContent?.startsWith('Find staff'))!.querySelector('input')!;
 await act(async()=>{const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;setter.call(search,'Other');search.dispatchEvent(new Event('input',{bubbles:true}));});
 await act(async()=>{Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Search staff')!.click();await Promise.resolve();});
 expect(host.textContent).toContain('Owner Name');expect(host.textContent).not.toContain('private-owner');
});

it('shows owner-read names in the ordinary queue detail only for the same event snapshot', async () => {
 const row={...event,task:{state:'assigned',assigneeId:'private-owner'}};
 jest.mocked(listOperationsExceptions).mockResolvedValue([row]);
 jest.mocked(readOperationsTaskCapabilities).mockResolvedValue({available:true,actions:[{action:'accept',evidenceRefs:{}}]});
 jest.mocked(readOperationsException).mockResolvedValue({...row,taskLabels:[{id:'private-owner',label:'Owner Name'}]});
 await act(async()=>{root.render(<OperationsLedgerWorkspace />);});
 await act(async()=>{for(let i=0;i<8;i++)await Promise.resolve();});
 expect(listOperationsExceptions).toHaveBeenCalledWith({limit:'100'});
 const tab=Array.from(host.querySelectorAll('[role="tab"]')).find(item=>item.textContent==='Exceptions');expect(tab).toBeDefined();
 await act(async()=>{tab!.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));await Promise.resolve();});
 expect(tab!.getAttribute('data-state')).toBe('active');expect(host.textContent).toContain('Private staff response');
 const button=Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Review');expect(button).toBeDefined();
 await act(async()=>{button!.click();for(let i=0;i<8;i++)await Promise.resolve();});
 expect(readOperationsException).toHaveBeenCalledWith('event-a',expect.any(AbortSignal));
 expect(host.textContent).toContain('Owner Name');expect(host.textContent).not.toContain('private-owner');
 await act(async()=>root.unmount());root=createRoot(host);
 jest.mocked(readOperationsException).mockResolvedValue({...row,version:2,taskLabels:[{id:'private-owner',label:'Stale Name'}]});
 await act(async()=>{root.render(<OperationsLedgerWorkspace />);});await act(async()=>{for(let i=0;i<8;i++)await Promise.resolve();});
 const secondTab=Array.from(host.querySelectorAll('[role="tab"]')).find(item=>item.textContent==='Exceptions');expect(secondTab).toBeDefined();
 await act(async()=>{secondTab!.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));await Promise.resolve();});
 const secondReview=Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Review');expect(secondReview).toBeDefined();
 await act(async()=>{secondReview!.click();for(let i=0;i<8;i++)await Promise.resolve();});
 expect(host.textContent).toContain('Staff name unavailable');expect(host.textContent).not.toContain('Stale Name');
});
