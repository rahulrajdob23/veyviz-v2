'use client';
import {useEffect,useRef,useState} from 'react';
import type {ResponsePolicyV1} from '@veyviz/contracts/dist/response-policy-v1';
import {PolicyLocationV1Schema,PolicyLocationSaveV1Schema,type PolicyLocationV1} from '@veyviz/contracts/dist/policy-location-v1';
import {listPolicyCameras,readPolicyCatalog,type ResponsePolicyCatalog} from './response-policy-client';
import {readPolicyLocation,currentPolicyLocation,savePolicyLocation,type PolicyLocationSave} from './response-policy-locations-client';

export type VerifiedPolicyLocationChoice={location:PolicyLocationV1;catalogs:ResponsePolicyCatalog[]};
type Props={scope:string;tenantId:string;siteId:string;anchorCatalog:ResponsePolicyCatalog;authority:string;canEdit:boolean;
  references:ResponsePolicyV1['location'][];onSelection:(value:VerifiedPolicyLocationChoice|null)=>void};
type Member=PolicyLocationV1['members'][number];
type Draft={definition:PolicyLocationSave['definition'];expectedRevision:number;catalogs:ResponsePolicyCatalog[]};
type Camera=ResponsePolicyCatalog['camera'];
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const definition=(value:PolicyLocationV1)=>({locationId:value.locationId,siteId:value.siteId,name:value.name,enabled:value.enabled,members:value.members});
const member=(catalog:ResponsePolicyCatalog,drawing:ResponsePolicyCatalog['drawings'][number]):Member=>({registryId:catalog.camera.registryId,
  geometryId:drawing.geometryId,geometryRevisionId:drawing.geometryRevisionId,geometryHash:drawing.geometryHash,calibrationVersion:drawing.calibrationVersion});
const ordered=(members:Member[])=>[...members].sort((a,b)=>a.registryId.localeCompare(b.registryId)||a.geometryId.localeCompare(b.geometryId));

export function ResponsePolicyLocationChoices({scope,tenantId,siteId,anchorCatalog,authority,canEdit,references,onSelection}:Props){
  const identity=JSON.stringify([scope,tenantId,siteId,anchorCatalog,authority,canEdit]),epochRef=useRef({identity,epoch:0});
  // A->B->A gets a distinct epoch even if the final text key equals the original key.
  if(epochRef.current.identity!==identity)epochRef.current={identity,epoch:epochRef.current.epoch+1};
  const epoch=epochRef.current.epoch,selection=useRef(onSelection);selection.current=onSelection;
  const controller=useRef<AbortController|null>(null),request=useRef(0),denied=useRef(false),saving=useRef(false);
  const pending=useRef<{epoch:number;body:PolicyLocationSave}|null>(null);
  const [verified,setVerified]=useState<{epoch:number;value:VerifiedPolicyLocationChoice}|null>(null),[draft,setDraft]=useState<{epoch:number;value:Draft}|null>(null);
  const [cameras,setCameras]=useState<{epoch:number;items:Camera[];cursor:string|null;pages:number}|null>(null);
  const [status,setStatus]=useState(''),[busy,setBusy]=useState(false),[blocked,setBlocked]=useState(false),[pendingView,setPendingView]=useState(false);
  const [uiEpoch,setUiEpoch]=useState(epoch);
  const [locationId,setLocationId]=useState(''),[reference,setReference]=useState(''),[cameraId,setCameraId]=useState('');
  useEffect(()=>{
    const abort=new AbortController();controller.current=abort;request.current++;denied.current=false;saving.current=false;pending.current=null;
    setUiEpoch(epoch);setVerified(null);setDraft(null);setCameras(null);setBusy(false);setBlocked(false);setPendingView(false);setStatus('');setLocationId('');setReference('');setCameraId('');selection.current(null);
    return()=>{abort.abort();selection.current(null);};
  },[epoch]);
  const live=(id?:number)=>epochRef.current.epoch===epoch&&!denied.current&&!controller.current?.signal.aborted&&(id===undefined||request.current===id);
  const invalidate=()=>{request.current++;setVerified(null);selection.current(null);};
  const failure=(error:unknown,message:string)=>{
    if(!live())return;invalidate();setStatus(message);
    if(error&&typeof error==='object'&&'status' in error&&(error.status===401||error.status===403)){
      denied.current=true;controller.current?.abort();setBlocked(true);setDraft(null);setCameras(null);pending.current=null;setPendingView(false);
    }
  };
  const exactCatalog=(catalog:ResponsePolicyCatalog,registryId:string)=>{
    if(catalog.camera.registryId!==registryId||catalog.camera.siteId!==siteId||new Set(catalog.drawings.map(drawing=>drawing.geometryId)).size!==catalog.drawings.length)
      throw new Error('Location camera changed');return catalog;
  };
  const checkMember=(catalog:ResponsePolicyCatalog,value:Member)=>{
    const drawings=catalog.drawings.filter(drawing=>drawing.geometryId===value.geometryId);
    return drawings.length===1&&same(member(catalog,drawings[0]),value);
  };
  async function verify(raw:PolicyLocationV1,id:number,expected?:PolicyLocationSave){
    if(!live(id))throw new Error('Location authority changed');
    const value=PolicyLocationV1Schema.parse(raw);
    if(!value.enabled||value.tenantId!==tenantId||value.siteId!==siteId||anchorCatalog.camera.siteId!==siteId||
      !value.members.some(item=>item.registryId===anchorCatalog.camera.registryId)||
      value.members.filter(item=>item.registryId===anchorCatalog.camera.registryId).some(item=>!checkMember(anchorCatalog,item)))throw new Error('Location scope changed');
    if(expected&&(value.revision!==expected.expectedRevision+1||!same(definition(value),expected.definition)))throw new Error('Location save changed');
    const first=PolicyLocationV1Schema.parse((await currentPolicyLocation(scope,{locationId:value.locationId,revisionId:value.revisionId},controller.current?.signal)).data.location);
    if(!live(id)||!same(first,value))throw new Error('Location revision changed');
    const ids=[...new Set(value.members.map(item=>item.registryId))];
    const catalogs=await Promise.all(ids.map(async registryId=>exactCatalog((await readPolicyCatalog(scope,registryId,controller.current?.signal)).data,registryId)));
    if(!live(id)||value.members.some(item=>!checkMember(catalogs.find(catalog=>catalog.camera.registryId===item.registryId)!,item)))throw new Error('Location member changed');
    const last=PolicyLocationV1Schema.parse((await currentPolicyLocation(scope,{locationId:value.locationId,revisionId:value.revisionId},controller.current?.signal)).data.location);
    if(!live(id)||!same(last,value))throw new Error('Location revision changed');return {location:value,catalogs};
  }
  async function load(id:string,revisionId?:string){
    if(!id||!live()||busy||pending.current)return;invalidate();const ticket=request.current;setBusy(true);setStatus('');setDraft(null);
    try{const value=PolicyLocationV1Schema.parse((await readPolicyLocation(scope,{locationId:id},controller.current?.signal)).data);
      if(!live(ticket))return;if(value.locationId!==id||(revisionId&&value.revisionId!==revisionId))throw new Error('Location revision changed');
      const choice=await verify(value,ticket);if(!live(ticket))return;setVerified({epoch,value:choice});setLocationId(id);selection.current(choice);setStatus('Named location verified.');
    }catch(error){if(live(ticket))failure(error,'Named location is unavailable. Reload its current definition and member drawings.');}
    finally{if(live())setBusy(false);}
  }
  async function loadCameras(){
    if(!canEdit||!live()||busy||pending.current)return;const current=cameras?.epoch===epoch?cameras:null;
    if(current&&current.pages>0&&(current.cursor===null||current.pages>=7))return;setBusy(true);const ticket=request.current;
    try{const page=(await listPolicyCameras(scope,current?.cursor??null,controller.current?.signal)).data;if(!live(ticket))return;
      if(page.items.length>10||page.nextCursor===current?.cursor&&page.nextCursor!==null)throw new Error('Camera page changed');
      const items=[...(current?.items??[anchorCatalog.camera])];
      for(const item of page.items.filter(item=>item.siteId===siteId)){
        const old=items.find(camera=>camera.registryId===item.registryId);if(old&&!same(old,item))throw new Error('Camera identity changed');if(!old)items.push(item);
      }
      if(items.length>64)throw new Error('Camera choice limit');setCameras({epoch,items,cursor:page.nextCursor,pages:(current?.pages??0)+1});
    }catch(error){if(live(ticket))failure(error,'Camera choices are unavailable. Named locations are limited to 64 cameras at this site.');}
    finally{if(live())setBusy(false);}
  }
  const selected=verified?.epoch===epoch?verified.value:null,currentDraft=draft?.epoch===epoch?draft.value:null;
  const edit=canEdit&&!blocked,waiting=pendingView&&pending.current?.epoch===epoch;
  const patch=(value:Partial<Draft['definition']>)=>{if(currentDraft&&edit&&!busy&&!waiting){invalidate();setDraft({epoch,value:{...currentDraft,definition:{...currentDraft.definition,...value}}});}};
  function create(){
    if(!edit||busy||!live()||pending.current)return;invalidate();setStatus('');setReference('');setLocationId('');
    try{exactCatalog(anchorCatalog,anchorCatalog.camera.registryId);if(!anchorCatalog.drawings.length)throw new Error('No approved drawing');}
    catch{setStatus('The current camera drawings are unavailable.');return;}
    const members=anchorCatalog.drawings.length===1?[member(anchorCatalog,anchorCatalog.drawings[0])]:[];
    setDraft({epoch,value:{definition:{locationId:crypto.randomUUID(),siteId,name:'',enabled:true,members},expectedRevision:0,catalogs:[anchorCatalog]}});
    setCameras({epoch,items:[anchorCatalog.camera],cursor:null,pages:0});
  }
  function beginEdit(){
    if(!edit||!selected||busy||pending.current)return;invalidate();setDraft({epoch,value:{definition:definition(selected.location),expectedRevision:selected.location.revision,catalogs:selected.catalogs}});
    setCameras({epoch,items:selected.catalogs.map(catalog=>catalog.camera),cursor:null,pages:0});setStatus('');
  }
  async function addCamera(){
    const options=cameras?.epoch===epoch?cameras.items:[];
    if(!currentDraft||!edit||!live()||busy||waiting||!options.some(camera=>camera.registryId===cameraId)||currentDraft.catalogs.some(catalog=>catalog.camera.registryId===cameraId))return;
    setBusy(true);const ticket=request.current;
    try{const catalog=exactCatalog((await readPolicyCatalog(scope,cameraId,controller.current?.signal)).data,cameraId);if(!live(ticket))return;
      setDraft({epoch,value:{...currentDraft,catalogs:[...currentDraft.catalogs,catalog]}});setCameraId('');
    }catch(error){if(live(ticket))failure(error,'The chosen camera drawings are unavailable.');}finally{if(live())setBusy(false);}
  }
  async function confirm(body:PolicyLocationSave,ticket:number,receipt?:PolicyLocationV1){
    const read=PolicyLocationV1Schema.parse((await readPolicyLocation(scope,{locationId:body.definition.locationId},controller.current?.signal)).data);
    if(!live(ticket))return;
    if(receipt&&!same(read,PolicyLocationV1Schema.parse(receipt)))throw new Error('Location receipt changed');
    const choice=await verify(read,ticket,body);if(!live(ticket))return;
    pending.current=null;setPendingView(false);setDraft(null);setVerified({epoch,value:choice});setLocationId(choice.location.locationId);selection.current(choice);setStatus('Named location saved and verified.');
  }
  async function save(recheck=false){
    if(!edit||!live()||saving.current||busy)return;
    let command=pending.current?.epoch===epoch?pending.current:null;
    if(!command){
      if(!currentDraft)return;
      try{const body=PolicyLocationSaveV1Schema.parse({definition:{...currentDraft.definition,name:currentDraft.definition.name.trim(),members:ordered(currentDraft.definition.members)},
        expectedRevision:currentDraft.expectedRevision,commandId:crypto.randomUUID()});
        if(!body.definition.members.some(item=>item.registryId===anchorCatalog.camera.registryId)||body.definition.members.some(item=>{
          const catalog=currentDraft.catalogs.find(catalog=>catalog.camera.registryId===item.registryId);return !catalog||!checkMember(catalog,item);
        }))throw new Error('Choose current member drawings');command={epoch,body};pending.current=command;setPendingView(true);
      }catch{setStatus('Choose a name and approved drawings, including the current camera drawing.');return;}
    }
    invalidate();const ticket=request.current;saving.current=true;setBusy(true);setStatus('');
    try{const receipt=recheck?undefined:(await savePolicyLocation(scope,command.body,controller.current?.signal)).data;
      if(!live(ticket))return;await confirm(command.body,ticket,receipt);
    }catch(error){if(live(ticket))failure(error,'Save could not be confirmed. Recheck the saved definition or retry the same request.');}
    finally{if(epochRef.current.epoch===epoch){saving.current=false;setBusy(false);}}
  }
  const refs=references.filter(value=>value.kind==='named_location'&&value.siteId===siteId).filter((value,index,values)=>values.findIndex(item=>item.id===value.id&&item.revision===value.revision)===index);
  const cameraChoices=cameras?.epoch===epoch?cameras:null;
  return <section aria-label="Named policy locations" className="space-y-2">
    <label>Existing named location <select disabled={busy||blocked||waiting} value={uiEpoch===epoch?reference:''} onChange={event=>{setReference(event.target.value);const item=refs.find(item=>JSON.stringify([item.id,item.revision])===event.target.value);if(item)void load(item.id,item.revision);else invalidate();}}>
      <option value="">Choose a saved reference</option>{refs.map((item,index)=><option key={JSON.stringify([item.id,item.revision])} value={JSON.stringify([item.id,item.revision])}>Named location {index+1}</option>)}</select></label>
    <label>Location ID <input value={uiEpoch===epoch?locationId:''} disabled={busy||blocked||waiting} onChange={event=>{setLocationId(event.target.value);invalidate();}}/></label>
    <button type="button" disabled={busy||blocked||waiting||!locationId.trim()} onClick={()=>void load(locationId.trim())}>Load named location</button>
    {selected&&<p>Verified location: {selected.location.name} ({selected.location.members.length} drawings)</p>}
    {uiEpoch===epoch&&status&&<p role="status">{status}</p>}
    {edit&&!waiting&&<button type="button" disabled={busy} onClick={create}>Create named location</button>}
    {edit&&selected&&!waiting&&<button type="button" disabled={busy} onClick={beginEdit}>Edit location members</button>}
    {edit&&currentDraft&&<fieldset disabled={busy||waiting}><legend>Named location definition</legend>
      <label>Location name <input value={currentDraft.definition.name} maxLength={120} onChange={event=>patch({name:event.target.value})}/></label>
      {currentDraft.catalogs.map(catalog=><label key={catalog.camera.registryId}>Drawings for {catalog.camera.name} <select multiple
        value={currentDraft.definition.members.filter(item=>item.registryId===catalog.camera.registryId).map(item=>item.geometryId)} onChange={event=>{
          const selectedIds=Array.from(event.target.selectedOptions,option=>option.value);patch({members:ordered([...currentDraft.definition.members.filter(item=>item.registryId!==catalog.camera.registryId),
            ...catalog.drawings.filter(drawing=>selectedIds.includes(drawing.geometryId)).map(drawing=>member(catalog,drawing))])});
        }}>{catalog.drawings.map(drawing=><option key={drawing.geometryId} value={drawing.geometryId}>{drawing.name}</option>)}</select></label>)}
      <button type="button" disabled={!!cameraChoices&&cameraChoices.pages>0&&(cameraChoices.cursor===null||cameraChoices.pages>=7)} onClick={()=>void loadCameras()}>{cameraChoices?.pages?'More cameras':'Load camera choices'}</button>
      <label>Add camera <select value={cameraId} onChange={event=>setCameraId(event.target.value)}><option value="">Choose an authorized camera</option>
        {cameraChoices?.items.filter(camera=>!currentDraft.catalogs.some(catalog=>catalog.camera.registryId===camera.registryId)).map(camera=><option key={camera.registryId} value={camera.registryId}>{camera.name}</option>)}</select></label>
      <button type="button" disabled={!cameraId} onClick={()=>void addCamera()}>Load camera drawings</button>
      <button type="button" onClick={()=>void save()}>Save named location</button>
    </fieldset>}
    {edit&&waiting&&<div><button type="button" disabled={busy} onClick={()=>void save(true)}>Recheck location save</button><button type="button" disabled={busy} onClick={()=>void save()}>Retry same location save</button></div>}
  </section>;
}
