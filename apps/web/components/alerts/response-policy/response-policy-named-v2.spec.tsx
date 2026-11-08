/** @jest-environment jsdom */
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {TextEncoder} from 'node:util';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import type {VerifiedPolicyLocationChoice} from './response-policy-location-choices';
import {describeNamedV2Policy} from './response-policy-camera-workspace';
import {ResponsePolicyV2Editor} from './response-policy-editor';

jest.mock('react', () => jest.requireActual(require.resolve('react', {paths: [require.resolve('react-dom')]})));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', {paths: [require.resolve('react-dom')]})));
if (!globalThis.TextEncoder) Object.defineProperty(globalThis, 'TextEncoder', {value: TextEncoder, configurable: true});

const typeFor = (camera: string, revision = 'a'.repeat(64)) => ({kind: 'alert_type' as const, sourceId: 'custom', sourceRevision: revision,
  name: 'Custom alert', domainClass: 'operational' as const, siteId: 'site', registryIds: [camera], enabled: true, providerAvailable: true});
const member = (camera: string) => ({registryId: camera, geometryId: `drawing-${camera}`, geometryRevisionId: 'geometry-rev', geometryHash: 'geometry-hash', calibrationVersion: 1});
const catalog = (camera: string) => ({camera: {registryId: camera, siteId: 'site', name: camera}, drawings: [{geometryId: `drawing-${camera}`,
  geometryRevisionId: 'geometry-rev', geometryHash: 'geometry-hash', calibrationVersion: 1, name: 'Drawing', rules: []}],
  catalogAlertTypesAvailable: true, catalogAlertTypes: [typeFor(camera)]});
const snapshot: VerifiedPolicyLocationChoice = {location: {version: 1, tenantId: 'tenant', locationId: 'location', siteId: 'site', name: 'Site area', enabled: true,
  members: [member('camera-a'), member('camera-b')], revision: 1, revisionId: 'location-rev', payloadHash: 'b'.repeat(64), createdBy: 'admin', createdAt: '2026-01-01T00:00:00Z'},
  catalogs: [catalog('camera-a'), catalog('camera-b')]};
const draft: ResponsePolicyV2 = {schemaVersion: 'responsePolicyV2', tenantId: 'tenant', policyId: 'policy', revision: 1, state: 'draft', effectiveFrom: 0,
  location: {kind: 'named_location', id: 'location', siteId: 'site', revision: 'location-rev'}, selectors: [],
  freshnessMs: 1000, maxGapMs: 500, maxClockErrorMs: 0, allowedLatenessMs: 1000, maxSources: 8, crossClassReasons: [],
  stages: [{id: 'stage', severity: 'high', requires: [], condition: {kind: 'expression', version: 2, root: {kind: 'occurrence', selectorId: ''}}, routeRefs: []}],
  clear: 'manual', acknowledgement: 'record_only', cooldownMs: 0, inFlightRevision: 'pinned_until_case_close', withdrawal: 'suppress_actions_retain_case', staleEmergency: 'history_only'};

it('adds, saves and reopens one owner type with both verified cameras through the real editor', async () => {
  (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
  const detail = describeNamedV2Policy(snapshot, draft)!;
  expect(detail.sources).toEqual([expect.objectContaining({id: 'custom', sourceRevision: 'a'.repeat(64), registryIds: ['camera-a', 'camera-b']})]);
  const onSave = jest.fn(), host = document.createElement('div'), root = createRoot(host);
  const render = (policy: ResponsePolicyV2) => <ResponsePolicyV2Editor policy={policy} sources={detail.sources} cameras={detail.cameras}
    supportedPolicySchemas={['responsePolicyV2']} scopeAvailable configurationAvailable={false} scopeKey="scope" authorityKey="owner-snapshot" canEdit onSave={onSave} />;
  await act(async () => root.render(render(draft)));
  const select = async (name: string, value: string) => act(async () => {const field = host.querySelector<HTMLSelectElement>(`select[aria-label="${name}"]`)!; field.value = value; field.dispatchEvent(new Event('change', {bubbles: true}));});
  const click = async (name: string) => act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === name)!.click());
  await select('Add alert type', JSON.stringify(['custom', 'operational'])); await click('Add type');
  await select('Condition 1 source', 'selector-1'); await click('Save policy');
  const saved = onSave.mock.calls[0][0] as ResponsePolicyV2;
  expect(saved.selectors).toEqual([expect.objectContaining({id: 'selector-1', sourceId: 'custom', sourceRevision: 'a'.repeat(64), registryIds: ['camera-a', 'camera-b']})]);
  await act(async () => root.unmount());
  const reopenedHost = document.createElement('div'), reopened = createRoot(reopenedHost);
  await act(async () => reopened.render(render(saved)));
  expect(reopenedHost.textContent).toContain('Custom alert');
  await act(async () => reopened.unmount());
});

it('marks conflicting revisions, configuration, duplicate or foreign camera projections unavailable', () => {
  const badCatalog = (types: ReturnType<typeof typeFor>[]) => ({...catalog('camera-b'), catalogAlertTypes: types});
  for (const types of [[typeFor('camera-b', 'c'.repeat(64))], [{...typeFor('camera-b'), providerAvailable: false}],
    [typeFor('camera-b'), typeFor('camera-b')], [typeFor('foreign')]]) {
    const detail = describeNamedV2Policy({...snapshot, catalogs: [catalog('camera-a'), badCatalog(types)]}, draft)!;
    expect(detail.sources).toEqual([expect.objectContaining({id: 'custom', available: false, registryIds: [], reason: expect.stringContaining('conflicting or unauthorized')})]);
    expect(detail.sources[0].sourceRevision).toBeUndefined();
  }
});


it('does not add a conflicting-revision type in the real editor', async () => {
  const changed = {...catalog('camera-b'), catalogAlertTypes: [typeFor('camera-b', 'c'.repeat(64))]};
  const detail = describeNamedV2Policy({...snapshot, catalogs: [catalog('camera-a'), changed]}, draft)!;
  const onDraftChange = jest.fn(), host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyV2Editor policy={draft} sources={detail.sources} cameras={detail.cameras}
    supportedPolicySchemas={['responsePolicyV2']} scopeAvailable configurationAvailable={false} scopeKey="scope" authorityKey="owner-snapshot" canEdit onSave={jest.fn()} onDraftChange={onDraftChange} />));
  await act(async () => {const field = host.querySelector<HTMLSelectElement>('select[aria-label="Add alert type"]')!;
    field.value = JSON.stringify(['custom', 'operational']); field.dispatchEvent(new Event('change', {bubbles: true}));});
  await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Add type')!.click());
  expect(onDraftChange).not.toHaveBeenCalled(); expect(host.textContent).toContain('Alert type unavailable');
  await act(async () => root.unmount());
});
