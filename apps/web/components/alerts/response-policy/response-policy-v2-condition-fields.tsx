'use client';

import { useState } from 'react';
import { ResponsePolicyV2Schema, type ResponseConditionNodeV2, type ResponsePolicyV2 } from '@veyviz/contracts/dist/response-policy-v2';
import { parseResponseConditionTimingV2, type ResponseConditionTimingV2 } from '@veyviz/contracts/dist/response-policy-timing-v2';
import { Button } from '@/components/ui/button';
import type { StaffFollowUpChoices } from './staff-follow-up-client';

type Selector = ResponsePolicyV2['selectors'][number] & { sourceRevision?: string };
export type V2SourceChoice = {
  id: string; label: string; kind: Selector['kind']; domainClass: Selector['domainClass'];
  registryIds: readonly string[]; available: boolean; reason?: string; sourceRevision?: string;
};
export type V2OwnerChoices = {
  scopeKey: string;
  authorityKey: string;
  locations: readonly { id: string; label: string; location: ResponsePolicyV2['location'] }[];
  notificationTypes: readonly { id: string; label: string }[];
  stageRoutes: readonly { stageId: string; choices: readonly { id: string; label: string }[] }[];
  workflows: StaffFollowUpChoices['items'];
};
export type V2SelectionValidation = {
  scopeKey: string;
  authorityKey: string;
  policyJson: string;
  allowedNotificationTypeIds: readonly string[];
  allowedRoutesByStage: readonly { stageId: string; refs: readonly string[] }[];
  staffSelectionValid: boolean;
};
export type ResponsePolicyV2EditorProps = {
  policy: ResponsePolicyV2;
  supportedPolicySchemas?: readonly string[];
  sources: readonly V2SourceChoice[];
  cameras: readonly { id: string; label: string }[];
  scopeAvailable: boolean;
  configurationAvailable: boolean;
  scopeKey: string;
  authorityKey: string;
  ownerChoices?: V2OwnerChoices;
  selectionValidation?: V2SelectionValidation;
  canEdit: boolean;
  pendingAction?: 'draft' | 'published';
  onSave: (policy: ResponsePolicyV2) => void;
  onPublish?: (policy: ResponsePolicyV2) => void;
  onPreview?: (policy: ResponsePolicyV2) => void;
  onDraftChange?: (policy: ResponsePolicyV2) => void;
};

type Timing = ResponseConditionTimingV2;
type Operator = 'within' | 'after_at_least' | 'active_for';
type Unit = 'milliseconds' | 'seconds' | 'minutes' | 'hours' | 'days';
const scales: Record<Unit, number> = { milliseconds: 1, seconds: 1000, minutes: 60000, hours: 3600000, days: 86400000 };
function exactDecimal(value: number, unit: Unit): string | null {
  const scale = scales[unit], whole = Math.floor(value / scale);
  let rem = value % scale, fraction = '';
  for (let i = 0; rem && i < 12; i++) { rem *= 10; fraction += String(Math.floor(rem / scale)); rem %= scale; }
  return rem ? null : String(whole) + (fraction ? '.' + fraction : '');
}

function TimingField({ label, value, operators, disabled, onChange, invalid }: {
  label: string; value: Timing; operators: readonly Operator[]; disabled: boolean;
  onChange: (value: Timing) => void; invalid: (invalid: boolean) => void;
}) {
  const [unit, setUnit] = useState<Unit>('milliseconds');
  const [operator, setOperator] = useState<Operator>(value.kind === 'unrestricted' ? operators[0] : value.kind);
  const [text, setText] = useState(value.kind === 'unrestricted' ? '' : String(value.durationMs));
  const [error, setError] = useState(false);
  const apply = (raw: string, nextUnit: Unit, nextOperator: Operator) => {
    try {
      const parsed = parseResponseConditionTimingV2({ value: raw, unit: nextUnit, operator: nextOperator });
      setError(false); invalid(false); onChange(parsed);
    } catch { setError(true); invalid(true); }
  };
  return <fieldset disabled={disabled}><legend>{label}</legend>
    <label>{label} amount <input aria-label={`${label} amount`} inputMode="decimal" value={text} aria-invalid={error}
      onChange={event => { const raw = event.target.value; setText(raw); apply(raw, unit, operator); }} /></label>
    <label>{label} unit <select aria-label={`${label} unit`} value={unit} onChange={event => {
      const next = event.target.value as Unit;
      let parsed: Timing; try { parsed = parseResponseConditionTimingV2({ value: text, unit, operator }); } catch { return; }
      const converted = parsed.kind === 'unrestricted' ? text : exactDecimal(parsed.durationMs, next);
      if (converted === null) return;
      setUnit(next); setText(converted); apply(converted, next, operator);
    }}>{Object.keys(scales).map(item => <option key={item} value={item}>{item}</option>)}</select></label>
    {operators.length > 1 && <label>{label} meaning <select aria-label={`${label} meaning`} value={operator} onChange={event => {
      const next = event.target.value as Operator; setOperator(next); apply(text, unit, next);
    }}>{operators.map(item => <option key={item} value={item}>{item === 'within' ? 'Within' : item === 'after_at_least' ? 'After at least' : 'Active for'}</option>)}</select></label>}
    <p>Blank or zero means unrestricted.</p>{error && <p role="alert">Enter an exact non-negative duration.</p>}
  </fieldset>;
}

function referencedSelectors(node: ResponseConditionNodeV2): string[] {
  return 'children' in node ? node.children.flatMap(referencedSelectors) : node.kind === 'overlapping_states' ? node.selectorIds :
    node.kind === 'absence' ? [node.triggerSelectorId, node.missingSelectorId] : [node.selectorId];
}

function ConditionFields({ node, selectors, path, disabled, onChange, setInvalid, clearInvalid }: {
  node: ResponseConditionNodeV2; selectors: Selector[]; path: string; disabled: boolean;
  onChange: (node: ResponseConditionNodeV2) => void; setInvalid: (path: string, bad: boolean) => void; clearInvalid: (path: string) => void;
}) {
  const ids = selectors.map(item => item.id), first = ids[0] ?? '', second = ids[1] ?? first;
  const selector = (label: string, value: string, change: (id: string) => void) =>
    <label>{label}<select aria-label={label} value={value} disabled={disabled} onChange={event => change(event.target.value)}>
      <option value="">Choose a source</option>{selectors.map(item => <option key={item.id} value={item.id}>{item.sourceId}</option>)}</select></label>;
  const setKind = (kind: ResponseConditionNodeV2['kind']) => {
    clearInvalid(path);
    const one = { kind: 'occurrence' as const, selectorId: first }, two = { kind: 'occurrence' as const, selectorId: second };
    if (kind === 'occurrence') onChange(one);
    else if (kind === 'duration') onChange({ kind, selectorId: first, timing: { kind: 'unrestricted' } });
    else if (kind === 'recurrences') onChange({ kind, selectorId: first, minimum: 1, timing: { kind: 'unrestricted' } });
    else if (kind === 'absence') onChange({ kind, triggerSelectorId: first, missingSelectorId: second, timing: { kind: 'unrestricted' } });
    else if (kind === 'overlapping_states') onChange({ kind, selectorIds: [first, second], timing: { kind: 'unrestricted' } });
    else if (kind === 'any') onChange({ kind, children: [one, two] });
    else onChange({ kind, children: [one, two], timing: { kind: 'unrestricted' } });
  };
  return <fieldset><legend>Condition {path}</legend>
    <label>Condition {path} kind <select aria-label={`Condition ${path} kind`} value={node.kind} disabled={disabled} onChange={event => setKind(event.target.value as ResponseConditionNodeV2['kind'])}>
      <option value="occurrence">Occurrence</option><option value="duration">Active duration</option><option value="recurrences">Recurrences</option>
      <option value="all" disabled={path.split('.').length >= 4}>All, unordered</option><option value="any" disabled={path.split('.').length >= 4}>Any</option><option value="sequence" disabled={path.split('.').length >= 4}>Sequence, ordered</option>
      <option value="overlapping_states">Overlapping states</option><option value="absence">Absence after trigger</option>
    </select></label>
    {'selectorId' in node && selector(`Condition ${path} source`, node.selectorId, selectorId => onChange({ ...node, selectorId }))}
    {node.kind === 'absence' && <>{selector(`Condition ${path} trigger`, node.triggerSelectorId, triggerSelectorId => onChange({ ...node, triggerSelectorId }))}
      {selector(`Condition ${path} missing source`, node.missingSelectorId, missingSelectorId => onChange({ ...node, missingSelectorId }))}
      {node.timing.kind === 'unrestricted' && <p>Pending: an absence needs a deadline before it can complete.</p>}</>}
    {node.kind === 'overlapping_states' && <>{node.selectorIds.map((id, index) => <span key={index}>
      {selector(`Condition ${path} state ${index + 1}`, id, next => onChange({ ...node, selectorIds: node.selectorIds.map((old, at) => at === index ? next : old) }))}
      {node.selectorIds.length > 2 && <Button type="button" disabled={disabled} onClick={() => onChange({ ...node, selectorIds: node.selectorIds.filter((_, at) => at !== index) })}>Remove state {index + 1}</Button>}
    </span>)}
      <Button type="button" disabled={disabled || node.selectorIds.length >= 8 || !ids.some(id => !node.selectorIds.includes(id))}
        onClick={() => { const next = ids.find(id => !node.selectorIds.includes(id)); if (next) onChange({ ...node, selectorIds: [...node.selectorIds, next] }); }}>Add state</Button></>}
    {node.kind === 'recurrences' && <label>Condition {path} recurrence count <input aria-label={`Condition ${path} recurrence count`} type="number" min={1} max={64} disabled={disabled} value={node.minimum} onChange={event => onChange({ ...node, minimum: event.target.valueAsNumber })}/></label>}
    {node.kind === 'all' && <p>All conditions must qualify; their order does not matter. A window measures from the earliest to the latest condition completion.</p>}
    {node.kind === 'sequence' && <p>Each condition must complete before the next starts. Timing measures from the first completion to the last start.</p>}
    {node.kind === 'any' && <p>Any one qualifying condition is sufficient.</p>}
    {node.kind === 'overlapping_states' && <p>States must share a certified active time. A window measures their onset span, not their active duration.</p>}
    {node.kind === 'recurrences' && <p>Count distinct occurrences. A window measures from the earliest to the latest completion.</p>}
    {node.kind === 'duration' && <p>Active duration requires uninterrupted certified coverage.</p>}
    {'timing' in node && <TimingField key={`${path}:${node.kind}`} label={`Condition ${path} timing`} value={node.timing}
      operators={node.kind === 'sequence' ? ['within', 'after_at_least'] : node.kind === 'duration' ? ['active_for'] : ['within']}
      disabled={disabled} invalid={bad => setInvalid(path, bad)} onChange={timing => onChange({ ...node, timing } as ResponseConditionNodeV2)} />}
    {'children' in node && <>{node.children.map((child, index) => <div key={index}>
      <ConditionFields node={child} selectors={selectors} path={`${path}.${index + 1}`} disabled={disabled}
        setInvalid={setInvalid} clearInvalid={clearInvalid} onChange={next => onChange({ ...node, children: node.children.map((old, at) => at === index ? next : old) })}/>
      {node.children.length > 2 && index === node.children.length - 1 && <Button type="button" disabled={disabled} onClick={() => { clearInvalid(`${path}.${index + 1}`); onChange({ ...node, children: node.children.slice(0, -1) }); }}>Remove condition {path}.{index + 1}</Button>}
    </div>)}
      <Button type="button" disabled={disabled || node.children.length >= 8} onClick={() => onChange({ ...node, children: [...node.children, { kind: 'occurrence', selectorId: first }] })}>Add condition to {path}</Button></>}
  </fieldset>;
}

export function ResponsePolicyV2Editor(props: ResponsePolicyV2EditorProps) {
  return <V2Form key={`${props.scopeKey}:${props.policy.policyId}:${props.policy.revision}`} {...props} />;
}

function V2Form({ policy, supportedPolicySchemas, sources, cameras, scopeAvailable, configurationAvailable, scopeKey, authorityKey, ownerChoices, selectionValidation, canEdit, pendingAction, onSave, onPublish, onPreview, onDraftChange }: ResponsePolicyV2EditorProps) {
  const [draft, setDraft] = useState(policy);
  const [invalid, setInvalid] = useState<Record<string, boolean>>({});
  const [newSource, setNewSource] = useState('');
  const [notificationType, setNotificationType] = useState(policy.notifications?.responseTypeKey ?? '');
  const [workflowId, setWorkflowId] = useState(policy.followUp?.workflowId ?? '');
  const [ownerId, setOwnerId] = useState(policy.followUp?.ownerId ?? '');
  const [backupId, setBackupId] = useState(policy.followUp?.backupId ?? '');
  const [includeAcceptance, setIncludeAcceptance] = useState(policy.followUp?.acceptanceDueMs !== undefined);
  const [includeAttendance, setIncludeAttendance] = useState(policy.followUp?.attendanceDueMs !== undefined);
  const [includeReminder, setIncludeReminder] = useState(policy.followUp?.reminderMs !== undefined);
  const supported = supportedPolicySchemas?.includes('responsePolicyV2') === true;
  const cameraScope = draft.selectors.every(selector => selector.registryIds.every(id => cameras.some(camera => camera.id === id)));
  const editable = supported && scopeAvailable && cameraScope && canEdit && !pendingAction;
  const change = (next: ResponsePolicyV2) => { if (!editable) return; setDraft(next); onDraftChange?.(next); };
  const choice = (selector: Selector) => sources.filter(item => item.id === selector.sourceId && item.kind === selector.kind && item.domainClass === selector.domainClass);
  const sourceAvailable = draft.selectors.every(selector => {
    const match = choice(selector);
    const selectedIds = new Set(selector.registryIds);
    const ownerIds = match.length === 1 ? new Set(match[0].registryIds) : new Set<string>();
    return match.length === 1 && match[0].available && selectedIds.size === selector.registryIds.length &&
      ownerIds.size === match[0].registryIds.length && selectedIds.size === ownerIds.size &&
      [...selectedIds].every(id => ownerIds.has(id) && cameras.some(camera => camera.id === id)) &&
      [...ownerIds].every(id => selectedIds.has(id))
      && (selector.kind !== 'alert_type' || /^[a-f0-9]{64}$/.test((selector as Selector).sourceRevision ?? '') && match[0].sourceRevision === (selector as Selector).sourceRevision);
  });
  const validPolicy = ResponsePolicyV2Schema.safeParse(draft).success;
  const ready = editable && !Object.values(invalid).some(Boolean) && validPolicy;
  const choices = ownerChoices?.scopeKey === scopeKey && !!authorityKey && ownerChoices.authorityKey === authorityKey ? ownerChoices : undefined;
  const selectedLocation = choices?.locations.filter(item => item.location.kind === draft.location.kind &&
    item.location.id === draft.location.id && item.location.siteId === draft.location.siteId && item.location.revision === draft.location.revision);
  const locationCurrent = !!choices?.authorityKey && selectedLocation?.length === 1;
  const validation = selectionValidation?.scopeKey === scopeKey && !!choices?.authorityKey && selectionValidation.authorityKey === choices.authorityKey &&
    selectionValidation.policyJson === JSON.stringify(draft) ? selectionValidation : undefined;
  const selectedRoutes = draft.stages.filter(stage => stage.routeRefs.length);
  const selectedStaff = draft.followUp && choices?.workflows.filter(item => item.workflowId === draft.followUp?.workflowId && item.revision === draft.followUp?.taskPolicyRevision);
  const staffChoicesCurrent = !draft.followUp || selectedStaff?.length === 1 &&
    [draft.followUp.ownerId, ...(draft.followUp.backupId ? [draft.followUp.backupId] : [])].every(id => selectedStaff[0].principals.filter(person => person.id === id).length === 1) &&
    draft.selectors.every(selector => selector.registryIds.every(id => selectedStaff[0].cameraIds.includes(id)));
  const selectionReady = (!draft.notifications && !draft.followUp && !selectedRoutes.length) || !!validation &&
    (!draft.notifications || validation.allowedNotificationTypeIds.includes(draft.notifications.responseTypeKey) &&
      choices?.notificationTypes.filter(item => item.id === draft.notifications?.responseTypeKey).length === 1) &&
    (!draft.followUp || validation.staffSelectionValid && staffChoicesCurrent) &&
    selectedRoutes.every(stage => {
      const owner = validation.allowedRoutesByStage.filter(item => item.stageId === stage.id);
      const routeChoices = choices?.stageRoutes.filter(item => item.stageId === stage.id);
      return owner.length === 1 && routeChoices?.length === 1 &&
        stage.routeRefs.every(ref => owner[0].refs.includes(ref) && routeChoices[0].choices.filter(item => item.id === ref).length === 1);
    });
  const publishReady = ready && configurationAvailable && sourceAvailable && selectionReady && locationCurrent;
  const selectedWorkflow = choices?.workflows.filter(item => item.workflowId === workflowId);
  const workflow = selectedWorkflow?.length === 1 ? selectedWorkflow[0] : undefined;
  const principals = workflow?.principals.filter(person => workflow.principals.filter(item => item.id === person.id).length === 1) ?? [];
  if (!scopeAvailable || !cameraScope) return <p role="status">Policy details are unavailable for the current scope.</p>;
  return <section aria-label="Version 2 response policy">
    {!supported && <p role="status">Version 2 policy editing is unavailable until the server advertises support.</p>}
    {!configurationAvailable && <p role="status">Current response configuration is unavailable.</p>}
    <label>SOP name <input aria-label="SOP name" maxLength={120} disabled={!editable} value={draft.name ?? ''}
      onChange={event => change({ ...draft, name: event.target.value || undefined })}/></label>
    <label>Staff instruction <textarea aria-label="Staff instruction" maxLength={2000} disabled={!editable} value={draft.staffInstruction ?? ''}
      onChange={event => change({ ...draft, staffInstruction: event.target.value || undefined })}/></label>
    <label>Location <select aria-label="Location" disabled={!editable || !choices} value={selectedLocation?.length === 1 ? selectedLocation[0].id : ''}
      onChange={event => { const found = choices?.locations.filter(item => item.id === event.target.value); if (found?.length === 1) change({ ...draft, location: found[0].location }); }}>
      <option value="">Location unavailable</option>{choices?.locations.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select></label>
    {sources.some(item => item.kind === 'alert_type' && !item.available) && <ul aria-label="Unavailable alert types">
      {sources.filter(item => item.kind === 'alert_type' && !item.available).map(item => <li key={item.id}>{item.label}: {item.reason || 'Source is unavailable.'}</li>)}
    </ul>}
    <label>Add alert type <select aria-label="Add alert type" value={newSource} disabled={!editable} onChange={event => setNewSource(event.target.value)}>
      <option value="">Choose an alert type</option>
      {sources.filter(item => item.kind === 'alert_type').map(item => <option key={JSON.stringify([item.id, item.domainClass])}
        value={JSON.stringify([item.id, item.domainClass])}>{item.label}</option>)}
    </select></label>
    <Button type="button" disabled={!editable || !newSource || draft.selectors.length >= 8} onClick={() => {
      const options = sources.filter(item => item.kind === 'alert_type' && JSON.stringify([item.id, item.domainClass]) === newSource);
      if (options.length !== 1) return;
      const selected = options[0];
      if (!/^[a-f0-9]{64}$/.test(selected.sourceRevision ?? '') || !selected.registryIds.length ||
          new Set(selected.registryIds).size !== selected.registryIds.length ||
          !selected.registryIds.every(id => cameras.some(camera => camera.id === id)) ||
          draft.selectors.some(item => item.kind === 'alert_type' && item.sourceId === selected.id && item.domainClass === selected.domainClass)) return;
      let index = 1;
      while (draft.selectors.some(item => item.id === `selector-${index}`)) index++;
      change({ ...draft, selectors: [...draft.selectors, { id: `selector-${index}`, kind: 'alert_type',
        sourceId: selected.id, sourceRevision: selected.sourceRevision!, domainClass: selected.domainClass, registryIds: [...selected.registryIds] }] });
      setNewSource('');
    }}>Add type</Button>
    {draft.selectors.map((selector, index) => {
      const matches = choice(selector);
      const revisionChanged = selector.kind === 'alert_type' && matches.length === 1 && /^[a-f0-9]{64}$/.test(matches[0].sourceRevision ?? '') && (selector as Selector).sourceRevision !== matches[0].sourceRevision;
      const unavailable = matches.length !== 1 ? 'Source is missing or ambiguous.' : !matches[0].available ? matches[0].reason || 'Source is unavailable.' : revisionChanged ? 'This alert type changed. Review and select its current revision.' : undefined;
      return <fieldset key={selector.id} disabled={!editable}><legend>Source {index + 1}</legend>
        <label>Source {index + 1} type <select aria-label={`Source ${index + 1} type`} value={selector.sourceId} onChange={event => {
          const options = sources.filter(item => item.id === event.target.value && item.kind === 'alert_type');
          if (options.length !== 1 || !/^[a-f0-9]{64}$/.test(options[0].sourceRevision ?? '') || !options[0].registryIds.length ||
              new Set(options[0].registryIds).size !== options[0].registryIds.length ||
              !options[0].registryIds.every(id => cameras.some(camera => camera.id === id))) return;
          const { ruleRevisions: _revisions, predicateIndex: _predicate, ...base } = selector;
          change({ ...draft, selectors: draft.selectors.map((old, at) => at === index ? { ...base, kind: 'alert_type', sourceId: options[0].id, sourceRevision: options[0].sourceRevision!, domainClass: options[0].domainClass, registryIds: [...options[0].registryIds] } : old) });
        }}>
          {selector.kind !== 'alert_type' && <option value={selector.sourceId}>{matches[0]?.label || selector.sourceId}</option>}
          {sources.filter(item => item.kind === 'alert_type').map(item => <option key={item.id} value={item.id} disabled={!item.registryIds.length || !item.registryIds.every(id => cameras.some(camera => camera.id === id))}>{item.label}</option>)}
        </select></label>
        {unavailable && <p role="status">{unavailable}</p>}
        {revisionChanged && <Button type="button" disabled={!editable} onClick={() => change({
          ...draft, selectors: draft.selectors.map((old, at) => at === index ? { ...old, sourceRevision: matches[0].sourceRevision! } : old),
        })}>Use current type revision</Button>}
        <Button type="button" disabled={!editable || draft.stages.some(stage => referencedSelectors(stage.condition.root).includes(selector.id))}
          onClick={() => change({ ...draft, selectors: draft.selectors.filter(item => item.id !== selector.id) })}>Remove source {index + 1}</Button>
      </fieldset>;
    })}
    {draft.stages.map((stage, index) => <section key={stage.id} aria-label={`Stage ${index + 1}`}>
      <label>Stage {index + 1} severity <select aria-label={`Stage ${index + 1} severity`} disabled={!editable} value={stage.severity}
        onChange={event => change({ ...draft, stages: draft.stages.map((old, at) => at === index ? { ...old, severity: event.target.value as typeof stage.severity } : old) })}>
        {['low', 'medium', 'high', 'critical'].map(level => <option key={level} value={level}>{level}</option>)}
      </select></label>
      <label>Stage {index + 1} prerequisites <select multiple aria-label={`Stage ${index + 1} prerequisites`} disabled={!editable}
        value={stage.requires} onChange={event => {
          const requires = Array.from(event.target.selectedOptions, option => option.value);
          if (!requires.every(id => draft.stages.slice(0, index).some(item => item.id === id))) return;
          change({ ...draft, stages: draft.stages.map((old, at) => at === index ? { ...old, requires } : old) });
        }}>
        {draft.stages.slice(0, index).map((item, at) => <option key={item.id} value={item.id}>Stage {at + 1}</option>)}
      </select></label>
      <label>Stage {index + 1} notification routes <select multiple aria-label={`Stage ${index + 1} notification routes`}
        disabled={!editable || choices?.stageRoutes.filter(item => item.stageId === stage.id).length !== 1}
        value={stage.routeRefs.filter(ref => choices?.stageRoutes.some(item => item.stageId === stage.id && item.choices.some(route => route.id === ref)))}
        onChange={event => {
          const owner = choices?.stageRoutes.filter(item => item.stageId === stage.id);
          if (owner?.length !== 1) return;
          const refs = Array.from(event.target.selectedOptions, option => option.value);
          if (!refs.every(ref => owner[0].choices.filter(route => route.id === ref).length === 1)) return;
          change({ ...draft, stages: draft.stages.map((old, at) => at === index ? { ...old, routeRefs: refs } : old) });
        }}>
        {choices?.stageRoutes.filter(item => item.stageId === stage.id).flatMap(item => item.choices.filter(route => item.choices.filter(other => other.id === route.id).length === 1)).map(route => <option key={route.id} value={route.id}>{route.label}</option>)}
      </select></label>
      {stage.routeRefs.some(ref => !choices?.stageRoutes.some(item => item.stageId === stage.id && item.choices.some(route => route.id === ref))) &&
        <p role="status">A selected notification route is unavailable.</p>}
      <ConditionFields node={stage.condition.root} selectors={draft.selectors} path={String(index + 1)} disabled={!editable}
        setInvalid={(path, bad) => setInvalid(previous => ({ ...previous, [path]: bad }))}
        clearInvalid={path => setInvalid(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => key !== path && !key.startsWith(path + '.'))))}
        onChange={root => change({ ...draft, stages: draft.stages.map((old, at) => at === index ? { ...old, condition: { kind: 'expression', version: 2, root } } : old) })}/>
      <Button type="button" disabled={!editable || draft.stages.length <= 1 || index !== draft.stages.length - 1 || draft.stages.some(item => item.requires.includes(stage.id))}
        onClick={() => { const path = String(index + 1); setInvalid(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => key !== path && !key.startsWith(path + '.')))); change({ ...draft, stages: draft.stages.slice(0, -1) }); }}>Remove stage {index + 1}</Button>
    </section>)}
    <Button type="button" disabled={!editable || draft.stages.length >= 4 || !draft.selectors.length} onClick={() => {
      if (!draft.selectors.length) return;
      let index = 1; while (draft.stages.some(item => item.id === `stage-${index}`)) index++;
      change({ ...draft, stages: [...draft.stages, { id: `stage-${index}`, severity: 'low', requires: [],
        condition: { kind: 'expression', version: 2, root: { kind: 'occurrence', selectorId: draft.selectors[0].id } }, routeRefs: [] }] });
    }}>Add stage</Button>
    <fieldset disabled={!editable}><legend>Notifications</legend>
      <label>Notification mode <select aria-label="Notification mode" value={draft.notifications?.mode ?? 'unchanged'} onChange={event => {
        const mode = event.target.value;
        if (mode === 'unchanged') { change({ ...draft, notifications: undefined }); return; }
        const matches = choices?.notificationTypes.filter(item => item.id === notificationType);
        if (matches?.length !== 1 || !['alert_type_defaults', 'override', 'disabled'].includes(mode)) return;
        change({ ...draft, notifications: { mode: mode as NonNullable<ResponsePolicyV2['notifications']>['mode'],
          responseTypeKey: notificationType, occasions: draft.notifications?.occasions ?? [] } });
      }}>
        <option value="unchanged">Keep existing behavior</option><option value="alert_type_defaults">Alert type defaults</option>
        <option value="override">Explicit policy override</option><option value="disabled">No notifications</option>
      </select></label>
      <label>Response alert type <select aria-label="Response alert type" disabled={!choices?.notificationTypes.length}
        value={choices?.notificationTypes.some(item => item.id === notificationType) ? notificationType : ''} onChange={event => {
          const found = choices?.notificationTypes.filter(item => item.id === event.target.value); if (found?.length !== 1) return;
          setNotificationType(found[0].id);
          if (draft.notifications) change({ ...draft, notifications: { ...draft.notifications, responseTypeKey: found[0].id } });
        }}>
        <option value="">Choose an authorized alert type</option>{choices?.notificationTypes.filter(item => choices.notificationTypes.filter(other => other.id === item.id).length === 1).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>
      {!choices?.notificationTypes.length && <p>Authorized alert-type choices and notification defaults are unavailable. Existing settings are preserved.</p>}
      {(['initial', 'escalation', 'reminder', 'resolution'] as const).map(occasion => <label key={occasion}>
        <input type="checkbox" disabled={!draft.notifications} checked={draft.notifications?.occasions.includes(occasion) ?? false} onChange={event => {
          if (!draft.notifications) return;
          const occasions = event.target.checked ? [...draft.notifications.occasions, occasion] : draft.notifications.occasions.filter(item => item !== occasion);
          change({ ...draft, notifications: { ...draft.notifications, occasions } });
        }}/>{occasion[0].toUpperCase() + occasion.slice(1)}
      </label>)}
      <p>Preview sends 0 notifications.</p>
    </fieldset>
    <fieldset disabled={!editable}><legend>Staff follow-up</legend>
      <label>Existing task workflow <select aria-label="Existing task workflow" disabled={!choices?.workflows.length} value={workflow?.workflowId ?? ''}
        onChange={event => {
          const found = choices?.workflows.filter(item => item.workflowId === event.target.value);
          const selected = found?.length === 1 ? found[0] : undefined;
          setWorkflowId(event.target.value); setOwnerId(''); setBackupId('');
          setIncludeAcceptance(selected?.acceptanceDueMs !== undefined); setIncludeAttendance(!!selected); setIncludeReminder(selected?.reminderMs !== undefined);
        }}>
        <option value="">Choose workflow</option>{choices?.workflows.map(item => <option key={`${item.workflowId}:${item.revision}`} value={item.workflowId}>{item.name}</option>)}
      </select></label>
      {!choices?.workflows.length && <p>Authorized staff workflows are unavailable. Existing settings are preserved.</p>}
      {draft.followUp && !workflow && <p role="status">The saved staff workflow is unavailable.</p>}
      {workflow && <>
        <label>Responsible staff <select aria-label="Responsible staff" value={principals.some(person => person.id === ownerId) ? ownerId : ''} onChange={event => setOwnerId(event.target.value)}>
          <option value="">Choose staff</option>{principals.map(person => <option key={person.id} value={person.id}>{person.label}</option>)}
        </select></label>
        <label>Backup staff <select aria-label="Backup staff" value={principals.some(person => person.id === backupId) ? backupId : ''} onChange={event => setBackupId(event.target.value)}>
          <option value="">No backup</option>{principals.map(person => <option key={person.id} value={person.id}>{person.label}</option>)}
        </select></label>
        {workflow.acceptanceDueMs === undefined ? <p>Acceptance deadline: not configured</p> :
          <label><input type="checkbox" checked={includeAcceptance} onChange={event => setIncludeAcceptance(event.target.checked)}/>Acceptance deadline: {workflow.acceptanceDueMs} ms</label>}
        <label><input type="checkbox" checked={includeAttendance} onChange={event => setIncludeAttendance(event.target.checked)}/>Attendance deadline: {workflow.attendanceDueMs} ms</label>
        {workflow.reminderMs === undefined ? <p>Reminder interval: not configured</p> :
          <label><input type="checkbox" checked={includeReminder} onChange={event => setIncludeReminder(event.target.checked)}/>Reminder interval: {workflow.reminderMs} ms</label>}
        <Button type="button" disabled={!ownerId} onClick={() => {
          const owners = workflow.principals.filter(person => person.id === ownerId);
          const backups = backupId ? workflow.principals.filter(person => person.id === backupId) : [];
          if (owners.length !== 1 || backupId && (backups.length !== 1 || backupId === ownerId || !includeAcceptance || workflow.acceptanceDueMs === undefined) ||
              !draft.selectors.every(selector => selector.registryIds.every(id => workflow.cameraIds.includes(id)))) return;
          change({ ...draft, followUp: { workflow: 'operations_ledger', workflowId: workflow.workflowId,
            taskPolicyRevision: workflow.revision, ownerId, ...(backupId ? { backupId } : {}),
            ...(!includeAcceptance || workflow.acceptanceDueMs === undefined ? {} : { acceptanceDueMs: workflow.acceptanceDueMs }),
            ...(includeAttendance ? { attendanceDueMs: workflow.attendanceDueMs } : {}),
            ...(!includeReminder || workflow.reminderMs === undefined ? {} : { reminderMs: workflow.reminderMs }),
            verificationRequired: true } });
        }}>Use staff workflow</Button>
      </>}
      {draft.followUp && <Button type="button" onClick={() => change({ ...draft, followUp: undefined })}>Remove staff follow-up</Button>}
      {draft.followUp && !validation?.staffSelectionValid && <p role="status">The selected staff workflow and people need current authorization before publishing.</p>}
    </fieldset>
    {!sourceAvailable && <p role="status">Select available sources and authorized cameras before publishing.</p>}
    {!locationCurrent && <p role="status">The selected location needs current authorization before publishing.</p>}
    {!selectionReady && <p role="status">Selected response configuration needs current authorization before publishing.</p>}
    {!validPolicy && <p role="status">Review the policy and condition fields before saving.</p>}
    <Button type="button" disabled={!ready} onClick={() => { if (ready) onSave(draft); }}>Save policy</Button>
    {onPublish && <Button type="button" disabled={!publishReady} onClick={() => { if (publishReady) onPublish(draft); }}>Publish</Button>}
    <Button type="button" disabled={!ready || !onPreview} onClick={() => { if (ready) onPreview?.(draft); }}>Preview</Button>
  </section>;
}
