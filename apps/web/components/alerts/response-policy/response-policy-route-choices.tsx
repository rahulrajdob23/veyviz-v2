'use client';
import {useEffect,useRef,useState} from 'react';
import type {ResponsePolicyV1} from '@veyviz/contracts/dist/response-policy-v1';
import {PolicyRouteConfigurationSchema} from '@veyviz/contracts/dist/response-policy-route-v1';
import {readPolicyRouteChoices,savePolicyRoute,readPolicyDefaultRecipients,type PolicyRouteChoices,type PolicyRouteConfiguration} from './response-policy-routes-client';

type Props={scope:string;policy:ResponsePolicyV1;stageId:string;canEdit:boolean;selected:string[];onChange:(refs:string[])=>void;
  onAvailability:(refs:string[],ready:boolean)=>void;onNotificationTypes?:(types:NonNullable<PolicyRouteChoices['notificationTypes']>|null)=>void;canReadDefaults?:boolean};
const minute=(value:string)=>/^\d{2}:\d{2}$/.test(value)?Number(value.slice(0,2))*60+Number(value.slice(3)):NaN;
const time=(value:number)=>`${String(Math.floor(value/60)).padStart(2,'0')}:${String(value%60).padStart(2,'0')}`;
export function ResponsePolicyRouteChoices({scope,policy,stageId,canEdit,selected,onChange,onAvailability,onNotificationTypes,canReadDefaults=false}:Props){
  const requestKey=JSON.stringify({...policy,stages:policy.stages.map(stage=>({...stage,routeRefs:[]}))});
  const [loaded,setLoaded]=useState<{key:string;data:PolicyRouteChoices}|null>(null),[refresh,setRefresh]=useState(0),[message,setMessage]=useState('');
  const [defaultRecipients,setDefaultRecipients]=useState<{key:string;items:Array<{recipientId:string;label:string;channel:'email'|'whatsapp'}>}|null>(null);
  const [defaultsFailed,setDefaultsFailed]=useState(false);
  const [recipientId,setRecipientId]=useState(''),[configuration,setConfiguration]=useState<PolicyRouteConfiguration|null>(null),[busy,setBusy]=useState(false);
  const availability=useRef(onAvailability);availability.current=onAvailability;const typeChoices=useRef(onNotificationTypes);typeChoices.current=onNotificationTypes;
  const authority=JSON.stringify([scope,requestKey,stageId]),version=useRef(authority),saving=useRef(false);
  version.current=authority;
  useEffect(()=>{
    const controller=new AbortController(),key=authority;setLoaded(null);setConfiguration(null);setRecipientId('');setMessage('');setBusy(false);availability.current([],false);typeChoices.current?.(null);
    void Promise.resolve().then(()=>readPolicyRouteChoices(scope,{policy:JSON.parse(requestKey) as ResponsePolicyV1,stageId},controller.signal)).then(result=>{
      if(controller.signal.aborted||version.current!==key)return;
      if(result.data.tenantId!==policy.tenantId||result.data.policyId!==policy.policyId||result.data.stageId!==stageId)throw new Error('Route scope changed');
      setLoaded({key,data:result.data});typeChoices.current?.(result.data.notificationTypes??null);
      const eligible=result.data.routes.filter(route=>route.configuration.enabled&&route.configuration.consent==='opted_in'&&result.data.recipients.some(recipient=>recipient.recipientId===route.configuration.recipientId)).map(route=>route.routeRef);
      availability.current(eligible,true);
    }).catch(()=>{if(!controller.signal.aborted&&version.current===key){setMessage('Notification routes could not be loaded.');availability.current([],false);typeChoices.current?.(null);}});
    return()=>controller.abort();
  },[scope,requestKey,stageId,refresh,authority,policy.tenantId,policy.policyId]);
  const defaultKey=JSON.stringify([scope,policy,stageId,canReadDefaults]);
  useEffect(()=>{const controller=new AbortController();setDefaultRecipients(null);setDefaultsFailed(false);
    if(!canReadDefaults||policy.notifications?.mode!=='alert_type_defaults')return()=>controller.abort();
    void Promise.resolve().then(()=>readPolicyDefaultRecipients(scope,{policy,stageId},controller.signal)).then(result=>{
      if(controller.signal.aborted)return;
      if(result.data.tenantId!==policy.tenantId||result.data.policyId!==policy.policyId||result.data.stageId!==stageId)throw new Error('Default recipient scope changed');
      setDefaultRecipients({key:defaultKey,items:result.data.recipients});
    }).catch(()=>{if(!controller.signal.aborted)setDefaultsFailed(true);});return()=>controller.abort();
  },[defaultKey]);
  const data=loaded?.key===authority?loaded.data:null;
  const selectedType=data?.notificationTypes?.find(type=>type.responseTypeKey===policy.notifications?.responseTypeKey);
  const eligible=data?.routes.filter(route=>route.configuration.enabled&&route.configuration.consent==='opted_in'&&data.recipients.some(recipient=>recipient.recipientId===route.configuration.recipientId))??[];
  const choose=(id:string)=>{
    setRecipientId(id);setMessage('');if(!data||(!data.recipients.some(recipient=>recipient.recipientId===id)&&!data.routes.some(route=>route.configuration.recipientId===id))){setConfiguration(null);return;}
    setConfiguration(data.routes.find(route=>route.configuration.recipientId===id)?.configuration??{recipientId:id,consent:'opted_out',enabled:true,registryIds:data.registryIds,
      typeKeys:data.typeKeys,severities:[policy.stages.find(stage=>stage.id===stageId)!.severity],purposes:data.purposes,quietHours:{timezone:'UTC',blocked:[]}});
  };
  const patch=(value:Partial<PolicyRouteConfiguration>)=>{if(configuration&&canEdit&&!busy)setConfiguration({...configuration,...value});};
  const save=async()=>{
    if(!data||!configuration||!canEdit||saving.current)return;
    const parsed=PolicyRouteConfigurationSchema.safeParse(configuration);if(!parsed.success){setMessage('Review notification route settings.');return;}
    const key=authority,existing=data.routes.find(route=>route.configuration.recipientId===configuration.recipientId);saving.current=true;setBusy(true);setMessage('');
    const body={policy:JSON.parse(requestKey) as ResponsePolicyV1,stageId,configuration:parsed.data,expectedRevision:existing?.revision??0,expectedRoutingRevision:data.routingRevision};
    try{
      const receipt=await savePolicyRoute(scope,body);if(version.current!==key)return;
      const current=await readPolicyRouteChoices(scope,{policy:body.policy,stageId});if(version.current!==key)return;
      const saved=current.data.routes.find(route=>route.routeRef===receipt.data.routeRef&&route.revision===receipt.data.revision);
      if(!saved||JSON.stringify(saved.configuration)!==JSON.stringify(parsed.data))throw new Error('Readback unavailable');
      setLoaded({key,data:current.data});setConfiguration(saved.configuration);setMessage('Notification route saved.');
      const refs=current.data.routes.filter(route=>route.configuration.enabled&&route.configuration.consent==='opted_in'&&current.data.recipients.some(recipient=>recipient.recipientId===route.configuration.recipientId)).map(route=>route.routeRef);
      availability.current(refs,true);
    }catch{if(version.current===key){setMessage('Route save could not be confirmed. Reload routes before retrying.');setLoaded(null);availability.current([],false);}}
    finally{saving.current=false;if(version.current===key)setBusy(false);}
  };
  const multi=(event:React.ChangeEvent<HTMLSelectElement>)=>Array.from(event.target.selectedOptions,option=>option.value);
  return <section aria-label="Policy notification routes" className="space-y-2">
    {policy.notifications?.mode==='alert_type_defaults'&&selectedType&&<p>Alert type {selectedType.label}: {selectedType.defaults.emailCount} email and {selectedType.defaults.whatsappCount} WhatsApp recipients; eligible severities: {selectedType.defaults.notifyOnSeverities.length?selectedType.defaults.notifyOnSeverities.join(', '):'none'}. These are current configured defaults.</p>}
    {policy.notifications?.mode==='alert_type_defaults'&&data&&!selectedType&&<p>Current alert-type defaults are unavailable.</p>}
    {policy.notifications?.mode==='alert_type_defaults'&&canReadDefaults&&(defaultRecipients?.key===defaultKey?<p>Eligible configured recipients: {defaultRecipients.items.length?defaultRecipients.items.map(item=>`${item.label} (${item.channel})`).join(', '):'none'}.</p>:<p>{defaultsFailed?'Default recipient details are unavailable.':'Checking current default recipients…'}</p>)}
    {policy.notifications?.mode==='override'&&<p>Selected policy routes are shown below. Delivery eligibility is checked when a decision is processed.</p>}
    <label>Routes <select multiple disabled={!canEdit||busy||!data} value={selected.filter(ref=>eligible.some(route=>route.routeRef===ref))}
      onChange={event=>onChange([...new Set(multi(event).filter(ref=>eligible.some(route=>route.routeRef===ref)))])}>{eligible.map(route=>{const recipient=data!.recipients.find(recipient=>recipient.recipientId===route.configuration.recipientId)!;
        return <option key={route.routeRef} value={route.routeRef}>{recipient.label} ({recipient.channel})</option>;})}</select></label>
    {selected.some(ref=>!eligible.some(route=>route.routeRef===ref))&&<p role="status">A selected route is unavailable. {canEdit&&<button type="button" disabled={busy} onClick={()=>onChange([])}>Clear unavailable routes</button>}</p>}
    {message&&<p role="status">{message}</p>}{!data&&!message&&<p role="status">Loading notification routes…</p>}
    <button type="button" disabled={busy} onClick={()=>setRefresh(value=>value+1)}>Reload routes</button>
    {canEdit&&data&&<fieldset disabled={busy}><legend>Policy notification consent</legend>
      <label>Recipient <select value={recipientId} onChange={event=>choose(event.target.value)}><option value="">Choose a recipient</option>
        {data.recipients.map(recipient=><option key={recipient.recipientId} value={recipient.recipientId}>{recipient.label} ({recipient.channel})</option>)}
        {data.routes.filter(route=>!data.recipients.some(recipient=>recipient.recipientId===route.configuration.recipientId)).map(route=><option key={route.routeRef} value={route.configuration.recipientId}>Unavailable recipient</option>)}</select></label>
      {configuration&&<>
        <label><input type="checkbox" checked={configuration.enabled} disabled={!configuration.enabled&&!data.recipients.some(recipient=>recipient.recipientId===recipientId)} onChange={event=>patch({enabled:event.target.checked})}/>Enabled</label>
        <label><input type="checkbox" checked={configuration.consent==='opted_in'} disabled={configuration.consent!=='opted_in'&&!data.recipients.some(recipient=>recipient.recipientId===recipientId)} onChange={event=>patch({consent:event.target.checked?'opted_in':'opted_out'})}/>Allow this policy stage to notify this recipient</label>
        <label>Event types <select multiple value={configuration.typeKeys} onChange={event=>patch({typeKeys:multi(event)})}>{data.typeKeys.map(type=><option key={type} value={type}>{type}</option>)}</select></label>
        <label>Severities <select multiple value={configuration.severities} onChange={event=>patch({severities:multi(event) as PolicyRouteConfiguration['severities']})}>{['low','medium','high','critical'].map(severity=><option key={severity} value={severity}>{severity}</option>)}</select></label>
        <label>Purposes <select multiple value={configuration.purposes} onChange={event=>patch({purposes:multi(event) as PolicyRouteConfiguration['purposes']})}>{data.purposes.map(purpose=><option key={purpose} value={purpose}>{purpose}</option>)}</select></label>
        <label>Quiet-hours timezone <input value={configuration.quietHours.timezone} onChange={event=>patch({quietHours:{...configuration.quietHours,timezone:event.target.value}})}/></label>
        {configuration.quietHours.blocked.map((window,index)=><fieldset key={index}><legend>Quiet period {index+1}</legend>
          <label>Day <select value={window.day} onChange={event=>patch({quietHours:{...configuration.quietHours,blocked:configuration.quietHours.blocked.map((item,at)=>at===index?{...item,day:Number(event.target.value)}:item)}})}>{['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map((day,at)=><option key={day} value={at}>{day}</option>)}</select></label>
          <label>From <input type="time" value={time(window.startMinute)} onChange={event=>patch({quietHours:{...configuration.quietHours,blocked:configuration.quietHours.blocked.map((item,at)=>at===index?{...item,startMinute:minute(event.target.value)}:item)}})}/></label>
          <label>Until <input type="time" value={window.endMinute===1440?'00:00':time(window.endMinute)} onChange={event=>patch({quietHours:{...configuration.quietHours,blocked:configuration.quietHours.blocked.map((item,at)=>at===index?{...item,endMinute:event.target.value==='00:00'?1440:minute(event.target.value)}:item)}})}/></label>
          <button type="button" onClick={()=>patch({quietHours:{...configuration.quietHours,blocked:configuration.quietHours.blocked.filter((_item,at)=>at!==index)}})}>Remove quiet period {index+1}</button>
        </fieldset>)}
        <button type="button" disabled={configuration.quietHours.blocked.length>=64} onClick={()=>patch({quietHours:{...configuration.quietHours,blocked:[...configuration.quietHours.blocked,{day:0,startMinute:0,endMinute:60}]}})}>Add quiet period</button>
        <p>Quiet periods use the selected timezone. Split a period that crosses midnight into two days.</p>
        <button type="button" onClick={()=>void save()}>Save notification route</button>
      </>}
    </fieldset>}
  </section>;
}
