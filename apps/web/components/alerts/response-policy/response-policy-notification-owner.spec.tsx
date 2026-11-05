/** @jest-environment jsdom */
import React,{act} from 'react';
import {TextEncoder} from 'node:util';
import {createRoot} from 'react-dom/client';
import type {ResponsePolicyV1} from '@veyviz/contracts/dist/response-policy-v1';
import {ResponsePolicyEditor} from './response-policy-editor';
import {readPolicyRouteChoices,readPolicyDefaultRecipients} from './response-policy-routes-client';
jest.mock('react',()=>jest.requireActual(require.resolve('react',{paths:[require.resolve('react-dom')]})));
jest.mock('react/jsx-runtime',()=>jest.requireActual(require.resolve('react/jsx-runtime',{paths:[require.resolve('react-dom')]})));
jest.mock('./response-policy-routes-client',()=>({readPolicyRouteChoices:jest.fn(),savePolicyRoute:jest.fn(),readPolicyDefaultRecipients:jest.fn(),readPolicyLedgerChoices:jest.fn().mockResolvedValue({data:{tenantId:'tenant',policyId:'policy',stageId:'stage',items:[]}})}));
if (!globalThis.TextEncoder) Object.defineProperty(globalThis,'TextEncoder',{value:TextEncoder,configurable:true});

it('uses owner type defaults and preserves empty legacy routes when configuring and reopening',async()=>{
  (globalThis as typeof globalThis&{IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  const policy:ResponsePolicyV1={schemaVersion:'responsePolicyV1',tenantId:'tenant',policyId:'policy',revision:1,state:'draft',effectiveFrom:0,
    location:{kind:'camera',id:'camera',siteId:'site',revision:'1'},selectors:[{id:'s',kind:'rule',sourceId:'rule',domainClass:'operational',registryIds:['camera']}],
    stages:[{id:'stage',severity:'high',requires:[],condition:{kind:'occurrence',selectorId:'s'},routeRefs:[]}],windowMs:1000,freshnessMs:1000,maxGapMs:500,maxClockErrorMs:0,allowedLatenessMs:1000,maxSources:1,crossClassReasons:[],
    clear:'manual',acknowledgement:'record_only',cooldownMs:0,inFlightRevision:'pinned_until_case_close',withdrawal:'suppress_actions_retain_case',staleEmergency:'history_only'};
  const defaults={responseTypeKey:'response',label:'Security response',defaultSeverity:'high' as const,defaults:{revision:'revision',hash:'a'.repeat(64),emailCount:2,whatsappCount:1,notifyOnSeverities:['high' as const,'critical' as const]}};
  jest.mocked(readPolicyRouteChoices).mockResolvedValue({data:{tenantId:'tenant',policyId:'policy',stageId:'stage',routingRevision:1,registryIds:['camera'],typeKeys:['source'],purposes:['operational'],recipients:[],routes:[],notificationTypes:[defaults]},runtimeAvailable:false});
  jest.mocked(readPolicyDefaultRecipients).mockResolvedValue({data:{tenantId:'tenant',policyId:'policy',stageId:'stage',routingRevision:1,recipients:[{recipientId:'desk',label:'Security desk',channel:'email'}]}});
  const host=document.createElement('div'),root=createRoot(host),save=jest.fn();
  const props={locations:[{id:'location',label:'Entrance',location:policy.location}],sources:[{id:'rule',label:'Rule',kind:'rule' as const,domainClass:'operational' as const}],cameras:[{id:'camera',label:'Camera'}],routes:[],canEdit:true,routeScope:'scope',onSave:save};
  await act(async()=>root.render(<ResponsePolicyEditor {...props} policy={policy}/>));
  const select=(label:string)=>Array.from(host.querySelectorAll('label')).find(item=>item.textContent?.startsWith(label))!.querySelector('select')!;
  await act(async()=>{const type=select('Response alert type');type.value='response';type.dispatchEvent(new Event('change',{bubbles:true}));});
  await act(async()=>{const mode=select('Notification mode');mode.value='alert_type_defaults';mode.dispatchEvent(new Event('change',{bubbles:true}));});
  expect(host.textContent).toContain('2 email and 1 WhatsApp recipients');expect(host.textContent).toContain('eligible severities: high, critical');
  const initial=Array.from(host.querySelectorAll('label')).find(label=>label.textContent==='Initial')!.querySelector('input')!;await act(async()=>initial.click());
  await act(async()=>Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Save policy')!.click());
  expect(save).toHaveBeenCalledWith(expect.objectContaining({notifications:{mode:'alert_type_defaults',responseTypeKey:'response',occasions:['initial']},stages:[expect.objectContaining({routeRefs:[]})]}));
  const saved=save.mock.calls[0][0] as ResponsePolicyV1;await act(async()=>root.render(<ResponsePolicyEditor {...props} policy={saved}/>));
  expect(host.textContent).toContain('Security response');expect(host.textContent).toContain('2 email and 1 WhatsApp recipients');expect(host.textContent).toContain('Security desk (email)');
  await act(async()=>root.unmount());
});
