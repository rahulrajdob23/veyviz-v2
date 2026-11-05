"use client";
import {useEffect,useRef,useState} from 'react';
import type {ResponsePolicyCatalog} from './response-policy-client';
import type {VerifiedPolicyLocationChoice} from './response-policy-location-choices';
import {manageSources,saveSource,type SourceApproval,type SourceSave} from './response-policy-source-client';
import {PolicySourceSaveRequestSchema} from '@veyviz/contracts/dist/response-policy-source-approval-v1';

type Props={scope:string;tenantId:string;catalog:ResponsePolicyCatalog;named:VerifiedPolicyLocationChoice|null;authority:string;onSaved?:()=>void};
export function ResponsePolicySourceConfiguration({scope,tenantId,catalog,named,authority,onSaved}:Props){
  const [data,setData]=useState<Awaited<ReturnType<typeof manageSources>>['data']|null>(null),[draft,setDraft]=useState<SourceSave|null>(null);
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false),[retry,setRetry]=useState(0);
  const pending=useRef<SourceSave|null>(null),generation=useRef(0);
  useEffect(()=>{const controller=new AbortController(),id=++generation.current;setData(null);setDraft(null);pending.current=null;setMessage('');
    void manageSources(scope,catalog.camera.registryId,named?[...new Set(named.location.members.map(member=>member.registryId))].sort():undefined,controller.signal).then(result=>{if(id===generation.current)setData(result.data);}).catch(()=>{if(id===generation.current&&!controller.signal.aborted)setMessage('Health input configuration is unavailable.');});
    return()=>{generation.current++;controller.abort();};
  },[scope,tenantId,catalog.camera.registryId,authority,retry]);
  const location=named?{kind:'named_location' as const,id:named.location.locationId,siteId:named.location.siteId,revision:named.location.revisionId}:null;
  const registryIds=named?[...new Set(named.location.members.map(member=>member.registryId))].sort():[];
  const create=()=>{if(!data||!location||!registryIds.includes(catalog.camera.registryId)||busy||pending.current)return;
    setDraft({approvalId:crypto.randomUUID(),expectedRevision:0,commandId:crypto.randomUUID(),definition:{name:'',enabled:true,siteId:catalog.camera.siteId,registryIds,location,kind:'coverage_observation',typeKey:'',domainClass:'health',maintenance:'none'}});};
  const edit=(value:SourceApproval)=>{if(busy||pending.current)return;setDraft({approvalId:value.approvalId,expectedRevision:value.revision,commandId:crypto.randomUUID(),definition:value.definition});};
  const patch=(value:Partial<SourceSave['definition']>)=>{if(!busy&&!pending.current)setDraft(current=>current?{...current,definition:{...current.definition,...value}}:null);};
  const save=async()=>{if(!draft||!data||busy)return;const parsed=PolicySourceSaveRequestSchema.safeParse(pending.current??draft);if(!parsed.success){setMessage('Review the health input fields.');return;}const command=parsed.data;pending.current=command;setBusy(true);setMessage('');const id=generation.current;
    try{const saved=(await saveSource(scope,command)).data;if(id!==generation.current)return;
      if(saved.tenantId!==tenantId||saved.approvalId!==command.approvalId||saved.revision!==command.expectedRevision+1||JSON.stringify(saved.definition)!==JSON.stringify(command.definition))throw new Error('Source receipt mismatch');
      const current=(await manageSources(scope,catalog.camera.registryId,command.definition.registryIds)).data;if(id!==generation.current)return;
      if(!current.approvals.some(item=>JSON.stringify(item)===JSON.stringify(saved)))throw new Error('Source readback mismatch');
      pending.current=null;setData(current);setDraft(null);setMessage('Health input saved and read back.');onSaved?.();
    }catch{if(id===generation.current)setMessage('Could not confirm the save. Retry the same request.');}finally{if(id===generation.current)setBusy(false);}
  };
  return <section aria-label="Health input configuration"><h2>Health inputs</h2>
    {message&&<p role="status">{message}</p>}{!data&&<button type="button" onClick={()=>setRetry(value=>value+1)}>Retry health inputs</button>}
    {data&&<><p>{data.providerAvailable?'Coverage input provider is available.':'Coverage input provider is unavailable.'}</p>
      {data.approvals.filter(item=>item.definition.kind==='coverage_observation').map(item=><button key={item.approvalId} type="button" disabled={busy||!!pending.current} onClick={()=>edit(item)}>{item.definition.name}</button>)}
      <button type="button" disabled={!location||busy||!!pending.current} onClick={create}>Create health input</button>{!location&&<p>Select a verified named location to create a health input.</p>}</>}
    {draft&&<fieldset disabled={busy||!!pending.current}><legend>Coverage input</legend>
      <label>Name <input value={draft.definition.name} onChange={event=>patch({name:event.target.value})}/></label>
      <label>Alert type <select value={draft.definition.typeKey} onChange={event=>patch({typeKey:event.target.value})}><option value="">Select an alert type</option>{data?.types.map(type=><option key={type.key} value={type.key}>{type.label}</option>)}</select></label>
      <p>Camera: {catalog.camera.name}</p><p>Location: {named&&location&&JSON.stringify(location)===JSON.stringify(draft.definition.location)?named.location.name:'Previously saved location'}</p>
      {location&&JSON.stringify(location)!==JSON.stringify(draft.definition.location)&&<button type="button" onClick={()=>patch({location,registryIds,siteId:location.siteId})}>Use selected named location</button>}
      <label>Enabled <input type="checkbox" checked={draft.definition.enabled} onChange={event=>patch({enabled:event.target.checked})}/></label>
      <label>Maintenance <select value={draft.definition.maintenance} onChange={event=>patch({maintenance:event.target.value as SourceSave['definition']['maintenance']})}><option value="none">None</option><option value="suppress">Suppress</option><option value="unknown">Unknown</option></select></label>
    </fieldset>}
    {draft&&<button type="button" disabled={busy||!draft.definition.name.trim()||!data?.types.some(type=>type.key===draft.definition.typeKey)} onClick={()=>void save()}>{pending.current?'Retry save':'Save health input'}</button>}
  </section>;
}
