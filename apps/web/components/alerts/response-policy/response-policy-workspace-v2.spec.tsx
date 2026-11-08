/** @jest-environment jsdom */
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {TextEncoder} from 'node:util';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {ResponsePolicyWorkspace} from './response-policy-workspace';
import {listPolicies, readPolicy, savePolicy, previewPolicyWithoutEvents, PolicyRequestError} from './response-policy-client';
import {readPolicyRouteChoices} from './response-policy-routes-client';
import {readStaffFollowUpChoices} from './staff-follow-up-client';

jest.mock('react', () => jest.requireActual(require.resolve('react', {paths: [require.resolve('react-dom')]})));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', {paths: [require.resolve('react-dom')]})));
jest.mock('@/hooks/use-authenticated-scope', () => ({useAuthenticatedScope: () => 'scope'}));
jest.mock('@/hooks/use-effective-access', () => ({useEffectiveAccess: () => ({access: {roles: ['admin'], permissions: ['alerts.response_policies.read', 'alerts.response_policies.configure'], scopedPermissions: []}, loading: false, error: null})}));
jest.mock('./response-policy-client', () => ({...jest.requireActual('./response-policy-client'), listPolicies: jest.fn(), readPolicy: jest.fn(), savePolicy: jest.fn(), previewPolicyWithoutEvents: jest.fn()}));
jest.mock('./response-policy-routes-client', () => ({readPolicyRouteChoices: jest.fn()}));
jest.mock('./staff-follow-up-client', () => ({readStaffFollowUpChoices: jest.fn()}));
let mockEditorProps: any;
jest.mock('./response-policy-editor', () => ({ResponsePolicyEditor: () => null, ResponsePolicyV2Editor: (props: any) => {
  mockEditorProps = props;
  return <div><button onClick={() => props.onDraftChange({...props.policy, name: 'Edited'})}>Edit</button>
    <button onClick={() => props.onSave({...props.policy, name: 'Edited'})}>Save V2</button>
    <button onClick={() => props.onPreview(props.policy)}>Preview V2</button></div>;
}}));
if (!globalThis.TextEncoder) Object.defineProperty(globalThis, 'TextEncoder', {value: TextEncoder, configurable: true});
const policy: ResponsePolicyV2 = {schemaVersion: 'responsePolicyV2', tenantId: 'tenant', policyId: 'policy', revision: 1, state: 'draft', effectiveFrom: 0,
  location: {kind: 'camera', id: 'camera', siteId: 'site', revision: '1'}, selectors: [{id: 's', kind: 'alert_type', sourceId: 'custom', sourceRevision: 'a'.repeat(64), domainClass: 'operational', registryIds: ['camera']}],
  freshnessMs: 1000, maxGapMs: 500, maxClockErrorMs: 0, allowedLatenessMs: 1000, maxSources: 1, crossClassReasons: [],
  stages: [{id: 'stage', severity: 'high', requires: [], condition: {kind: 'expression', version: 2, root: {kind: 'occurrence', selectorId: 's'}}, routeRefs: []}],
  clear: 'manual', acknowledgement: 'record_only', cooldownMs: 0, inFlightRevision: 'pinned_until_case_close', withdrawal: 'suppress_actions_retain_case', staleEmergency: 'history_only'};
const caps = ['responsePolicyV1', 'responsePolicyV2'] as const;
const detail = {label: 'Entrance', cameras: [{id: 'camera', label: 'Entrance'}], sources: [{id: 'custom', label: 'Custom', kind: 'alert_type' as const, domainClass: 'operational' as const, registryIds: ['camera'], sourceRevision: 'a'.repeat(64), available: false}]};

it('uses one command on uncertain V2 save, verifies readback and sends only an empty preview', async () => {
  (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
  jest.resetAllMocks(); Object.defineProperty(globalThis.crypto, 'randomUUID', {value: () => 'command', configurable: true});
  jest.mocked(listPolicies).mockResolvedValue({data: {policies: [policy], nextCursor: ''}, runtimeAvailable: false, supportedPolicySchemas: [...caps]});
  jest.mocked(readPolicy).mockResolvedValueOnce({data: policy, runtimeAvailable: false, supportedPolicySchemas: [...caps]});
  let saved: ResponsePolicyV2;
  jest.mocked(savePolicy).mockImplementation(async (_scope, draft) => { if (draft.schemaVersion !== 'responsePolicyV2') throw new Error('wrong version'); saved = draft;
    if (jest.mocked(savePolicy).mock.calls.length === 1) throw new Error('lost acknowledgement'); return {data: {hash: 'hash', revision: 2}, runtimeAvailable: false}; });
  jest.mocked(readPolicy).mockImplementation(async () => ({data: saved, runtimeAvailable: false, supportedPolicySchemas: [...caps]}));
  jest.mocked(readPolicyRouteChoices).mockRejectedValue(new Error('unavailable')); jest.mocked(readStaffFollowUpChoices).mockRejectedValue(new Error('unavailable'));
  jest.mocked(previewPolicyWithoutEvents).mockResolvedValue({data: {state: {}, reasons: [], decisions: [], externalEffects: 0, recipientCounts: {state: 'unavailable', reason: 'I4_readonly_resolver_not_installed'}}, runtimeAvailable: false});
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace tenantId="tenant" describeV2Policy={() => detail} />));
  const click = async (label: string) => act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === label)!.click());
  await click('Entrance'); await click('Edit'); await click('Save V2'); await click('Retry save');
  expect(jest.mocked(savePolicy).mock.calls).toHaveLength(2); expect(jest.mocked(savePolicy).mock.calls[0]).toEqual(jest.mocked(savePolicy).mock.calls[1]);
  expect(host.textContent).toContain('Configuration saved');
  await click('Preview V2'); expect(previewPolicyWithoutEvents).toHaveBeenCalledWith('scope', saved!, expect.any(Number), expect.any(AbortSignal));
  expect(host.textContent).toContain('no external effects were sent'); await act(async () => root.unmount());
});


it('ignores owner choices returned for an older draft generation', async () => {
  jest.resetAllMocks();
  jest.mocked(listPolicies).mockResolvedValue({data: {policies: [policy], nextCursor: ''}, runtimeAvailable: false, supportedPolicySchemas: [...caps]});
  jest.mocked(readPolicy).mockResolvedValue({data: policy, runtimeAvailable: false, supportedPolicySchemas: [...caps]});
  let resolveOld!: (value: any) => void;
  jest.mocked(readPolicyRouteChoices).mockReturnValueOnce(new Promise(resolve => {resolveOld = resolve;})).mockImplementation(() => new Promise(() => {}));
  jest.mocked(readStaffFollowUpChoices).mockImplementation(() => new Promise(() => {}));
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace tenantId="tenant" describeV2Policy={() => detail} />));
  await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Entrance')!.click());
  await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Edit')!.click());
  await act(async () => resolveOld({data: {tenantId: 'tenant', policyId: 'policy', stageId: 'stage', routes: [], recipients: [], notificationTypes: [{responseTypeKey: 'stale', label: 'Stale'}]}}));
  expect(mockEditorProps.ownerChoices?.notificationTypes ?? []).not.toContainEqual({id: 'stale', label: 'Stale'});
  await act(async () => root.unmount());
});


it('confirms an already committed V2 save after a lost response without issuing another command', async () => {
  jest.resetAllMocks(); Object.defineProperty(globalThis.crypto, 'randomUUID', {value: () => 'command', configurable: true});
  jest.mocked(listPolicies).mockResolvedValue({data: {policies: [policy], nextCursor: ''}, runtimeAvailable: false, supportedPolicySchemas: [...caps]});
  jest.mocked(readPolicy).mockResolvedValueOnce({data: policy, runtimeAvailable: false, supportedPolicySchemas: [...caps]});
  let saved: ResponsePolicyV2;
  jest.mocked(savePolicy).mockImplementation(async (_scope, draft) => {if (draft.schemaVersion !== 'responsePolicyV2') throw new Error('wrong version'); saved = draft;
    if (jest.mocked(savePolicy).mock.calls.length === 1) throw new Error('lost acknowledgement'); throw new PolicyRequestError(409);});
  jest.mocked(readPolicy).mockImplementation(async () => ({data: saved, runtimeAvailable: false, supportedPolicySchemas: [...caps]}));
  jest.mocked(readPolicyRouteChoices).mockRejectedValue(new Error('unavailable')); jest.mocked(readStaffFollowUpChoices).mockRejectedValue(new Error('unavailable'));
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyWorkspace tenantId="tenant" describeV2Policy={() => detail} />));
  const click = async (label: string) => act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === label)!.click());
  await click('Entrance'); await click('Edit'); await click('Save V2'); await click('Retry save');
  expect(jest.mocked(savePolicy).mock.calls).toHaveLength(2);
  expect(jest.mocked(savePolicy).mock.calls[0]).toEqual(jest.mocked(savePolicy).mock.calls[1]);
  expect(host.textContent).toContain('Configuration saved'); expect(host.textContent).not.toContain('Retry save');
  await act(async () => root.unmount());
});
