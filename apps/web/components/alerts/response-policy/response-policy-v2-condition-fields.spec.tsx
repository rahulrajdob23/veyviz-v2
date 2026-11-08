/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { TextEncoder } from 'node:util';
import type { ResponsePolicyV2 } from '@veyviz/contracts/dist/response-policy-v2';
import { ResponsePolicyV2Editor, type ResponsePolicyV2EditorProps } from './response-policy-editor';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
if (!globalThis.TextEncoder) Object.defineProperty(globalThis, 'TextEncoder', { value: TextEncoder, configurable: true });

const makePolicy = (first: string, second: string): ResponsePolicyV2 => ({
  schemaVersion: 'responsePolicyV2', tenantId: 'tenant', policyId: 'policy', revision: 1, state: 'draft', effectiveFrom: 0,
  location: { kind: 'camera', id: 'camera', siteId: 'site', revision: '1' },
  selectors: [first, second].map((sourceId, index) => ({ id: `source-${index}`, kind: 'alert_type' as const, sourceId, sourceRevision: 'a'.repeat(64), domainClass: 'operational' as const, registryIds: ['camera'] })),
  freshnessMs: 1000, maxGapMs: 500, maxClockErrorMs: 0, allowedLatenessMs: 1000, maxSources: 2, crossClassReasons: [],
  stages: [{ id: 'stage', severity: 'high', requires: [], condition: { kind: 'expression', version: 2,
    root: { kind: 'sequence', timing: { kind: 'unrestricted' }, children: [{ kind: 'occurrence', selectorId: 'source-0' }, { kind: 'occurrence', selectorId: 'source-1' }] } }, routeRefs: [] }],
  clear: 'manual', acknowledgement: 'record_only', cooldownMs: 0, inFlightRevision: 'pinned_until_case_close', withdrawal: 'suppress_actions_retain_case', staleEmergency: 'history_only',
});
const names = ['wet-floor', 'crowd-density', 'smoke', 'door-open'];
const choices: ResponsePolicyV2EditorProps['sources'] = names.map(id => ({ id, label: id, kind: 'alert_type', domainClass: 'operational', registryIds: ['camera'], available: true, sourceRevision: 'a'.repeat(64) }));
const base = { supportedPolicySchemas: ['responsePolicyV2'], sources: choices, cameras: [{ id: 'camera', label: 'Entrance' }],
  scopeAvailable: true, configurationAvailable: true, scopeKey: 'scope-a', authorityKey: 'owners-1', canEdit: true };
const ownerChoices: NonNullable<ResponsePolicyV2EditorProps['ownerChoices']> = {
  scopeKey: 'scope-a', authorityKey: 'owners-1', locations: [{ id: 'location', label: 'Entrance', location: makePolicy(names[0], names[1]).location }],
  notificationTypes: [{ id: 'response-type', label: 'Response type' }, { id: 'other-type', label: 'Other type' }],
  stageRoutes: [{ stageId: 'stage', choices: [{ id: 'route-a', label: 'Operations route' }] }],
  workflows: [{ workflowId: 'workflow', name: 'Named response', revision: 'revision-1', cameraIds: ['camera'],
    attendanceDueMs: 120000, acceptanceDueMs: 60000, reminderMs: 30000,
    principals: [{ id: 'owner', label: 'Authorized owner' }, { id: 'backup', label: 'Authorized backup' }] }],
};

function harness(policy = makePolicy(names[0], names[1])) {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'), root = createRoot(host), onSave = jest.fn(), onPublish = jest.fn(), onPreview = jest.fn(), onDraftChange = jest.fn();
  const render = async (overrides: Partial<ResponsePolicyV2EditorProps> = {}) => act(async () => root.render(
    <ResponsePolicyV2Editor {...base} ownerChoices={ownerChoices} policy={policy} onSave={onSave} onPublish={onPublish} onPreview={onPreview} onDraftChange={onDraftChange} {...overrides} />,
  ));
  const select = async (name: string, value: string) => act(async () => {
    const el = host.querySelector<HTMLSelectElement>(`select[aria-label="${name}"]`)!; el.value = value; el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const input = async (name: string, value: string) => act(async () => {
    const el = host.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const click = async (name: string) => act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === name)!.click());
  return { host, root, render, select, input, click, onSave, onPublish, onPreview, onDraftChange };
}

it.each([['wet-floor','crowd-density'], ['smoke','door-open']])('round-trips arbitrary catalog pair %s and %s without changing parent selector links', async (first, second) => {
  const h = harness(makePolicy(first, second)); await h.render();
  expect(h.host.textContent).toContain(first); expect(h.host.textContent).toContain(second);
  await h.select('Condition 1 timing unit', 'minutes');
  for (const minutes of ['2', '5', '10', '15', '7']) {
    await h.input('Condition 1 timing amount', minutes); await h.click('Save policy');
    const saved = h.onSave.mock.lastCall![0] as ResponsePolicyV2;
    expect(saved.stages[0].condition.root).toEqual({ kind: 'sequence', timing: { kind: 'within', durationMs: Number(minutes) * 60000 },
      children: [{ kind: 'occurrence', selectorId: 'source-0' }, { kind: 'occurrence', selectorId: 'source-1' }] });
  }
  await h.input('Condition 1 timing amount', '0'); await h.click('Save policy');
  expect((h.onSave.mock.lastCall![0] as ResponsePolicyV2).stages[0].condition.root).toMatchObject({ timing: { kind: 'unrestricted' } });
  await h.input('Condition 1 timing amount', ''); await h.click('Save policy');
  expect((h.onSave.mock.lastCall![0] as ResponsePolicyV2).stages[0].condition.root).toMatchObject({ timing: { kind: 'unrestricted' } });
  await act(async () => h.root.unmount());
});

it('keeps ordered minimum delay distinct from active duration and absence pending', async () => {
  const h = harness(); await h.render();
  await h.select('Condition 1 timing meaning', 'after_at_least'); await h.input('Condition 1 timing amount', '5000'); await h.click('Save policy');
  expect((h.onSave.mock.lastCall![0] as ResponsePolicyV2).stages[0].condition.root).toMatchObject({ kind: 'sequence', timing: { kind: 'after_at_least', durationMs: 5000 } });
  await h.select('Condition 1 kind', 'duration'); await h.input('Condition 1 timing amount', '5000'); await h.click('Save policy');
  expect((h.onSave.mock.lastCall![0] as ResponsePolicyV2).stages[0].condition.root).toMatchObject({ kind: 'duration', timing: { kind: 'active_for', durationMs: 5000 } });
  await h.select('Condition 1 kind', 'absence');
  expect(h.host.textContent).toContain('Pending: an absence needs a deadline');
  await h.click('Save policy');
  expect((h.onSave.mock.lastCall![0] as ResponsePolicyV2).stages[0].condition.root).toMatchObject({ kind: 'absence', timing: { kind: 'unrestricted' }, triggerSelectorId: 'source-0', missingSelectorId: 'source-1' });
  await act(async () => h.root.unmount());
});

it('keeps all, any, overlapping states and nested conditions distinct', async () => {
  const h = harness(); await h.render();
  for (const kind of ['all','any','overlapping_states']) {
    await h.select('Condition 1 kind', kind); await h.click('Save policy');
    expect((h.onSave.mock.lastCall![0] as ResponsePolicyV2).stages[0].condition.root.kind).toBe(kind);
  }
  await h.select('Condition 1 kind', 'all'); await h.select('Condition 1.1 kind', 'any'); await h.click('Save policy');
  expect((h.onSave.mock.lastCall![0] as ResponsePolicyV2).stages[0].condition.root).toMatchObject({ kind: 'all', children: [{ kind: 'any', children: [{ selectorId: 'source-0' }, { selectorId: 'source-1' }] }, { selectorId: 'source-1' }] });
  await act(async () => h.root.unmount());
});

it('uses catalog keys and semantic revisions and explains an unavailable source without blocking a draft', async () => {
  const h = harness(); await h.render();
  await h.select('Source 1 type', 'smoke'); await h.click('Save policy');
  expect((h.onSave.mock.lastCall![0] as ResponsePolicyV2).selectors[0]).toMatchObject({ id: 'source-0', kind: 'alert_type', sourceId: 'smoke', sourceRevision: 'a'.repeat(64) });
  await h.render({ sources: choices.map(item => item.id === 'smoke' ? { ...item, available: false, reason: 'Detector not configured' } : item) });
  expect(h.host.textContent).toContain('Detector not configured');
  await h.click('Save policy'); await h.click('Preview'); await h.click('Publish');
  expect(h.onSave).toHaveBeenCalledTimes(2); expect(h.onPreview).toHaveBeenCalledTimes(1); expect(h.onPublish).not.toHaveBeenCalled();
  await act(async () => h.root.unmount());
});

it('requires an explicit owner revision refresh before publication', async () => {
  const h = harness(); await h.render({ sources: choices.map(item => item.id === 'wet-floor' ? { ...item, sourceRevision: 'b'.repeat(64) } : item) });
  expect(h.host.textContent).toContain('This alert type changed');
  await h.click('Publish'); expect(h.onPublish).not.toHaveBeenCalled();
  await h.click('Use current type revision'); await h.click('Publish');
  expect((h.onPublish.mock.lastCall![0] as ResponsePolicyV2).selectors[0]).toMatchObject({ sourceId: 'wet-floor', sourceRevision: 'b'.repeat(64) });
  await act(async () => h.root.unmount());
});

it.each(['absent', 'ambiguous', 'stale-location', 'wrong-site', 'wrong-id', 'wrong-kind', 'stale-authority'])('blocks publication for %s location authority but preserves draft save', async kind => {
  const h = harness();
  const location = ownerChoices.locations[0];
  const current = kind === 'absent' ? undefined : kind === 'ambiguous' ? { ...ownerChoices, locations: [location, location] } :
    kind === 'stale-location' ? { ...ownerChoices, locations: [{ ...location, location: { ...location.location, revision: 'old' } }] } :
    kind === 'wrong-site' ? { ...ownerChoices, locations: [{ ...location, location: { ...location.location, siteId: 'other-site' } }] } :
    kind === 'wrong-id' ? { ...ownerChoices, locations: [{ ...location, location: { ...location.location, id: 'other-location' } }] } :
    kind === 'wrong-kind' ? { ...ownerChoices, locations: [{ ...location, location: { ...location.location, kind: 'floor' as const } }] } :
    { ...ownerChoices, authorityKey: 'owners-old' };
  await h.render({ ownerChoices: current });
  expect(h.host.textContent).toContain('selected location needs current authorization');
  await h.click('Save policy'); await h.click('Publish');
  expect(h.onSave).toHaveBeenCalledTimes(1); expect(h.onPublish).not.toHaveBeenCalled();
  await act(async () => h.root.unmount());
});

it.each([
  { label: 'duplicate selected cameras', selected: ['camera', 'camera'], owner: ['camera', 'other'] },
  { label: 'duplicate owner cameras', selected: ['camera', 'other'], owner: ['camera', 'camera'] },
  { label: 'changed owner cameras', selected: ['camera'], owner: ['other'] },
])('blocks publication for $label without changing the saved draft', async ({ selected, owner }) => {
  const original = makePolicy(names[0], names[1]);
  const policy = { ...original, selectors: original.selectors.map((item, index) => index === 0 ? { ...item, registryIds: selected } : item) };
  const h = harness(policy);
  await h.render({ cameras: [{ id: 'camera', label: 'Entrance' }, { id: 'other', label: 'Other' }],
    sources: choices.map(item => item.id === 'wet-floor' ? { ...item, registryIds: owner } : item) });
  await h.click('Save policy'); await h.click('Publish');
  expect(h.onSave).toHaveBeenCalledTimes(1); expect(h.onPublish).not.toHaveBeenCalled();
  expect((h.onSave.mock.lastCall![0] as ResponsePolicyV2).selectors[0].registryIds).toEqual(selected);
  await act(async () => h.root.unmount());
});

it('adds owner-selected catalog types with exact authorized camera bindings and rejects a foreign binding', async () => {
  const policy = { ...makePolicy(names[0], names[1]), selectors: [] };
  const h = harness(policy); await h.render();
  await h.select('Add alert type', JSON.stringify(['wet-floor', 'operational'])); await h.click('Add type');
  await h.select('Add alert type', JSON.stringify(['crowd-density', 'operational'])); await h.click('Add type');
  const next = h.onDraftChange.mock.lastCall![0] as ResponsePolicyV2;
  expect(next.selectors).toEqual([
    expect.objectContaining({ id: 'selector-1', sourceId: 'wet-floor', sourceRevision: 'a'.repeat(64), registryIds: ['camera'] }),
    expect.objectContaining({ id: 'selector-2', sourceId: 'crowd-density', sourceRevision: 'a'.repeat(64), registryIds: ['camera'] }),
  ]);
  await h.render({ sources: choices.map(item => item.id === 'smoke' ? { ...item, registryIds: ['foreign'] } : item) });
  await h.select('Add alert type', JSON.stringify(['smoke', 'operational'])); await h.click('Add type');
  expect(h.onDraftChange).toHaveBeenCalledTimes(2);
  await act(async () => h.root.unmount());
});

it('keeps referenced sources and removes an unused owner-selected source', async () => {
  const h = harness(); await h.render();
  expect(Array.from(h.host.querySelectorAll('button')).find(button => button.textContent === 'Remove source 1')?.disabled).toBe(true);
  await h.select('Add alert type', JSON.stringify(['smoke', 'operational'])); await h.click('Add type');
  await h.click('Remove source 3'); await h.click('Save policy');
  const saved = h.onSave.mock.lastCall![0] as ResponsePolicyV2;
  expect(saved.selectors.map(item => item.sourceId)).toEqual(['wet-floor', 'crowd-density']);
  expect(saved.stages[0].condition.root).toMatchObject({ children: [{ selectorId: 'source-0' }, { selectorId: 'source-1' }] });
  await act(async () => h.root.unmount());
});

it('adds a later response stage without changing the source types', async () => {
  const h = harness(); await h.render(); await h.click('Add stage');
  await h.select('Stage 2 severity', 'critical'); await h.select('Stage 2 prerequisites', 'stage'); await h.click('Save policy');
  const saved = h.onSave.mock.lastCall![0] as ResponsePolicyV2;
  expect(saved.selectors.map(item => item.sourceId)).toEqual(['wet-floor', 'crowd-density']);
  expect(saved.stages[1]).toMatchObject({ severity: 'critical', requires: ['stage'], condition: { kind: 'expression', version: 2, root: { kind: 'occurrence', selectorId: 'source-0' } } });
  await act(async () => h.root.unmount());
});

it('withholds actions without capability, current configuration or scope and emits nothing on scope change', async () => {
  const h = harness(); await h.render({ supportedPolicySchemas: undefined });
  expect(h.host.textContent).toContain('server advertises support'); await h.click('Save policy'); await h.click('Preview'); expect(h.onSave).not.toHaveBeenCalled(); expect(h.onPreview).not.toHaveBeenCalled();
  await h.render({ configurationAvailable: false }); await h.click('Publish'); expect(h.onPublish).not.toHaveBeenCalled();
  await h.click('Save policy'); await h.click('Preview'); expect(h.onSave).toHaveBeenCalledTimes(1); expect(h.onPreview).toHaveBeenCalledTimes(1);
  await h.render({ cameras: [] }); expect(h.host.textContent).toContain('unavailable for the current scope'); expect(h.onDraftChange).not.toHaveBeenCalled();
  await h.render({ scopeAvailable: false, scopeKey: 'scope-b' }); expect(h.host.textContent).toContain('unavailable for the current scope'); expect(h.onDraftChange).not.toHaveBeenCalled();
  await act(async () => h.root.unmount());
});

it('saves and reopens the selected response type, occasions and authorized route without substituting a source type', async () => {
  const h = harness(); await h.render({ ownerChoices });
  await h.select('Response alert type', 'response-type'); await h.select('Notification mode', 'override');
  for (const label of ['Initial', 'Escalation']) await act(async () => {
    Array.from(h.host.querySelectorAll('label')).find(item => item.textContent === label)!.querySelector('input')!.click();
  });
  await h.select('Stage 1 notification routes', 'route-a'); await h.click('Save policy');
  const saved = h.onSave.mock.lastCall![0] as ResponsePolicyV2;
  expect(saved.notifications).toEqual({ mode: 'override', responseTypeKey: 'response-type', occasions: ['initial', 'escalation'] });
  expect(saved.stages[0].routeRefs).toEqual(['route-a']); expect(saved.selectors.map(item => item.sourceId)).toEqual(['wet-floor', 'crowd-density']);
  await h.click('Publish'); expect(h.onPublish).not.toHaveBeenCalled();
  await h.render({ ownerChoices, selectionValidation: { scopeKey: 'scope-a', authorityKey: 'owners-1', policyJson: JSON.stringify(saved),
    allowedNotificationTypeIds: ['response-type'], allowedRoutesByStage: [{ stageId: 'stage', refs: ['route-a'] }], staffSelectionValid: false } });
  await h.click('Publish'); expect(h.onPublish).toHaveBeenCalledTimes(1);
  expect(saved).not.toHaveProperty('authorityKey'); expect(saved).not.toHaveProperty('selectionValidation');
  await h.render({ ownerChoices: { ...ownerChoices, stageRoutes: [{ stageId: 'stage', choices: [] }] }, selectionValidation: { scopeKey: 'scope-a', authorityKey: 'owners-1', policyJson: JSON.stringify(saved),
    allowedNotificationTypeIds: ['response-type'], allowedRoutesByStage: [{ stageId: 'stage', refs: ['route-a'] }], staffSelectionValid: false } });
  await h.click('Publish'); expect(h.onPublish).toHaveBeenCalledTimes(1);
  await h.render({ ownerChoices: { ...ownerChoices, authorityKey: 'owners-2' }, selectionValidation: { scopeKey: 'scope-a', authorityKey: 'owners-1', policyJson: JSON.stringify(saved),
    allowedNotificationTypeIds: ['response-type'], allowedRoutesByStage: [{ stageId: 'stage', refs: ['route-a'] }], staffSelectionValid: false } });
  await h.click('Publish'); expect(h.onPublish).toHaveBeenCalledTimes(1);
  await act(async () => h.root.unmount());
  const reopened = harness(saved); await reopened.render({ ownerChoices });
  expect(reopened.host.querySelector<HTMLSelectElement>('select[aria-label="Response alert type"]')?.value).toBe('response-type');
  expect(reopened.host.querySelector<HTMLSelectElement>('select[aria-label="Notification mode"]')?.value).toBe('override');
  await act(async () => reopened.root.unmount());
});

it('uses named workflow choices and fences publication on exact current staff authorization', async () => {
  const h = harness(); await h.render({ ownerChoices });
  await h.select('Existing task workflow', 'workflow'); await h.select('Responsible staff', 'owner'); await h.select('Backup staff', 'backup');
  await h.click('Use staff workflow'); await h.click('Save policy');
  const saved = h.onSave.mock.lastCall![0] as ResponsePolicyV2;
  expect(saved.followUp).toMatchObject({ workflowId: 'workflow', taskPolicyRevision: 'revision-1', ownerId: 'owner', backupId: 'backup', acceptanceDueMs: 60000, attendanceDueMs: 120000, reminderMs: 30000 });
  await h.render({ ownerChoices, selectionValidation: { scopeKey: 'scope-a', authorityKey: 'owners-1', policyJson: JSON.stringify(saved),
    allowedNotificationTypeIds: [], allowedRoutesByStage: [], staffSelectionValid: true } });
  await h.click('Publish'); expect(h.onPublish).toHaveBeenCalledTimes(1);
  await h.render({ ownerChoices, selectionValidation: { scopeKey: 'scope-b', authorityKey: 'owners-1', policyJson: JSON.stringify(saved),
    allowedNotificationTypeIds: [], allowedRoutesByStage: [], staffSelectionValid: true } });
  await h.click('Publish'); expect(h.onPublish).toHaveBeenCalledTimes(1);
  await act(async () => h.root.unmount());
  const reopened = harness(saved); await reopened.render({ ownerChoices });
  expect(reopened.host.querySelector<HTMLSelectElement>('select[aria-label="Existing task workflow"]')?.value).toBe('workflow');
  expect(reopened.host.textContent).toContain('Authorized owner');
  await act(async () => reopened.root.unmount());
});

it('does not show spoofed ambiguous staff labels or publish a revoked owner selection', async () => {
  const policy = { ...makePolicy(names[0], names[1]), followUp: { workflow: 'operations_ledger' as const, workflowId: 'workflow',
    taskPolicyRevision: 'revision-1', ownerId: 'owner', attendanceDueMs: 120000, verificationRequired: true } };
  const h = harness(policy);
  const duplicate = { ...ownerChoices, workflows: [{ ...ownerChoices.workflows[0], principals: [
    { id: 'owner', label: 'False owner one' }, { id: 'owner', label: 'False owner two' },
  ] }] };
  await h.render({ ownerChoices: duplicate, selectionValidation: { scopeKey: 'scope-a', authorityKey: 'owners-1', policyJson: JSON.stringify(policy),
    allowedNotificationTypeIds: [], allowedRoutesByStage: [], staffSelectionValid: false } });
  expect(h.host.textContent).not.toContain('False owner one'); expect(h.host.textContent).not.toContain('False owner two');
  await h.click('Publish'); expect(h.onPublish).not.toHaveBeenCalled(); await h.click('Save policy'); expect(h.onSave).toHaveBeenCalledTimes(1);
  await act(async () => h.root.unmount());
});
