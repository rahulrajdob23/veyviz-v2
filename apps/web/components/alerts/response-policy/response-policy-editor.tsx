'use client';

import { useEffect, useRef, useState } from 'react';
import { ResponsePolicyV1Schema, type Location, type ResponsePolicyV1, type ResponseConditionNode } from '@veyviz/contracts/dist/response-policy-v1';
import {visitPublicationSupported} from '@veyviz/contracts/dist/visit-publication-guard-v1';
import {formatResponsePolicyExplanation,type ResponseExplanationFact} from '@veyviz/contracts/dist/response-policy-explanation-v1';
import { Button } from '@/components/ui/button';
import {ResponsePolicyRouteChoices} from './response-policy-route-choices';
import {StaffFollowUpChoices} from './staff-follow-up-choices';
import {ResponsePolicyLedgerChoices} from './response-policy-ledger-choices';
import type {StaffFollowUpChoices as StaffChoices} from './staff-follow-up-client';
import type {PolicyRouteChoices} from './response-policy-routes-client';

type Choice = { id: string; label: string };
type SelectorBinding = { registryId: string; ruleRevisionId: string; predicateIndex: number; creatable: boolean };
type Props = {
  policy: ResponsePolicyV1;
  locations: Array<Choice & { location: Location }>;
  sources: Array<Choice & { kind: ResponsePolicyV1['selectors'][number]['kind']; domainClass: ResponsePolicyV1['selectors'][number]['domainClass']; binding?: SelectorBinding; externalRegistryIds?:string[]; externalKind?:'visit_state'|'coverage_observation'; ledgerRegistryIds?:string[]; providerAvailable?:boolean }>;
  cameras: Choice[];
  routes: Choice[];
  notificationTypes?:Choice[];
  routeScope?:string;
  ledgerPublicationAvailable?:boolean;
  canEdit: boolean;
  onSave: (policy: ResponsePolicyV1) => void;
  onPublish?: (policy: ResponsePolicyV1) => void;
  pendingAction?: 'draft' | 'published';
  onPreview?: (policy: ResponsePolicyV1) => void;
  onHypotheticalPreview?: (policy: ResponsePolicyV1, selectorId: string, severity: 'low' | 'medium' | 'high' | 'critical') => void;
  onMultiPreview?: (policy: ResponsePolicyV1, examples: Array<{ selectorId: string; offsetMs: number }>, severity: 'low' | 'medium' | 'high' | 'critical') => void;
  onRecurrencePreview?: (policy: ResponsePolicyV1, selectorId: string, offsets: number[], severity: 'low' | 'medium' | 'high' | 'critical') => void;
  onPreviewInputsChange?: () => void;
  previewContent?: React.ReactNode;
  onDraftChange?: (policy: ResponsePolicyV1) => void;
  saveLabel?: string;
};
type Stage = ResponsePolicyV1['stages'][number];
type HypotheticalExplanation={key:string;entries:Array<{selectorId:string;offsetMs:number}>;severity:Stage['severity']};
const conditionSelectors=(node:ResponseConditionNode):string[]=>'children' in node?node.children.flatMap(conditionSelectors):
  node.kind==='event_delay'?[node.firstSelectorId,node.secondSelectorId]:node.kind==='corroboration'?node.selectorIds:[node.selectorId];
type TimeUnit='seconds'|'minutes';
export function policyTimeDecimal(milliseconds:number,unit:TimeUnit):string|null{
  if(!Number.isSafeInteger(milliseconds)||milliseconds<0)return null;
  const scale=unit==='minutes'?60000:1000,whole=Math.floor(milliseconds/scale);let remainder=milliseconds%scale,digits='';
  for(let at=0;remainder&&at<6;at++){remainder*=10;digits+=String(Math.floor(remainder/scale));remainder%=scale;}
  return remainder?null:`${whole}${digits?`.${digits}`:''}`;
}
export function policyMillisecondsFromInput(value:string,unit:TimeUnit):number|null{
  const match=/^(\d+)(?:\.(\d*))?$/.exec(value);if(!match)return null;
  const fraction=(match[2]??'').replace(/0+$/,''),scale=unit==='minutes'?60000:1000;
  if(fraction.length>(unit==='minutes'?5:3))return null;
  const divisor=10**fraction.length,part=Number(fraction||'0')*scale;
  if(part%divisor!==0)return null;const milliseconds=Number(match[1])*scale+part/divisor;
  return Number.isSafeInteger(milliseconds)?milliseconds:null;
}
function TimeField({label,value,onChange,min=0,max=86400000}:{label:string;value:number;onChange:(value:number)=>void;min?:number;max?:number}){
  const [unit,setUnit]=useState<TimeUnit>(value>0&&value%60000===0?'minutes':'seconds');
  const [text,setText]=useState(()=>policyTimeDecimal(value,unit)??'');const seen=useRef(value);
  useEffect(()=>{if(!Object.is(value,seen.current)){const next=policyTimeDecimal(value,unit);if(next!==null)setText(next);}seen.current=value;},[value,unit]);
  const valid=policyMillisecondsFromInput(text,unit),minutes=policyTimeDecimal(value,'minutes');
  return <span className="inline-flex gap-2"><label>{label}<input aria-label={label} inputMode="decimal" value={text}
    aria-invalid={valid===null||valid<min||valid>max} onChange={event=>{const raw=event.target.value,next=policyMillisecondsFromInput(raw,unit),bounded=next!==null&&next>=min&&next<=max?next:NaN;setText(raw);seen.current=bounded;onChange(bounded);}}/></label>
    <label>{label} unit <select aria-label={`${label} unit`} value={unit} onChange={event=>{const next=event.target.value as TimeUnit,converted=policyTimeDecimal(value,next);if(converted===null)return;setUnit(next);setText(converted);}}>
      <option value="seconds">Seconds</option><option value="minutes" disabled={minutes===null}>Minutes</option></select></label></span>;
}
const matchesSource = (source: Props['sources'][number], item: ResponsePolicyV1['selectors'][number]) =>
  source.id === item.sourceId && source.kind === item.kind && source.domainClass === item.domainClass &&
  (!source.ledgerRegistryIds || (item.kind==='ledger_overdue' && item.ruleRevisions===undefined && item.predicateIndex===undefined && JSON.stringify([...item.registryIds].sort())===JSON.stringify([...source.ledgerRegistryIds].sort()))) &&
  (!source.externalRegistryIds || (item.kind==='external_alert' && item.ruleRevisions===undefined && item.predicateIndex===undefined && JSON.stringify([...item.registryIds].sort())===JSON.stringify([...source.externalRegistryIds].sort()))) &&
  (!source.binding || (item.registryIds.length === 1 && item.registryIds[0] === source.binding.registryId &&
    item.ruleRevisions?.length === 1 && item.ruleRevisions[0] === source.binding.ruleRevisionId && (item.predicateIndex ?? 0) === source.binding.predicateIndex));

export function ResponsePolicyEditor(props: Props) {
  return <PolicyForm key={JSON.stringify(props.policy)} {...props} />;
}

function PolicyForm({ policy, locations, sources, cameras, routes, notificationTypes,routeScope,ledgerPublicationAvailable,canEdit, onSave, onPublish, pendingAction, onPreview, onHypotheticalPreview, onMultiPreview, onRecurrencePreview, onPreviewInputsChange, previewContent, onDraftChange, saveLabel = 'Save policy' }: Props) {
  const [draft, setDraft] = useState(policy);
  const [invalid, setInvalid] = useState(false);
  const [newSource, setNewSource] = useState('');
  const [sourceError, setSourceError] = useState('');
  const [notificationType,setNotificationType]=useState(policy.notifications?.responseTypeKey??'');
  const [notificationError,setNotificationError]=useState('');
  const [previewSource, setPreviewSource] = useState('');
  const [previewSeverity, setPreviewSeverity] = useState('');
  const [multiSources, setMultiSources] = useState<string[]>([]);
  const [multiOffsets, setMultiOffsets] = useState<Record<string, string>>({});
  const [recurrenceCount, setRecurrenceCount] = useState(2);
  const [recurrenceOffsets, setRecurrenceOffsets] = useState<string[]>(['', '', '', '']);
  const [explanation,setExplanation]=useState<HypotheticalExplanation|null>(null);
  const [routeAccess,setRouteAccess]=useState<Record<string,{key:string;refs:string[];ready:boolean}>>({});
  const [typeAccess,setTypeAccess]=useState<Record<string,{key:string;types:NonNullable<PolicyRouteChoices['notificationTypes']>|null}>>({});
  const [staffAccess,setStaffAccess]=useState<{key:string;items:StaffChoices['items']}|null>(null);
  const staffContext=JSON.stringify({...draft,followUp:undefined});
  const routeContext=JSON.stringify({...draft,stages:draft.stages.map(stage=>({...stage,routeRefs:[]}))});
  const sourceKey = (source: Props['sources'][number]) => JSON.stringify([source.id, source.kind, source.domainClass, source.binding,source.externalRegistryIds,source.ledgerRegistryIds]);
  const memberBinding=(selector:ResponsePolicyV1['selectors'][number])=>draft.location.kind==='named_location'?sources.find(source=>matchesSource(source,selector))?.binding:undefined;
  useEffect(() => { if (newSource && !sources.some((source) => (source.binding?.creatable || source.externalRegistryIds&&source.providerAvailable) && sourceKey(source) === newSource)) setNewSource(''); }, [sources, newSource]);
  const change = (patch: Partial<ResponsePolicyV1>) => { if (!canEdit || pendingAction) return; const next = { ...draft, ...patch }; setDraft(next); onDraftChange?.(next); setInvalid(false); };
  const stage = (index: number, patch: Partial<Stage>) => change({ stages: draft.stages.map((item, at) => at === index ? { ...item, ...patch } : item) });
  const allowed = (choices: Choice[], id: string) => choices.some((item) => item.id === id);
  const sameLocation = (a: Location, b: Location) => a.kind === b.kind && a.id === b.id && a.siteId === b.siteId && a.revision === b.revision;
  const selectedLocation = locations.find((item) => sameLocation(item.location, draft.location));
  const hasScope = (value: ResponsePolicyV1) => locations.some((item) => sameLocation(item.location, value.location))
    && value.selectors.every((item) => sources.some((source) => matchesSource(source, item))
      && item.registryIds.every((id) => allowed(cameras, id)));
  const hasAccess=(value:ResponsePolicyV1)=>hasScope(value)&&value.stages.every(item=>routeScope?
    routeAccess[item.id]?.key===routeContext&&routeAccess[item.id].ready&&item.routeRefs.every(ref=>routeAccess[item.id].refs.includes(ref)):item.routeRefs.every(id=>allowed(routes,id)));
  const ownerTypeSets=draft.stages.map(stage=>typeAccess[stage.id]?.key===routeContext?typeAccess[stage.id].types:null);
  const effectiveTypes=routeScope?(ownerTypeSets.every(Boolean)?ownerTypeSets[0]!.filter(type=>ownerTypeSets.every(items=>items!.some(item=>item.responseTypeKey===type.responseTypeKey))).map(type=>({id:type.responseTypeKey,label:type.label})):undefined):notificationTypes;
  const notificationsChanged=JSON.stringify(draft.notifications)!==JSON.stringify(policy.notifications);
  const followUpChanged=JSON.stringify(draft.followUp)!==JSON.stringify(policy.followUp);
  const selectedWorkflow=staffAccess?.key===staffContext?staffAccess.items.find(item=>item.workflowId===draft.followUp?.workflowId&&item.revision===draft.followUp?.taskPolicyRevision):undefined;
  const staffAuthorized=!followUpChanged||!draft.followUp||!!selectedWorkflow&&selectedWorkflow.principals.some(item=>item.id===draft.followUp?.ownerId)&&(!draft.followUp.backupId||selectedWorkflow.principals.some(item=>item.id===draft.followUp?.backupId));
  const authorized = hasAccess(draft)&&staffAuthorized&&(!notificationsChanged||!draft.notifications||!!effectiveTypes?.some(type=>type.id===draft.notifications?.responseTypeKey));
  const explanationKey=JSON.stringify([draft,locations,sources,cameras,routes,routeScope,canEdit,authorized,pendingAction,effectiveTypes,previewSource,previewSeverity,multiSources,multiOffsets,recurrenceCount,recurrenceOffsets]);
  useEffect(()=>setExplanation(previous=>previous?.key===explanationKey?previous:null),[explanationKey]);
  if (!hasScope(policy)||!hasScope(draft)||(!routeScope&&(!hasAccess(policy)||!hasAccess(draft)))) return <p role="status">Policy details are unavailable for your current access.</p>;
  const exampleExplanations=()=>{
    if(!authorized||!explanation||explanation.key!==explanationKey||pendingAction)return [];
    const facts:ResponseExplanationFact[]=[];
    for(const [index,entry] of explanation.entries.entries()){
      const selector=draft.selectors.find(item=>item.id===entry.selectorId);
      const choices=selector?sources.filter(source=>source.binding?.creatable&&matchesSource(source,selector)):[];
      if(!selector||choices.length!==1||selector.registryIds.length!==1||!Number.isSafeInteger(entry.offsetMs)||entry.offsetMs<0||entry.offsetMs>draft.windowMs)return [];
      const sourceAt=draft.windowMs-entry.offsetMs,id=`hypothetical-explanation-${index}`;
      facts.push({id,incidentId:id,eventId:id,episodeId:id,sourceId:selector.sourceId,registryId:selector.registryIds[0],
        predicateIndex:selector.predicateIndex,eventName:choices[0].label,sourceAt,confirmedAt:sourceAt,originalSeverity:explanation.severity});
    }
    return draft.stages.flatMap((item,index)=>{
      const condition=item.condition.kind==='expression'?item.condition.root:item.condition;
      if(!conditionSelectors(condition).every(id=>explanation.entries.some(entry=>entry.selectorId===id)))return [];
      try{return [{id:item.id,index,text:formatResponsePolicyExplanation(draft,item.id,facts)}];}catch{return [];}
    });
  };
  const visitSelectors=new Set(draft.selectors.filter(selector=>sources.some(source=>source.externalKind==='visit_state'&&matchesSource(source,selector))).map(selector=>selector.id));
  const visitPublishable=visitPublicationSupported(draft,visitSelectors);
  const exampleMessages=exampleExplanations();
  const options = (choices: Choice[]) => choices.map((item) => <option key={item.id} value={item.id}>{item.label}</option>);
  const multi = (event: React.ChangeEvent<HTMLSelectElement>) => Array.from(event.target.selectedOptions, (option) => option.value);
  const number = (label: string, value: number, update: (value: number) => void, min = 0) => <label>{label}
    <input type="number" min={min} value={value} onChange={(event) => update(event.target.valueAsNumber)} /></label>;
  const submit = (action: 'draft' | 'published') => {
    if (!canEdit || (pendingAction && pendingAction !== action) || (action === 'published' && (!onPublish||!visitPublishable))) return;
    const result = ResponsePolicyV1Schema.safeParse(draft);
    if (!result.success || !authorized) { setInvalid(true); return; }
    if (action === 'published') onPublish?.(result.data); else onSave(result.data);
  };
  return <section aria-label="Response policy editor" className="space-y-4">
    <fieldset disabled={!canEdit} className="space-y-4">
      <fieldset disabled={Boolean(pendingAction)} className="space-y-4">
      <label>SOP name <input maxLength={120} value={draft.name??''} onChange={event=>change({name:event.target.value||undefined})}/></label>
      <label>Staff instruction <textarea maxLength={2000} value={draft.staffInstruction??''} onChange={event=>change({staffInstruction:event.target.value||undefined})}/></label>
      <label>Location <select value={selectedLocation?.id ?? ''}
        onChange={(event) => { const selected = locations.find((item) => item.id === event.target.value); if (selected) change({ location: selected.location }); }}>
        <option value="" disabled>Location unavailable</option>{options(locations)}</select></label>
      <TimeField label="Window" value={draft.windowMs} min={1} onChange={windowMs=>change({windowMs})}/>
      <TimeField label="Evidence freshness" value={draft.freshnessMs} min={1} onChange={freshnessMs=>change({freshnessMs})}/>
      <TimeField label="Maximum evidence gap" value={draft.maxGapMs} min={1} onChange={maxGapMs=>change({maxGapMs})}/>
      <TimeField label="Allowed lateness" value={draft.allowedLatenessMs} min={1} onChange={allowedLatenessMs=>change({allowedLatenessMs})}/>
      <TimeField label="Maximum clock error" value={draft.maxClockErrorMs} max={120000} onChange={maxClockErrorMs=>change({maxClockErrorMs})}/>
      {number('Maximum sources', draft.maxSources, (maxSources) => change({ maxSources }), 1)}
      {draft.selectors.map((selector, index) => <fieldset key={selector.id} className="space-y-2"><legend>Source {index + 1}</legend>
        <p>Source: {sources.find((source) => matchesSource(source, selector))?.label}</p>
        {sources.some((source) => matchesSource(source, selector) && source.binding && !source.binding.creatable) && <p>Classification required before publication.</p>}
        <p>Changing the source is unavailable.</p>
        <label>Cameras <select multiple disabled={Boolean(memberBinding(selector) || sources.find(source=>matchesSource(source,selector))?.externalRegistryIds || sources.find(source=>matchesSource(source,selector))?.ledgerRegistryIds)} value={selector.registryIds.filter((id) => allowed(cameras, id))}
          onChange={(event) => {if(memberBinding(selector)||sources.find(source=>matchesSource(source,selector))?.externalRegistryIds||sources.find(source=>matchesSource(source,selector))?.ledgerRegistryIds)return;change({ selectors: draft.selectors.map((item, at) => at === index ? { ...item, registryIds: multi(event) } : item) });}}>
          {options(memberBinding(selector)?cameras.filter(camera=>camera.id===memberBinding(selector)?.registryId):cameras)}</select></label>
        <button type="button" disabled={draft.selectors.length===1 || draft.stages.some(item=>conditionSelectors(item.condition.kind==='expression'?item.condition.root:item.condition).includes(selector.id))}
          onClick={()=>{if(previewSource===selector.id)setPreviewSource('');setMultiSources(previous=>previous.filter(id=>id!==selector.id));setMultiOffsets(previous=>{const next={...previous};delete next[selector.id];return next;});setExplanation(null);onPreviewInputsChange?.();change({selectors:draft.selectors.filter(item=>item.id!==selector.id)});}}>Remove source {index+1}</button>
        {draft.stages.some(item=>conditionSelectors(item.condition.kind==='expression'?item.condition.root:item.condition).includes(selector.id))&&<p>Remove this source from the conditions before deleting it.</p>}
      </fieldset>)}
      {sources.some((source) => source.binding?.creatable || source.externalRegistryIds&&source.providerAvailable) && <div><label>Add source <select value={newSource} onChange={(event) => setNewSource(event.target.value)}>
        <option value="">Select a classified source</option>{sources.map((source) => (source.binding?.creatable || source.externalRegistryIds&&source.providerAvailable) &&
          <option key={sourceKey(source)} value={sourceKey(source)}>{source.label}</option>)}</select></label>
        {draft.selectors.length >= 8 && <p>At most eight sources can be selected.</p>}{sourceError && <p role="alert">{sourceError}</p>}
        <button type="button" disabled={draft.selectors.length >= 8} onClick={() => { const source = sources.find((item) => sourceKey(item) === newSource); const binding = source?.binding;
          if (!newSource || !source || !(binding?.creatable && allowed(cameras,binding.registryId) || source.externalRegistryIds && source.providerAvailable && source.externalRegistryIds.every(id=>allowed(cameras,id)))) { setNewSource(''); return; }
          if (draft.selectors.some((selector) => matchesSource(source, selector))) { setSourceError('This source is already selected.'); setNewSource(''); return; }
          setSourceError('');
          const id = `selector-${crypto.randomUUID()}`;
          change({ selectors: [...draft.selectors, { id, kind: source.kind, sourceId: source.id, domainClass: source.domainClass,
            ...(binding?{registryIds:[binding.registryId],ruleRevisions:[binding.ruleRevisionId],predicateIndex:binding.predicateIndex}:{registryIds:source.externalRegistryIds!}) }] }); setNewSource(''); }}>Add source</button></div>}
      {routeScope&&canEdit&&!pendingAction&&draft.selectors.some(selector=>selector.kind==='rule')&&draft.selectors.length<8&&<ResponsePolicyLedgerChoices scope={routeScope} policy={draft} stageId={draft.stages[0].id} onAdd={choice=>{
        if(draft.selectors.some(selector=>selector.kind==='ledger_overdue'&&selector.sourceId===choice.sourceId&&selector.registryIds.includes(choice.registryId)))return;
        change({selectors:[...draft.selectors,{id:`selector-${crypto.randomUUID()}`,kind:'ledger_overdue',sourceId:choice.sourceId,domainClass:'operational',registryIds:[choice.registryId]}]});
      }}/>}
      {draft.stages.map((item, index) => <fieldset key={item.id} className="space-y-2"><legend>Stage {index + 1}</legend>
        <label>Severity <select value={item.severity} onChange={(event) => stage(index, { severity: event.target.value as Stage['severity'] })}>
          <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select></label>
        <label>Required earlier stages <select multiple value={item.requires} onChange={(event) => stage(index, { requires: multi(event) })}>
          {draft.stages.slice(0, index).map((earlier, at) => <option key={earlier.id} value={earlier.id}>Stage {at + 1}</option>)}</select></label>
        <label>Condition <select value={item.condition.kind} onChange={(event) => {
          const first = draft.selectors[0]?.id ?? '';
          const kind = event.target.value;
          stage(index, { condition: kind === 'expression' ? { kind, version: 1, root: { kind: 'all', children: [{ kind: 'occurrence', selectorId: first }, { kind: 'occurrence', selectorId: first }] } } : kind === 'duration' ? { kind, selectorId: first, minimumMs: 1 } : kind === 'recurrences' ? { kind, selectorId: first, minimum: 1 }
            : kind === 'corroboration' ? { kind, selectorIds: draft.selectors.slice(0, 2).map((selector) => selector.id), ordered: false, independent: true, withinMs: 1 }
              : { kind: 'occurrence', selectorId: first } });
        }}><option value="occurrence">Occurrence</option><option value="duration">Still present for duration</option><option value="recurrences">Distinct recurrences</option><option value="corroboration">Corroboration</option><option value="expression">Grouped expression</option></select></label>
        {item.condition.kind === 'expression' ? <ExpressionEditor root={item.condition.root} selectors={draft.selectors} sources={sources} windowMs={draft.windowMs}
          onChange={(root) => stage(index, { condition: { kind: 'expression', version: 1, root } })} /> : item.condition.kind === 'corroboration' ? <>
          <label>Sources <select multiple value={item.condition.selectorIds} onChange={(event) => stage(index, { condition: { ...item.condition as Extract<Stage['condition'], { kind: 'corroboration' }>, selectorIds: multi(event) } })}>
            {draft.selectors.map((selector, at) => <option key={selector.id} value={selector.id}>Source {at + 1}</option>)}</select></label>
          <TimeField label="Within" value={item.condition.withinMs} min={1} onChange={withinMs=>stage(index,{condition:{...item.condition as Extract<Stage['condition'],{kind:'corroboration'}>,withinMs}})}/>
          <label><input type="checkbox" checked={item.condition.ordered} onChange={(event) => stage(index, { condition: { ...item.condition as Extract<Stage['condition'], { kind: 'corroboration' }>, ordered: event.target.checked } })} />Ordered</label>
          <label><input type="checkbox" checked={item.condition.independent} onChange={(event) => stage(index, { condition: { ...item.condition as Extract<Stage['condition'], { kind: 'corroboration' }>, independent: event.target.checked } })} />Independent sources</label>
        </> : <>
          <label>Source <select value={item.condition.selectorId} onChange={(event) => stage(index, { condition: { ...item.condition, selectorId: event.target.value } as Stage['condition'] })}>
            {draft.selectors.map((selector, at) => <option key={selector.id} value={selector.id}>Source {at + 1}</option>)}</select></label>
          {item.condition.kind==='duration'&&<TimeField label="Minimum duration" value={item.condition.minimumMs} min={1} onChange={minimumMs=>stage(index,{condition:{kind:'duration',selectorId:(item.condition as Extract<Stage['condition'],{kind:'duration'}>).selectorId,minimumMs}})}/>}
          {item.condition.kind === 'recurrences' && number('Minimum recurrences', item.condition.minimum, (minimum) => stage(index, { condition: { kind: 'recurrences', selectorId: (item.condition as Extract<Stage['condition'], { kind: 'recurrences' }>).selectorId, minimum } }), 1)}
        </>}
        {routeScope?<ResponsePolicyRouteChoices scope={routeScope} policy={draft} stageId={item.id} canEdit={canEdit&&!pendingAction} canReadDefaults={canEdit&&!pendingAction&&JSON.stringify(policy)===JSON.stringify(draft)} selected={item.routeRefs}
          onChange={routeRefs=>stage(index,{routeRefs})} onNotificationTypes={types=>setTypeAccess(previous=>JSON.stringify(previous[item.id])===JSON.stringify({key:routeContext,types})?previous:{...previous,[item.id]:{key:routeContext,types}})} onAvailability={(refs,ready)=>setRouteAccess(previous=>JSON.stringify(previous[item.id])===JSON.stringify({key:routeContext,refs,ready})?previous:{...previous,[item.id]:{key:routeContext,refs,ready}})}/>:
          <label>Routes <select multiple value={item.routeRefs.filter((id) => allowed(routes, id))} onChange={(event) => stage(index, { routeRefs: multi(event) })}>{options(routes)}</select></label>}
        <TimeField label="Reminder interval (0 disables)" value={item.reminderMs??0} onChange={reminderMs=>stage(index,{reminderMs:reminderMs===0?undefined:reminderMs})}/>
        <button type="button" disabled={draft.stages.length === 1 || draft.stages.some((other) => other.requires.includes(item.id))}
          onClick={() => change({ stages: draft.stages.filter((other) => other.id !== item.id) })}>Remove stage {index + 1}</button>
        {draft.stages.some((other) => other.requires.includes(item.id)) && <p>Remove this stage from later requirements before deleting it.</p>}
      </fieldset>)}
      <button type="button" disabled={draft.stages.length >= 4 || draft.selectors.length === 0} onClick={() => {
        const id = `stage-${crypto.randomUUID()}`;
        if (draft.stages.some(item => item.id === id)) { setInvalid(true); return; }
        change({ stages: [...draft.stages, { id, severity: 'low', requires: [],
          condition: { kind: 'occurrence', selectorId: draft.selectors[0].id }, routeRefs: [] }] });
      }}>Add stage</button>
      {draft.stages.length >= 4 && <p>At most four stages can be configured.</p>}
      <label>Clear <select value={draft.clear} onChange={(event) => change({ clear: event.target.value as ResponsePolicyV1['clear'] })}><option value="manual">Manual</option><option value="all_closed_after_window">All closed after window</option></select></label>
      <label>Acknowledgement <select value={draft.acknowledgement} onChange={(event) => change({ acknowledgement: event.target.value as ResponsePolicyV1['acknowledgement'] })}><option value="record_only">Record only</option><option value="stop_reminders">Stop reminders</option></select></label>
      <TimeField label="Cooldown" value={draft.cooldownMs} onChange={cooldownMs=>change({cooldownMs})}/>
      <fieldset><legend>Notifications</legend>
        <label>Notification mode <select value={draft.notifications?.mode??'unchanged'} disabled={!effectiveTypes?.length} onChange={event=>{
          if(event.target.value==='unchanged'){change({notifications:undefined});setNotificationError('');return;}
          const responseTypeKey=notificationType;
          if(!responseTypeKey||!effectiveTypes?.some(type=>type.id===responseTypeKey)){setNotificationError('Choose an authorized alert type first.');return;}
          setNotificationError('');
          change({notifications:{mode:event.target.value as NonNullable<ResponsePolicyV1['notifications']>['mode'],responseTypeKey,occasions:draft.notifications?.occasions??[]}});
        }}><option value="unchanged">Keep existing behavior</option><option value="alert_type_defaults">Alert type defaults</option><option value="override">Explicit policy override</option><option value="disabled">No notifications</option></select></label>
        {!effectiveTypes?.length?<p>Authorized alert-type choices and notification defaults are unavailable. Existing notification settings are preserved.</p>:<>
          <label>Response alert type <select value={notificationType} onChange={event=>{
            if(!canEdit||pendingAction||!effectiveTypes.some(type=>type.id===event.target.value))return;setNotificationType(event.target.value);setNotificationError('');
            if(draft.notifications)change({notifications:{...draft.notifications,responseTypeKey:event.target.value}});
          }}><option value="">Choose an authorized alert type</option>{effectiveTypes.map(type=><option key={type.id} value={type.id}>{type.label}</option>)}</select></label>
          {(['initial','escalation','reminder','resolution'] as const).map(occasion=><label key={occasion}><input type="checkbox" disabled={!draft.notifications}
            checked={draft.notifications?.occasions.includes(occasion)??false} onChange={event=>{if(draft.notifications)change({notifications:{...draft.notifications,
              occasions:event.target.checked?[...draft.notifications.occasions,occasion]:draft.notifications.occasions.filter(value=>value!==occasion)}});}}/>{occasion[0].toUpperCase()+occasion.slice(1)}</label>)}
        </>}
        {notificationError&&<p role="alert">{notificationError}</p>}
        {draft.notifications&&<p>{draft.notifications.mode==='disabled'?'Notifications are disabled for the selected occasions.':draft.notifications.mode==='override'?'This policy uses the explicitly selected stage routes.':'This policy uses the selected alert type defaults.'} Choose at least one occasion.</p>}
        <p>Current recipient-channel counts are unavailable. Preview sends 0 notifications.</p>
      </fieldset>
      {routeScope?<StaffFollowUpChoices scope={routeScope} policy={draft} canEdit={canEdit&&!pendingAction} onChange={followUp=>change({followUp})}
        onAvailability={(key,items)=>setStaffAccess(items?{key,items}:null)}/>:<section aria-label="Staff follow-up"><h3>Staff follow-up</h3>
        {draft.followUp?<dl>
          <dt>Workflow</dt><dd>Operations Ledger</dd>
          <dt>Task policy revision</dt><dd>{draft.followUp.taskPolicyRevision}</dd>
          <dt>Owner ID</dt><dd>{draft.followUp.ownerId}</dd>
          {draft.followUp.backupId&&<><dt>Backup ID</dt><dd>{draft.followUp.backupId}</dd></>}
          {draft.followUp.acceptanceDueMs!==undefined&&<><dt>Acceptance due</dt><dd>{policyTimeDecimal(draft.followUp.acceptanceDueMs,'seconds')} seconds</dd></>}
          {draft.followUp.attendanceDueMs!==undefined&&<><dt>Attendance due</dt><dd>{policyTimeDecimal(draft.followUp.attendanceDueMs,'seconds')} seconds</dd></>}
          {draft.followUp.reminderMs!==undefined&&<><dt>Reminder interval</dt><dd>{policyTimeDecimal(draft.followUp.reminderMs,'seconds')} seconds</dd></>}
          <dt>Verification required</dt><dd>{draft.followUp.verificationRequired?'Yes':'No'}</dd>
        </dl>:<p>No explicit staff follow-up is configured.</p>}
        <p>Staff follow-up editing is unavailable because authorized task-policy and staff choices are unavailable. Existing settings are preserved.</p>
      </section>}
      </fieldset>
      <Button type="button" disabled={!authorized||pendingAction === 'published'} onClick={() => submit('draft')}>{saveLabel}</Button>
      {draft.selectors.some(selector=>selector.kind==='ledger_overdue')&&!ledgerPublicationAvailable&&<p>Save this draft and check current Ledger execution capability before publishing.</p>}
      {!visitPublishable&&<p role="status">To publish, every visitor condition must also select a rule. Visitor events cannot use a duration.</p>}
      {onPublish && <Button type="button" disabled={!authorized||!visitPublishable||pendingAction === 'draft'||draft.selectors.some(selector=>selector.kind==='ledger_overdue')&&!ledgerPublicationAvailable} onClick={() => submit('published')}>Publish configuration</Button>}
    </fieldset>
    {onPreview && <button type="button" disabled={Boolean(pendingAction)} onClick={() => { if (pendingAction) return; const result = ResponsePolicyV1Schema.safeParse(draft);
      if (!result.success || !authorized) { setInvalid(true); return; } setExplanation(null);onPreview(result.data); }}>Preview without input</button>}
    {onHypotheticalPreview && <fieldset disabled={Boolean(pendingAction)}><legend>Hypothetical occurrence</legend>
      <p>This is a synthetic example, not a real event. It assumes an active, qualified occurrence at the current time, a verified clock with zero error and a true predicate. Its event, episode and root references are synthetic. Continuous coverage is not assumed.</p>
      <label>Classified source <select value={previewSource} onChange={event => { setPreviewSource(event.target.value); onPreviewInputsChange?.(); }}><option value="">Choose a source</option>
        {draft.selectors.map(selector => { const source = sources.find(item => item.binding?.creatable && matchesSource(item, selector));
          return source && selector.kind === 'rule' && selector.registryIds.length === 1 && selector.ruleRevisions?.length === 1 && selector.predicateIndex !== undefined ? <option key={selector.id} value={selector.id}>{source.label}</option> : null; })}</select></label>
      <label>Assumed severity <select value={previewSeverity} onChange={event => { setPreviewSeverity(event.target.value); onPreviewInputsChange?.(); }}><option value="">Choose severity</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select></label>
      <button type="button" disabled={!previewSource || !previewSeverity} onClick={() => {
        const selector = draft.selectors.find(item => item.id === previewSource);
        if (pendingAction || !authorized || !selector || selector.kind !== 'rule' || !sources.some(item => item.binding?.creatable && matchesSource(item, selector)) || selector.registryIds.length !== 1 || selector.ruleRevisions?.length !== 1 || selector.predicateIndex === undefined || !['low', 'medium', 'high', 'critical'].includes(previewSeverity)) return;
        const result = ResponsePolicyV1Schema.safeParse(draft); if (!result.success) { setInvalid(true); return; }
        setExplanation({key:explanationKey,entries:[{selectorId:selector.id,offsetMs:0}],severity:previewSeverity as Stage['severity']});
        onHypotheticalPreview(result.data, selector.id, previewSeverity as 'low' | 'medium' | 'high' | 'critical');
      }}>Preview hypothetical occurrence</button></fieldset>}
    {onMultiPreview && <fieldset disabled={Boolean(pendingAction)}><legend>Hypothetical source sequence</legend>
      <p>Choose two to four classified sources and enter milliseconds before now for each. The assumed severity above applies to every occurrence. These are synthetic occurrences, not live events; time, clock, severity and true predicates are assumptions. Continuous coverage is not supplied.</p>
      <label>Scenario sources <select multiple value={multiSources} onChange={event => { setMultiSources(multi(event)); onPreviewInputsChange?.(); }}>
        {draft.selectors.map(selector => { const source = sources.find(item => item.binding?.creatable && matchesSource(item, selector));
          return source && selector.kind === 'rule' && selector.registryIds.length === 1 && selector.ruleRevisions?.length === 1 && selector.predicateIndex !== undefined ? <option key={selector.id} value={selector.id}>{source.label}</option> : null; })}</select></label>
      {multiSources.map((id, index) => <label key={id}>Source {index + 1} milliseconds before now <input type="number" min={0} max={draft.windowMs} value={multiOffsets[id] ?? ''} onChange={event => { setMultiOffsets(previous => ({ ...previous, [id]: event.target.value })); onPreviewInputsChange?.(); }} /></label>)}
      <button type="button" onClick={() => {
        if (pendingAction || !authorized || multiSources.length < 2 || multiSources.length > 4 || multiSources.length > draft.maxSources || new Set(multiSources).size !== multiSources.length || !['low', 'medium', 'high', 'critical'].includes(previewSeverity)) return;
        const examples = multiSources.map(selectorId => ({ selectorId, offsetMs: multiOffsets[selectorId]?.trim() ? Number(multiOffsets[selectorId]) : NaN }));
        if (examples.some(({ selectorId, offsetMs }) => { const selector = draft.selectors.find(item => item.id === selectorId); return !Number.isSafeInteger(offsetMs) || offsetMs < 0 || offsetMs > draft.windowMs || !selector || selector.kind !== 'rule' || selector.registryIds.length !== 1 || selector.ruleRevisions?.length !== 1 || selector.predicateIndex === undefined || !sources.some(item => item.binding?.creatable && matchesSource(item, selector)); })) return;
        const result = ResponsePolicyV1Schema.safeParse(draft); if (!result.success) { setInvalid(true); return; }
        setExplanation({key:explanationKey,entries:examples,severity:previewSeverity as Stage['severity']});
        onMultiPreview(result.data, examples, previewSeverity as 'low' | 'medium' | 'high' | 'critical');
      }}>Preview hypothetical sequence</button></fieldset>}
    {onRecurrencePreview && <fieldset disabled={Boolean(pendingAction)}><legend>Hypothetical distinct recurrences</legend>
      <p>Uses the classified source and severity chosen above. Enter older-to-newer milliseconds before now for distinct synthetic episodes. These are not retained events; continuous coverage is not supplied.</p>
      <label>Number of episodes <select value={recurrenceCount} onChange={event => { setRecurrenceCount(Number(event.target.value)); onPreviewInputsChange?.(); }}><option value="2">2</option><option value="3">3</option><option value="4">4</option></select></label>
      {recurrenceOffsets.slice(0, recurrenceCount).map((value, index) => <label key={index}>Episode {index + 1} milliseconds before now <input type="number" min={0} max={draft.windowMs} value={value} onChange={event => { const next = event.target.value; setRecurrenceOffsets(previous => previous.map((item, at) => at === index ? next : item)); onPreviewInputsChange?.(); }} /></label>)}
      <button type="button" onClick={() => {
        const selector = draft.selectors.find(item => item.id === previewSource); const offsets = recurrenceOffsets.slice(0, recurrenceCount).map(value => value.trim() ? Number(value) : NaN);
        if (pendingAction || !authorized || !Number.isInteger(recurrenceCount) || recurrenceCount < 2 || recurrenceCount > 4 || recurrenceCount > draft.maxSources || !selector || selector.kind !== 'rule' || selector.registryIds.length !== 1 || selector.ruleRevisions?.length !== 1 || selector.predicateIndex === undefined || !sources.some(item => item.binding?.creatable && matchesSource(item, selector)) || !['low', 'medium', 'high', 'critical'].includes(previewSeverity) || offsets.some((value, index) => !Number.isSafeInteger(value) || value < 0 || value > draft.windowMs || index > 0 && offsets[index - 1] <= value)) return;
        const result = ResponsePolicyV1Schema.safeParse(draft); if (!result.success) { setInvalid(true); return; }
        setExplanation({key:explanationKey,entries:offsets.map(offsetMs=>({selectorId:selector.id,offsetMs})),severity:previewSeverity as Stage['severity']});
        onRecurrencePreview(result.data, selector.id, offsets, previewSeverity as 'low' | 'medium' | 'high' | 'critical');
      }}>Preview distinct recurrences</button></fieldset>}
    {exampleMessages.length>0&&<section aria-label="Hypothetical explanation">
      <p>Hypothetical wording only. If a stage qualifies, its explanation would read as shown below. These examples are not committed events or evidence and do not determine whether a stage qualifies. Preview sends 0 notifications.</p>
      <p>Example location: {selectedLocation?.label}</p>
      {exampleMessages.map(item=><div key={item.id}><h3>Stage {item.index+1}</h3><p>{item.text}</p></div>)}
      {draft.staffInstruction&&<p>Staff instruction: {draft.staffInstruction}</p>}
    </section>}
    {previewContent}
    {invalid && <p role="alert">Review the policy and available locations, sources, cameras and routes.</p>}
    <p>{onPreview ? 'This preview uses no live evidence. Recipient-channel counts and policy execution are unavailable.' : 'Preview and recipient-channel counts are unavailable.'}</p>
  </section>;
}

function ExpressionEditor({ root, selectors, sources, windowMs, onChange }: { root: ResponseConditionNode;
  selectors: ResponsePolicyV1['selectors']; sources: Props['sources']; windowMs: number; onChange: (root: ResponseConditionNode) => void }) {
  const count = (node: ResponseConditionNode): number => 'children' in node ? 1 + node.children.reduce((sum, child) => sum + count(child), 0) : 1;
  const size = count(root), first = selectors[0]?.id ?? '';
  const leaf = (): ResponseConditionNode => ({ kind: 'occurrence', selectorId: first });
  const render = (node: ResponseConditionNode, depth: number, path: string, set: (node: ResponseConditionNode) => void): React.ReactNode => {
    const group = 'children' in node;
    return <fieldset key={path} className="space-y-2"><legend>Condition {path}</legend>
      <label>Condition {path} type <select aria-label={`Condition ${path} type`} value={node.kind} onChange={(event) => {
        const kind = event.target.value;
        if (kind === 'all' || kind === 'any' || kind === 'sequence') {
          if (!group && (depth >= 4 || size + 2 > 31)) return;
          const children = group ? node.children : [leaf(), leaf()];
          set(kind === 'sequence' ? { kind, withinMs: Math.max(1, Math.min(windowMs || 1, 1000)), children } : { kind, children });
        } else if (kind === 'event_delay') set({ kind, firstSelectorId: first, secondSelectorId: selectors[1]?.id ?? '',
          minDelayMs: 1, maxDelayMs: Math.max(1, Math.min(windowMs, 300000)) });
        else if (kind === 'duration') set({ kind, selectorId: first, minimumMs: 1 });
        else if (kind === 'recurrences') set({ kind, selectorId: first, minimum: 1 });
        else if (kind === 'corroboration') set({ kind, selectorIds: selectors.slice(0, 2).map((selector) => selector.id), ordered: false, independent: true, withinMs: 1 });
        else set(leaf());
      }}><option value="occurrence">Occurrence</option><option value="duration">Still present for duration</option><option value="recurrences">Distinct recurrences</option>
        <option value="event_delay" disabled={selectors.length < 2}>Delay between events</option><option value="corroboration">Corroboration</option><option value="all" disabled={!group && (depth >= 4 || size + 2 > 31)}>All</option>
        <option value="any" disabled={!group && (depth >= 4 || size + 2 > 31)}>Any</option><option value="sequence" disabled={!group && (depth >= 4 || size + 2 > 31)}>Sequence</option></select></label>
      {group ? <>
        {node.kind === 'sequence' && <TimeField label={`Condition ${path} sequence window`} value={node.withinMs} min={1} max={windowMs} onChange={withinMs=>set({...node,withinMs})}/>}
        {node.children.map((child, index) => <div key={`${path}.${index + 1}`}>
          {render(child, depth + 1, `${path}.${index + 1}`, (next) => set({ ...node, children: node.children.map((item, at) => at === index ? next : item) }))}
          <button type="button" disabled={node.children.length <= 2} aria-label={`Remove condition ${path}.${index + 1}`}
            onClick={() => set({ ...node, children: node.children.filter((_item, at) => at !== index) })}>Remove</button></div>)}
        <button type="button" disabled={node.children.length >= 8 || size >= 31} aria-label={`Add condition to ${path}`}
          onClick={() => set({ ...node, children: [...node.children, leaf()] })}>Add condition</button>
      </> : node.kind === 'event_delay' ? <>
        <p>Delay is measured between the two original event openings. Both bounds include their endpoints. A positive minimum requires a later opening.
          A maximum of five minutes means within five minutes; a minimum of five minutes means at least five minutes. The default minimum is 0.001 seconds, requiring a later opening. A still-present duration is a separate condition.
          Missing opening times and timing intervals that cross a delay bound remain unknown.</p>
        <label>Condition {path} first event <select value={node.firstSelectorId} onChange={event => set({ ...node, firstSelectorId: event.target.value })}>
          {selectors.map((selector, at) => <option key={selector.id} value={selector.id}>{sources.find(source => matchesSource(source, selector))?.label ?? `Source ${at + 1}`}</option>)}</select></label>
        <label>Condition {path} second event <select value={node.secondSelectorId} onChange={event => set({ ...node, secondSelectorId: event.target.value })}>
          {selectors.map((selector, at) => <option key={selector.id} value={selector.id}>{sources.find(source => matchesSource(source, selector))?.label ?? `Source ${at + 1}`}</option>)}</select></label>
        <TimeField label={`Condition ${path} maximum delay`} value={node.maxDelayMs} min={Number.isFinite(node.minDelayMs) ? node.minDelayMs : 0} max={windowMs} onChange={maxDelayMs=>set({...node,maxDelayMs})}/>
        <TimeField label={`Condition ${path} minimum delay (optional)`} value={node.minDelayMs} min={0} max={Number.isFinite(node.maxDelayMs) ? node.maxDelayMs : windowMs} onChange={minDelayMs=>set({...node,minDelayMs})}/>
        <label><input type="checkbox" checked={node.secondMinimumDurationMs !== undefined} disabled={node.secondMinimumDurationMs === undefined && node.maxDelayMs >= windowMs} onChange={event => {
          if (event.target.checked) set({ ...node, secondMinimumDurationMs: 1 });
          else { const { secondMinimumDurationMs: _duration, ...withoutDuration } = node; set(withoutDuration); }
        }} />Require the second condition to last</label>
        {node.secondMinimumDurationMs !== undefined && <TimeField label={`Condition ${path} second condition lasts at least`} value={node.secondMinimumDurationMs} min={1} max={Math.max(1, windowMs - node.maxDelayMs)} onChange={secondMinimumDurationMs=>set({...node,secondMinimumDurationMs})}/>}
      </> : node.kind === 'corroboration' ? <>
        <label>Condition {path} sources <select multiple value={node.selectorIds} onChange={(event) => set({ ...node, selectorIds: Array.from(event.target.selectedOptions, option => option.value) })}>
          {selectors.map((selector, at) => <option key={selector.id} value={selector.id}>{sources.find((source) => matchesSource(source, selector))?.label ?? `Source ${at + 1}`}</option>)}</select></label>
        <TimeField label={`Condition ${path} within`} value={node.withinMs} min={1} onChange={withinMs=>set({...node,withinMs})}/>
        <label><input type="checkbox" checked={node.ordered} onChange={(event) => set({ ...node, ordered: event.target.checked })} />Condition {path} ordered</label>
        <label><input type="checkbox" checked={node.independent} onChange={(event) => set({ ...node, independent: event.target.checked })} />Condition {path} independent sources</label>
      </> : <>
        <label>Condition {path} source <select value={node.selectorId} onChange={(event) => set({ ...node, selectorId: event.target.value })}>
          {selectors.map((selector, at) => <option key={selector.id} value={selector.id}>{sources.find((source) => matchesSource(source, selector))?.label ?? `Source ${at + 1}`}</option>)}</select></label>
        {node.kind === 'duration' && <TimeField label={`Condition ${path} duration`} value={node.minimumMs} min={1} onChange={minimumMs=>set({...node,minimumMs})}/>}
        {node.kind === 'recurrences' && <label>Condition {path} recurrences<input type="number" min={1} max={64} value={node.minimum} onChange={(event) => set({ ...node, minimum: event.target.valueAsNumber })} /></label>}
      </>}
    </fieldset>;
  };
  return <div>{render(root, 1, '1', onChange)}</div>;
}
