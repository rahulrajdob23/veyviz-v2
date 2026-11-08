/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { TextEncoder } from 'node:util';
import type { ResponsePolicyV1 } from '@veyviz/contracts/dist/response-policy-v1';
import { ResponsePolicyWorkspace } from './response-policy-workspace';
import { classifiedDraftChoices, describeCameraPolicy, describeCameraV2Policy } from './response-policy-camera-workspace';
import { listPolicies, PolicyRequestError, previewPolicyWithoutEvents, previewHypotheticalOccurrence, previewHypotheticalOccurrences, readPolicy, savePolicy } from './response-policy-client';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let scope = 'tenant:user:session';
let permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => scope }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: { roles: ['admin'], permissions, scopedPermissions: [] }, loading: false, error: null }) }));
jest.mock('./response-policy-client', () => ({ ...jest.requireActual('./response-policy-client'), listPolicies: jest.fn(), previewPolicyWithoutEvents: jest.fn(), previewHypotheticalOccurrence: jest.fn(), previewHypotheticalOccurrences: jest.fn(), readPolicy: jest.fn(), savePolicy: jest.fn() }));
if (!globalThis.TextEncoder) Object.defineProperty(globalThis, 'TextEncoder', { value: TextEncoder, configurable: true });

const policy: ResponsePolicyV1 = { schemaVersion: 'responsePolicyV1', tenantId: 'tenant', policyId: 'policy', revision: 1, state: 'draft', effectiveFrom: 0,
  location: { kind: 'camera', id: 'camera', siteId: 'site', revision: '1' }, selectors: [{ id: 's', kind: 'rule', sourceId: 'rule', domainClass: 'operational', registryIds: ['camera'] }],
  windowMs: 1000, freshnessMs: 1000, maxGapMs: 500, maxClockErrorMs: 0, allowedLatenessMs: 1000, maxSources: 1, crossClassReasons: [],
  stages: [{ id: 'stage', severity: 'high', requires: [], condition: { kind: 'occurrence', selectorId: 's' }, routeRefs: [] }], clear: 'manual', acknowledgement: 'record_only', cooldownMs: 0,
  inFlightRevision: 'pinned_until_case_close', withdrawal: 'suppress_actions_retain_case', staleEmergency: 'history_only' };
const choices = { locations: [{ id: 'loc', label: 'Entrance', location: policy.location }], sources: [{ id: 'rule', label: 'Queue', kind: 'rule' as const, domainClass: 'operational' as const }], cameras: [{ id: 'camera', label: 'Camera' }], routes: [] };

it('creates the first draft from an explicitly chosen classified source and retries the same command', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  let nextId = 0;
  Object.defineProperty(globalThis.crypto, 'randomUUID', { value: jest.fn(() => `id-${++nextId}`), configurable: true });
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [], nextCursor: '' }, runtimeAvailable: false });
  let submitted: ResponsePolicyV1;
  jest.mocked(savePolicy).mockImplementation(async (_scope, draft) => { if (draft.schemaVersion !== 'responsePolicyV1') throw new Error('Unexpected policy version'); submitted = draft; if (jest.mocked(savePolicy).mock.calls.length === 1) throw new Error('lost acknowledgement'); return { data: { hash: 'hash', revision: 1 }, runtimeAvailable: false }; });
  jest.mocked(readPolicy).mockImplementation(async () => ({ data: submitted, runtimeAvailable: false }));
  const catalog = { camera: { registryId: 'camera', siteId: 'site', name: 'Entrance' }, drawings: [{ geometryId: 'drawing',
    geometryRevisionId: 'geometry-rev',geometryHash:'owner-geometry-hash', calibrationVersion: 4, name: 'Entrance drawing', rules: [{ ruleId: 'rule', ruleRevisionId: 'rev', name: 'Queue',
      predicates: [{ predicateIndex: 0, predicate: { predicate: 'queue_depth' as const, comparison: 'gte' as const, value: 5, purpose: 'operational' as const } }] }] }] };
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace tenantId="tenant" createChoices={classifiedDraftChoices(catalog)} describePolicy={value => describeCameraPolicy(catalog, value)} />));
  const select = async (label: string, index: number) => { const el = Array.from(host.querySelectorAll('label')).find(item => item.textContent?.startsWith(label))!.querySelector('select')!;
    await act(async () => { el.value = el.options[index].value; el.dispatchEvent(new Event('change', { bubbles: true })); }); };
  const click = async (label: string) => { await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === label)!.click()); };
  expect(host.textContent).toContain('No response policies are available.');
  await select('Drawing and classified source', 1); await select('Condition', 1); await select('Severity', 3); await click('Create draft');
  await click('Add stage');
  const second = Array.from(host.querySelectorAll('fieldset')).find(item => item.querySelector('legend')?.textContent === 'Stage 2')!;
  const field = (name: string) => Array.from(second.querySelectorAll('label')).find(item => item.textContent?.startsWith(name))!;
  const chooseSecond = async (name: string, value: string) => { const el = field(name).querySelector('select')!;
    await act(async () => { el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); }); };
  await chooseSecond('Severity', 'critical'); await chooseSecond('Condition', 'duration');
  const duration = field('Minimum duration').querySelector('input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(duration, '300'); duration.dispatchEvent(new Event('input', { bubbles: true })); });
  const requires = field('Required earlier stages').querySelector('select')!;
  await act(async () => { requires.options[0].selected = true; requires.dispatchEvent(new Event('change', { bubbles: true })); });
  await click('Save draft'); await click('Save draft');
  const calls = jest.mocked(savePolicy).mock.calls;
  expect(calls).toHaveLength(2); expect(calls[0]).toEqual(calls[1]);
  expect(calls[0][1]).toMatchObject({ tenantId: 'tenant', state: 'draft', revision: 1, location: { id: 'drawing', revision: 'geometry-rev', siteId: 'site' },
    selectors: [{ sourceId: 'rule', domainClass: 'operational', registryIds: ['camera'], ruleRevisions: ['rev'], predicateIndex: 0 }] });
  expect(calls[0][1].stages).toEqual([
    expect.objectContaining({ id: 'stage-1', severity: 'high', requires: [], condition: { kind: 'occurrence', selectorId: calls[0][1].selectors[0].id } }),
    expect.objectContaining({ severity: 'critical', requires: ['stage-1'], condition: { kind: 'duration', selectorId: calls[0][1].selectors[0].id, minimumMs: 300000 } }),
  ]);
  expect(calls[0][2]).toBe(0); expect(host.textContent).toContain('Configuration saved. Policy execution is unavailable.');
  await act(async () => root.unmount());
});

it('hides creation without classified choices or configure access', async () => {
  jest.clearAllMocks();
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [], nextCursor: '' }, runtimeAvailable: false });
  const source = { label: 'Queue', location: policy.location, selector: { kind: 'rule' as const, sourceId: 'rule',
    domainClass: 'operational' as const, registryIds: ['camera'], ruleRevisions: ['rev'], predicateIndex: 0 } };
  const host = document.createElement('div'), root = createRoot(host);
  permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  await act(async () => root.render(<ResponsePolicyWorkspace tenantId="tenant" createChoices={[]} />));
  expect(host.textContent).toContain('Classified drawing sources are unavailable');
  expect(host.querySelector('legend')?.textContent).not.toBe('Create draft');
  permissions = ['alerts.response_policies.read'];
  await act(async () => root.render(<ResponsePolicyWorkspace tenantId="tenant" createChoices={[source]} />));
  expect(host.querySelector('legend')?.textContent).not.toBe('Create draft');
  await act(async () => root.unmount()); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
});

it('loads, keeps the edited draft after failure and retries the identical command before readback', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(globalThis.crypto, 'randomUUID', { value: jest.fn(() => 'command-one'), configurable: true });
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValueOnce({ data: policy, runtimeAvailable: false }).mockResolvedValueOnce({ data: { ...policy, revision: 2, maxGapMs: 600 }, runtimeAvailable: false });
  jest.mocked(savePolicy).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: { hash: 'hash', revision: 2 }, runtimeAvailable: false });
  const host = document.createElement('div'); const root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  const button = (label: string) => Array.from(host.querySelectorAll('button')).find((item) => item.textContent === label)!;
  await act(async () => button('Queue response').click());
  expect(host.textContent).toContain('Policy execution is unavailable.');
  const input = Array.from(host.querySelectorAll('label')).find((label) => label.textContent?.includes('Maximum evidence gap'))!.querySelector('input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '0.6'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => button('Save draft').click());
  expect(host.textContent).toContain('Your draft is retained');
  expect(Array.from(host.querySelectorAll('label')).find((label) => label.textContent?.includes('Maximum evidence gap'))!.querySelector('input')!.value).toBe('0.6');
  await act(async () => button('Save draft').click());
  const calls = jest.mocked(savePolicy).mock.calls;
  expect(calls).toHaveLength(2);
  expect(calls[0]).toEqual(calls[1]);
  expect(calls[0][1]).toMatchObject({ revision: 2, maxGapMs: 600 });
  expect(calls[0].slice(2, 4)).toEqual([1, 'command-one']);
  expect(host.textContent).toContain('Configuration saved. Policy execution is unavailable.');
  await act(async () => root.unmount());
});

it('shows capability from the selected owner readback and clears it for an edited draft', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValue({ data: policy, runtimeAvailable: true });
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  expect(host.textContent).toContain('Execution capability has not been checked for this configuration.');
  await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Queue response')!.click());
  expect(host.textContent).toContain('Execution capability is available for this configuration.');
  const input = Array.from(host.querySelectorAll('label')).find(label => label.textContent?.includes('Maximum evidence gap'))!.querySelector('input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '0.6'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(host.textContent).toContain('Execution capability has not been checked for this configuration.');
  expect(host.textContent).not.toContain('Execution capability is available for this configuration.');
  await act(async () => root.unmount());
});

it('does not load without read permission or synthesize missing catalog labels', async () => {
  jest.clearAllMocks(); permissions = [];
  const host = document.createElement('div'); const root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace />));
  expect(jest.mocked(listPolicies)).not.toHaveBeenCalled();
  expect(host.textContent).toContain('unavailable for your current access');
  permissions = ['alerts.response_policies.read'];
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  await act(async () => root.render(<ResponsePolicyWorkspace />));
  expect(host.textContent).toContain('policy names are unavailable');
  expect(Array.from(host.querySelectorAll('button')).some((item) => item.textContent === policy.policyId)).toBe(false);
  await act(async () => root.unmount()); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
});

it('conceals a denied draft, then retains it and the command after access is rechecked', async () => {
  jest.clearAllMocks();
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValue({ data: policy, runtimeAvailable: false });
  jest.mocked(savePolicy).mockRejectedValue(new PolicyRequestError(403));
  const host = document.createElement('div'); const root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  const button = (label: string) => Array.from(host.querySelectorAll('button')).find((item) => item.textContent === label)!;
  await act(async () => button('Queue response').click());
  await act(async () => button('Save draft').click());
  expect(host.textContent).toContain('Your draft is retained');
  expect(host.textContent).not.toContain('Queue response');
  await act(async () => button('Retry access').click());
  expect(host.querySelector('[aria-label="Response policy editor"]')).not.toBeNull();
  await act(async () => button('Save draft').click());
  expect(jest.mocked(savePolicy).mock.calls[0]).toEqual(jest.mocked(savePolicy).mock.calls[1]);
  await act(async () => root.unmount());
});

it('conceals a draft during an access change and reauthorizes before displaying it again', async () => {
  jest.clearAllMocks();
  jest.mocked(listPolicies).mockResolvedValueOnce({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValue({ data: policy, runtimeAvailable: false });
  const host = document.createElement('div'); const root = createRoot(host);
  const render = async () => { await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />)); };
  await render();
  await act(async () => Array.from(host.querySelectorAll('button')).find((item) => item.textContent === 'Queue response')!.click());
  const input = Array.from(host.querySelectorAll('label')).find((label) => label.textContent?.includes('Maximum evidence gap'))!.querySelector('input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '0.6'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  permissions = []; await render();
  expect(host.querySelector('[aria-label="Response policy editor"]')).toBeNull();
  let resolve!: (value: Awaited<ReturnType<typeof listPolicies>>) => void;
  jest.mocked(listPolicies).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure']; await render();
  expect(host.querySelector('[aria-label="Response policy editor"]')).toBeNull();
  await act(async () => resolve({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false }));
  const restored = Array.from(host.querySelectorAll('label')).find((label) => label.textContent?.includes('Maximum evidence gap'))!.querySelector('input')!;
  expect(restored.value).toBe('0.6');
  scope = 'other:user:session';
  jest.mocked(listPolicies).mockResolvedValueOnce({ data: { policies: [], nextCursor: '' }, runtimeAvailable: false });
  await render();
  expect(host.querySelector('[aria-label="Response policy editor"]')).toBeNull();
  await act(async () => root.unmount()); scope = 'tenant:user:session';
});

it('retains the draft but conceals it while the selected camera scope is unavailable', async () => {
  jest.clearAllMocks();
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValue({ data: policy, runtimeAvailable: false });
  const host = document.createElement('div'); const root = createRoot(host); let enabled = true;
  const render = async () => { await act(async () => root.render(<ResponsePolicyWorkspace enabled={enabled} choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />)); };
  await render();
  await act(async () => Array.from(host.querySelectorAll('button')).find((item) => item.textContent === 'Queue response')!.click());
  const input = Array.from(host.querySelectorAll('label')).find((label) => label.textContent?.includes('Maximum evidence gap'))!.querySelector('input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '0.6'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  enabled = false; await render();
  expect(host.querySelector('[aria-label="Response policy editor"]')).toBeNull();
  enabled = true; await render();
  const restored = Array.from(host.querySelectorAll('label')).find((label) => label.textContent?.includes('Maximum evidence gap'))!.querySelector('input')!;
  expect(restored.value).toBe('0.6');
  await act(async () => root.unmount());
});

it('saves edits to a published configuration as a new draft rather than publishing implicitly', async () => {
  jest.clearAllMocks();
  const published: ResponsePolicyV1 = { ...policy, state: 'published' };
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [published], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValueOnce({ data: published, runtimeAvailable: false }).mockResolvedValueOnce({ data: { ...published, state: 'draft', revision: 2 }, runtimeAvailable: false });
  jest.mocked(savePolicy).mockResolvedValue({ data: { hash: 'hash', revision: 2 }, runtimeAvailable: false });
  const host = document.createElement('div'); const root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  await act(async () => Array.from(host.querySelectorAll('button')).find((item) => item.textContent === 'Queue response')!.click());
  await act(async () => Array.from(host.querySelectorAll('button')).find((item) => item.textContent === 'Save draft')!.click());
  expect(jest.mocked(savePolicy)).toHaveBeenCalledWith(scope, expect.objectContaining({ state: 'draft', revision: 2 }), 1, expect.any(String));
  await act(async () => root.unmount());
});

it('keeps similarly described authorized policies selectable without displaying identifiers', async () => {
  jest.clearAllMocks();
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [{ ...policy, policyId: 'private-b' }, { ...policy, policyId: 'private-a' }], nextCursor: '' }, runtimeAvailable: false });
  const host = document.createElement('div'); const root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace describePolicy={() => ({ label: 'Entrance · Occurrence high', choices })} />));
  expect(host.textContent).toContain('Entrance · Occurrence high (1)');
  expect(host.textContent).toContain('Entrance · Occurrence high (2)');
  expect(host.textContent).not.toContain('private-a');
  expect(host.textContent).not.toContain('private-b');
  await act(async () => root.unmount());
});

it('does not present a partial list as complete', async () => {
  jest.clearAllMocks();
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [], nextCursor: 'more' }, runtimeAvailable: false });
  const host = document.createElement('div'); const root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace />));
  expect(host.textContent).toContain('Additional policies are unavailable');
  expect(host.textContent).not.toContain('No response policies are available');
  await act(async () => root.unmount());
});


it('previews without events and suppresses a late result after access is revoked', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValue({ data: policy, runtimeAvailable: false });
  const result = { data: { state: {}, reasons: [{ stageId: 'stage', state: 'unknown' as const, code: 'source_unknown', factIds: [] }], decisions: [], externalEffects: 0 as const,
    recipientCounts: { state: 'unavailable' as const, reason: 'I4_readonly_resolver_not_installed' as const } }, runtimeAvailable: false as const };
  jest.mocked(previewPolicyWithoutEvents).mockResolvedValueOnce(result);
  const host = document.createElement('div'), root = createRoot(host);
  const render = async () => { await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />)); };
  const click = async (label: string) => { await act(async () => Array.from(host.querySelectorAll('button')).find((item) => item.textContent === label)!.click()); };
  try {
    await render(); await click('Queue response'); await click('Preview without input');
    expect(jest.mocked(previewPolicyWithoutEvents)).toHaveBeenCalledWith(scope, policy, expect.any(Number), expect.any(AbortSignal));
    expect(host.textContent).toContain('No test events supplied'); expect(host.textContent).toContain('unknown — The required source evidence is unavailable.');
    let resolve!: (value: typeof result) => void;
    jest.mocked(previewPolicyWithoutEvents).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    await click('Preview without input'); permissions = []; await render();
    await act(async () => resolve(result));
    expect(host.textContent).not.toContain('source_unknown'); expect(host.textContent).toContain('unavailable for your current access');
  } finally { await act(async () => root.unmount()); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure']; }
});


it('explicitly publishes a new configuration revision and reloads it without claiming execution', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  Object.defineProperty(globalThis.crypto, 'randomUUID', { value: () => 'publish-command', configurable: true });
  const published: ResponsePolicyV1 = { ...policy, state: 'published', revision: 2 };
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValueOnce({ data: policy, runtimeAvailable: false }).mockResolvedValueOnce({ data: published, runtimeAvailable: false });
  jest.mocked(savePolicy).mockResolvedValue({ data: { hash: 'hash', revision: 2 }, runtimeAvailable: false });
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  const click = async (label: string) => { await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === label)!.click()); };
  await click('Queue response'); await click('Publish configuration');
  expect(jest.mocked(savePolicy)).toHaveBeenCalledWith(scope, published, 1, 'publish-command');
  expect(jest.mocked(readPolicy)).toHaveBeenLastCalledWith(scope, policy.policyId);
  expect(host.textContent).toContain('Configuration published. Policy execution is unavailable.');
  expect(host.textContent).toContain('Configuration status: Published');
  await act(async () => root.unmount());
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [published], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValue({ data: published, runtimeAvailable: false });
  const reloaded = createRoot(host);
  await act(async () => reloaded.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Queue response')!.click());
  expect(host.textContent).toContain('Configuration status: Published');
  expect(host.textContent).toContain('Policy execution is unavailable.');
  await act(async () => reloaded.unmount());
});

it('retries an uncertain publication with the same body and blocks switching actions', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  Object.defineProperty(globalThis.crypto, 'randomUUID', { value: () => 'publish-command', configurable: true });
  const published: ResponsePolicyV1 = { ...policy, state: 'published', revision: 2 };
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValueOnce({ data: policy, runtimeAvailable: false }).mockResolvedValueOnce({ data: published, runtimeAvailable: false });
  jest.mocked(savePolicy).mockRejectedValueOnce(new Error('lost acknowledgement')).mockResolvedValueOnce({ data: { hash: 'hash', revision: 2 }, runtimeAvailable: false });
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  const button = (label: string) => Array.from(host.querySelectorAll('button')).find(item => item.textContent === label)!;
  await act(async () => button('Queue response').click()); await act(async () => button('Publish configuration').click());
  expect(host.textContent).toContain('Could not confirm the save');
  expect(button('Save draft').disabled).toBe(true); expect(button('Queue response').disabled).toBe(true);
  expect(host.querySelector<HTMLInputElement>('input[type="number"]')?.matches(':disabled')).toBe(true);
  await act(async () => button('Publish configuration').click());
  expect(jest.mocked(savePolicy).mock.calls).toHaveLength(2);
  expect(jest.mocked(savePolicy).mock.calls[0]).toEqual(jest.mocked(savePolicy).mock.calls[1]);
  expect(host.textContent).toContain('Configuration published. Policy execution is unavailable.');
  await act(async () => root.unmount());
});

it('does not publish after configure permission is revoked', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValue({ data: policy, runtimeAvailable: false });
  const host = document.createElement('div'), root = createRoot(host);
  const render = async () => { await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />)); };
  await render(); await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Queue response')!.click());
  permissions = ['alerts.response_policies.read']; await render();
  const publish = Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Publish configuration');
  expect(publish?.matches(':disabled')).toBe(true); await act(async () => publish?.click());
  expect(savePolicy).not.toHaveBeenCalled();
  await act(async () => root.unmount()); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
});

it('does not claim publication when the owner rejects validation', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValue({ data: policy, runtimeAvailable: false });
  jest.mocked(savePolicy).mockRejectedValue(new PolicyRequestError(503));
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Queue response')!.click());
  await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Publish configuration')!.click());
  expect(host.textContent).toContain('Could not confirm the save'); expect(host.textContent).not.toContain('Configuration published.');
  await act(async () => root.unmount());
});


it('lets the author correct a definitively rejected configuration and submit a new command', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  let counter = 0; Object.defineProperty(globalThis.crypto, 'randomUUID', { value: () => `command-${++counter}`, configurable: true });
  const corrected: ResponsePolicyV1 = { ...policy, revision: 2, maxGapMs: 600 };
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValueOnce({ data: policy, runtimeAvailable: false }).mockResolvedValueOnce({ data: corrected, runtimeAvailable: false });
  jest.mocked(savePolicy).mockRejectedValueOnce(new PolicyRequestError(400)).mockResolvedValueOnce({ data: { hash: 'hash', revision: 2 }, runtimeAvailable: false });
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  const button = (name: string) => Array.from(host.querySelectorAll('button')).find(item => item.textContent === name)!;
  await act(async () => button('Queue response').click()); await act(async () => button('Save draft').click());
  expect(host.textContent).toContain('configuration was not accepted');
  const input = Array.from(host.querySelectorAll('label')).find(item => item.textContent?.includes('Maximum evidence gap'))!.querySelector('input')!;
  expect(input.matches(':disabled')).toBe(false);
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '0.6'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => button('Save draft').click());
  expect(jest.mocked(savePolicy).mock.calls).toHaveLength(2);
  expect(jest.mocked(savePolicy).mock.calls[0][3]).not.toBe(jest.mocked(savePolicy).mock.calls[1][3]);
  expect(jest.mocked(savePolicy).mock.calls[1][1]).toMatchObject({ state: 'draft', revision: 2, maxGapMs: 600 });
  expect(host.textContent).toContain('Configuration saved. Policy execution is unavailable.');
  await act(async () => root.unmount());
});

it('reads the current version after conflict and requires an explicit discard before a new write', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  let counter = 0; Object.defineProperty(globalThis.crypto, 'randomUUID', { value: () => `command-${++counter}`, configurable: true });
  const current: ResponsePolicyV1 = { ...policy, revision: 2, maxGapMs: 600 };
  const saved: ResponsePolicyV1 = { ...current, revision: 3, maxGapMs: 700, state: 'draft' };
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValueOnce({ data: policy, runtimeAvailable: false }).mockResolvedValueOnce({ data: current, runtimeAvailable: false }).mockResolvedValueOnce({ data: saved, runtimeAvailable: false });
  jest.mocked(savePolicy).mockRejectedValueOnce(new PolicyRequestError(409)).mockResolvedValueOnce({ data: { hash: 'hash', revision: 3 }, runtimeAvailable: false });
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  const button = (name: string) => Array.from(host.querySelectorAll('button')).find(item => item.textContent === name)!;
  await act(async () => button('Queue response').click()); await act(async () => button('Publish configuration').click());
  expect(jest.mocked(readPolicy)).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain('Your draft is retained for review');
  expect(button('Publish configuration').matches(':disabled')).toBe(true);
  await act(async () => button('Reload saved version (discard this draft)').click());
  const input = Array.from(host.querySelectorAll('label')).find(item => item.textContent?.includes('Maximum evidence gap'))!.querySelector('input')!;
  expect(input.value).toBe('0.6');
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '0.7'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => button('Save draft').click());
  expect(jest.mocked(savePolicy).mock.calls[1][1]).toMatchObject({ revision: 3, maxGapMs: 700, state: 'draft' });
  expect(jest.mocked(savePolicy).mock.calls[1][2]).toBe(2);
  expect(jest.mocked(savePolicy).mock.calls[1][3]).not.toBe(jest.mocked(savePolicy).mock.calls[0][3]);
  await act(async () => root.unmount());
});

it('reconciles an opaque conflict only when current readback exactly matches the attempted publication', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  const published: ResponsePolicyV1 = { ...policy, revision: 2, state: 'published' };
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValueOnce({ data: policy, runtimeAvailable: false }).mockResolvedValueOnce({ data: published, runtimeAvailable: false });
  jest.mocked(savePolicy).mockRejectedValueOnce(new PolicyRequestError(409));
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Queue response')!.click());
  await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Publish configuration')!.click());
  expect(host.textContent).toContain('Configuration published. Policy execution is unavailable.');
  expect(host.textContent).not.toContain('discard this draft');
  await act(async () => root.unmount());
});


it('holds the same attempted publication when conflict readback is unavailable', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  Object.defineProperty(globalThis.crypto, 'randomUUID', { value: () => 'held-command', configurable: true });
  const published: ResponsePolicyV1 = { ...policy, revision: 2, state: 'published' };
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValueOnce({ data: policy, runtimeAvailable: false }).mockRejectedValueOnce(new PolicyRequestError(503)).mockResolvedValueOnce({ data: published, runtimeAvailable: false });
  jest.mocked(savePolicy).mockRejectedValueOnce(new PolicyRequestError(409)).mockResolvedValueOnce({ data: { hash: 'hash', revision: 2 }, runtimeAvailable: false });
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  const button = (name: string) => Array.from(host.querySelectorAll('button')).find(item => item.textContent === name)!;
  await act(async () => button('Queue response').click()); await act(async () => button('Publish configuration').click());
  expect(host.textContent).toContain('Could not confirm the saved configuration'); expect(button('Save draft').disabled).toBe(true);
  await act(async () => button('Publish configuration').click());
  expect(jest.mocked(savePolicy).mock.calls[0]).toEqual(jest.mocked(savePolicy).mock.calls[1]);
  await act(async () => root.unmount());
});

it('conceals a late conflict readback after permission is revoked', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  let finish!: (value: Awaited<ReturnType<typeof readPolicy>>) => void;
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValueOnce({ data: policy, runtimeAvailable: false }).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  jest.mocked(savePolicy).mockRejectedValueOnce(new PolicyRequestError(409));
  const host = document.createElement('div'), root = createRoot(host);
  const render = async () => { await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />)); };
  await render(); await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Queue response')!.click());
  await act(async () => { Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Publish configuration')!.click(); await Promise.resolve(); });
  permissions = []; await render();
  await act(async () => { finish({ data: { ...policy, revision: 2, state: 'published' }, runtimeAvailable: false }); await Promise.resolve(); });
  expect(host.querySelector('[aria-label="Response policy editor"]')).toBeNull();
  expect(host.textContent).not.toContain('Configuration published.');
  await act(async () => root.unmount()); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
});


it('holds the exact command when readback rejects after the save was confirmed', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  Object.defineProperty(globalThis.crypto, 'randomUUID', { value: () => 'confirmed-command', configurable: true });
  const published: ResponsePolicyV1 = { ...policy, revision: 2, state: 'published' };
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValueOnce({ data: policy, runtimeAvailable: false }).mockRejectedValueOnce(new PolicyRequestError(400)).mockResolvedValueOnce({ data: published, runtimeAvailable: false });
  jest.mocked(savePolicy).mockResolvedValue({ data: { hash: 'hash', revision: 2 }, runtimeAvailable: false });
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  const button = (name: string) => Array.from(host.querySelectorAll('button')).find(item => item.textContent === name)!;
  await act(async () => button('Queue response').click()); await act(async () => button('Publish configuration').click());
  expect(host.textContent).toContain('Could not confirm the save'); expect(button('Save draft').disabled).toBe(true);
  await act(async () => button('Publish configuration').click());
  expect(jest.mocked(savePolicy).mock.calls[0]).toEqual(jest.mocked(savePolicy).mock.calls[1]);
  expect(host.textContent).toContain('Configuration published. Policy execution is unavailable.');
  await act(async () => root.unmount());
});


it('does not discard an uncertain command when a later retry receives validation rejection', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  Object.defineProperty(globalThis.crypto, 'randomUUID', { value: () => 'uncertain-command', configurable: true });
  const published: ResponsePolicyV1 = { ...policy, revision: 2, state: 'published' };
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValueOnce({ data: policy, runtimeAvailable: false }).mockRejectedValueOnce(new PolicyRequestError(503)).mockResolvedValueOnce({ data: published, runtimeAvailable: false });
  jest.mocked(savePolicy).mockRejectedValueOnce(new Error('lost acknowledgement')).mockRejectedValueOnce(new PolicyRequestError(400)).mockResolvedValueOnce({ data: { hash: 'hash', revision: 2 }, runtimeAvailable: false });
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  const button = (name: string) => Array.from(host.querySelectorAll('button')).find(item => item.textContent === name)!;
  await act(async () => button('Queue response').click()); await act(async () => button('Publish configuration').click());
  await act(async () => button('Publish configuration').click());
  expect(host.textContent).toContain('Could not confirm the saved configuration'); expect(button('Save draft').disabled).toBe(true);
  await act(async () => button('Publish configuration').click());
  expect(jest.mocked(savePolicy).mock.calls[0]).toEqual(jest.mocked(savePolicy).mock.calls[1]);
  expect(jest.mocked(savePolicy).mock.calls[1]).toEqual(jest.mocked(savePolicy).mock.calls[2]);
  await act(async () => root.unmount());
});


it('holds the original command when conflict readback returns the same policy ID from another tenant', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  Object.defineProperty(globalThis.crypto, 'randomUUID', { value: () => 'tenant-held-command', configurable: true });
  const published: ResponsePolicyV1 = { ...policy, revision: 2, state: 'published' };
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValueOnce({ data: policy, runtimeAvailable: false }).mockResolvedValueOnce({ data: { ...published, tenantId: 'foreign-tenant', revision: 99 }, runtimeAvailable: false }).mockResolvedValueOnce({ data: published, runtimeAvailable: false });
  jest.mocked(savePolicy).mockRejectedValueOnce(new PolicyRequestError(409)).mockResolvedValueOnce({ data: { hash: 'hash', revision: 2 }, runtimeAvailable: false });
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace tenantId="tenant" choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  const button = (name: string) => Array.from(host.querySelectorAll('button')).find(item => item.textContent === name)!;
  await act(async () => button('Queue response').click()); await act(async () => button('Publish configuration').click());
  expect(host.textContent).toContain('Could not confirm the saved configuration');
  expect(host.textContent).not.toContain('foreign-tenant'); expect(host.textContent).not.toContain('discard this draft');
  expect(button('Save draft').disabled).toBe(true);
  await act(async () => button('Publish configuration').click());
  expect(jest.mocked(savePolicy).mock.calls[0]).toEqual(jest.mocked(savePolicy).mock.calls[1]);
  expect(jest.mocked(savePolicy).mock.calls[1][2]).toBe(1);
  expect(host.textContent).toContain('Configuration published. Policy execution is unavailable.');
  await act(async () => root.unmount());
});


it('previews one explicitly selected classified camera occurrence and discards late results after revocation', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  const selected: ResponsePolicyV1 = { ...policy, selectors: [{ ...policy.selectors[0], ruleRevisions: ['revision'], predicateIndex: 2 }] };
  const available = { ...choices, sources: [{ ...choices.sources[0], binding: { registryId: 'camera', ruleRevisionId: 'revision', predicateIndex: 2, creatable: true } }] };
  const result = { data: { state: {}, reasons: [{ stageId: 'stage', state: 'unknown' as const, code: 'coverage_unavailable', factIds: [] }], decisions: [], externalEffects: 0 as const, recipientCounts: { state: 'unavailable' as const, reason: 'I4_readonly_resolver_not_installed' as const } }, runtimeAvailable: false as const };
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [selected], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValue({ data: selected, runtimeAvailable: false });
  jest.mocked(previewHypotheticalOccurrence).mockResolvedValueOnce(result);
  const host = document.createElement('div'), root = createRoot(host);
  const render = async () => { await act(async () => root.render(<ResponsePolicyWorkspace choices={available} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />)); };
  await render(); await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Queue response')!.click());
  const select = async (label: string, value: string) => { const el = Array.from(host.querySelectorAll('label')).find(item => item.textContent?.startsWith(label))!.querySelector('select')!; await act(async () => { el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); }); };
  await select('Classified source', 's'); await select('Assumed severity', 'high');
  const button = () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Preview hypothetical occurrence')!;
  await act(async () => button().click());
  const call = jest.mocked(previewHypotheticalOccurrence).mock.calls[0];
  expect(call[2]).toMatchObject({ kind: 'rule', tenantId: 'tenant', sourceId: 'rule', registryId: 'camera', ruleRevisionId: 'revision', predicateIndex: 2, simulation: true, originalSeverity: 'high', clockVerified: true, clockErrorMs: 0 });
  expect(call[2].occurredAt).toBe(call[3]); expect(call[2].roots).toEqual([call[2].id]);
  expect(host.textContent).toContain('The evaluator returned a result for this stage.'); expect(host.textContent).toContain('No live or retained event was used');
  let finish!: (value: typeof result) => void;
  jest.mocked(previewHypotheticalOccurrence).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => { button().click(); await Promise.resolve(); });
  permissions = []; await render(); await act(async () => { finish(result); await Promise.resolve(); });
  expect(host.querySelector('[aria-label="Hypothetical preview"]')).toBeNull();
  await act(async () => root.unmount()); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
});


it('sends ordered or reversed distinct hypothetical sources only within the current authorized scope and limit', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  const previousUUID = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
  let serial = 0; Object.defineProperty(globalThis.crypto, 'randomUUID', { value: () => `example-${++serial}`, configurable: true });
  const host = document.createElement('div'), root = createRoot(host);
  try {
  const selectors: ResponsePolicyV1['selectors'] = ['a', 'b', 'c'].map((id, index) => ({ id, kind: 'rule', sourceId: `rule-${id}`, domainClass: 'operational', registryIds: ['camera'], ruleRevisions: [`rev-${id}`], predicateIndex: index }));
  const selected: ResponsePolicyV1 = { ...policy, maxSources: 2, selectors, stages: [{ ...policy.stages[0], condition: { kind: 'expression', version: 1, root: { kind: 'sequence', withinMs: 1000, children: [{ kind: 'occurrence', selectorId: 'a' }, { kind: 'any', children: [{ kind: 'occurrence', selectorId: 'b' }, { kind: 'occurrence', selectorId: 'c' }] }] } } }] };
  const available = { ...choices, sources: selectors.map((item, index) => ({ id: item.sourceId, label: `Rule ${index + 1}`, kind: 'rule' as const, domainClass: 'operational' as const, binding: { registryId: 'camera', ruleRevisionId: item.ruleRevisions![0], predicateIndex: index, creatable: true } })) };
  const explanation = 'Entry at the entrance was followed by the selected event after 400 milliseconds. Respond with High priority.';
  const preview = (state: 'qualified' | 'not_matched') => ({ data: { state: {}, reasons: [{ stageId: 'stage', state, code: state, factIds: ['example-a', 'example-b'] }],
    decisions: state === 'qualified' ? [
      { stageId: 'stage', factIds: ['example-a', 'example-b'], reason: 'sequence_matched', kind: 'stage' as const, hypothetical: true as const, explanation },
      { stageId: 'other-stage', factIds: [], reason: 'unrelated', kind: 'stage' as const, hypothetical: true as const, explanation: 'Unrelated stage explanation' },
      { stageId: 'stage', factIds: [], reason: 'legacy', kind: 'stage' as const, explanation: 'Unmarked legacy explanation' },
    ] : [], externalEffects: 0 as const, recipientCounts: { state: 'unavailable' as const, reason: 'I4_readonly_resolver_not_installed' as const } }, runtimeAvailable: false as const });
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [selected], nextCursor: '' }, runtimeAvailable: false }); jest.mocked(readPolicy).mockResolvedValue({ data: selected, runtimeAvailable: false });
  jest.mocked(previewHypotheticalOccurrences).mockResolvedValueOnce(preview('qualified')).mockResolvedValueOnce(preview('not_matched'));
  await act(async () => root.render(<ResponsePolicyWorkspace choices={available} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Queue response')!.click());
  const severity = Array.from(host.querySelectorAll('label')).find(item => item.textContent?.startsWith('Assumed severity'))!.querySelector('select')!;
  await act(async () => { severity.value = 'high'; severity.dispatchEvent(new Event('change', { bubbles: true })); });
  const picker = Array.from(host.querySelectorAll('label')).find(item => item.textContent?.startsWith('Scenario sources'))!.querySelector('select')!;
  const choose = async (ids: string[]) => { await act(async () => { Array.from(picker.options).forEach(option => { option.selected = ids.includes(option.value); }); picker.dispatchEvent(new Event('change', { bubbles: true })); }); };
  const offset = async (index: number, value: string) => { const input = Array.from(host.querySelectorAll('label')).find(item => item.textContent?.startsWith(`Source ${index} milliseconds`))!.querySelector('input')!; await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); }); };
  const click = async () => { await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Preview hypothetical sequence')!.click()); };
  await choose(['a', 'b']); await offset(1, '500'); await offset(2, '100'); await click();
  const first = jest.mocked(previewHypotheticalOccurrences).mock.calls[0]; expect(first[2].map(fact => fact.sourceId)).toEqual(['rule-a', 'rule-b']);
  expect(first[2][0].occurredAt).toBe(first[3] - 500); expect(first[2][1].occurredAt).toBe(first[3] - 100); expect(first[2][0].id).not.toBe(first[2][1].id); expect(host.textContent).toContain('qualified');
  expect(host.querySelector('[aria-label="Hypothetical preview"]')!.textContent).toContain(explanation);
  expect(host.textContent).not.toContain('Unrelated stage explanation'); expect(host.textContent).not.toContain('Unmarked legacy explanation');
  await offset(1, '100'); expect(host.textContent).not.toContain(explanation);
  await offset(2, '500'); await click(); expect(host.textContent).toContain('not_matched'); expect(host.textContent).not.toContain(explanation);
  expect(jest.mocked(previewHypotheticalOccurrences).mock.calls[1][2][0].occurredAt).toBeGreaterThan(jest.mocked(previewHypotheticalOccurrences).mock.calls[1][2][1].occurredAt);
  await choose(['a', 'b', 'c']); await offset(3, '50'); await click(); expect(jest.mocked(previewHypotheticalOccurrences)).toHaveBeenCalledTimes(2);
  const foreign = document.createElement('option'); foreign.value = 'foreign'; foreign.textContent = 'foreign'; picker.appendChild(foreign); await choose(['a', 'foreign']); await offset(2, '50'); await click(); expect(jest.mocked(previewHypotheticalOccurrences)).toHaveBeenCalledTimes(2);
  await act(async () => root.render(<ResponsePolicyWorkspace choices={{ ...available, sources: available.sources.filter(item => item.id !== 'rule-b') }} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
  expect(host.querySelector('[aria-label="Response policy editor"]')).toBeNull(); expect(jest.mocked(previewHypotheticalOccurrences)).toHaveBeenCalledTimes(2);
  } finally {
    try { await act(async () => root.unmount()); } finally {
      if (previousUUID) Object.defineProperty(globalThis.crypto, 'randomUUID', previousUUID); else Reflect.deleteProperty(globalThis.crypto, 'randomUUID');
    }
  }
});


it('explains returned coverage and prerequisite reasons without inventing a cause for unknown codes', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockResolvedValue({ data: policy, runtimeAvailable: false });
  jest.mocked(previewPolicyWithoutEvents).mockResolvedValue({ data: { state: {}, reasons: [
    { stageId: 'stage', state: 'unknown', code: 'certified_coverage_unavailable', factIds: [] },
    { stageId: 'stage', state: 'not_matched', code: 'prerequisite_unmet', factIds: [] },
    { stageId: 'stage', state: 'unknown', code: 'unrecognized_owner_code', factIds: [] },
  ], decisions: [], externalEffects: 0, recipientCounts: { state: 'unavailable', reason: 'I4_readonly_resolver_not_installed' } }, runtimeAvailable: false });
  const host = document.createElement('div'), root = createRoot(host);
  try {
    await act(async () => root.render(<ResponsePolicyWorkspace choices={choices} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
    await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Queue response')!.click());
    await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Preview without input')!.click());
    expect(host.textContent).toContain('unknown — Continuous coverage could not be confirmed.');
    expect(host.textContent).toContain('not_matched — An earlier required stage has not been met.');
    expect(host.textContent).toContain('unknown — The evaluator returned a result for this stage.');
    expect(host.textContent).not.toContain('unrecognized_owner_code');
  } finally { await act(async () => root.unmount()); }
});


it('previews distinct episodes of one authorized source in explicit chronological order', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  const previousUUID = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID'); let serial = 0;
  Object.defineProperty(globalThis.crypto, 'randomUUID', { value: () => `recurrence-${++serial}`, configurable: true });
  const selected: ResponsePolicyV1 = { ...policy, maxSources: 2, selectors: [{ ...policy.selectors[0], ruleRevisions: ['rev'], predicateIndex: 0 }], stages: [{ ...policy.stages[0], condition: { kind: 'recurrences', selectorId: 's', minimum: 2 } }] };
  const available = { ...choices, sources: [{ ...choices.sources[0], binding: { registryId: 'camera', ruleRevisionId: 'rev', predicateIndex: 0, creatable: true } }] };
  jest.mocked(listPolicies).mockResolvedValue({ data: { policies: [selected], nextCursor: '' }, runtimeAvailable: false }); jest.mocked(readPolicy).mockResolvedValue({ data: selected, runtimeAvailable: false });
  jest.mocked(previewHypotheticalOccurrences).mockResolvedValue({ data: { state: {}, reasons: [{ stageId: 'stage', state: 'qualified', code: 'recurrences_met', factIds: [] }], decisions: [], externalEffects: 0, recipientCounts: { state: 'unavailable', reason: 'I4_readonly_resolver_not_installed' } }, runtimeAvailable: false });
  const host = document.createElement('div'), root = createRoot(host);
  try {
    await act(async () => root.render(<ResponsePolicyWorkspace choices={available} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
    await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Queue response')!.click());
    const select = async (label: string, value: string) => { const el = Array.from(host.querySelectorAll('label')).find(item => item.textContent?.startsWith(label))!.querySelector('select')!; await act(async () => { el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); }); };
    const offset = async (index: number, value: string) => { const input = Array.from(host.querySelectorAll('label')).find(item => item.textContent?.startsWith(`Episode ${index} milliseconds`))!.querySelector('input')!; await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); }); };
    const click = async () => { await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Preview distinct recurrences')!.click()); };
    await select('Classified source', 's'); await select('Assumed severity', 'high'); await offset(1, '500'); await offset(2, '100'); await click();
    const call = jest.mocked(previewHypotheticalOccurrences).mock.calls[0]; expect(call[2]).toHaveLength(2);
    expect(call[2].map(fact => [fact.sourceId, fact.registryId, fact.ruleRevisionId, fact.predicateIndex])).toEqual([['rule', 'camera', 'rev', 0], ['rule', 'camera', 'rev', 0]]);
    expect(call[2][0].id).not.toBe(call[2][1].id); expect(call[2][0].episodeId).not.toBe(call[2][1].episodeId); expect(call[2][0].roots).not.toEqual(call[2][1].roots);
    expect(call[2][0].occurredAt).toBe(call[3] - 500); expect(call[2][1].occurredAt).toBe(call[3] - 100); expect(host.textContent).toContain('qualified');
    await offset(1, '100'); await offset(2, '500'); await click(); expect(jest.mocked(previewHypotheticalOccurrences)).toHaveBeenCalledTimes(1);
    await offset(1, '500'); await offset(2, '100'); await select('Number of episodes', '3'); await offset(3, '50'); await click(); expect(jest.mocked(previewHypotheticalOccurrences)).toHaveBeenCalledTimes(1);
    await select('Number of episodes', '2'); await click(); expect(jest.mocked(previewHypotheticalOccurrences)).toHaveBeenCalledTimes(2);
    await act(async () => root.render(<ResponsePolicyWorkspace choices={{ ...available, sources: [] }} policyLabels={[{ id: 'policy', label: 'Queue response' }]} />));
    expect(host.querySelector('[aria-label="Response policy editor"]')).toBeNull(); expect(jest.mocked(previewHypotheticalOccurrences)).toHaveBeenCalledTimes(2);
  } finally { try { await act(async () => root.unmount()); } finally { if (previousUUID) Object.defineProperty(globalThis.crypto, 'randomUUID', previousUUID); else Reflect.deleteProperty(globalThis.crypto, 'randomUUID'); } }
});


it('offers a V2 draft only when the owner advertises V2 support', async () => {
  jest.clearAllMocks(); permissions = ['alerts.response_policies.read', 'alerts.response_policies.configure'];
  const location = {kind: 'drawing' as const, id: 'drawing', siteId: 'site', revision: 'rev'};
  const host = document.createElement('div'), root = createRoot(host);
  jest.mocked(listPolicies).mockResolvedValueOnce({data: {policies: [], nextCursor: ''}, runtimeAvailable: false});
  await act(async () => root.render(<ResponsePolicyWorkspace tenantId="tenant" createV2Choices={[{label: 'Drawing', location}]} />));
  expect(host.textContent).not.toContain('Create custom draft');
  await act(async () => root.unmount());
  const nextHost = document.createElement('div'), nextRoot = createRoot(nextHost);
  jest.mocked(listPolicies).mockResolvedValueOnce({data: {policies: [], nextCursor: ''}, runtimeAvailable: false, supportedPolicySchemas: ['responsePolicyV1', 'responsePolicyV2']});
  await act(async () => nextRoot.render(<ResponsePolicyWorkspace tenantId="tenant" createV2Choices={[{label: 'Drawing', location}]} />));
  expect(nextHost.textContent).toContain('Create custom draft');
  await act(async () => nextRoot.unmount());
});

it('maps only the authorized current camera and owner catalog types to V2 choices', () => {
  const catalog = {camera: {registryId: 'camera', name: 'Entrance', siteId: 'site'}, drawings: [{geometryId: 'drawing', geometryRevisionId: 'rev', geometryHash: 'hash', calibrationVersion: 1, name: 'Drawing', rules: []}],
    catalogAlertTypesAvailable: true, catalogAlertTypes: [{kind: 'alert_type' as const, sourceId: 'custom-a', sourceRevision: 'a'.repeat(64), name: 'Custom A', domainClass: 'operational' as const, siteId: 'site', registryIds: ['camera'], enabled: true, providerAvailable: false, unavailableReason: 'producer_unavailable'}]};
  const {windowMs: _windowMs, ...legacy} = policy;
  const v2 = {...legacy, schemaVersion: 'responsePolicyV2' as const, clear: 'manual' as const, location: {kind: 'drawing' as const, id: 'drawing', siteId: 'site', revision: 'rev'},
    selectors: [{id: 's', kind: 'alert_type' as const, sourceId: 'custom-a', sourceRevision: 'a'.repeat(64), domainClass: 'operational' as const, registryIds: ['camera']}],
    stages: [{id: 'stage', severity: 'high' as const, requires: [], condition: {kind: 'expression' as const, version: 2 as const, root: {kind: 'occurrence' as const, selectorId: 's'}}, routeRefs: []}]};
  expect(describeCameraV2Policy(catalog, v2)?.sources).toEqual([expect.objectContaining({id: 'custom-a', sourceRevision: 'a'.repeat(64), registryIds: ['camera'], available: false})]);
  expect(describeCameraV2Policy(catalog, {...v2, selectors: [{...v2.selectors[0], registryIds: ['foreign']}]})).toBeNull();
  expect(describeCameraV2Policy(catalog, {...v2, location: {...v2.location, revision: 'stale'}})).toBeNull();
});
