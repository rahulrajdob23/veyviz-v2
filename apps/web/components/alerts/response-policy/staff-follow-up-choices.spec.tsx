/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { StaffFollowUpChoices } from './staff-follow-up-choices';
import { readStaffFollowUpChoices } from './staff-follow-up-client';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('./staff-follow-up-client', () => ({ readStaffFollowUpChoices: jest.fn() }));

it('applies only an available workflow and eligible staff and keeps existing settings when choices fail', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'), root = createRoot(host), change = jest.fn(), availability = jest.fn();
  const policy = { tenantId: 'tenant', followUp: { workflow: 'operations_ledger', taskPolicyRevision: 'old', ownerId: 'old-staff', verificationRequired: true } } as never;
  jest.mocked(readStaffFollowUpChoices).mockImplementation(async (_scope,_policy,_query,_cursor,_signal,validate) => ({ items: [{ workflowId: 'north', name: 'North', revision: 'r1', attendanceDueMs: 60000, acceptanceDueMs: 1001, cameraIds: ['camera'], principals: [{ id: 'staff', label: 'Staff' }] }], nextCursor: null, principalSearchLimited: false, ...(validate ? {selectionValid:true} : {}) }));
  await act(async () => { root.render(<StaffFollowUpChoices scope="scope" policy={policy} canEdit onChange={change} onAvailability={availability} />); await Promise.resolve(); });
  const select = (label: string) => Array.from(host.querySelectorAll('label')).find(item => item.textContent?.includes(label))!.querySelector('select')!;
  await act(async () => { const element = select('Existing task workflow'); element.value = 'north'; element.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { const element = select('Responsible staff'); element.value = 'staff'; element.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { const element = Array.from(host.querySelectorAll('label')).find(item => item.textContent?.includes('Acceptance due'))!.querySelector('input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, '1.001'); element.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Apply staff settings')!.click());
  expect(change).toHaveBeenCalledWith(expect.objectContaining({ workflowId: 'north', taskPolicyRevision: 'r1', ownerId: 'staff', acceptanceDueMs: 1001 }));
  jest.mocked(readStaffFollowUpChoices).mockRejectedValueOnce(new Error('unavailable'));
  await act(async () => { root.render(<StaffFollowUpChoices scope="other" policy={policy} canEdit onChange={change} onAvailability={availability} />); await Promise.resolve(); });
  expect(host.textContent).toContain('Existing settings are preserved');
  expect(host.textContent).toContain('Staff name unavailable'); expect(host.textContent).not.toContain('old-staff');
  expect(change).toHaveBeenCalledTimes(1); expect((policy as {followUp:{ownerId:string}}).followUp.ownerId).toBe('old-staff');
  await act(async () => root.unmount());
});

it('shows only current eligible owner labels when reopening saved staff settings', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'), root = createRoot(host), change = jest.fn();
  const policy = { tenantId: 'tenant', followUp: { workflow: 'operations_ledger', workflowId: 'north', taskPolicyRevision: 'r1', ownerId: 'private-owner', backupId: 'private-backup', verificationRequired: true } } as never;
  jest.mocked(readStaffFollowUpChoices).mockResolvedValue({ items: [{ workflowId: 'north', name: 'North', revision: 'r1', attendanceDueMs: 60000, acceptanceDueMs: 1000, cameraIds: ['camera'], principals: [{ id: 'private-owner', label: 'Owner Name' }, { id: 'private-backup', label: 'Backup Name' }] }], nextCursor: null, principalSearchLimited: false, selectionValid: true, selectedLabels: [{id:'private-owner',label:'Owner Name'},{id:'private-backup',label:'Backup Name'}] });
  await act(async () => { root.render(<StaffFollowUpChoices scope="scope" policy={policy} canEdit onChange={change} onAvailability={jest.fn()} />); await Promise.resolve(); });
  expect(host.textContent).toContain('responsible staff: Owner Name; backup: Backup Name');
  expect(host.textContent).not.toContain('private-owner'); expect(host.textContent).not.toContain('private-backup'); expect(change).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});


it('keeps separately searched names for display but requires a fresh pair decision before apply', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div'),root=createRoot(host),change=jest.fn(),availability=jest.fn();
  let pairValid=true; const workflow={workflowId:'north',name:'North',revision:'r1',attendanceDueMs:60000,acceptanceDueMs:1000,cameraIds:['camera']};
  jest.mocked(readStaffFollowUpChoices).mockImplementation(async (_scope,current,query,_cursor,_signal,validate)=>({items:[{...workflow,principals:query==='backup'?[{id:'b',label:'Backup'}]:[{id:'a',label:'Alice'}]}],nextCursor:null,principalSearchLimited:false,...(validate?{selectionValid:pairValid,...(pairValid&&current.followUp?{selectedLabels:[{id:'a',label:'Alice'},...(current.followUp.backupId?[{id:'b',label:'Backup'}]:[])]}:{})}:{})}));
  const policy={tenantId:'tenant',selectors:[]} as never;
  await act(async()=>{root.render(<StaffFollowUpChoices scope="scope" policy={policy} canEdit onChange={change} onAvailability={availability}/>);await Promise.resolve();});
  const select=(label:string)=>Array.from(host.querySelectorAll('label')).find(item=>item.textContent?.includes(label))!.querySelector('select')!;
  const choose=async(label:string,value:string)=>act(async()=>{const e=select(label);e.value=value;e.dispatchEvent(new Event('change',{bubbles:true}));await Promise.resolve();});
  await choose('Existing task workflow','north');await choose('Responsible staff','a');
  await act(async()=>{const input=host.querySelector('input[maxlength="100"]')!;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'backup');input.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>{Array.from(host.querySelectorAll('button')).find(x=>x.textContent==='Search staff')!.click();await Promise.resolve();});
  expect(select('Responsible staff').textContent).toContain('Alice');await choose('Backup staff','b');
  await act(async()=>{await Promise.resolve();await Promise.resolve();});
  const apply=Array.from(host.querySelectorAll('button')).find(x=>x.textContent==='Apply staff settings')!;expect(apply.disabled).toBe(false);
  await act(async()=>apply.click());expect(change).toHaveBeenCalledWith(expect.objectContaining({ownerId:'a',backupId:'b'}));
  const saved=change.mock.calls[0][0];expect(availability).toHaveBeenLastCalledWith(JSON.stringify(['scope',{tenantId:'tenant',selectors:[],followUp:saved}]),true);
  pairValid=false;await act(async()=>{root.render(<StaffFollowUpChoices scope="other" policy={policy} canEdit onChange={change} onAvailability={availability}/>);await Promise.resolve();await Promise.resolve();});
  expect(apply.disabled).toBe(true);expect(change).toHaveBeenCalledTimes(1);await act(async()=>root.unmount());
});


it('ignores a late pair-validation reply after the selected person changes', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div'),root=createRoot(host),change=jest.fn();let resolveOld:((value: never)=>void)|undefined;
  const result={items:[{workflowId:'north',name:'North',revision:'r1',attendanceDueMs:60000,cameraIds:['camera'],principals:[{id:'a',label:'Alice'},{id:'b',label:'Bob'}]}],nextCursor:null,principalSearchLimited:false};
  jest.mocked(readStaffFollowUpChoices).mockImplementation(async (_scope,policy,_q,_c,_signal,validate)=>{
    if(!validate)return result;
    if(policy.followUp?.ownerId==='a')return await new Promise(resolve=>{resolveOld=resolve as (value:never)=>void;});
    return {...result,selectionValid:false};
  });
  await act(async()=>{root.render(<StaffFollowUpChoices scope="scope" policy={{tenantId:'tenant',selectors:[]} as never} canEdit onChange={change} onAvailability={jest.fn()}/>);await Promise.resolve();});
  const select=(label:string)=>Array.from(host.querySelectorAll('label')).find(x=>x.textContent?.includes(label))!.querySelector('select')!;
  const choose=async(label:string,value:string)=>act(async()=>{const e=select(label);e.value=value;e.dispatchEvent(new Event('change',{bubbles:true}));await Promise.resolve();});
  await choose('Existing task workflow','north');await choose('Responsible staff','a');expect(resolveOld).toBeDefined();await choose('Responsible staff','b');
  await act(async()=>{resolveOld!({...result,selectionValid:true} as never);await Promise.resolve();});
  expect(Array.from(host.querySelectorAll('button')).find(x=>x.textContent==='Apply staff settings')!.disabled).toBe(true);expect(change).not.toHaveBeenCalled();await act(async()=>root.unmount());
});


it('ignores a late staff search after a newer query',async()=>{
 (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div'),root=createRoot(host);let finish:((value:never)=>void)|undefined;
 const result=(id:string,label:string)=>({items:[{workflowId:'north',name:'North',revision:'r1',attendanceDueMs:60000,cameraIds:['camera'],principals:[{id,label}]}],nextCursor:null,principalSearchLimited:false});
 jest.mocked(readStaffFollowUpChoices).mockImplementation(async(_scope,_policy,query)=>query==='slow'?await new Promise(resolve=>{finish=resolve as (value:never)=>void;}):result(query==='fast'?'fast':'initial',query==='fast'?'Current Name':'Initial Name'));
 await act(async()=>{root.render(<StaffFollowUpChoices scope="scope" policy={{tenantId:'tenant',selectors:[]} as never} canEdit onChange={jest.fn()} onAvailability={jest.fn()}/>);await Promise.resolve();});
 const search=async(value:string)=>{await act(async()=>{const e=host.querySelector('input[maxlength="100"]')!;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));});await act(async()=>{Array.from(host.querySelectorAll('button')).find(x=>x.textContent==='Search staff')!.click();await Promise.resolve();});};
 await search('slow');expect(finish).toBeDefined();await search('fast');await act(async()=>{finish!(result('slow','Stale Name') as never);await Promise.resolve();});
 const select=Array.from(host.querySelectorAll('label')).find(x=>x.textContent?.includes('Existing task workflow'))!.querySelector('select')!;await act(async()=>{select.value='north';select.dispatchEvent(new Event('change',{bubbles:true}));});
 expect(host.textContent).toContain('Current Name');expect(host.textContent).not.toContain('Stale Name');await act(async()=>root.unmount());
});


it('keeps selected ids while reporting unavailable labels when the exact owner read is unavailable',async()=>{
 (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div'),root=createRoot(host),availability=jest.fn();const policy={tenantId:'tenant',followUp:{workflow:'operations_ledger',workflowId:'north',taskPolicyRevision:'r1',ownerId:'a',backupId:'b',verificationRequired:true}} as never;
 jest.mocked(readStaffFollowUpChoices).mockImplementation(async(_scope,_policy,_query,_cursor,_signal,validate)=>({items:[{workflowId:'north',name:'North',revision:'r1',attendanceDueMs:60000,acceptanceDueMs:1000,cameraIds:['camera'],principals:[]}],nextCursor:null,principalSearchLimited:false,...(validate?{selectionValid:true}:{})}));
 await act(async()=>{root.render(<StaffFollowUpChoices scope="scope" policy={policy} canEdit onChange={jest.fn()} onAvailability={availability}/>);await Promise.resolve();await Promise.resolve();});
 expect(host.textContent).toContain('responsible staff: Staff name unavailable; backup: Staff name unavailable');const select=(label:string)=>Array.from(host.querySelectorAll('label')).find(x=>x.textContent?.includes(label))!.querySelector('select')!;expect(select('Responsible staff').value).toBe('a');expect(select('Backup staff').value).toBe('b');expect(availability).toHaveBeenLastCalledWith(expect.any(String),true);await act(async()=>root.unmount());
});


it('does not authorize a saved off-page workflow from a late response after scope changes',async()=>{
 (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div'),root=createRoot(host),availability=jest.fn();let finish:((value:never)=>void)|undefined;
 const policy={tenantId:'tenant',selectors:[],followUp:{workflow:'operations_ledger',workflowId:'north',taskPolicyRevision:'r1',ownerId:'a',verificationRequired:true}} as never;
 const other={items:[{workflowId:'other',name:'Other',revision:'r1',attendanceDueMs:60000,cameraIds:['camera'],principals:[]}],nextCursor:null,principalSearchLimited:false};const selected={items:[{workflowId:'north',name:'North',revision:'r1',attendanceDueMs:60000,cameraIds:['camera'],principals:[{id:'a',label:'Alice'}]}],nextCursor:null,principalSearchLimited:false,selectionValid:true,selectedLabels:[{id:'a',label:'Alice'}]};
 jest.mocked(readStaffFollowUpChoices).mockImplementation(async(scope,_policy,_query,_cursor,_signal,validate)=>{if(!validate)return other;if(scope==='old')return await new Promise(resolve=>{finish=resolve as (value:never)=>void;});return {...other,selectionValid:false};});
 await act(async()=>{root.render(<StaffFollowUpChoices scope="old" policy={policy} canEdit onChange={jest.fn()} onAvailability={availability}/>);await Promise.resolve();});expect(finish).toBeDefined();
 await act(async()=>{root.render(<StaffFollowUpChoices scope="new" policy={policy} canEdit onChange={jest.fn()} onAvailability={availability}/>);await Promise.resolve();});
 await act(async()=>{finish!(selected as never);await Promise.resolve();});expect(host.textContent).not.toContain('North');expect(host.textContent).not.toContain('Alice');expect(availability).not.toHaveBeenCalledWith(JSON.stringify(['old',policy]),true);await act(async()=>root.unmount());
});
