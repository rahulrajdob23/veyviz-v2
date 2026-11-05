"use client";
import {useEffect,useState} from 'react';
import type {ResponsePolicyV1} from '@veyviz/contracts/dist/response-policy-v1';
import {readPolicyLedgerChoices} from './response-policy-routes-client';
type Choice=Awaited<ReturnType<typeof readPolicyLedgerChoices>>['data']['items'][number];
export function ResponsePolicyLedgerChoices({scope,policy,stageId,onAdd}:{scope:string;policy:ResponsePolicyV1;stageId:string;onAdd:(choice:Choice)=>void}){
  const key=JSON.stringify([scope,policy,stageId]),[loaded,setLoaded]=useState<{key:string;items:Choice[]}|null>(null),[choice,setChoice]=useState(''),[failed,setFailed]=useState(false);
  useEffect(()=>{const controller=new AbortController();setLoaded(null);setChoice('');setFailed(false);
    void Promise.resolve().then(()=>readPolicyLedgerChoices(scope,{policy,stageId},controller.signal)).then(result=>{if(controller.signal.aborted)return;
      if(result.data.tenantId!==policy.tenantId||result.data.policyId!==policy.policyId||result.data.stageId!==stageId)throw new Error('Ledger choice scope changed');
      setLoaded({key,items:result.data.items});}).catch(()=>{if(!controller.signal.aborted)setFailed(true);});return()=>controller.abort();
  },[key]);
  const items=loaded?.key===key?loaded.items:[],selected=items.find(item=>JSON.stringify([item.sourceId,item.registryId])===choice);
  return <fieldset><legend>Task deadline source</legend>
    <p>Each missed deadline refers to a real task cycle and its recorded task policy revision.</p>
    {failed?<p>Task deadline sources are unavailable.</p>:!loaded?<p>Loading task deadline sources…</p>:<>
      <label>Missed task deadline <select value={choice} onChange={event=>setChoice(event.target.value)}><option value="">Choose a deadline and camera</option>
        {items.map(item=><option key={JSON.stringify([item.sourceId,item.registryId])} value={JSON.stringify([item.sourceId,item.registryId])}>{item.label}</option>)}</select></label>
      {selected&&!selected.providerAvailable&&<p>Ledger deadline execution is unavailable. You can save a draft.</p>}
      <button type="button" disabled={!selected} onClick={()=>{if(selected)onAdd(selected);}}>Add task deadline source</button>
    </>}
  </fieldset>;
}
