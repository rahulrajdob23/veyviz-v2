"use client";
import {useEffect,useRef,useState} from 'react';
import type {ResponsePolicyCatalog} from './response-policy-client';
import type {VerifiedPolicyLocationChoice} from './response-policy-location-choices';
import {manageSources,saveSource,type SourceApproval,type SourceSave} from './response-policy-source-client';
import {PolicySourceSaveRequestSchema} from '@veyviz/contracts/dist/response-policy-source-approval-v1';

type Props={scope:string;tenantId:string;catalog:ResponsePolicyCatalog;named:VerifiedPolicyLocationChoice|null;authority:string;onSaved?:()=>void};
export function ResponsePolicySourceConfiguration({scope,tenantId,catalog,named,authority,onSaved}:Props){
  const [data,setData]=useState<Awaited<ReturnType<typeof manageSources>>['data']|null>(null),[draft,setDraft]=useState<SourceSave|null>(null);
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false),[typesPending,setTypesPending]=useState(false),[typesFailed,setTypesFailed]=useState(false),[retry,setRetry]=useState(0);
  const [contextId,setContextId]=useState(catalog.camera.registryId);
  const pending=useRef<SourceSave|null>(null),generation=useRef(0),typeGeneration=useRef(0),typeScope=useRef('');
  const namedKey=JSON.stringify(named?[named.location.locationId,named.location.revisionId,named.location.members.map(member=>member.registryId).sort()]:null);
  const contexts=named?.catalogs.filter(item=>item.camera.siteId===catalog.camera.siteId&&named.location.members.some(member=>member.registryId===item.camera.registryId))??[catalog];
  const current=contexts.find(item=>item.camera.registryId===contextId)??catalog;
  useEffect(()=>{const controller=new AbortController(),id=++generation.current;setData(null);setDraft(null);pending.current=null;typeGeneration.current++;typeScope.current='';setTypesPending(false);setTypesFailed(false);setMessage('');
    void manageSources(scope,current.camera.registryId,named?[...new Set(named.location.members.map(member=>member.registryId))].sort():undefined,controller.signal).then(result=>{if(id===generation.current){typeScope.current=JSON.stringify(named?[...new Set(named.location.members.map(member=>member.registryId))].sort():[current.camera.registryId]);setData(result.data);}}).catch(()=>{if(id===generation.current&&!controller.signal.aborted)setMessage('Health input configuration is unavailable.');});
    return()=>{generation.current++;controller.abort();};
  },[scope,tenantId,current.camera.registryId,authority,namedKey,retry]);
  const location=named?{kind:'named_location' as const,id:named.location.locationId,siteId:named.location.siteId,revision:named.location.revisionId}:null;
  const registryIds=named?[...new Set(named.location.members.map(member=>member.registryId))].sort():[];
  const cameraChoices=registryIds.flatMap(id=>{const matches=named?.catalogs.filter(item=>item.camera.registryId===id&&item.camera.siteId===catalog.camera.siteId)??[];return matches.length===1?[matches[0].camera]:[];});
  const cameraChoicesAvailable=!!named&&named.location.siteId===catalog.camera.siteId&&registryIds.length>0&&cameraChoices.length===registryIds.length;
  const refreshTypes=(ids:string[])=>{
    const selected=[...ids].sort(),key=JSON.stringify(selected);if(typeScope.current===key){typeGeneration.current++;setTypesPending(false);return;}
    const id=generation.current,request=++typeGeneration.current;setTypesPending(true);setTypesFailed(false);setMessage('');
    void manageSources(scope,current.camera.registryId,selected).then(result=>{if(id===generation.current&&request===typeGeneration.current){typeScope.current=key;setData(result.data);}})
      .catch(()=>{if(id===generation.current&&request===typeGeneration.current){typeScope.current='';setTypesFailed(true);setData(value=>value?{...value,types:[]}:null);setMessage('Alert types for the selected cameras are unavailable.');}})
      .finally(()=>{if(id===generation.current&&request===typeGeneration.current)setTypesPending(false);});
  };
  const create=(kind:'coverage_observation'|'visit_state')=>{if(!data||!location||!cameraChoicesAvailable||!registryIds.includes(current.camera.registryId)||busy||pending.current)return;
    refreshTypes(registryIds);setDraft({approvalId:crypto.randomUUID(),expectedRevision:0,commandId:crypto.randomUUID(),definition:{name:'',enabled:true,siteId:catalog.camera.siteId,registryIds,location,kind,typeKey:'',domainClass:kind==='visit_state'?'operational':'health',maintenance:'none'}});};
  const edit=(value:SourceApproval)=>{if(busy||pending.current)return;refreshTypes(value.definition.registryIds);setDraft({approvalId:value.approvalId,expectedRevision:value.revision,commandId:crypto.randomUUID(),definition:value.definition});};
  const patch=(value:Partial<SourceSave['definition']>)=>{if(!busy&&!pending.current)setDraft(current=>current?{...current,definition:{...current.definition,...value}}:null);};
  const selectCameras=(ids:string[],patchValue:Partial<SourceSave['definition']>={})=>{
    if(busy||pending.current||!ids.includes(current.camera.registryId)||ids.some(id=>!registryIds.includes(id)))return;
    const selected=[...ids].sort();patch({...patchValue,registryIds:selected});refreshTypes(selected);
  };
  const save=async()=>{if(!draft||!data||busy||typesPending)return;const parsed=PolicySourceSaveRequestSchema.safeParse(pending.current??draft);if(!parsed.success){setMessage('Review the health input fields.');return;}const command=parsed.data;pending.current=command;setBusy(true);setMessage('');const id=generation.current;
    try{const saved=(await saveSource(scope,command)).data;if(id!==generation.current)return;
      if(saved.tenantId!==tenantId||saved.approvalId!==command.approvalId||saved.revision!==command.expectedRevision+1||JSON.stringify(saved.definition)!==JSON.stringify(command.definition))throw new Error('Source receipt mismatch');
      const readback=(await manageSources(scope,current.camera.registryId,command.definition.registryIds)).data;if(id!==generation.current)return;
      if(!readback.approvals.some(item=>JSON.stringify(item)===JSON.stringify(saved)))throw new Error('Source readback mismatch');
      pending.current=null;typeScope.current=JSON.stringify([...command.definition.registryIds].sort());setData(readback);setDraft(null);setMessage(command.definition.kind==='visit_state'?'Visitor input saved and read back.':'Health input saved and read back.');onSaved?.();
    }catch{if(id===generation.current)setMessage('Could not confirm the save. Retry the same request.');}finally{if(id===generation.current)setBusy(false);}
  };
  return <section aria-label="Health input configuration"><h2>Health inputs</h2>
    {named&&<label>Configuration camera <select value={current.camera.registryId} disabled={busy||!!pending.current||!!draft||!cameraChoicesAvailable} onChange={event=>setContextId(event.target.value)}>{cameraChoices.map(camera=><option key={camera.registryId} value={camera.registryId}>{camera.name}</option>)}</select></label>}
    {message&&<p role="status">{message}</p>}{!data&&<button type="button" onClick={()=>setRetry(value=>value+1)}>Retry health inputs</button>}
    {data&&<><p>{data.providerAvailable?'Coverage input provider is available.':'Coverage input provider is unavailable.'}</p>
      {data.approvals.filter(item=>item.definition.kind==='coverage_observation').map(item=><button key={item.approvalId} type="button" disabled={busy||!!pending.current} onClick={()=>edit(item)}>{item.definition.name}</button>)}
      <button type="button" disabled={!location||!cameraChoicesAvailable||busy||!!pending.current} onClick={()=>create('coverage_observation')}>Create health input</button>{!location&&<p>Select a verified named location to create a health input.</p>}
      <h3>Visitor inputs</h3><p>Visitor input execution availability is checked when the response policy is published.</p>
      {data.approvals.filter(item=>item.definition.kind==='visit_state').map(item=><button key={item.approvalId} type="button" disabled={busy||!!pending.current} onClick={()=>edit(item)}>{item.definition.name}</button>)}
      <button type="button" disabled={!location||!cameraChoicesAvailable||busy||!!pending.current} onClick={()=>create('visit_state')}>Create visitor input</button></>}
    {draft&&<fieldset disabled={busy||!!pending.current}><legend>{draft.definition.kind==='visit_state'?'Visitor input':'Coverage input'}</legend>
      <label>Name <input value={draft.definition.name} onChange={event=>patch({name:event.target.value})}/></label>
      <label>Alert type <select value={draft.definition.typeKey} onChange={event=>patch({typeKey:event.target.value})}><option value="">Select an alert type</option>{data?.types.map(type=><option key={type.key} value={type.key}>{type.label}</option>)}</select></label>
      <p>Location: {named&&location&&JSON.stringify(location)===JSON.stringify(draft.definition.location)?named.location.name:'Previously saved location'}</p>
      {location&&JSON.stringify(location)!==JSON.stringify(draft.definition.location)&&<button type="button" onClick={()=>selectCameras(registryIds,{location,siteId:location.siteId})}>Use selected named location</button>}
      {location&&JSON.stringify(location)===JSON.stringify(draft.definition.location)&&<fieldset><legend>Monitored cameras</legend>
        {cameraChoicesAvailable?cameraChoices.map(camera=><label key={camera.registryId}><input type="checkbox" checked={draft.definition.registryIds.includes(camera.registryId)}
          disabled={camera.registryId===current.camera.registryId} onChange={event=>selectCameras(event.target.checked?[...draft.definition.registryIds,camera.registryId]:draft.definition.registryIds.filter(id=>id!==camera.registryId))}/>{camera.name}</label>):<p>Camera choices are unavailable.</p>}
        <p>The current camera is required for this configuration view.</p></fieldset>}
      {typesPending&&<p role="status">Checking alert types for selected cameras.</p>}
      {typesFailed&&<button type="button" onClick={()=>refreshTypes(draft.definition.registryIds)}>Retry alert types</button>}
      <label>Enabled <input type="checkbox" checked={draft.definition.enabled} onChange={event=>patch({enabled:event.target.checked})}/></label>
      <label>Maintenance <select value={draft.definition.maintenance} onChange={event=>patch({maintenance:event.target.value as SourceSave['definition']['maintenance']})}><option value="none">None</option><option value="suppress">Suppress</option><option value="unknown">Unknown</option></select></label>
    </fieldset>}
    {draft&&!pending.current&&<button type="button" disabled={busy} onClick={()=>setDraft(null)}>Cancel editing</button>}
    {draft&&<button type="button" disabled={busy||typesPending||!draft.definition.name.trim()||!data?.types.some(type=>type.key===draft.definition.typeKey)} onClick={()=>void save()}>{pending.current?'Retry save':draft.definition.kind==='visit_state'?'Save visitor input':'Save health input'}</button>}
  </section>;
}
