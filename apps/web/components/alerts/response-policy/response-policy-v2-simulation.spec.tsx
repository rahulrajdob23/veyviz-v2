/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { ResponsePolicyV2 } from '@veyviz/contracts/dist/response-policy-v2';
import { ResponsePolicyV2Simulation } from './response-policy-v2-simulation';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
const policy = { selectors: [{ id: 'a', sourceId: 'custom-a', kind: 'alert_type', domainClass: 'operational', sourceRevision: 'a'.repeat(64), registryIds: ['camera'] }] } as ResponsePolicyV2;
it('builds a labeled hypothetical sample only from a current source and camera', async () => {
 const host=document.createElement('div'); document.body.append(host); const root=createRoot(host), run=jest.fn();
 Object.defineProperty(globalThis,'IS_REACT_ACT_ENVIRONMENT',{value:true,configurable:true});
 await act(async()=>root.render(<ResponsePolicyV2Simulation policy={policy} sources={[{id:'custom-a',label:'Custom A',available:true,kind:'alert_type',domainClass:'operational',sourceRevision:'a'.repeat(64),registryIds:['camera']}]} cameras={[{id:'camera',label:'Entrance'}]} disabled={false} onChange={jest.fn()} onRun={run} />));
 const selects=host.querySelectorAll('select');
 await act(async()=>{selects[0].value='a'; selects[0].dispatchEvent(new Event('change',{bubbles:true}));});
 await act(async()=>{selects[1].value='camera'; selects[1].dispatchEvent(new Event('change',{bubbles:true}));});
 const input=host.querySelector('input')!; const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;
 await act(async()=>{set.call(input,'7'); input.dispatchEvent(new Event('input',{bubbles:true}));});
 await act(async()=>{Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Run simulation')!.click();});
 expect(run).toHaveBeenCalledTimes(1); expect(run.mock.calls[0][0]).toMatchObject({version:'responsePolicySimulationV2',samples:[{selectorId:'a',registryId:'camera',kind:'point'}],coverage:[],ordering:[]});
 expect(host.textContent).toContain('not proof of real coverage');
 await act(async()=>root.render(<ResponsePolicyV2Simulation policy={policy} sources={[{id:'custom-a',label:'Changed',available:true,kind:'alert_type',domainClass:'operational',sourceRevision:'b'.repeat(64),registryIds:['camera']}]} cameras={[{id:'camera',label:'Entrance'}]} disabled={false} onChange={jest.fn()} onRun={run} />));
 await act(async()=>{Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Run simulation')!.click();});
 expect(run).toHaveBeenCalledTimes(1); expect(host.textContent).toContain('Source unavailable');
 await act(async()=>root.unmount()); host.remove();
});
