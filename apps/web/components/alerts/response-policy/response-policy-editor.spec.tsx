/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { TextEncoder } from 'node:util';
import type { ResponsePolicyV1 } from '@veyviz/contracts/dist/response-policy-v1';
import { ResponsePolicyEditor,policyMillisecondsFromInput,policyTimeDecimal } from './response-policy-editor';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
if (!globalThis.TextEncoder) Object.defineProperty(globalThis, 'TextEncoder', { value: TextEncoder, configurable: true });

const policy: ResponsePolicyV1 = { schemaVersion: 'responsePolicyV1', tenantId: 'tenant', policyId: 'policy', revision: 1, state: 'draft', effectiveFrom: 0,
  location: { kind: 'camera', id: 'camera', siteId: 'site', revision: '1' },
  selectors: [{ id: 'source-selector', kind: 'rule', sourceId: 'rule', domainClass: 'operational', registryIds: ['camera'] }],
  windowMs: 1000, freshnessMs: 1000, maxGapMs: 500, maxClockErrorMs: 0, allowedLatenessMs: 1000, maxSources: 1, crossClassReasons: [],
  stages: [{ id: 'stage', severity: 'high', requires: [], condition: { kind: 'duration', selectorId: 'source-selector', minimumMs: 100 }, routeRefs: ['route'] }],
  clear: 'manual', acknowledgement: 'record_only', cooldownMs: 0, inFlightRevision: 'pinned_until_case_close', withdrawal: 'suppress_actions_retain_case', staleEmergency: 'history_only' };
const props = { policy, locations: [{ id: 'location-choice', label: 'Entrance', location: policy.location }],
  sources: [{ id: 'rule', label: 'Queue rule', kind: 'rule' as const, domainClass: 'operational' as const }], cameras: [{ id: 'camera', label: 'Entrance camera' }], routes: [{ id: 'route', label: 'Operations' }], canEdit: true, onSave: jest.fn() };

it('builds an ordered five-minute escalation and prevents removing its prerequisite', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(globalThis.crypto, 'randomUUID', { value: jest.fn(() => 'next-stage'), configurable: true });
  const initial: ResponsePolicyV1 = { ...policy, stages: [{ ...policy.stages[0], routeRefs: [], severity: 'high',
    condition: { kind: 'occurrence', selectorId: 'source-selector' } }] };
  const save = jest.fn(), host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyEditor {...props} policy={initial} onSave={save} />));
  const button = (name: string) => Array.from(host.querySelectorAll('button')).find(item => item.textContent === name)!;
  await act(async () => button('Add stage').click());
  const stageTwo = Array.from(host.querySelectorAll('fieldset')).find(item => item.querySelector('legend')?.textContent === 'Stage 2')!;
  const select = (name: string) => Array.from(stageTwo.querySelectorAll('label')).find(item => item.textContent?.startsWith(name))!.querySelector('select')!;
  const choose = async (el: HTMLSelectElement, value: string) => { await act(async () => { el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); }); };
  await choose(select('Severity'), 'critical');
  await choose(select('Condition'), 'duration');
  const duration = Array.from(stageTwo.querySelectorAll('label')).find(item => item.textContent?.startsWith('Minimum duration'))!.querySelector('input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(duration, '300'); duration.dispatchEvent(new Event('input', { bubbles: true })); });
  const required = select('Required earlier stages');
  await act(async () => { required.options[0].selected = true; required.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(button('Remove stage 1').disabled).toBe(true);
  expect(host.textContent).toContain('Remove this stage from later requirements');
  await act(async () => button('Save policy').click());
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ stages: [
    expect.objectContaining({ id: 'stage', severity: 'high', requires: [], condition: { kind: 'occurrence', selectorId: 'source-selector' } }),
    expect.objectContaining({ id: 'stage-next-stage', severity: 'critical', requires: ['stage'], condition: { kind: 'duration', selectorId: 'source-selector', minimumMs: 300000 } }),
  ] }));
  await act(async () => root.unmount());
});

it('enforces the four-stage limit and refuses cyclic or missing dependencies', async () => {
  const host = document.createElement('div'), root = createRoot(host), save = jest.fn();
  const stages = Array.from({ length: 4 }, (_, index) => ({ ...policy.stages[0], id: `stage-${index}`, routeRefs: [], requires: [] }));
  await act(async () => root.render(<ResponsePolicyEditor {...props} policy={{ ...policy, stages }} onSave={save} />));
  expect(Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Add stage')?.disabled).toBe(true);
  expect(host.textContent).toContain('At most four stages');
  const invalid = [{ ...stages[0], requires: ['stage-1'] }, { ...stages[1], requires: ['missing'] }];
  await act(async () => root.render(<ResponsePolicyEditor {...props} policy={{ ...policy, stages: invalid }} onSave={save} />));
  await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Save policy')!.click());
  expect(save).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Review the policy');
  await act(async () => root.unmount());
});

it('creates a selector from an exact classified owner choice and discards a stale choice', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'), root = createRoot(host), changed = jest.fn();
  const candidate = { id: 'rule-two', label: 'Exit rule', kind: 'rule' as const, domainClass: 'security' as const,
    binding: { registryId: 'camera', ruleRevisionId: 'rev-two', predicateIndex: 2, creatable: true } };
  let choices = [...props.sources, candidate];
  const render = async () => { await act(async () => root.render(<ResponsePolicyEditor {...props} sources={choices} onDraftChange={changed} />)); };
  const select = () => Array.from(host.querySelectorAll('label')).find(item => item.textContent?.startsWith('Add source'))!.querySelector('select')!;
  const add = () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Add source')!;
  await render();
  await act(async () => { select().value = select().options[1].value; select().dispatchEvent(new Event('change', { bubbles: true })); });
  choices = props.sources; await render();
  expect(host.textContent).not.toContain('Exit rule');
  choices = [...props.sources, candidate]; await render();
  await act(async () => { select().value = select().options[1].value; select().dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => add().click());
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ selectors: expect.arrayContaining([
    expect.objectContaining({ kind: 'rule', sourceId: 'rule-two', domainClass: 'security', registryIds: ['camera'], ruleRevisions: ['rev-two'], predicateIndex: 2 }),
  ]) }));
  await act(async () => { select().value = select().options[1].value; select().dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => add().click());
  expect(changed).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('already selected');
  await act(async () => root.unmount());
});

it('removes an unused added source, saves it and reopens without the removed source',async()=>{
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div'),root=createRoot(host),save=jest.fn();
  const candidate={id:'rule-two',label:'Exit rule',kind:'rule' as const,domainClass:'operational' as const,
    binding:{registryId:'camera',ruleRevisionId:'rev-two',predicateIndex:2,creatable:true}};
  const sources=[...props.sources,candidate];
  await act(async()=>root.render(<ResponsePolicyEditor {...props} sources={sources} onSave={save}/>));
  const button=(name:string)=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent===name)!;
  const select=Array.from(host.querySelectorAll('label')).find(item=>item.textContent?.startsWith('Add source'))!.querySelector('select')!;
  await act(async()=>{select.value=select.options[1].value;select.dispatchEvent(new Event('change',{bubbles:true}));});
  await act(async()=>button('Add source').click());
  expect(button('Remove source 1').disabled).toBe(true);expect(button('Remove source 2').disabled).toBe(false);
  await act(async()=>button('Remove source 2').click());
  expect(host.textContent).not.toContain('Source 2');
  await act(async()=>button('Save policy').click());
  expect(save).toHaveBeenCalledTimes(1);const saved=save.mock.calls[0][0] as ResponsePolicyV1;
  expect(saved.selectors).toEqual(policy.selectors);
  await act(async()=>root.unmount());const reopened=createRoot(host);
  await act(async()=>reopened.render(<ResponsePolicyEditor {...props} policy={saved} sources={sources}/>));
  expect(host.textContent).not.toContain('Source 2');expect(Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Remove source 1')?.disabled).toBe(true);
  await act(async()=>reopened.unmount());
});

it('keeps sources referenced inside nested conditions until the conditions change',async()=>{
  const second={id:'second',kind:'rule' as const,sourceId:'rule-two',domainClass:'operational' as const,registryIds:['camera']};
  const initial:ResponsePolicyV1={...policy,selectors:[...policy.selectors,second],stages:[{...policy.stages[0],condition:{kind:'expression',version:1,root:{kind:'all',children:[{kind:'occurrence',selectorId:'source-selector'},{kind:'occurrence',selectorId:'second'}]}}}]};
  const host=document.createElement('div'),root=createRoot(host);
  await act(async()=>root.render(<ResponsePolicyEditor {...props} policy={initial} sources={[...props.sources,{id:'rule-two',label:'Exit rule',kind:'rule',domainClass:'operational'}]}/>));
  const button=Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Remove source 2');
  expect(button?.disabled).toBe(true);expect(host.textContent).toContain('Remove this source from the conditions before deleting it.');
  await act(async()=>root.unmount());
});

it('prevents adding a ninth selector', async () => {
  const host = document.createElement('div'), root = createRoot(host);
  const selectors = Array.from({ length: 8 }, (_, i) => ({ ...policy.selectors[0], id: `source-${i}` }));
  const candidate = { id: 'new-rule', label: 'New rule', kind: 'rule' as const, domainClass: 'health' as const,
    binding: { registryId: 'camera', ruleRevisionId: 'rev', predicateIndex: 0, creatable: true } };
  await act(async () => root.render(<ResponsePolicyEditor {...props} policy={{ ...policy, selectors,
    stages: [{ ...policy.stages[0], condition: { kind: 'occurrence', selectorId: 'source-0' } }] }} sources={[...props.sources, candidate]} />));
  expect(host.textContent).toContain('At most eight sources');
  expect(Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Add source')?.disabled).toBe(true);
  await act(async () => root.unmount());
});

it('uses the exact predicate binding for labels and classification warnings', async () => {
  const host = document.createElement('div'), root = createRoot(host);
  const legacy = { id: 'legacy', kind: 'rule' as const, sourceId: 'rule', domainClass: 'operational' as const,
    registryIds: ['camera'], ruleRevisions: ['rev'], predicateIndex: 0 };
  const classified = { ...legacy, id: 'classified', predicateIndex: 1 };
  const sources = [0, 1].map((predicateIndex) => ({ id: 'rule', kind: 'rule' as const, domainClass: 'operational' as const,
    label: predicateIndex ? 'Classified predicate' : 'Legacy predicate',
    binding: { registryId: 'camera', ruleRevisionId: 'rev', predicateIndex, creatable: predicateIndex === 1 } }));
  await act(async () => root.render(<ResponsePolicyEditor {...props} policy={{ ...policy, selectors: [legacy, classified],
    stages: [{ ...policy.stages[0], condition: { kind: 'occurrence', selectorId: 'legacy' } }] }} sources={sources} />));
  const fields = Array.from(host.querySelectorAll('fieldset')).filter(item => item.firstElementChild?.tagName === 'LEGEND' && item.firstElementChild.textContent?.startsWith('Source '));
  expect(fields).toHaveLength(2);
  expect(fields[0].textContent).toContain('Legacy predicate');
  expect(fields[0].textContent).toContain('Classification required');
  expect(fields[1].textContent).toContain('Classified predicate');
  expect(fields[1].textContent).not.toContain('Classification required');
  await act(async () => root.unmount());
});

it('round-trips unchanged fields, validates edits and hides details after access changes', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); const root = createRoot(host);
  const render = async () => { await act(async () => root.render(<ResponsePolicyEditor {...props} />)); };
  await render();
  const button = () => Array.from(host.querySelectorAll('button')).find((item) => item.textContent === 'Save policy')!;
  await act(async () => button().click());
  expect(props.onSave).toHaveBeenLastCalledWith(policy);
  const input = Array.from(host.querySelectorAll('label')).find((label) => label.textContent?.includes('Maximum evidence gap'))!.querySelector('input')!;
  await act(async () => { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; setter.call(input, '2000'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => button().click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Review the policy');
  expect(props.onSave).toHaveBeenCalledTimes(1);
  props.cameras = [];
  await render();
  expect(host.textContent).toContain('unavailable for your current access');
  expect(host.textContent).not.toContain('Queue rule');
  expect(host.querySelector('select')).toBeNull();
  props.cameras = [{ id: 'camera', label: 'Entrance camera' }];
  await act(async () => root.unmount());
});

it('edits recurrence and corroboration using the provided selectors without sending anything', async () => {
  const twoSources: ResponsePolicyV1 = { ...policy, maxSources: 2, selectors: [...policy.selectors,
    { id: 'second-selector', kind: 'rule', sourceId: 'rule-two', domainClass: 'operational', registryIds: ['camera'] }] };
  const save = jest.fn(); const host = document.createElement('div'); const root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyEditor {...props} policy={twoSources} onSave={save}
    sources={[...props.sources, { id: 'rule-two', label: 'Exit rule', kind: 'rule', domainClass: 'operational' }]} />));
  const condition = () => Array.from(host.querySelectorAll('label')).find((item) => item.textContent?.startsWith('Condition'))!.querySelector('select')!;
  const choose = async (value: string) => { await act(async () => { condition().value = value; condition().dispatchEvent(new Event('change', { bubbles: true })); }); };
  const clickSave = async () => { await act(async () => Array.from(host.querySelectorAll('button')).find((item) => item.textContent === 'Save policy')!.click()); };
  await choose('recurrences'); await clickSave();
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ stages: [expect.objectContaining({ condition: { kind: 'recurrences', selectorId: 'source-selector', minimum: 1 } })] }));
  await choose('corroboration'); await clickSave();
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ stages: [expect.objectContaining({ condition: { kind: 'corroboration', selectorIds: ['source-selector', 'second-selector'], ordered: false, independent: true, withinMs: 1 } })] }));
  expect(host.textContent).toContain('Preview and recipient-channel counts are unavailable.');
  await act(async () => root.unmount());
});

it('does not save read-only policies and hides edited references when access is lost', async () => {
  const save = jest.fn(); const host = document.createElement('div'); const root = createRoot(host);
  const local = { ...props, onSave: save, canEdit: false, routes: [...props.routes, { id: 'route-two', label: 'Backup' }] };
  const render = async () => { await act(async () => root.render(<ResponsePolicyEditor {...local} />)); };
  await render();
  const button = () => Array.from(host.querySelectorAll('button')).find((item) => item.textContent === 'Save policy')!;
  expect(button().matches(':disabled')).toBe(true);
  await act(async () => button().click());
  expect(save).not.toHaveBeenCalled();
  local.canEdit = true; await render();
  const routeSelect = Array.from(host.querySelectorAll('label')).find((item) => item.textContent?.startsWith('Routes'))!.querySelector('select')!;
  await act(async () => { Array.from(routeSelect.options).forEach((option) => { option.selected = option.value === 'route-two'; }); routeSelect.dispatchEvent(new Event('change', { bubbles: true })); });
  local.routes = props.routes; await render();
  expect(host.textContent).toContain('unavailable for your current access');
  expect(host.textContent).not.toContain('Backup');
  expect(host.querySelector('select')).toBeNull();
  expect(save).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});


it('authors nested all/any and sequence conditions using authorized selectors and previews the validated draft', async () => {
  const selectors = Array.from({ length: 4 }, (_, index) => ({ id: `selector-${index}`, kind: 'rule' as const, sourceId: `rule-${index}`, domainClass: 'operational' as const, registryIds: ['camera'] }));
  const sources = selectors.map((item, index) => ({ id: item.sourceId, label: `Rule ${index + 1}`, kind: item.kind, domainClass: item.domainClass }));
  const draft = { ...policy, selectors, maxSources: 4 }; const save = jest.fn(), preview = jest.fn();
  const host = document.createElement('div'), root = createRoot(host);
  const change = async (label: string, value: string) => { const select = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
    await act(async () => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); }); };
  const source = async (path: string, value: string) => { const label = Array.from(host.querySelectorAll('label')).find((item) => item.textContent?.startsWith(`Condition ${path} source`))!;
    const select = label.querySelector('select')!; await act(async () => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); }); };
  const click = async (label: string) => { await act(async () => Array.from(host.querySelectorAll('button')).find((item) => item.textContent === label)!.click()); };
  try {
    await act(async () => root.render(<ResponsePolicyEditor {...props} policy={draft} sources={sources} onSave={save} onPreview={preview} />));
    const condition = Array.from(host.querySelectorAll('label')).find((item) => item.textContent?.startsWith('Condition'))!.querySelector('select')!;
    await act(async () => { condition.value = 'expression'; condition.dispatchEvent(new Event('change', { bubbles: true })); });
    await change('Condition 1.1 type', 'any'); await change('Condition 1.2 type', 'any');
    await source('1.1.1', 'selector-0'); await source('1.1.2', 'selector-1'); await source('1.2.1', 'selector-2'); await source('1.2.2', 'selector-3');
    await click('Save policy');
    const occurrence = (selectorId: string) => ({ kind: 'occurrence', selectorId });
    const all = { kind: 'expression', version: 1, root: { kind: 'all', children: [
      { kind: 'any', children: [occurrence('selector-0'), occurrence('selector-1')] },
      { kind: 'any', children: [occurrence('selector-2'), occurrence('selector-3')] }] } };
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ stages: [expect.objectContaining({ condition: all })] }));
    await click('Preview without input'); expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ stages: [expect.objectContaining({ condition: all })] }));
    await change('Condition 1 type', 'sequence'); await change('Condition 1.1 type', 'occurrence'); await source('1.1', 'selector-0');
    await source('1.2.1', 'selector-1'); await source('1.2.2', 'selector-2'); await click('Save policy');
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ stages: [expect.objectContaining({ condition: { kind: 'expression', version: 1,
      root: { kind: 'sequence', withinMs: 1000, children: [occurrence('selector-0'), { kind: 'any', children: [occurrence('selector-1'), occurrence('selector-2')] }] } } })] }));
    const windowInput = Array.from(host.querySelectorAll('label')).find((item) => item.textContent?.includes('sequence window'))!.querySelector('input')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(windowInput, '1001'); windowInput.dispatchEvent(new Event('input', { bubbles: true })); });
    await click('Preview without input'); expect(preview).toHaveBeenCalledTimes(1); expect(host.querySelector('[role="alert"]')).not.toBeNull();
  } finally { await act(async () => root.unmount()); }
});


it('prevents undersized, oversized and over-deep groups in the editor', async () => {
  const host = document.createElement('div'), root = createRoot(host);
  const select = async (label: string, value: string) => { const element = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
    await act(async () => { element.value = value; element.dispatchEvent(new Event('change', { bubbles: true })); }); };
  try {
    await act(async () => root.render(<ResponsePolicyEditor {...props} />));
    const condition = Array.from(host.querySelectorAll('label')).find((item) => item.textContent?.startsWith('Condition'))!.querySelector('select')!;
    await act(async () => { condition.value = 'expression'; condition.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(host.querySelector<HTMLButtonElement>('[aria-label="Remove condition 1.1"]')!.disabled).toBe(true);
    const add = () => host.querySelector<HTMLButtonElement>('[aria-label="Add condition to 1"]')!;
    for (let index = 0; index < 6; index++) await act(async () => add().click());
    expect(add().disabled).toBe(true);
    await select('Condition 1.1 type', 'any'); await select('Condition 1.1.1 type', 'all');
    const fourth = host.querySelector<HTMLSelectElement>('[aria-label="Condition 1.1.1.1 type"]')!;
    expect(Array.from(fourth.options).find((option) => option.value === 'all')!.disabled).toBe(true);
    expect(Array.from(fourth.options).find((option) => option.value === 'sequence')!.disabled).toBe(true);
  } finally { await act(async () => root.unmount()); }
});


it('does not add nodes beyond the expression limit', async () => {
  const occurrence = () => ({ kind: 'occurrence' as const, selectorId: 'source-selector' });
  const group = () => ({ kind: 'any' as const, children: Array.from({ length: 8 }, occurrence) });
  const bounded: ResponsePolicyV1 = { ...policy, stages: [{ ...policy.stages[0], condition: { kind: 'expression', version: 1,
    root: { kind: 'all', children: [group(), group(), group(), occurrence(), occurrence(), occurrence()] } } }] };
  const host = document.createElement('div'), root = createRoot(host);
  try {
    await act(async () => root.render(<ResponsePolicyEditor {...props} policy={bounded} />));
    expect(host.querySelector<HTMLButtonElement>('[aria-label="Add condition to 1"]')!.disabled).toBe(true);
    const leaf = host.querySelector<HTMLSelectElement>('[aria-label="Condition 1.4 type"]')!;
    expect(Array.from(leaf.options).find((option) => option.value === 'all')!.disabled).toBe(true);
  } finally { await act(async () => root.unmount()); }
});


it('locks editing and the other action while publication is pending and blocks revoked publication', async () => {
  const save = jest.fn(), publish = jest.fn(), host = document.createElement('div'), root = createRoot(host);
  const render = async (canEdit: boolean) => { await act(async () => root.render(<ResponsePolicyEditor {...props} canEdit={canEdit} onSave={save} onPublish={publish} pendingAction="published" />)); };
  await render(true);
  const button = (name: string) => Array.from(host.querySelectorAll('button')).find(item => item.textContent === name)!;
  expect(button('Save policy').disabled).toBe(true);
  expect(host.querySelector<HTMLInputElement>('input[type="number"]')?.matches(':disabled')).toBe(true);
  await act(async () => button('Save policy').click()); expect(save).not.toHaveBeenCalled();
  await act(async () => button('Publish configuration').click()); expect(publish).toHaveBeenCalledTimes(1);
  await render(false); expect(button('Publish configuration').matches(':disabled')).toBe(true);
  await act(async () => button('Publish configuration').click()); expect(publish).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
});


it('offers hypothetical sources only for the current classified camera binding', async () => {
  const selected: ResponsePolicyV1 = { ...policy, selectors: [{ ...policy.selectors[0], ruleRevisions: ['rev'], predicateIndex: 0 }] };
  const onHypotheticalPreview = jest.fn();
  const source = { ...props.sources[0], binding: { registryId: 'camera', ruleRevisionId: 'rev', predicateIndex: 0, creatable: true } };
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyEditor {...props} policy={selected} sources={[source]} onHypotheticalPreview={onHypotheticalPreview} />));
  const picker = Array.from(host.querySelectorAll('label')).find(item => item.textContent?.startsWith('Classified source'))!.querySelector('select')!;
  expect(Array.from(picker.options).map(option => option.textContent)).toEqual(['Choose a source', 'Queue rule']);
  const foreign = document.createElement('option'); foreign.value = 'foreign-camera'; foreign.textContent = 'Forged'; picker.appendChild(foreign);
  await act(async () => { picker.value = foreign.value; picker.dispatchEvent(new Event('change', { bubbles: true })); });
  const severity = Array.from(host.querySelectorAll('label')).find(item => item.textContent?.startsWith('Assumed severity'))!.querySelector('select')!;
  await act(async () => { severity.value = 'high'; severity.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Preview hypothetical occurrence')!.click());
  expect(onHypotheticalPreview).not.toHaveBeenCalled(); foreign.remove();
  await act(async () => { picker.value = 'source-selector'; picker.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Preview hypothetical occurrence')!.click());
  expect(onHypotheticalPreview).toHaveBeenCalledWith(selected, 'source-selector', 'high');
  await act(async () => root.unmount());
});

it('saves and reloads the exact original-opening delay interval in the drawing expression', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const initial: ResponsePolicyV1 = { ...policy, windowMs: 600000, freshnessMs: 600000, allowedLatenessMs: 600000,
    selectors: [...policy.selectors, { ...policy.selectors[0], id: 'loss-selector', sourceId: 'loss-rule' }],
    stages: [{ ...policy.stages[0], routeRefs: [], condition: { kind: 'expression', version: 1,
      root: { kind: 'occurrence', selectorId: 'source-selector' } } }] };
  const sources = [...props.sources, { ...props.sources[0], id: 'loss-rule', label: 'Camera loss' }];
  const host = document.createElement('div'), root = createRoot(host), save = jest.fn();
  await act(async () => root.render(<ResponsePolicyEditor {...props} sources={sources} policy={initial} onSave={save} />));
  const label = (name: string) => Array.from(host.querySelectorAll('label')).find(item => item.textContent?.startsWith(name))!;
  await act(async () => { const select = label('Condition 1 type').querySelector('select')!;
    select.value = 'event_delay'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  for (const [name, value] of [['minimum', '120'], ['maximum', '4']]) {
    await act(async () => { const input = label(`Condition 1 ${name} delay`).querySelector('input')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true })); });
  }
  await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Save policy')!.click());
  expect(save).toHaveBeenCalledTimes(1);
  const saved: ResponsePolicyV1 = save.mock.calls[0][0];
  expect(saved.stages[0].condition).toEqual({ kind: 'expression', version: 1, root: { kind: 'event_delay',
    firstSelectorId: 'source-selector', secondSelectorId: 'loss-selector', minDelayMs: 120000, maxDelayMs: 240000 } });
  await act(async () => root.render(<ResponsePolicyEditor {...props} sources={sources} policy={saved} onSave={save} />));
  expect(label('Condition 1 minimum delay').querySelector('input')!.value).toBe('2');
  expect(label('Condition 1 maximum delay').querySelector('input')!.value).toBe('4');
  await act(async () => root.unmount());
});

it('saves and reopens a five-minute delay with a sixty-second second condition', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const initial: ResponsePolicyV1 = { ...policy, windowMs: 600000, freshnessMs: 600000, allowedLatenessMs: 600000,
    selectors: [...policy.selectors, { ...policy.selectors[0], id: 'loss-selector', sourceId: 'loss-rule' }],
    stages: [{ ...policy.stages[0], routeRefs: [], condition: { kind: 'expression', version: 1, root: { kind: 'occurrence', selectorId: 'source-selector' } } }] };
  const sources = [...props.sources, { ...props.sources[0], id: 'loss-rule', label: 'Camera loss' }], host = document.createElement('div'), root = createRoot(host), save = jest.fn();
  await act(async () => root.render(<ResponsePolicyEditor {...props} sources={sources} policy={initial} onSave={save} />));
  const label = (name: string) => Array.from(host.querySelectorAll('label')).find(item => item.textContent?.startsWith(name))!;
  await act(async () => { const select = label('Condition 1 type').querySelector('select')!; select.value = 'event_delay'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { const input = label('Condition 1 maximum delay').querySelector('input')!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '5'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => label('Require the second condition to last').querySelector('input')!.click());
  await act(async () => { const input = label('Condition 1 second condition lasts at least').querySelector('input')!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '60'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Save policy')!.click());
  expect(save).toHaveBeenCalledTimes(1);
  const saved: ResponsePolicyV1 = save.mock.calls[0][0];
  expect(saved.stages[0].condition).toMatchObject({ root: { kind: 'event_delay', maxDelayMs: 300000, secondMinimumDurationMs: 60000 } });
  await act(async () => root.render(<ResponsePolicyEditor {...props} sources={sources} policy={saved} onSave={save} />));
  expect(label('Condition 1 second condition lasts at least').querySelector('input')!.value).toBe('1');
  expect(label('Condition 1 second condition lasts at least unit').querySelector('select')!.value).toBe('minutes');
  await act(async () => root.unmount());
});

it('converts customer time units exactly and refuses fractional milliseconds instead of rounding',()=>{
  for(const milliseconds of [0,1,3,17,100,1001,60000,120001,300000,86400000]){
    const seconds=policyTimeDecimal(milliseconds,'seconds');expect(seconds).not.toBeNull();expect(policyMillisecondsFromInput(seconds!,'seconds')).toBe(milliseconds);
    const minutes=policyTimeDecimal(milliseconds,'minutes');if(minutes!==null)expect(policyMillisecondsFromInput(minutes,'minutes')).toBe(milliseconds);
  }
  expect(policyTimeDecimal(1,'seconds')).toBe('0.001');expect(policyTimeDecimal(1,'minutes')).toBeNull();
  expect(policyTimeDecimal(300000,'minutes')).toBe('5');expect(policyMillisecondsFromInput('0.0005','seconds')).toBeNull();
  expect(policyMillisecondsFromInput('0.00001','minutes')).toBeNull();expect(policyMillisecondsFromInput('1e3','seconds')).toBeNull();
});
it('keeps omitted SOP/notification fields absent on an untouched saved policy',async()=>{
  const host=document.createElement('div'),root=createRoot(host),save=jest.fn();
  await act(async()=>root.render(<ResponsePolicyEditor {...props} onSave={save}/>));
  expect(host.textContent).toContain('Authorized alert-type choices and notification defaults are unavailable.');
  await act(async()=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Save policy')!.click());
  expect(save).toHaveBeenCalledWith(policy);expect(save.mock.calls[0][0]).not.toHaveProperty('name');expect(save.mock.calls[0][0]).not.toHaveProperty('notifications');
  await act(async()=>root.unmount());
});
it('edits the readable SOP name and instruction without changing source or timing meaning',async()=>{
  const host=document.createElement('div'),root=createRoot(host),save=jest.fn();await act(async()=>root.render(<ResponsePolicyEditor {...props} onSave={save}/>));
  const field=(name:string)=>Array.from(host.querySelectorAll('label')).find(label=>label.textContent?.startsWith(name))!.querySelector('input,textarea')!;
  await act(async()=>{const name=field('SOP name') as HTMLInputElement;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(name,'East exit response');name.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>{const instruction=field('Staff instruction') as HTMLTextAreaElement;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(instruction,'Check the exit and record the outcome.');instruction.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Save policy')!.click());
  expect(save).toHaveBeenCalledWith({...policy,name:'East exit response',staffInstruction:'Check the exit and record the outcome.'});await act(async()=>root.unmount());
});
it('defaults only a newly selected event-delay condition to within five minutes and retains an old zero minimum',async()=>{
  const initial:ResponsePolicyV1={...policy,windowMs:600000,selectors:[...policy.selectors,{...policy.selectors[0],id:'second',sourceId:'second-rule'}],
    stages:[{...policy.stages[0],condition:{kind:'expression',version:1,root:{kind:'occurrence',selectorId:'source-selector'}}}]};
  const sources=[...props.sources,{...props.sources[0],id:'second-rule'}],host=document.createElement('div'),root=createRoot(host),save=jest.fn();
  await act(async()=>root.render(<ResponsePolicyEditor {...props} policy={initial} sources={sources} onSave={save}/>));
  await act(async()=>{const type=host.querySelector<HTMLSelectElement>('[aria-label="Condition 1 type"]')!;type.value='event_delay';type.dispatchEvent(new Event('change',{bubbles:true}));});
  await act(async()=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Save policy')!.click());
  expect(save.mock.calls[0][0].stages[0].condition.root).toMatchObject({kind:'event_delay',minDelayMs:1,maxDelayMs:300000});
  const stored={...initial,stages:[{...initial.stages[0],condition:{kind:'expression' as const,version:1 as const,root:{kind:'event_delay' as const,firstSelectorId:'source-selector',secondSelectorId:'second',minDelayMs:0,maxDelayMs:17}}}]};
  save.mockClear();await act(async()=>root.render(<ResponsePolicyEditor {...props} policy={stored} sources={sources} onSave={save}/>));
  await act(async()=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Save policy')!.click());expect(save).toHaveBeenCalledWith(stored);
  await act(async()=>root.unmount());
});

it.each(['alert_type_defaults','override','disabled'] as const)('saves explicit %s notification metadata only after choosing an authorized type and occasion',async mode=>{
  const host=document.createElement('div'),root=createRoot(host),save=jest.fn(),preview=jest.fn();
  await act(async()=>root.render(<ResponsePolicyEditor {...props} notificationTypes={[{id:'queue-response',label:'Queue response'}]} onSave={save} onPreview={preview}/>));
  const select=(label:string)=>Array.from(host.querySelectorAll('label')).find(item=>item.textContent?.startsWith(label))!.querySelector('select')!;
  const choose=async(label:string,value:string)=>act(async()=>{const input=select(label);input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));});
  const saveButton=()=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Save policy')!;
  await choose('Notification mode',mode);
  expect(host.textContent).toContain('Choose an authorized alert type first.');
  await choose('Response alert type','queue-response');await choose('Notification mode',mode);
  await act(async()=>saveButton().click());expect(save).not.toHaveBeenCalled();
  const occasion=Array.from(host.querySelectorAll('label')).find(item=>item.textContent==='Initial')!.querySelector('input')!;
  expect(occasion.disabled).toBe(false);await act(async()=>occasion.click());
  await act(async()=>saveButton().click());
  expect(save).toHaveBeenCalledWith({...policy,notifications:{mode,responseTypeKey:'queue-response',occasions:['initial']}});
  expect(host.textContent).toContain('Current recipient-channel counts are unavailable. Preview sends 0 notifications.');
  expect(preview).not.toHaveBeenCalled();await act(async()=>root.unmount());
});

it('blocks changed notification metadata when its actual type choice is revoked',async()=>{
  const host=document.createElement('div'),root=createRoot(host),save=jest.fn();
  const render=(types:Array<{id:string;label:string}>)=><ResponsePolicyEditor {...props} notificationTypes={types} onSave={save}/>;
  await act(async()=>root.render(render([{id:'queue-response',label:'Queue response'}])));
  const choose=async(label:string,value:string)=>act(async()=>{const input=Array.from(host.querySelectorAll('label')).find(item=>item.textContent?.startsWith(label))!.querySelector('select')!;input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));});
  await choose('Response alert type','queue-response');await choose('Notification mode','override');
  await act(async()=>root.render(render([])));
  expect(host.textContent).toContain('Authorized alert-type choices and notification defaults are unavailable.');expect(host.textContent).not.toContain('Queue response');
  const saveButton=Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Save policy')!;expect(saveButton.disabled).toBe(true);
  await act(async()=>saveButton.click());expect(save).not.toHaveBeenCalled();
  await act(async()=>root.unmount());
});

it('preserves existing notification and follow-up metadata with unavailable owners and readonly controls',async()=>{
  const saved:ResponsePolicyV1={...policy,notifications:{mode:'disabled',responseTypeKey:'stored-response',occasions:['resolution']},
    followUp:{workflow:'operations_ledger',taskPolicyRevision:'task-policy-r2',ownerId:'staff-owner',backupId:'staff-backup',acceptanceDueMs:1001,attendanceDueMs:60000,reminderMs:17000,verificationRequired:true}};
  const host=document.createElement('div'),root=createRoot(host),save=jest.fn(),publish=jest.fn();
  await act(async()=>root.render(<ResponsePolicyEditor {...props} policy={saved} canEdit={false} onSave={save} onPublish={publish}/>));
  const summary=host.querySelector('[aria-label="Staff follow-up"]')!;
  expect(summary.textContent).toContain('staff-owner');expect(summary.textContent).toContain('staff-backup');
  expect(summary.textContent).toContain('1.001 seconds');expect(summary.textContent).toContain('60 seconds');expect(summary.textContent).toContain('17 seconds');
  expect(summary.querySelector('input,select')).toBeNull();expect(summary.textContent).toContain('Existing settings are preserved.');
  const saveButton=Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Save policy')!;
  expect(saveButton.matches(':disabled')).toBe(true);expect(save).not.toHaveBeenCalled();
  await act(async()=>root.render(<ResponsePolicyEditor {...props} policy={saved} onSave={save} onPublish={publish}/>));
  expect(Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Publish configuration')!.disabled).toBe(true);
  await act(async()=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Save policy')!.click());
  expect(save).toHaveBeenCalledWith(saved);
  await act(async()=>{const field=Array.from(host.querySelectorAll('label')).find(x=>x.textContent?.startsWith('Severity'))!.querySelector('select')!;field.value='critical';field.dispatchEvent(new Event('change',{bubbles:true}));});
  expect(Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Save policy')!.disabled).toBe(true);expect(publish).not.toHaveBeenCalled();await act(async()=>root.unmount());
});

const explanationSources=[{id:'queue-rule',label:'Queue threshold',kind:'rule' as const,domainClass:'operational' as const,
  binding:{registryId:'camera',ruleRevisionId:'queue-revision',predicateIndex:0,creatable:true}},
  {id:'loss-rule',label:'Camera loss',kind:'rule' as const,domainClass:'operational' as const,
    binding:{registryId:'camera',ruleRevisionId:'loss-revision',predicateIndex:0,creatable:true}}];
const explanationPolicy:ResponsePolicyV1={...policy,name:'Entrance SOP',staffInstruction:'Inspect the entrance and record findings.',windowMs:600000,maxSources:4,
  selectors:explanationSources.map((source,index)=>({id:`selector-${index}`,kind:source.kind,sourceId:source.id,domainClass:source.domainClass,
    registryIds:[source.binding.registryId],ruleRevisions:[source.binding.ruleRevisionId],predicateIndex:source.binding.predicateIndex})),
  stages:[{...policy.stages[0],condition:{kind:'expression',version:1,root:{kind:'event_delay',firstSelectorId:'selector-0',secondSelectorId:'selector-1',minDelayMs:1,maxDelayMs:300000}}}]};
const previewSelect=async(host:HTMLElement,label:string,value:string)=>act(async()=>{
  const input=Array.from(host.querySelectorAll('label')).find(item=>item.textContent?.startsWith(label))!.querySelector('select')!;
  input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));
});
const previewInput=async(host:HTMLElement,label:string,value:string)=>act(async()=>{
  const input=Array.from(host.querySelectorAll('label')).find(item=>item.textContent?.startsWith(label))!.querySelector('input')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));
});

it.each([1,120000])('uses the shared formatter for a hypothetical five-minute maximum with separate minimum %s',async minimum=>{
  const initial:ResponsePolicyV1={...explanationPolicy,stages:[{...explanationPolicy.stages[0],condition:{kind:'expression',version:1,
    root:{kind:'event_delay',firstSelectorId:'selector-0',secondSelectorId:'selector-1',minDelayMs:minimum,maxDelayMs:300000}}}]};
  const host=document.createElement('div'),root=createRoot(host),preview=jest.fn(),single=jest.fn(),save=jest.fn();
  await act(async()=>root.render(<ResponsePolicyEditor {...props} policy={initial} sources={explanationSources} onSave={save} onHypotheticalPreview={single} onMultiPreview={preview}/>));
  await previewSelect(host,'Assumed severity','high');
  await act(async()=>{const input=Array.from(host.querySelectorAll('label')).find(item=>item.textContent?.startsWith('Scenario sources'))!.querySelector('select')!;
    for(const option of Array.from(input.options))option.selected=true;input.dispatchEvent(new Event('change',{bubbles:true}));});
  await previewInput(host,'Source 1 milliseconds before now','300000');await previewInput(host,'Source 2 milliseconds before now','0');
  await act(async()=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Preview hypothetical sequence')!.click());
  expect(preview).toHaveBeenCalledWith(initial,[{selectorId:'selector-0',offsetMs:300000},{selectorId:'selector-1',offsetMs:0}],'high');
  const explanation=host.querySelector('[aria-label="Hypothetical explanation"]')!;
  expect(explanation.textContent).toContain('Hypothetical wording only.');expect(explanation.textContent).toContain('Preview sends 0 notifications.');
  expect(explanation.textContent).toContain('Camera loss followed Queue threshold by 5 minutes between recorded openings (within 5 minutes');
  if(minimum===1)expect(explanation.textContent).not.toContain('minimum');else expect(explanation.textContent).toContain('minimum 2 minutes');
  expect(explanation.textContent).toContain('Entrance SOP selected High priority.');expect(explanation.textContent).toContain('Staff instruction: Inspect the entrance and record findings.');
  expect(explanation.textContent).toContain('Example location: Entrance');expect(explanation.textContent).not.toContain('hypothetical-explanation-');
  expect(save).not.toHaveBeenCalled();await act(async()=>root.unmount());
});

it('formats three explicitly distinct hypothetical recurrences without changing the preview callback',async()=>{
  const initial:ResponsePolicyV1={...explanationPolicy,selectors:[explanationPolicy.selectors[0]],
    stages:[{...explanationPolicy.stages[0],condition:{kind:'recurrences',selectorId:'selector-0',minimum:3}}]};
  const host=document.createElement('div'),root=createRoot(host),preview=jest.fn();
  await act(async()=>root.render(<ResponsePolicyEditor {...props} policy={initial} sources={explanationSources} onHypotheticalPreview={jest.fn()} onRecurrencePreview={preview}/>));
  await previewSelect(host,'Classified source','selector-0');await previewSelect(host,'Assumed severity','high');await previewSelect(host,'Number of episodes','3');
  for(const [index,value] of ['400000','200000','0'].entries())await previewInput(host,`Episode ${index+1} milliseconds before now`,value);
  await act(async()=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Preview distinct recurrences')!.click());
  expect(preview).toHaveBeenCalledWith(initial,'selector-0',[400000,200000,0],'high');
  expect(host.querySelector('[aria-label="Hypothetical explanation"]')!.textContent).toContain('Queue threshold occurred 3 distinct times (required 3)');
  await previewInput(host,'Episode 2 milliseconds before now','400000');
  expect(host.querySelector('[aria-label="Hypothetical explanation"]')).toBeNull();
  await act(async()=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Preview distinct recurrences')!.click());
  expect(preview).toHaveBeenCalledTimes(1);await act(async()=>root.unmount());
});

it('discards explanation names after catalog changes and refuses unavailable catalog sources',async()=>{
  const initial:ResponsePolicyV1={...explanationPolicy,selectors:[explanationPolicy.selectors[0]],
    stages:[{...explanationPolicy.stages[0],condition:{kind:'occurrence',selectorId:'selector-0'}}]};
  const host=document.createElement('div'),root=createRoot(host),preview=jest.fn();
  const render=(sources:typeof explanationSources)=><ResponsePolicyEditor {...props} policy={initial} sources={sources} onHypotheticalPreview={preview}/>;
  await act(async()=>root.render(render(explanationSources)));
  await previewSelect(host,'Classified source','selector-0');await previewSelect(host,'Assumed severity','high');
  await act(async()=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Preview hypothetical occurrence')!.click());
  expect(host.querySelector('[aria-label="Hypothetical explanation"]')!.textContent).toContain('Queue threshold occurred');
  await act(async()=>root.render(render(explanationSources.map(source=>({...source,label:'Updated source label',binding:{...source.binding,creatable:false}})))));
  expect(host.querySelector('[aria-label="Hypothetical explanation"]')).toBeNull();
  await act(async()=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent==='Preview hypothetical occurrence')!.click());
  expect(preview).toHaveBeenCalledTimes(1);
  await act(async()=>root.render(render(explanationSources)));
  expect(host.querySelector('[aria-label="Hypothetical explanation"]')).toBeNull();
  await act(async()=>root.render(render([])));expect(host.textContent).toContain('Policy details are unavailable for your current access.');
  expect(host.textContent).not.toContain('Queue threshold');expect(preview).toHaveBeenCalledTimes(1);await act(async()=>root.unmount());
});

it('explains unsupported visitor branches while preserving draft save',async()=>{
  (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  const visit={id:'visit-selector',kind:'external_alert' as const,sourceId:'visit-source',domainClass:'operational' as const,registryIds:['camera']};
  const draft:ResponsePolicyV1={...policy,maxSources:2,selectors:[...policy.selectors,visit],stages:[{...policy.stages[0],condition:{kind:'expression',version:1,root:{kind:'any',children:[{kind:'occurrence',selectorId:'source-selector'},{kind:'occurrence',selectorId:'visit-selector'}]}}}]};
  const sources=[...props.sources,{id:'visit-source',label:'Visitor follow-up',kind:'external_alert' as const,domainClass:'operational' as const,externalRegistryIds:['camera'],externalKind:'visit_state' as const,providerAvailable:true}];
  const host=document.createElement('div'),root=createRoot(host),save=jest.fn(),publish=jest.fn();
  await act(async()=>root.render(<ResponsePolicyEditor {...props} policy={draft} sources={sources} onSave={save} onPublish={publish}/>));
  const button=(label:string)=>Array.from(host.querySelectorAll('button')).find(item=>item.textContent===label)!;
  expect(host.textContent).toContain('every visitor condition must also select a rule');expect(button('Publish configuration').disabled).toBe(true);
  await act(async()=>button('Save policy').click());expect(save).toHaveBeenCalledWith(draft);expect(publish).not.toHaveBeenCalled();
  await act(async()=>root.unmount());
});
