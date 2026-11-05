/** @jest-environment jsdom */
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import type {ResponsePolicyV1} from '@veyviz/contracts/dist/response-policy-v1';
import {PolicyRouteConfigurationSchema} from '@veyviz/contracts/dist/response-policy-route-v1';
import {ResponsePolicyRouteChoices} from './response-policy-route-choices';
import {readPolicyRouteChoices,savePolicyRoute} from './response-policy-routes-client';
jest.mock('react',()=>jest.requireActual(require.resolve('react',{paths:[require.resolve('react-dom')]})));
jest.mock('react/jsx-runtime',()=>jest.requireActual(require.resolve('react/jsx-runtime',{paths:[require.resolve('react-dom')]})));
jest.mock('./response-policy-routes-client',()=>({readPolicyRouteChoices:jest.fn(),savePolicyRoute:jest.fn()}));
const routeRef=`i4-policy-route:${'a'.repeat(64)}`;
const policy:ResponsePolicyV1={schemaVersion:'responsePolicyV1',tenantId:'tenant',policyId:'policy',revision:1,state:'draft',effectiveFrom:0,
  location:{kind:'drawing',id:'drawing',siteId:'site',revision:'rev'},selectors:[{id:'source',kind:'rule',sourceId:'rule',domainClass:'operational',registryIds:['camera'],ruleRevisions:['rule-rev'],predicateIndex:0}],
  stages:[{id:'stage',severity:'high',requires:[],condition:{kind:'occurrence',selectorId:'source'},routeRefs:[]}],windowMs:1000,freshnessMs:1000,maxGapMs:500,maxClockErrorMs:0,allowedLatenessMs:1000,maxSources:1,
  crossClassReasons:[],clear:'manual',acknowledgement:'record_only',cooldownMs:0,inFlightRevision:'pinned_until_case_close',withdrawal:'suppress_actions_retain_case',staleEmergency:'history_only'};
const configuration=PolicyRouteConfigurationSchema.parse({recipientId:'recipient',enabled:true,consent:'opted_in' as const,registryIds:['camera'],typeKeys:['person_down'],severities:['high' as const],purposes:['operational' as const],quietHours:{timezone:'UTC',blocked:[]}});
const data=()=>({tenantId:'tenant',policyId:'policy',stageId:'stage',routingRevision:2,registryIds:['camera'],typeKeys:['person_down'],purposes:['operational' as const],
  recipients:[{recipientId:'recipient',label:'Security desk',channel:'email' as const}],routes:[{routeRef,revision:1,configuration}]});
beforeEach(()=>jest.clearAllMocks());
it('shows only owner-approved routes, filters forged options and keeps readonly users from configuration',async()=>{
  jest.mocked(readPolicyRouteChoices).mockResolvedValue({data:data(),runtimeAvailable:false});
  const host=document.createElement('div'),root=createRoot(host),change=jest.fn(),available=jest.fn();
  try{await act(async()=>root.render(<ResponsePolicyRouteChoices scope="scope" policy={policy} stageId="stage" canEdit selected={[]} onChange={change} onAvailability={available}/>));
    const select=host.querySelector('select')!;expect(Array.from(select.options).map(option=>option.textContent)).toEqual(['Security desk (email)']);
    const forged=document.createElement('option');forged.value='foreign';forged.selected=true;select.appendChild(forged);
    await act(async()=>select.dispatchEvent(new Event('change',{bubbles:true})));expect(change).toHaveBeenCalledWith([]);
    expect(available).toHaveBeenCalledWith([routeRef],true);
    await act(async()=>root.render(<ResponsePolicyRouteChoices scope="scope" policy={policy} stageId="stage" canEdit={false} selected={[]} onChange={change} onAvailability={available}/>));
    expect(host.querySelector('select')?.disabled).toBe(true);expect(host.textContent).not.toContain('Allow this policy stage');
  }finally{await act(async()=>root.unmount());}
});
it('records explicit policy consent with the exact routing revision and confirms readback before showing success',async()=>{
  const initial=data();initial.routes=[];
  jest.mocked(readPolicyRouteChoices).mockResolvedValueOnce({data:initial,runtimeAvailable:false}).mockResolvedValueOnce({data:data(),runtimeAvailable:false});
  jest.mocked(savePolicyRoute).mockResolvedValue({data:{routeRef,revision:1},runtimeAvailable:false});
  const host=document.createElement('div'),root=createRoot(host);
  const label=(prefix:string)=>Array.from(host.querySelectorAll('label')).find(label=>label.textContent?.startsWith(prefix))!;
  try{await act(async()=>root.render(<ResponsePolicyRouteChoices scope="scope" policy={policy} stageId="stage" canEdit selected={[]} onChange={jest.fn()} onAvailability={jest.fn()}/>));
    const recipient=label('Recipient').querySelector('select')!;
    await act(async()=>{recipient.value='recipient';recipient.dispatchEvent(new Event('change',{bubbles:true}));});
    const consent=label('Allow this policy stage').querySelector('input')!;expect(consent.checked).toBe(false);
    await act(async()=>consent.click());
    await act(async()=>Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Save notification route')!.click());
    expect(savePolicyRoute).toHaveBeenCalledWith('scope',expect.objectContaining({stageId:'stage',configuration,expectedRevision:0,expectedRoutingRevision:2}));
    expect(host.textContent).toContain('Notification route saved.');
  }finally{await act(async()=>root.unmount());}
});
it('discards late choices after a scope change and never turns a failed save into confirmed consent',async()=>{
  let oldReply!:(value:Awaited<ReturnType<typeof readPolicyRouteChoices>>)=>void;
  jest.mocked(readPolicyRouteChoices).mockReturnValueOnce(new Promise(resolve=>{oldReply=resolve;})).mockResolvedValueOnce({data:data(),runtimeAvailable:false});
  const host=document.createElement('div'),root=createRoot(host),available=jest.fn();
  try{await act(async()=>root.render(<ResponsePolicyRouteChoices scope="old" policy={policy} stageId="stage" canEdit selected={[]} onChange={jest.fn()} onAvailability={available}/>));
    await act(async()=>root.render(<ResponsePolicyRouteChoices scope="new" policy={policy} stageId="stage" canEdit selected={[]} onChange={jest.fn()} onAvailability={available}/>));
    const stale=data();stale.recipients=[{recipientId:'old-recipient',label:'Old desk',channel:'email'}];
    await act(async()=>oldReply({data:stale,runtimeAvailable:false}));expect(host.textContent).not.toContain('Old desk');
    const recipient=Array.from(host.querySelectorAll('label')).find(label=>label.textContent?.startsWith('Recipient'))!.querySelector('select')!;
    await act(async()=>{recipient.value='recipient';recipient.dispatchEvent(new Event('change',{bubbles:true}));});
    jest.mocked(savePolicyRoute).mockRejectedValueOnce(new Error('reply lost'));
    await act(async()=>Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Save notification route')!.click());
    expect(host.textContent).toContain('could not be confirmed');expect(available).toHaveBeenLastCalledWith([],false);
  }finally{await act(async()=>root.unmount());}
});
