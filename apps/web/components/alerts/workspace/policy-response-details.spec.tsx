/** @jest-environment jsdom */
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {PolicyResponseDetails} from './policy-response-details';
import type {ResponsePolicyResultV1} from '@veyviz/contracts/dist/response-policy-result-v1';
jest.mock('react',()=>jest.requireActual(require.resolve('react',{paths:[require.resolve('react-dom')]})));
jest.mock('react/jsx-runtime',()=>jest.requireActual(require.resolve('react/jsx-runtime',{paths:[require.resolve('react-dom')]})));
jest.mock('./response-task-link',()=>({ResponseTaskLink:({eventId}:{eventId:string})=><span data-task-event={eventId}/> }));
const result:ResponsePolicyResultV1={version:1,tenantId:'tenant',decisionId:'decision',policyId:'policy',policyRevision:2,caseId:'case',stageId:'critical',
  state:'active',severity:'critical',occurredAt:540000,policyName:'Rear door response',staffInstruction:'Check the mapped cameras and follow the site procedure.',
  explanation:'Rear door entry was followed by coverage loss at the mapped cameras.',registryIds:['camera-a','camera-b'],incidentIds:['entry','coverage'],
  facts:[{id:'entry-fact',incidentId:'entry',eventId:'entry-event',registryId:'camera-a',eventName:'Rear door entry',sourceAt:0,confirmedAt:0,originalSeverity:'low'},
    {id:'coverage-fact',incidentId:'coverage',eventId:'coverage-event',registryId:'camera-b',eventName:'Mapped stream unavailable',sourceAt:240000,confirmedAt:540000,receivedAt:540100,originalSeverity:'low'}],
  notification:{occasion:'escalation',status:'pending'},task:{id:'task',state:'assigned',assigneeId:'responder',nextAction:'Attend',dueAt:600000}};
it('shows only the committed explanation, original times and authorized supporting event identities',async()=>{
  (globalThis as typeof globalThis&{IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div'),root=createRoot(host),open=jest.fn();
  await act(async()=>root.render(<PolicyResponseDetails value={result} locale="en" onOpen={open}/>));
  expect(host.textContent).toContain(result.explanation);expect(host.textContent).toContain(result.staffInstruction);expect(host.textContent).not.toContain('responder');
  expect(host.querySelector('[data-task-event="task"]')).not.toBeNull();
  const buttons=host.querySelectorAll('button');expect(buttons).toHaveLength(2);await act(async()=>buttons[1].click());expect(open).toHaveBeenCalledWith('coverage','coverage-event');
  await act(async()=>root.render(<PolicyResponseDetails value={{...result,registryIds:['camera-a']}} locale="en" onOpen={open}/>));expect(host.textContent).toBe('');
  await act(async()=>root.unmount());
});
