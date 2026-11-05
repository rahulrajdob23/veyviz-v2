'use client';

import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { ResponsePolicyV1Schema, type ResponsePolicyV1 } from '@veyviz/contracts/dist/response-policy-v1';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { hasAccess } from '@/lib/access-control';
import { ResponsePolicyEditor } from './response-policy-editor';
import { listPolicies, PolicyRequestError, previewPolicyWithoutEvents, previewHypotheticalOccurrence, previewHypotheticalOccurrences, readPolicy, savePolicy, type PolicyPreview } from './response-policy-client';

type Choices = Pick<ComponentProps<typeof ResponsePolicyEditor>, 'locations' | 'sources' | 'cameras' | 'routes' | 'notificationTypes'>;
type CreateChoice = { label: string; location: ResponsePolicyV1['location']; selector: Omit<ResponsePolicyV1['selectors'][number], 'id'> };
type Props = { enabled?: boolean; choices?: Choices; policyLabels?: Array<{ id: string; label: string }>;
  tenantId?: string; createChoices?: CreateChoice[];routeConfiguration?:boolean;
  onPolicyLocations?:(locations:ResponsePolicyV1['location'][])=>void;selectedLocation?:ResponsePolicyV1['location'];
  describePolicy?: (policy: ResponsePolicyV1) => { label: string; choices: Choices } | null };
type Attempt = { serialized: string; expectedRevision: number; commandId: string; policy: ResponsePolicyV1; action: 'draft' | 'published'; uncertain: boolean };

function previewReason(code: string): string {
  switch (code) {
    case 'certified_coverage_unavailable': return 'Continuous coverage could not be confirmed.';
    case 'source_unknown': return 'The required source evidence is unavailable.';
    case 'sequence_order_unproven': return 'The order of the occurrences could not be confirmed.';
    case 'sequence_window_unproven': return 'The sequence timing could not be confirmed.';
    case 'policy_not_effective': return 'The policy is not effective at the preview time.';
    case 'prerequisite_unmet': return 'An earlier required stage has not been met.';
    default: return 'The evaluator returned a result for this stage.';
  }
}

export function ResponsePolicyWorkspace(props: Props) {
  const scope = useAuthenticatedScope();
  const { access, loading, error } = useEffectiveAccess();
  const permittedRole = Boolean(access?.roles?.some((role) => role === 'admin' || role === 'viewer'));
  const canRead = props.enabled !== false && permittedRole && hasAccess(access, { any: ['alerts.response_policies.read'] });
  const canEdit = permittedRole && hasAccess(access, { any: ['alerts.response_policies.configure'] });
  if (!scope) return <p role="alert">Response policies are unavailable for your current access.</p>;
  const authority = JSON.stringify([access, loading, Boolean(error), props.enabled !== false]);
  return <PolicyWorkspace key={scope} {...props} scope={scope} authority={authority} canRead={!loading && !error && canRead} canEdit={!loading && !error && canEdit} />;
}

function PolicyWorkspace({ scope, authority, canRead, canEdit, choices, policyLabels, describePolicy, tenantId, createChoices = [],routeConfiguration,onPolicyLocations,selectedLocation }: Props & { scope: string; authority: string;canRead: boolean; canEdit: boolean }) {
  const [policies, setPolicies] = useState<ResponsePolicyV1[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadedAuthority, setLoadedAuthority] = useState('');
  const [selected, setSelected] = useState<ResponsePolicyV1 | null>(null);
  const [creating, setCreating] = useState(false);
  const [createChoice, setCreateChoice] = useState('');
  const [createCondition, setCreateCondition] = useState('');
  const [createSeverity, setCreateSeverity] = useState('');
  const [message, setMessage] = useState('');
  const [conflictCurrent, setConflictCurrent] = useState<{ authority: string; policy: ResponsePolicyV1; runtimeAvailable: boolean } | null>(null);
  const [capability, setCapability] = useState<{ authority: string; policy: string; available: boolean } | null>(null);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ draft: string; result: PolicyPreview; mode: 'empty' | 'hypothetical' } | null>(null);
  const previewAbort = useRef<AbortController | null>(null);
  const [refresh, setRefresh] = useState(0);
  const lifetime = useRef(0);
  const currentAuthority = useRef({ value: authority, epoch: 0 });
  if (currentAuthority.current.value !== authority) { currentAuthority.current = { value: authority, epoch: currentAuthority.current.epoch + 1 }; lifetime.current++; }
  const authorityVersion = JSON.stringify([authority, currentAuthority.current.epoch]);
  const attempt = useRef<Attempt | null>(null);
  const draftRef = useRef<ResponsePolicyV1 | null>(null);
  const inflight = useRef(false);
  const locationListener=useRef(onPolicyLocations);locationListener.current=onPolicyLocations;
  useEffect(() => {
    const controller = new AbortController(); const generation = ++lifetime.current;
    previewAbort.current?.abort(); previewAbort.current = null; setPreview(null); setConflictCurrent(null);
    inflight.current = false; setBusy(false);
    if (!canRead) { setPolicies(null);locationListener.current?.([]); return () => { controller.abort(); lifetime.current++; }; }
    setMessage('');
    void listPolicies(scope, controller.signal).then((result) => {
      if (generation === lifetime.current) { setPolicies(result.data.policies); setHasMore(Boolean(result.data.nextCursor)); setLoadedAuthority(authorityVersion);locationListener.current?.(result.data.policies.map(item=>item.location)); }
    }).catch((error) => {
      if (controller.signal.aborted || generation !== lifetime.current) return;
      if (error instanceof PolicyRequestError && [401, 403].includes(error.status)) { setDenied(true); setPolicies(null); }
      else setMessage('Could not load response policies. Try again.');
    });
    return () => { controller.abort(); previewAbort.current?.abort(); previewAbort.current = null; lifetime.current++; };
  }, [scope, authorityVersion, canRead, refresh]);
  const open = async (id: string) => {
    if (inflight.current || attempt.current) return;
    inflight.current = true; setBusy(true); setMessage(''); const generation = lifetime.current;
    try {
      const result = await readPolicy(scope, id);
      if (generation !== lifetime.current) return;
      if (result.data.policyId !== id || !policies?.some(item => item.policyId === id && item.tenantId === result.data.tenantId) || (tenantId && result.data.tenantId !== tenantId)) throw new Error('Policy identity mismatch');
      setCapability({ authority: authorityVersion, policy: JSON.stringify(result.data), available: result.runtimeAvailable });
      setSelected(result.data); setCreating(false); attempt.current = null; draftRef.current = null; setPreview(null);
    } catch (error) {
      if (generation !== lifetime.current) return;
      if (error instanceof PolicyRequestError && [401, 403].includes(error.status)) { setDenied(true); setPolicies(null); }
      else setMessage('Could not open this policy. Try again.');
    } finally { if (generation === lifetime.current) { inflight.current = false; setBusy(false); } }
  };
  const save = async (draft: ResponsePolicyV1, action: 'draft' | 'published') => {
    if (!canEdit || !selected || inflight.current || conflictCurrent || (creating && action === 'published') || draft.policyId !== selected.policyId || draft.revision !== selected.revision) return;
    if (attempt.current && attempt.current.action !== action) return;
    const expectedRevision = creating ? 0 : selected.revision;
    const policy = { ...draft, revision: expectedRevision + 1, state: action };
    if (!ResponsePolicyV1Schema.safeParse(policy).success) { setMessage('This revision cannot be saved. Your draft is retained.'); return; }
    setPreview(null);
    const serialized = JSON.stringify(policy);
    if (attempt.current && (attempt.current.serialized !== serialized || attempt.current.expectedRevision !== expectedRevision)) return;
    if (!attempt.current) attempt.current = { serialized, expectedRevision, commandId: crypto.randomUUID(), policy, action, uncertain: false };
    const current = attempt.current; const generation = lifetime.current;
    inflight.current = true; setBusy(true); setMessage('');
    const complete = (loaded: ResponsePolicyV1, available: boolean) => {
      setCapability({ authority: authorityVersion, policy: JSON.stringify(loaded), available });
      setSelected(loaded); setCreating(false); setPolicies((previous) => previous ? (creating ? [...previous, loaded] : previous.map((item) => item.policyId === loaded.policyId ? loaded : item)) : null);
      attempt.current = null; draftRef.current = null; setConflictCurrent(null);
      setMessage(`Configuration ${action === 'published' ? 'published' : 'saved'}. ${available ? 'Execution capability is available for this configuration.' : 'Policy execution is unavailable.'}`);
    };
    let saveConfirmed = false;
    try {
      const receipt = await savePolicy(scope, current.policy, current.expectedRevision, current.commandId);
      if (generation !== lifetime.current) return;
      if (receipt.data.revision !== current.policy.revision) throw new Error('Policy revision mismatch');
      saveConfirmed = true;
      const loaded = await readPolicy(scope, current.policy.policyId);
      if (generation !== lifetime.current) return;
      if (JSON.stringify(loaded.data) !== JSON.stringify(current.policy)) throw new Error('Policy readback mismatch');
      complete(loaded.data, loaded.runtimeAvailable);
    } catch (error) {
      if (generation !== lifetime.current) return;
      if (error instanceof PolicyRequestError && [401, 403].includes(error.status)) { setDenied(true); setPolicies(null); }
      else if (!saveConfirmed && !current.uncertain && error instanceof PolicyRequestError && error.status === 400) {
        attempt.current = null; setMessage('The configuration was not accepted. Review your draft and try again.');
      } else if (!saveConfirmed && error instanceof PolicyRequestError && (error.status === 409 || (error.status === 400 && current.uncertain))) {
        current.uncertain = true;
        try {
          const latest = await readPolicy(scope, current.policy.policyId);
          if (generation !== lifetime.current) return;
          if (latest.data.policyId !== current.policy.policyId || latest.data.tenantId !== current.policy.tenantId || (tenantId && latest.data.tenantId !== tenantId) || (describePolicy && !describePolicy(latest.data))) throw new Error('Current policy unavailable');
          if (JSON.stringify(latest.data) === current.serialized) complete(latest.data, latest.runtimeAvailable);
          else { setConflictCurrent({ authority: authorityVersion, policy: latest.data, runtimeAvailable: latest.runtimeAvailable }); setMessage('The saved configuration differs. Your draft is retained for review.'); }
        } catch (readError) {
          if (generation !== lifetime.current) return;
          if (readError instanceof PolicyRequestError && [401, 403].includes(readError.status)) { setDenied(true); setPolicies(null); }
          else setMessage('Could not confirm the saved configuration. Your draft is retained; retry safely.');
        }
      } else { current.uncertain = true; setMessage('Could not confirm the save. Your draft is retained; retry safely.'); }
    } finally { if (generation === lifetime.current) { inflight.current = false; setBusy(false); } }
  };
  const runPreview = async (draft: ResponsePolicyV1, example?: { entries: Array<{ selectorId: string; offsetMs: number }>; recurrence?: boolean; severity: 'low' | 'medium' | 'high' | 'critical' }) => {
    if (!canRead || !selected || inflight.current || attempt.current || draft.policyId !== selected.policyId || draft.revision !== selected.revision || !ResponsePolicyV1Schema.safeParse(draft).success) return;
    const generation = lifetime.current, serialized = JSON.stringify(draft), controller = new AbortController();
    previewAbort.current?.abort(); previewAbort.current = controller; inflight.current = true; setBusy(true); setPreview(null); setMessage('');
    try {
      const now = Date.now();
      let result: Awaited<ReturnType<typeof previewPolicyWithoutEvents>>;
      if (example) {
        if (example.entries.length < (example.recurrence ? 2 : 1) || example.entries.length > 4 || example.entries.length > draft.maxSources || (example.recurrence ? new Set(example.entries.map(entry => entry.selectorId)).size !== 1 || example.entries.some((entry, index) => index > 0 && example.entries[index - 1].offsetMs <= entry.offsetMs) : new Set(example.entries.map(entry => entry.selectorId)).size !== example.entries.length)) throw new Error('Hypothetical source unavailable');
        const allowed = describePolicy ? describePolicy(draft)?.choices : choices;
        const facts = example.entries.map(({ selectorId, offsetMs }) => {
          const selector = draft.selectors.find(item => item.id === selectorId);
          const source = allowed?.sources.find(item => item.binding?.creatable && selector && item.id === selector.sourceId && item.kind === 'rule' && item.domainClass === selector.domainClass && selector.registryIds.length === 1 && item.binding.registryId === selector.registryIds[0] && selector.ruleRevisions?.length === 1 && item.binding.ruleRevisionId === selector.ruleRevisions[0] && item.binding.predicateIndex === selector.predicateIndex);
          if (!selector || !source?.binding || !allowed?.cameras.some(camera => camera.id === source.binding!.registryId) || !Number.isSafeInteger(offsetMs) || offsetMs < 0 || offsetMs > draft.windowMs || offsetMs > now) throw new Error('Hypothetical source unavailable');
          const id = `hypothetical-${crypto.randomUUID()}`; const occurredAt = now - offsetMs;
          return { id, sourceId: selector.sourceId, kind: 'rule' as const, tenantId: draft.tenantId, registryId: source.binding.registryId, incidentId: id, episodeId: id, ruleRevisionId: source.binding.ruleRevisionId, domainClass: selector.domainClass, location: draft.location, qualifiedAtOpen: true, occurredAt, firstSeenAt: occurredAt, status: 'active' as const, originalSeverity: example.severity, roots: [id], openingSourceId: id, sourceRevision: source.binding.ruleRevisionId, clockErrorMs: 0, clockVerified: true, simulation: true, predicateIndex: source.binding.predicateIndex, predicateTrue: true };
        });
        if (new Set(facts.map(fact => fact.id)).size !== facts.length) throw new Error('Hypothetical identity unavailable');
        result = facts.length === 1 ? await previewHypotheticalOccurrence(scope, draft, facts[0], now, controller.signal) : await previewHypotheticalOccurrences(scope, draft, facts, now, controller.signal);
      } else result = await previewPolicyWithoutEvents(scope, draft, now, controller.signal);
      if (!controller.signal.aborted && generation === lifetime.current && JSON.stringify(draftRef.current ?? selected) === serialized)
        setPreview({ draft: serialized, result: result.data, mode: example ? 'hypothetical' : 'empty' });
    } catch (error) {
      if (controller.signal.aborted || generation !== lifetime.current) return;
      if (error instanceof PolicyRequestError && [401, 403].includes(error.status)) { setDenied(true); setPolicies(null); }
      else setMessage('Preview is unavailable. Your draft is retained.');
    } finally { if (generation === lifetime.current) { if (previewAbort.current === controller) previewAbort.current = null; inflight.current = false; setBusy(false); } }
  };
  if (!canRead) return <p role="alert">Response policies are unavailable for your current access. Your draft is retained.</p>;
  if (denied) return <div role="alert"><p>Response policies are unavailable for your current access. Your draft is retained.</p>
    <button type="button" onClick={() => { setDenied(false); setRefresh((value) => value + 1); }}>Retry access</button></div>;
  const visiblePolicies = loadedAuthority === authorityVersion ? policies : null;
  const conflict = conflictCurrent?.authority === authorityVersion && visiblePolicies ? conflictCurrent.policy : null;
  const currentCapability = selected && visiblePolicies && capability?.authority === authorityVersion && capability.policy === JSON.stringify(draftRef.current ?? selected) ? capability.available : null;
  const described = visiblePolicies?.map((policy) => ({ policy, detail: describePolicy?.(policy) ?? null })) ?? [];
  const selectedDetail = selected && describePolicy ? describePolicy(draftRef.current??selected) : null;
  const editorChoices = describePolicy ? selectedDetail?.choices : choices;
  const startCreate = () => {
    const choice = createChoices.find(item => JSON.stringify(item) === createChoice);
    if (!canEdit || !tenantId || !choice || !['occurrence', 'duration'].includes(createCondition) ||
      !['low', 'medium', 'high', 'critical'].includes(createSeverity)) return;
    const selector = { ...choice.selector, id: `selector-${crypto.randomUUID()}` };
    const draft: ResponsePolicyV1 = { schemaVersion: 'responsePolicyV1', tenantId, policyId: `policy-${crypto.randomUUID()}`, revision: 1,
      state: 'draft', effectiveFrom: Date.now(), location: choice.location, selectors: [selector], windowMs: 60000,
      freshnessMs: 60000, maxGapMs: 60000, maxClockErrorMs: 0, allowedLatenessMs: 60000, maxSources: 1, crossClassReasons: [],
      stages: [{ id: 'stage-1', severity: createSeverity as 'low' | 'medium' | 'high' | 'critical', requires: [],
        condition: createCondition === 'duration' ? { kind: 'duration', selectorId: selector.id, minimumMs: 1 } : { kind: 'occurrence', selectorId: selector.id }, routeRefs: [] }],
      clear: 'manual', acknowledgement: 'record_only', cooldownMs: 0, inFlightRevision: 'pinned_until_case_close',
      withdrawal: 'suppress_actions_retain_case', staleEmergency: 'history_only' };
    if (!ResponsePolicyV1Schema.safeParse(draft).success || !describePolicy?.(draft)) return;
    setCapability(null); setSelected(draft); setCreating(true); draftRef.current = null; attempt.current = null; setPreview(null);
  };
  return <section aria-label="Response policies" className="space-y-4">
    <p>{currentCapability === null ? 'Execution capability has not been checked for this configuration.' : currentCapability ? 'Execution capability is available for this configuration.' : 'Policy execution is unavailable.'}</p>
    {message && <p role="status">{message}</p>}
    {!visiblePolicies && <button type="button" disabled={busy} onClick={() => setRefresh((value) => value + 1)}>Retry loading</button>}
    {visiblePolicies && !choices && !describePolicy && <p>Authorized location, source, camera and route choices are unavailable.</p>}
    {visiblePolicies?.some((item) => describePolicy ? !describePolicy(item) : !policyLabels?.some((entry) => entry.id === item.policyId && entry.label.trim())) && <p>Some policy names are unavailable.</p>}
    {visiblePolicies && (policyLabels || describePolicy) && <ul>{visiblePolicies.map((item) => {
      const detail = described.find((entry) => entry.policy.policyId === item.policyId)?.detail;
      const description = describePolicy ? detail?.label : policyLabels?.find((entry) => entry.id === item.policyId)?.label;
      const label=description&&item.name?`${item.name} · ${description}`:description;
      const peers = label && describePolicy ? described.filter((entry) => (entry.detail?.label&&entry.policy.name?`${entry.policy.name} · ${entry.detail.label}`:entry.detail?.label) === label).map((entry) => entry.policy.policyId).sort() : [];
      const display = label && peers.length > 1 ? `${label} (${peers.indexOf(item.policyId) + 1})` : label;
      return display?.trim() ? <li key={item.policyId}><button type="button" disabled={busy || Boolean(attempt.current)} onClick={() => void open(item.policyId)}>{display}</button></li> : null;
    })}</ul>}
    {visiblePolicies?.length === 0 && !hasMore && <p>No response policies are available.</p>}
    {visiblePolicies && canEdit && tenantId && createChoices.length > 0 && <fieldset disabled={busy || Boolean(attempt.current)}>
      <legend>Create draft</legend><label>Drawing and classified source <select value={createChoice} onChange={event => setCreateChoice(event.target.value)}>
        <option value="">Choose a source</option>{createChoices.map(item => <option key={JSON.stringify(item)} value={JSON.stringify(item)}>{item.label}</option>)}</select></label>
      <label>Condition <select value={createCondition} onChange={event => setCreateCondition(event.target.value)}><option value="">Choose a condition</option><option value="occurrence">Occurrence</option><option value="duration">Duration</option></select></label>
      <label>Severity <select value={createSeverity} onChange={event => setCreateSeverity(event.target.value)}><option value="">Choose severity</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select></label>
      <button type="button" disabled={!createChoice || !createCondition || !createSeverity} onClick={startCreate}>Create draft</button>
    </fieldset>}
    {visiblePolicies && canEdit && tenantId && createChoices.length === 0 && <p>Classified drawing sources are unavailable for a new draft.</p>}
    {visiblePolicies && hasMore && <p>Additional policies are unavailable in this view.</p>}
    {conflict && <button type="button" disabled={!canEdit || busy} onClick={() => {
      if (!canEdit || busy || !conflict) return;
      setCapability({ authority: authorityVersion, policy: JSON.stringify(conflict), available: conflictCurrent!.runtimeAvailable });
      setSelected(conflict); setPolicies(previous => previous?.map(item => item.policyId === conflict.policyId ? conflict : item) ?? null);
      setCreating(false); attempt.current = null; draftRef.current = null; setConflictCurrent(null); setPreview(null);
      setMessage(`Saved configuration loaded. ${conflictCurrent!.runtimeAvailable ? 'Execution capability is available for this configuration.' : 'Policy execution is unavailable.'}`);
    }}>Reload saved version (discard this draft)</button>}
    {selected&&selectedLocation&&JSON.stringify((draftRef.current??selected).location)!==JSON.stringify(selectedLocation)&&<div>
      <p>Use the selected owner revision only when it includes this policy's existing sources.</p>
      <button type="button" disabled={!canEdit||busy||Boolean(attempt.current)||Boolean(conflict)||!describePolicy?.({...(draftRef.current??selected),location:selectedLocation})}
        onClick={()=>{if(!canEdit||busy||attempt.current||conflict)return;const next={...(draftRef.current??selected),location:selectedLocation};
          if(!describePolicy?.(next))return;draftRef.current=next;setSelected({...selected});previewAbort.current?.abort();setPreview(null);setMessage('Selected location applied to this draft. Save the configuration to keep it.');}}
      >Use selected named location</button>
    </div>}
    {selected && editorChoices && visiblePolicies && !creating && <p>Configuration status: {selected.state === 'published' ? 'Published' : selected.state === 'preview' ? 'Preview' : 'Draft'}</p>}
    {selected && editorChoices && (creating || visiblePolicies?.some((item) => item.policyId === selected.policyId &&
      (item.revision === selected.revision || item.revision === attempt.current?.policy.revision))) && <ResponsePolicyEditor
      routeScope={routeConfiguration?scope:undefined}
      policy={draftRef.current ?? (attempt.current && !creating ? { ...attempt.current.policy, revision: attempt.current.expectedRevision } : selected)}
      {...editorChoices} ledgerPublicationAvailable={currentCapability===true} canEdit={canEdit && !busy && !conflict} saveLabel="Save draft" pendingAction={attempt.current?.action} onDraftChange={(draft) => { draftRef.current = draft; setCapability(previous => previous?.policy === JSON.stringify(draft) && previous.authority === authorityVersion ? previous : null); if (!attempt.current) setMessage(''); previewAbort.current?.abort(); setPreview(null); }} onSave={(draft) => void save(draft, 'draft')} onPublish={!creating ? (draft) => void save(draft, 'published') : undefined} onPreview={(draft) => void runPreview(draft)} onHypotheticalPreview={(draft, selectorId, severity) => void runPreview(draft, { entries: [{ selectorId, offsetMs: 0 }], severity })} onMultiPreview={(draft, entries, severity) => void runPreview(draft, { entries, severity })} onRecurrencePreview={(draft, selectorId, offsets, severity) => void runPreview(draft, { entries: offsets.map(offsetMs => ({ selectorId, offsetMs })), recurrence: true, severity })} onPreviewInputsChange={() => { previewAbort.current?.abort(); setPreview(null); }} previewContent={preview && preview.draft === JSON.stringify(draftRef.current ?? selected) ? <section aria-label={preview.mode === 'empty' ? 'No-input preview' : 'Hypothetical preview'}>
      <p>{preview.mode === 'empty' ? 'No test events supplied.' : 'Synthetic occurrences were supplied. No live or retained event was used. Continuous coverage was not supplied.'} Recipient counts are unavailable; no external effects were sent.</p>
      {preview.result.reasons.length === 0 ? <p>No stage reasons were returned.</p> : <ul>{preview.result.reasons.map((reason, index) => {
        const stage = selected.stages.findIndex((item) => item.id === reason.stageId);
        return <li key={index}>{stage < 0 ? 'Policy' : `Stage ${stage + 1}`}: {reason.state} — {previewReason(reason.code)}</li>;
      })}</ul>}
      {preview.mode === 'hypothetical' && preview.result.decisions.filter(decision => decision.hypothetical === true && decision.explanation &&
        (draftRef.current ?? selected).stages.some(stage => stage.id === decision.stageId)).map((decision, index) =>
        <p key={`explanation-${index}`}>{decision.explanation}</p>)}
    </section> : null} />}
  </section>;
}
