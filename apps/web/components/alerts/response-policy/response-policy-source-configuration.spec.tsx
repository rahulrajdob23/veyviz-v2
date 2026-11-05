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
  const select=host.querySelector('select')!;await act(async()=>{select.value='health';select.dispatchEvent(new Event('change',{bubbles:true}));});
  await click('Save health input');expect(host.textContent).toContain('Retry the same request');await click('Retry save');
  expect(jest.mocked(saveSource).mock.calls[0]).toEqual(jest.mocked(saveSource).mock.calls[1]);expect(host.textContent).toContain('saved and read back');
  await click('Camera health');expect(host.textContent).toContain('North');expect(host.querySelector('input')!.value).toBe('Camera health');
  await act(async()=>root.unmount());
});
