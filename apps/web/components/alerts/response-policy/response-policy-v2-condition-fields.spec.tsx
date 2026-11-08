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
  scopeAvailable: true, configurationAvailable: true, scopeKey: 'scope-a', canEdit: true };

function harness(policy = makePolicy(names[0], names[1])) {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'), root = createRoot(host), onSave = jest.fn(), onPublish = jest.fn(), onPreview = jest.fn(), onDraftChange = jest.fn();
  const render = async (overrides: Partial<ResponsePolicyV2EditorProps> = {}) => act(async () => root.render(
    <ResponsePolicyV2Editor {...base} policy={policy} onSave={onSave} onPublish={onPublish} onPreview={onPreview} onDraftChange={onDraftChange} {...overrides} />,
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

it('withholds actions without capability, current configuration or scope and emits nothing on scope change', async () => {
  const h = harness(); await h.render({ supportedPolicySchemas: undefined });
  expect(h.host.textContent).toContain('server advertises support'); await h.click('Save policy'); await h.click('Preview'); expect(h.onSave).not.toHaveBeenCalled(); expect(h.onPreview).not.toHaveBeenCalled();
  await h.render({ configurationAvailable: false }); await h.click('Publish'); expect(h.onPublish).not.toHaveBeenCalled();
  await h.click('Save policy'); await h.click('Preview'); expect(h.onSave).toHaveBeenCalledTimes(1); expect(h.onPreview).toHaveBeenCalledTimes(1);
  await h.render({ cameras: [] }); expect(h.host.textContent).toContain('unavailable for the current scope'); expect(h.onDraftChange).not.toHaveBeenCalled();
  await h.render({ scopeAvailable: false, scopeKey: 'scope-b' }); expect(h.host.textContent).toContain('unavailable for the current scope'); expect(h.onDraftChange).not.toHaveBeenCalled();
  await act(async () => h.root.unmount());
});
