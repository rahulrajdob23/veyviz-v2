/** @jest-environment jsdom */
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {ResponsePolicyProducerTime} from './response-policy-producer-time';
import {readPolicyProducerTime,savePolicyProducerTime} from './response-policy-client';
import type {PolicyProducerTimeResult} from '@veyviz/contracts/dist/response-policy-producer-time-v1';

jest.mock('react',()=>jest.requireActual(require.resolve('react',{paths:[require.resolve('react-dom')]})));
jest.mock('react/jsx-runtime',()=>jest.requireActual(require.resolve('react/jsx-runtime',{paths:[require.resolve('react-dom')]})));
jest.mock('./response-policy-client',()=>({readPolicyProducerTime:jest.fn(),savePolicyProducerTime:jest.fn()}));
const read=jest.mocked(readPolicyProducerTime),save=jest.mocked(savePolicyProducerTime);
const profile={registryId:'camera',clientId:'producer',revision:2,enabled:true,assumptions:{version:'veyviz.generic-event-time.v1' as const,
  configId:'clock',configRevision:'r2',unit:'unix_epoch_milliseconds' as const,precisionMs:1,clockErrorMs:0,maxFutureSkewMs:1000,maxAdmissionAgeMs:120000}};
const roots:Array<ReturnType<typeof createRoot>>=[];
const randomUUID=Object.getOwnPropertyDescriptor(globalThis.crypto,'randomUUID');
beforeAll(()=>Object.defineProperty(globalThis.crypto,'randomUUID',{configurable:true,value:()=> '10000000-0000-4000-8000-000000000001'}));
afterAll(()=>{if(randomUUID)Object.defineProperty(globalThis.crypto,'randomUUID',randomUUID);else Reflect.deleteProperty(globalThis.crypto,'randomUUID');});
beforeEach(()=>{jest.clearAllMocks();});
afterEach(async()=>{await act(async()=>{for(const root of roots.splice(0))root.unmount();});});

function harness(){
  (globalThis as typeof globalThis&{IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div'),root=createRoot(host),onSaved=jest.fn();roots.push(root);
  const render=async()=>act(async()=>root.render(<ResponsePolicyProducerTime scope="scope" registryId="camera" onSaved={onSaved}/>));
  const input=async(label:string,value:string)=>act(async()=>{
    const node=host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(node,value);
    node.dispatchEvent(new Event('input',{bubbles:true}));
  });
  const click=async(label:string)=>act(async()=>Array.from(host.querySelectorAll('button')).find(button=>button.textContent===label)!.click());
  return{host,onSaved,render,input,click};
}

it('requires explicit clock limits and keeps unavailable runtime separate from a saved profile',async()=>{
  const h=harness();await h.render();expect(read).not.toHaveBeenCalled();expect(save).not.toHaveBeenCalled();
  read.mockResolvedValueOnce({data:null,orderedRuntimeAvailable:false});
  await h.input('Producer ID','producer');await h.click('Load producer timing');
  for(const label of ['Timestamp precision','Maximum clock error','Allowed future clock skew','Maximum event age on arrival']){
    expect(h.host.querySelector<HTMLInputElement>(`input[aria-label="${label} (milliseconds)"]`)!.value).toBe('');
  }
  await h.click('Save producer timing');expect(save).not.toHaveBeenCalled();
  expect(h.host.textContent).toContain('Enter every time limit explicitly');
  await h.input('Timestamp precision (milliseconds)','1');await h.input('Maximum clock error (milliseconds)','0');
  await h.input('Allowed future clock skew (milliseconds)','1000');await h.input('Maximum event age on arrival (milliseconds)','120000');
  await act(async()=>h.host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  save.mockImplementationOnce(async(_scope,body)=>({data:{registryId:body.registryId,clientId:body.clientId,revision:body.expectedRevision+1,
    enabled:body.enabled,assumptions:body.assumptions},orderedRuntimeAvailable:false}));
  await h.click('Save producer timing');
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith('scope',expect.objectContaining({registryId:'camera',clientId:'producer',expectedRevision:0,enabled:true,
    assumptions:expect.objectContaining({precisionMs:1,clockErrorMs:0,maxFutureSkewMs:1000,maxAdmissionAgeMs:120000})}),expect.any(AbortSignal));
  expect(h.host.textContent).toContain('Producer timing saved.');
  expect(h.host.textContent).toContain('Ordered response processing is unavailable');
  expect(h.onSaved).toHaveBeenCalledTimes(1);
});

it('reloads the actual revision after an unconfirmed save instead of automatically retrying it',async()=>{
  const h=harness();await h.render();await h.input('Producer ID','producer');
  read.mockResolvedValueOnce({data:profile,orderedRuntimeAvailable:false});await h.click('Load producer timing');
  save.mockRejectedValueOnce(new Error('unknown outcome'));await h.click('Save producer timing');
  expect(save).toHaveBeenCalledTimes(1);expect(h.onSaved).not.toHaveBeenCalled();
  expect(h.host.textContent).toContain('Reload the saved profile');
  expect(Array.from(h.host.querySelectorAll('button')).some(button=>button.textContent==='Save producer timing')).toBe(false);
  read.mockResolvedValueOnce({data:{...profile,revision:3},orderedRuntimeAvailable:false});await h.click('Load producer timing');
  save.mockImplementationOnce(async(_scope,body)=>({data:{...profile,revision:4,assumptions:body.assumptions},orderedRuntimeAvailable:false}));
  await h.click('Save producer timing');
  expect(save).toHaveBeenLastCalledWith('scope',expect.objectContaining({expectedRevision:3,assumptions:expect.objectContaining({configId:'clock'})}),expect.any(AbortSignal));
});

it('aborts the old producer read and does not display its late result after selection changes',async()=>{
  const h=harness();await h.render();await h.input('Producer ID','producer');
  let finish!:(result:PolicyProducerTimeResult)=>void;let signal:AbortSignal|undefined;
  read.mockImplementationOnce((_scope,_registry,_client,abort)=>{signal=abort;return new Promise(resolve=>{finish=resolve;});});
  await h.click('Load producer timing');await h.input('Producer ID','other-producer');
  expect(signal?.aborted).toBe(true);
  await act(async()=>finish({data:profile,orderedRuntimeAvailable:true}));
  expect(h.host.textContent).not.toContain('Saved producer timing loaded.');
  expect(h.host.querySelector('fieldset')).toBeNull();expect(save).not.toHaveBeenCalled();
});
