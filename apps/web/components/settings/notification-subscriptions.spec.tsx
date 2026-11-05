/** @jest-environment jsdom */
import React,{act} from 'react';
import {randomUUID} from 'node:crypto';
import {createRoot} from 'react-dom/client';
import {NotificationSubscriptions} from './notification-subscriptions';
jest.mock('react',()=>jest.requireActual(require.resolve('react',{paths:[require.resolve('react-dom')]})));
jest.mock('react/jsx-runtime',()=>jest.requireActual(require.resolve('react/jsx-runtime',{paths:[require.resolve('react-dom')]})));
jest.mock('next-intl',()=>({useLocale:()=> 'en'}));
const originalFetch=globalThis.fetch;
const originalUuidDescriptor=Object.getOwnPropertyDescriptor(globalThis.crypto,'randomUUID');
const recipients=[{id:'recipient-a',label:'Operator',channel:'email' as const,contact:'operator@example.test'}];
const types=[{key:'person_down',label:'Person down',enabled:true}];
const binding=(subscriptions?:{groupOpen:boolean;eventTypes:string[]})=>({revision:subscriptions?2:1,recipients:[{id:'recipient-a',i4Binding:{principalId:'private-principal',consent:'opted_in',...(subscriptions?{subscriptions}:{})}}]});
const response=(body:unknown,status=200)=>({ok:status>=200&&status<300,status,json:async()=>body} as Response);
beforeEach(()=>{Object.defineProperty(globalThis.crypto,'randomUUID',{value:randomUUID,configurable:true});(globalThis as typeof globalThis&{IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;});
afterEach(()=>{
  globalThis.fetch=originalFetch;document.body.innerHTML='';
  if(originalUuidDescriptor)Object.defineProperty(globalThis.crypto,'randomUUID',originalUuidDescriptor);
  else Reflect.deleteProperty(globalThis.crypto,'randomUUID');
});
async function mount(scope='tenant-a:user-a'){
  const container=document.createElement('div');document.body.append(container);const root=createRoot(container);
  await act(async()=>{root.render(<NotificationSubscriptions scope={scope} recipients={recipients} disabled={false}/>);});
  return {container,root,close:async()=>{await act(async()=>root.unmount());container.remove();}};
}
async function selectRecipient(container:HTMLElement){const select=container.querySelector('select')!;await act(async()=>{select.value='recipient-a';select.dispatchEvent(new Event('change',{bubbles:true}));});}
async function clickLabel(container:HTMLElement,text:string){const label=[...container.querySelectorAll('label')].find(node=>node.textContent?.includes(text));if(!label)throw new Error('fixture label missing');await act(async()=>{(label.querySelector('input') as HTMLInputElement).click();});}
async function clickButton(container:HTMLElement,text:string){const button=[...container.querySelectorAll('button')].find(node=>node.textContent?.includes(text));if(!button)throw new Error('fixture button missing');await act(async()=>button.click());}
it('saves both choices with the existing principal and consent, verifies the owner receipt, and reopens them',async()=>{
  let current=binding();const writes:any[]=[];
  globalThis.fetch=jest.fn(async(url,init)=>{
    if(String(url).includes('alert-types'))return response(types);
    if(init?.method==='PUT'){const body=JSON.parse(String(init.body));writes.push(body);current=binding(body.subscriptions);return response({revision:2});}
    return response(current);
  }) as typeof fetch;
  const page=await mount();try{
    await selectRecipient(page.container);await clickLabel(page.container,'When an incident opens');await clickLabel(page.container,'Person down');await clickButton(page.container,'Save subscriptions');
    expect(writes).toHaveLength(1);expect(writes[0]).toMatchObject({recipientId:'recipient-a',principalId:'private-principal',consent:'opted_in',expectedRevision:1,subscriptions:{groupOpen:true,eventTypes:['person_down']}});
    expect(page.container.textContent).toContain('Subscriptions saved.');expect(page.container.textContent).not.toContain('private-principal');
  }finally{await page.close();}
  const reopened=await mount();try{await selectRecipient(reopened.container);expect([...reopened.container.querySelectorAll('input')].map(item=>item.checked)).toEqual([true,true]);}finally{await reopened.close();}
});
it('discards stale edits after a 409 and requires review of the current settings',async()=>{
  let reads=0;globalThis.fetch=jest.fn(async(url,init)=>String(url).includes('alert-types')?response(types):init?.method==='PUT'?response({},409):response(++reads===1?binding():binding({groupOpen:false,eventTypes:[]}))) as typeof fetch;
  const page=await mount();try{await selectRecipient(page.container);await clickLabel(page.container,'When an incident opens');await clickButton(page.container,'Save subscriptions');
    expect(page.container.textContent).toContain('Settings changed.');expect((page.container.querySelector('select') as HTMLSelectElement).value).toBe('');
  }finally{await page.close();}
});
it('removes editable state after permission revocation',async()=>{
  globalThis.fetch=jest.fn(async(url,init)=>String(url).includes('alert-types')?response(types):init?.method==='PUT'?response({},403):response(binding())) as typeof fetch;
  const page=await mount();try{await selectRecipient(page.container);await clickButton(page.container,'Save subscriptions');expect(page.container.textContent).toContain('no longer have access');expect(page.container.querySelector('select')).toBeNull();}finally{await page.close();}
});
it('retries an unconfirmed write using the same command and never invents a successful receipt',async()=>{
  let current=binding();const writes:any[]=[];
  globalThis.fetch=jest.fn(async(url,init)=>{if(String(url).includes('alert-types'))return response(types);if(init?.method==='PUT'){
    const body=JSON.parse(String(init.body));writes.push(body);if(writes.length===1)return response({},503);current=binding(body.subscriptions);return response({revision:2});}return response(current);}) as typeof fetch;
  const page=await mount();try{await selectRecipient(page.container);await clickLabel(page.container,'Person down');await clickButton(page.container,'Save subscriptions');
    expect(page.container.textContent).toContain('Subscriptions are unavailable');await clickButton(page.container,'Retry');expect(writes).toHaveLength(2);expect(writes[1]).toEqual(writes[0]);expect(page.container.textContent).toContain('Subscriptions saved.');
  }finally{await page.close();}
});
it('does not apply an old session write result after scope changes',async()=>{
  let resolveWrite!:(value:Response)=>void;const wait=new Promise<Response>(resolve=>{resolveWrite=resolve;});
  globalThis.fetch=jest.fn(async(url,init)=>String(url).includes('alert-types')?response(types):init?.method==='PUT'?wait:response(binding())) as typeof fetch;
  const page=await mount();try{await selectRecipient(page.container);const button=[...page.container.querySelectorAll('button')].find(node=>node.textContent?.includes('Save subscriptions'))!;
    await act(async()=>{button.click();});await act(async()=>{page.root.render(<NotificationSubscriptions scope="tenant-b:user-b" recipients={recipients} disabled={false}/>);});
    await act(async()=>{resolveWrite(response({revision:2}));await wait;});expect(page.container.textContent).not.toContain('Subscriptions saved.');expect((page.container.querySelector('select') as HTMLSelectElement).value).toBe('');
  }finally{await page.close();}
});
it('does not expose editable bindings when the tenant-global owner denies a camera-limited actor',async()=>{
  const writes=jest.fn();globalThis.fetch=jest.fn(async(url,init)=>{if(init?.method==='PUT')writes();return String(url).includes('alert-types')?response(types):response({},403);}) as typeof fetch;
  const page=await mount();try{expect(page.container.textContent).toContain('no longer have access');expect(page.container.querySelector('select')).toBeNull();expect(writes).not.toHaveBeenCalled();}finally{await page.close();}
});
