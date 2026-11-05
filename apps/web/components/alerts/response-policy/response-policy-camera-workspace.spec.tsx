/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { ResponsePolicyV1 } from '@veyviz/contracts/dist/response-policy-v1';
import { ResponsePolicyCameraWorkspace, describeCameraPolicy } from './response-policy-camera-workspace';
import { readPolicyCatalog, listPolicies, readPolicy, type ResponsePolicyCatalog } from './response-policy-client';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockLocale = 'en';
jest.mock('next-intl', () => ({ useLocale: () => mockLocale }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: { tenant: 'tenant' } }) }));
let scope = 'tenant:user:session'; let allowed = true;
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => scope }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: { roles: ['admin'], permissions: allowed ? ['alerts.response_policies.read'] : [], scopedPermissions: [] }, loading: false, error: null }) }));
jest.mock('./response-policy-client', () => ({ readPolicyCatalog: jest.fn(), listPolicies: jest.fn(), readPolicy: jest.fn(), savePolicy: jest.fn(), previewPolicyWithoutEvents: jest.fn(), PolicyRequestError: class extends Error {} }));
const mockEditor = jest.fn((_props: unknown) => null); let mockRealWorkspace = false;
jest.mock('./response-policy-editor', () => ({ ResponsePolicyEditor: (props: unknown) => mockEditor(props) }));
jest.mock('./response-policy-workspace', () => ({ ResponsePolicyWorkspace: (props: { describePolicy: (value: ResponsePolicyV1) => { label: string } | null }) => { if (mockRealWorkspace) { const Actual = jest.requireActual('./response-policy-workspace').ResponsePolicyWorkspace; return <Actual {...props} />; } return <p>{props.describePolicy(policy)?.label ?? 'No matching policy'}</p>; } }));

const catalog: ResponsePolicyCatalog = { camera: { registryId: 'camera', name: 'Entrance camera', siteId: 'site' }, drawings: [
  { geometryId: 'drawing', geometryRevisionId: 'drawing-rev',geometryHash:'owner-geometry-hash', calibrationVersion: 4, name: 'Entrance', rules: [{ ruleId: 'rule', ruleRevisionId: 'rule-rev', name: 'Queue',
    predicates: [{ predicateIndex: 0, predicate: { predicate: 'queue_depth', comparison: 'gte', value: 3 } }] }] },
] };
const policy: ResponsePolicyV1 = { schemaVersion: 'responsePolicyV1', tenantId: 'tenant', policyId: 'private-id', revision: 1, state: 'draft', effectiveFrom: 0,
  location: { kind: 'drawing', id: 'drawing', revision: 'drawing-rev', siteId: 'site' }, selectors: [{ id: 'selector', kind: 'rule', sourceId: 'rule', domainClass: 'operational', registryIds: ['camera'], ruleRevisions: ['rule-rev'], predicateIndex: 0 }],
  windowMs: 1000, freshnessMs: 1000, maxGapMs: 500, maxClockErrorMs: 0, allowedLatenessMs: 1000, maxSources: 1, crossClassReasons: [],
  stages: [{ id: 'stage', severity: 'high', requires: [], condition: { kind: 'occurrence', selectorId: 'selector' }, routeRefs: [] }], clear: 'manual', acknowledgement: 'record_only', cooldownMs: 0,
  inFlightRevision: 'pinned_until_case_close', withdrawal: 'suppress_actions_retain_case', staleEmergency: 'history_only' };

it('derives labels and choices only from exact current authorized catalog references', () => {
  expect(describeCameraPolicy(catalog, policy)).toMatchObject({ label: 'Entrance · Occurrence high', choices: { cameras: [{ id: 'camera', label: 'Entrance camera' }], sources: [{ id: 'rule', label: 'Queue · Queue depth: at least 3' }], routes: [] } });
  expect(describeCameraPolicy(catalog, { ...policy, stages: [{ ...policy.stages[0], condition: { kind: 'expression', version: 1, root: { kind: 'all', children: [{ kind: 'occurrence', selectorId: 'selector' }, { kind: 'occurrence', selectorId: 'selector' }] } } }] })?.label).toBe('Entrance · Grouped expression high');
  expect(describeCameraPolicy(catalog, { ...policy, location: { ...policy.location, revision: 'old' } })).toBeNull();
  expect(describeCameraPolicy(catalog, { ...policy, selectors: [{ ...policy.selectors[0], ruleRevisions: ['old'] }] })).toBeNull();
  expect(describeCameraPolicy(catalog, { ...policy, selectors: [{ ...policy.selectors[0], registryIds: ['other'] }] })).toBeNull();
  expect(describeCameraPolicy(catalog, { ...policy, selectors: [{ ...policy.selectors[0], predicateIndex: 1 }] })).toBeNull();
  expect(describeCameraPolicy(catalog, { ...policy, stages: [{ ...policy.stages[0], routeRefs: ['private'] }] })).toBeNull();
  expect(describeCameraPolicy({ ...catalog, drawings: [...catalog.drawings, catalog.drawings[0]] }, policy)).toBeNull();
  const sharedNameCatalog = { ...catalog, drawings: [...catalog.drawings, { ...catalog.drawings[0], geometryId: 'other', geometryRevisionId: 'other-rev' }] };
  expect(describeCameraPolicy(sharedNameCatalog, policy)?.label).toBe('Entrance · Occurrence high');
  expect(describeCameraPolicy(sharedNameCatalog, { ...policy, location: { ...policy.location, id: 'other', revision: 'other-rev' } })?.label).toBe('Entrance · Occurrence high');
  const sameRuleName = { ...catalog, drawings: [{ ...catalog.drawings[0], rules: [...catalog.drawings[0].rules,
    { ...catalog.drawings[0].rules[0], ruleId: 'rule-two', ruleRevisionId: 'rule-two-rev' }] }] };
  expect(describeCameraPolicy(sameRuleName, policy)?.choices.sources[0].label).toBe('Queue (1) · Queue depth: at least 3');
  expect(describeCameraPolicy(sameRuleName, { ...policy, selectors: [{ ...policy.selectors[0], sourceId: 'rule-two', ruleRevisions: ['rule-two-rev'] }] })?.choices.sources[0].label).toBe('Queue (2) · Queue depth: at least 3');
});

it('offers only owner-classified current predicates for new selectors and retains unclassified legacy', () => {
  const rule = catalog.drawings[0].rules[0];
  const classified: ResponsePolicyCatalog = { ...catalog, drawings: [{ ...catalog.drawings[0], rules: [{ ...rule,
    predicates: [...rule.predicates, { predicateIndex: 1, predicate: { predicate: 'occupancy_count', comparison: 'gte', value: 2, purpose: 'security' } }] }] }] };
  const choices = describeCameraPolicy(classified, policy)!.choices.sources;
  expect(choices).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'rule', domainClass: 'operational', binding: expect.objectContaining({ predicateIndex: 0, creatable: false }) }),
    expect.objectContaining({ id: 'rule', domainClass: 'security', binding: { registryId: 'camera', ruleRevisionId: 'rule-rev', predicateIndex: 1, creatable: true } }),
  ]));
  expect(describeCameraPolicy(classified, { ...policy, selectors: [{ ...policy.selectors[0], ruleRevisions: ['stale'] }] })).toBeNull();
  expect(describeCameraPolicy(classified, { ...policy, selectors: [{ ...policy.selectors[0], registryIds: ['other'] }] })).toBeNull();
});

it('does not request without permission and discards late catalog responses after scope or camera changes', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); const root = createRoot(host);
  let resolve!: (value: { data: ResponsePolicyCatalog; runtimeAvailable: false }) => void;
  jest.mocked(readPolicyCatalog).mockImplementationOnce(() => new Promise((done) => { resolve = done; }))
    .mockResolvedValueOnce({ data: { ...catalog, camera: { ...catalog.camera, registryId: 'camera-two' } }, runtimeAvailable: false });
  allowed = false;
  await act(async () => root.render(<ResponsePolicyCameraWorkspace registryId="camera" />));
  expect(readPolicyCatalog).not.toHaveBeenCalled();
  allowed = true;
  await act(async () => root.render(<ResponsePolicyCameraWorkspace registryId="camera" />));
  await act(async () => root.render(<ResponsePolicyCameraWorkspace registryId="camera-two" />));
  await act(async () => resolve({ data: catalog, runtimeAvailable: false }));
  expect(host.textContent).toContain('No matching policy');
  expect(host.textContent).not.toContain('Entrance · Occurrence high');
  expect(readPolicyCatalog).toHaveBeenCalledTimes(2);
  await act(async () => root.unmount());
});


it('requires an exact confirmed drawing and conceals old policy during drawing switches or revocation', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  jest.mocked(readPolicyCatalog).mockReset(); allowed = true;
  const host = document.createElement('div'); const root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyCameraWorkspace registryId="camera" selectedGeometryId={null} />));
  expect(host.textContent).toContain('Select a published drawing'); expect(readPolicyCatalog).not.toHaveBeenCalled();
  await act(async () => root.render(<ResponsePolicyCameraWorkspace registryId="camera" selectedGeometryId="drawing" selectedCalibrationVersion={4} geometryConfirmed={false} />));
  expect(host.textContent).toContain('Publish the selected drawing changes'); expect(readPolicyCatalog).not.toHaveBeenCalled();
  const other = { ...catalog.drawings[0], geometryId: 'other', geometryRevisionId: 'other-rev', name: 'Other' };
  jest.mocked(readPolicyCatalog).mockResolvedValueOnce({ data: { ...catalog, drawings: [...catalog.drawings, other] }, runtimeAvailable: false });
  await act(async () => { root.render(<ResponsePolicyCameraWorkspace registryId="camera" selectedGeometryId="drawing" selectedCalibrationVersion={4} geometryConfirmed />); await Promise.resolve(); });
  expect(host.textContent).toContain('Entrance · Occurrence high');
  let finish!: (value: { data: ResponsePolicyCatalog; runtimeAvailable: false }) => void;
  jest.mocked(readPolicyCatalog).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => root.render(<ResponsePolicyCameraWorkspace registryId="camera" selectedGeometryId="other" selectedCalibrationVersion={4} geometryConfirmed />));
  expect(host.textContent).not.toContain('Entrance · Occurrence high');
  allowed = false; await act(async () => root.render(<ResponsePolicyCameraWorkspace registryId="camera" selectedGeometryId="other" selectedCalibrationVersion={4} geometryConfirmed />));
  await act(async () => finish({ data: { ...catalog, drawings: [other] }, runtimeAvailable: false }));
  expect(host.textContent).not.toContain('Entrance · Occurrence high');
  expect(host.textContent).not.toContain('Other');
  await act(async () => root.unmount()); allowed = true;
});

it('fails closed when owner catalog has multiple revisions for selected geometry', async () => {
  jest.mocked(readPolicyCatalog).mockReset().mockResolvedValueOnce({ data: { ...catalog, drawings: [catalog.drawings[0], { ...catalog.drawings[0], geometryRevisionId: 'ambiguous-rev' }] }, runtimeAvailable: false });
  const host = document.createElement('div'); const root = createRoot(host);
  await act(async () => { root.render(<ResponsePolicyCameraWorkspace registryId="camera" selectedGeometryId="drawing" selectedCalibrationVersion={4} geometryConfirmed />); await Promise.resolve(); });
  expect(host.textContent).toContain('choices are unavailable'); expect(host.textContent).not.toContain('Entrance · Occurrence high');
  await act(async () => root.unmount());
});

it('opens the same explicitly selected owner policy from Drawing and Alerts even with duplicate labels', async () => {
  mockRealWorkspace = true; mockEditor.mockClear();
  jest.mocked(readPolicyCatalog).mockReset().mockResolvedValue({ data: catalog, runtimeAvailable: false });
  const duplicate = { ...policy, policyId: 'second-id' };
  jest.mocked(listPolicies).mockReset().mockResolvedValue({ data: { policies: [policy, duplicate], nextCursor: '' }, runtimeAvailable: false });
  jest.mocked(readPolicy).mockReset().mockResolvedValue({ data: policy, runtimeAvailable: false });
  const host = document.createElement('div'); const root = createRoot(host);
  const openFirst = async () => {
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const buttons = Array.from(host.querySelectorAll('button')).filter(button => button.textContent?.startsWith('Entrance · Occurrence high'));
    expect(buttons).toHaveLength(2); expect(buttons[0].textContent).not.toBe(buttons[1].textContent);
    expect(readPolicy).not.toHaveBeenCalled();
    await act(async () => { buttons[0].click(); await Promise.resolve(); });
    expect(readPolicy).toHaveBeenCalledWith(scope, 'private-id');
    expect(mockEditor).toHaveBeenCalledWith(expect.objectContaining({ policy: expect.objectContaining({ policyId: 'private-id' }) }));
  };
  try {
    await act(async () => { root.render(<ResponsePolicyCameraWorkspace registryId="camera" selectedGeometryId="drawing" selectedCalibrationVersion={4} geometryConfirmed />); await Promise.resolve(); });
    await openFirst(); jest.mocked(readPolicy).mockClear(); mockEditor.mockClear();
    await act(async () => { root.render(<ResponsePolicyCameraWorkspace registryId="camera" />); await Promise.resolve(); });
    await openFirst();
  } finally { await act(async () => root.unmount()); mockRealWorkspace = false; }
});


it('refuses a catalog revision from a different published calibration version', async () => {
  jest.mocked(readPolicyCatalog).mockReset().mockResolvedValueOnce({ data: catalog, runtimeAvailable: false });
  const host = document.createElement('div'); const root = createRoot(host);
  await act(async () => { root.render(<ResponsePolicyCameraWorkspace registryId="camera" selectedGeometryId="drawing" selectedCalibrationVersion={5} geometryConfirmed />); await Promise.resolve(); });
  expect(host.textContent).toContain('choices are unavailable');
  expect(host.textContent).not.toContain('Entrance · Occurrence high');
  await act(async () => root.unmount());
});


it('drops a late older catalog when the same drawing is republished', async () => {
  jest.mocked(readPolicyCatalog).mockReset(); allowed = true;
  let old!: (value: { data: ResponsePolicyCatalog; runtimeAvailable: false }) => void;
  let current!: (value: { data: ResponsePolicyCatalog; runtimeAvailable: false }) => void;
  jest.mocked(readPolicyCatalog).mockImplementationOnce(() => new Promise(resolve => { old = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { current = resolve; }));
  const host = document.createElement('div'); const root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyCameraWorkspace registryId="camera" selectedGeometryId="drawing" selectedCalibrationVersion={4} geometryConfirmed />));
  await act(async () => root.render(<ResponsePolicyCameraWorkspace registryId="camera" selectedGeometryId="drawing" selectedCalibrationVersion={5} geometryConfirmed />));
  await act(async () => old({ data: catalog, runtimeAvailable: false }));
  expect(host.textContent).not.toContain('Entrance · Occurrence high');
  const newer = { ...catalog, drawings: [{ ...catalog.drawings[0], calibrationVersion: 5, geometryRevisionId: 'new-rev' }] };
  await act(async () => current({ data: newer, runtimeAvailable: false }));
  expect(host.textContent).not.toContain('Entrance · Occurrence high');
  await act(async () => root.unmount());
});


it('explains the missing drawing selection in Arabic without requesting a catalog', async () => {
  mockLocale = 'ar'; allowed = true; jest.mocked(readPolicyCatalog).mockReset();
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<ResponsePolicyCameraWorkspace registryId="camera" selectedGeometryId={null} />));
    expect(host.textContent).toContain('اختر شكلاً منشوراً.'); expect(readPolicyCatalog).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); mockLocale = 'en'; }
});
