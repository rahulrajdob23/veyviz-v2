/** @jest-environment jsdom */
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {ResponsePolicySourceConfiguration} from './response-policy-source-configuration';
import {manageSources,saveSource} from './response-policy-source-client';
jest.mock('./response-policy-source-client',()=>({manageSources:jest.fn(),saveSource:jest.fn()}));
it('creates and reopens an owner-confirmed scoped health input with the same retry command',async()=>{
  (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  jest.clearAllMocks();Object.defineProperty(crypto,'randomUUID',{value:jest.fn().mockReturnValueOnce('approval').mockReturnValueOnce('command'),configurable:true});
  const location={kind:'named_location' as const,id:'location',siteId:'site',revision:'revision'};
  const definition={name:'Camera health',enabled:true,siteId:'site',registryIds:['camera'],location,kind:'coverage_observation' as const,typeKey:'health',domainClass:'health' as const,maintenance:'none' as const};
  const approval={version:1 as const,tenantId:'tenant',approvalId:'approval',revision:1,sourceId:'source',definition,scopeHash:'a'.repeat(64),typeHash:'b'.repeat(64),approvedBy:'admin',approvedAt:1};
  const available={approvals:[],types:[{key:'health',label:'Camera offline'}],providerAvailable:true};
  jest.mocked(manageSources).mockResolvedValueOnce({data:available}).mockResolvedValueOnce({data:{...available,approvals:[approval]}});
  jest.mocked(saveSource).mockRejectedValueOnce(new Error('lost reply')).mockResolvedValueOnce({data:approval});
  const catalog={camera:{registryId:'camera',siteId:'site',name:'Entrance'},drawings:[],externalSources:[]};
  const named={location:{locationId:'location',siteId:'site',revisionId:'revision',name:'North',members:[{registryId:'camera'}]},catalogs:[catalog]} as never;
  const host=document.createElement('div'),root=createRoot(host);await act(async()=>root.render(<ResponsePolicySourceConfiguration scope="scope" tenantId="tenant" catalog={catalog} named={named} authority="authority"/>));
  const click=async(label:string)=>act(async()=>{Array.from(host.querySelectorAll('button')).find(button=>button.textContent===label)!.click();});
  await click('Create health input');const input=host.querySelector('input')!;await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'Camera health');input.dispatchEvent(new Event('input',{bubbles:true}));});
  const select=Array.from(host.querySelectorAll('label')).find(label=>label.textContent?.startsWith('Alert type'))!.querySelector('select')!;await act(async()=>{select.value='health';select.dispatchEvent(new Event('change',{bubbles:true}));});
  await click('Save health input');expect(host.textContent).toContain('Retry the same request');await click('Retry save');
  expect(jest.mocked(saveSource).mock.calls[0]).toEqual(jest.mocked(saveSource).mock.calls[1]);expect(host.textContent).toContain('saved and read back');
  await click('Camera health');expect(host.textContent).toContain('North');expect(host.querySelector('input')!.value).toBe('Camera health');
  await act(async()=>root.unmount());
});

it('creates and reopens a named visitor input while execution availability remains separate',async()=>{
  (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  jest.clearAllMocks();Object.defineProperty(crypto,'randomUUID',{value:jest.fn().mockReturnValueOnce('visitor-approval').mockReturnValueOnce('visitor-command'),configurable:true});
  const location={kind:'named_location' as const,id:'location',siteId:'site',revision:'revision'};
  const definition={name:'Late visitor',enabled:true,siteId:'site',registryIds:['camera'],location,kind:'visit_state' as const,typeKey:'visitor',domainClass:'operational' as const,maintenance:'none' as const};
  const approval={version:1 as const,tenantId:'tenant',approvalId:'visitor-approval',revision:1,sourceId:'source',definition,scopeHash:'a'.repeat(64),typeHash:'b'.repeat(64),approvedBy:'admin',approvedAt:1};
  const available={approvals:[],types:[{key:'visitor',label:'Visitor follow-up'}],providerAvailable:false};
  jest.mocked(manageSources).mockResolvedValueOnce({data:available}).mockResolvedValueOnce({data:{...available,approvals:[approval]}});jest.mocked(saveSource).mockResolvedValueOnce({data:approval});
  const catalog={camera:{registryId:'camera',siteId:'site',name:'Entrance'},drawings:[],externalSources:[]};
  const named={location:{locationId:'location',siteId:'site',revisionId:'revision',name:'North',members:[{registryId:'camera'}]},catalogs:[catalog]} as never;
  const host=document.createElement('div'),root=createRoot(host);await act(async()=>root.render(<ResponsePolicySourceConfiguration scope="scope" tenantId="tenant" catalog={catalog} named={named} authority="authority"/>));
  const click=async(label:string)=>act(async()=>{Array.from(host.querySelectorAll('button')).find(button=>button.textContent===label)!.click();});
  expect(host.textContent).toContain('execution availability is checked');await click('Create visitor input');
  const input=host.querySelector('input')!;await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'Late visitor');input.dispatchEvent(new Event('input',{bubbles:true}));});
  const select=Array.from(host.querySelectorAll('label')).find(label=>label.textContent?.startsWith('Alert type'))!.querySelector('select')!;await act(async()=>{select.value='visitor';select.dispatchEvent(new Event('change',{bubbles:true}));});await click('Save visitor input');
  expect(jest.mocked(saveSource)).toHaveBeenCalledWith('scope',expect.objectContaining({definition}));
  expect(host.textContent).toContain('Visitor input saved and read back.');await click('Late visitor');expect(host.querySelector('input')!.value).toBe('Late visitor');
  await act(async()=>root.unmount());
});

it('selects an authorized camera context and saves a camera subset with maintenance, then reopens it',async()=>{
  (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  jest.clearAllMocks();Object.defineProperty(crypto,'randomUUID',{value:jest.fn().mockReturnValueOnce('subset-approval').mockReturnValueOnce('subset-command').mockReturnValueOnce('edit-command'),configurable:true});
  const location={kind:'named_location' as const,id:'location',siteId:'site',revision:'revision'};
  const definition={name:'Back camera health',enabled:true,siteId:'site',registryIds:['camera-b'],location,kind:'coverage_observation' as const,typeKey:'health',domainClass:'health' as const,maintenance:'suppress' as const};
  const approval={version:1 as const,tenantId:'tenant',approvalId:'subset-approval',revision:1,sourceId:'source',definition,scopeHash:'a'.repeat(64),typeHash:'b'.repeat(64),approvedBy:'admin',approvedAt:1};
  const available={approvals:[],types:[{key:'health',label:'Camera offline'}],providerAvailable:true};
  jest.mocked(manageSources).mockResolvedValueOnce({data:available}).mockResolvedValueOnce({data:available}).mockResolvedValueOnce({data:available}).mockResolvedValueOnce({data:{...available,approvals:[approval]}});
  jest.mocked(saveSource).mockResolvedValueOnce({data:approval});
  const a={camera:{registryId:'camera-a',siteId:'site',name:'Front'},drawings:[],externalSources:[]},b={camera:{registryId:'camera-b',siteId:'site',name:'Back'},drawings:[],externalSources:[]};
  const named={location:{locationId:'location',siteId:'site',revisionId:'revision',name:'North',members:[{registryId:'camera-a'},{registryId:'camera-b'}]},catalogs:[a,b]} as never;
  const host=document.createElement('div'),root=createRoot(host);await act(async()=>root.render(<ResponsePolicySourceConfiguration scope="scope" tenantId="tenant" catalog={a} named={named} authority="authority"/>));
  const label=(text:string)=>Array.from(host.querySelectorAll('label')).find(item=>item.textContent?.startsWith(text))!;
  const choose=async(control:HTMLSelectElement,value:string)=>act(async()=>{control.value=value;control.dispatchEvent(new Event('change',{bubbles:true}));});
  const click=async(text:string)=>act(async()=>{Array.from(host.querySelectorAll('button')).find(item=>item.textContent===text)!.click();});
  await choose(label('Configuration camera').querySelector('select')!,'camera-b');
  expect(jest.mocked(manageSources).mock.calls[1]).toEqual(expect.arrayContaining(['scope','camera-b',['camera-a','camera-b']]));
  await click('Create health input');const front=label('Front').querySelector('input')!,back=label('Back').querySelector('input')!;
  expect(back.disabled).toBe(true);await act(async()=>front.click());expect(jest.mocked(manageSources).mock.calls[2]).toEqual(['scope','camera-b',['camera-b']]);
  const name=label('Name').querySelector('input')!;await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(name,'Back camera health');name.dispatchEvent(new Event('input',{bubbles:true}));});
  await choose(label('Alert type').querySelector('select')!,'health');await choose(label('Maintenance').querySelector('select')!,'suppress');await click('Save health input');
  expect(jest.mocked(saveSource)).toHaveBeenCalledWith('scope',expect.objectContaining({definition}));
  expect(jest.mocked(manageSources).mock.calls[3]).toEqual(['scope','camera-b',['camera-b']]);
  await click('Back camera health');expect(label('Back').querySelector('input')!.checked).toBe(true);expect(label('Front').querySelector('input')!.checked).toBe(false);
  expect(label('Maintenance').querySelector('select')!.value).toBe('suppress');expect(host.textContent).toContain('North');await act(async()=>root.unmount());
});

it('discards stale alert type results when the selected camera set changes again',async()=>{
  (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  jest.clearAllMocks();Object.defineProperty(crypto,'randomUUID',{value:jest.fn().mockReturnValueOnce('approval').mockReturnValueOnce('command'),configurable:true});
  const available={approvals:[],types:[{key:'safe',label:'Current type'}],providerAvailable:true};
  let resolveSubset!:(value:Awaited<ReturnType<typeof manageSources>>)=>void;
  jest.mocked(manageSources).mockResolvedValueOnce({data:available}).mockImplementationOnce(()=>new Promise(resolve=>{resolveSubset=resolve;}));
  const a={camera:{registryId:'camera-a',siteId:'site',name:'Front'},drawings:[],externalSources:[]},b={camera:{registryId:'camera-b',siteId:'site',name:'Back'},drawings:[],externalSources:[]};
  const named={location:{locationId:'location',siteId:'site',revisionId:'revision',name:'North',members:[{registryId:'camera-a'},{registryId:'camera-b'}]},catalogs:[a,b]} as never;
  const host=document.createElement('div'),root=createRoot(host);await act(async()=>root.render(<ResponsePolicySourceConfiguration scope="scope" tenantId="tenant" catalog={a} named={named} authority="authority"/>));
  await act(async()=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Create health input')!.click());
  const back=Array.from(host.querySelectorAll('label')).find(item=>item.textContent?.startsWith('Back'))!.querySelector('input')!;
  await act(async()=>back.click());expect(host.textContent).toContain('Checking alert types');
  await act(async()=>back.click());await act(async()=>resolveSubset({data:{...available,types:[{key:'stale',label:'Stale type'}]}}));
  expect(host.textContent).toContain('Current type');expect(host.textContent).not.toContain('Stale type');await act(async()=>root.unmount());
});
