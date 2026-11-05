/** @jest-environment jsdom */
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import type {ResponsePolicyV1} from '@veyviz/contracts/dist/response-policy-v1';
import {ResponsePolicyLedgerChoices} from './response-policy-ledger-choices';
import {readPolicyLedgerChoices} from './response-policy-routes-client';
jest.mock('react',()=>jest.requireActual(require.resolve('react',{paths:[require.resolve('react-dom')]})));
jest.mock('react/jsx-runtime',()=>jest.requireActual(require.resolve('react/jsx-runtime',{paths:[require.resolve('react-dom')]})));
jest.mock('./response-policy-routes-client',()=>({readPolicyLedgerChoices:jest.fn()}));
it('selects only an owner-returned deadline and preserves unavailable execution status',async()=>{
  const policy={tenantId:'tenant',policyId:'policy',stages:[{id:'stage'}]} as ResponsePolicyV1;
  const item={sourceId:'ledger-deadline:acceptance' as const,registryId:'camera',label:'Missed acceptance · Entrance',providerAvailable:false};
  jest.mocked(readPolicyLedgerChoices).mockResolvedValue({data:{tenantId:'tenant',policyId:'policy',stageId:'stage',items:[item]}});
  const host=document.createElement('div'),root=createRoot(host),add=jest.fn();await act(async()=>root.render(<ResponsePolicyLedgerChoices scope="scope" policy={policy} stageId="stage" onAdd={add}/>));
  const select=host.querySelector('select')!;await act(async()=>{select.value=JSON.stringify([item.sourceId,item.registryId]);select.dispatchEvent(new Event('change',{bubbles:true}));});
  expect(host.textContent).toContain('Ledger deadline execution is unavailable');await act(async()=>host.querySelector('button')!.click());expect(add).toHaveBeenCalledWith(item);
  await act(async()=>root.unmount());
});

it('keeps an invalid draft editable when synchronous choice validation rejects it, then reloads after correction',async()=>{
  const policy={tenantId:'tenant',policyId:'policy',stages:[{id:'stage'}],windowMs:NaN} as unknown as ResponsePolicyV1;
  jest.mocked(readPolicyLedgerChoices).mockImplementationOnce(()=>{throw new Error('invalid draft');}).mockResolvedValueOnce({data:{tenantId:'tenant',policyId:'policy',stageId:'stage',items:[]}});
  const host=document.createElement('div'),root=createRoot(host);await act(async()=>root.render(<ResponsePolicyLedgerChoices scope="scope" policy={policy} stageId="stage" onAdd={jest.fn()}/>));
  expect(host.textContent).toContain('Task deadline sources are unavailable.');
  await act(async()=>root.render(<ResponsePolicyLedgerChoices scope="scope" policy={{...policy,windowMs:1000}} stageId="stage" onAdd={jest.fn()}/>));
  expect(host.textContent).toContain('Choose a deadline and camera');await act(async()=>root.unmount());
});
