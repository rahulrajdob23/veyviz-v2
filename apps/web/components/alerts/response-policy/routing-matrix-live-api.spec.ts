import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { staffGroupsApi } from '@/components/iam/staff-groups-api';
import { listWorkflows } from '@/components/supervision/supervision-client';
import { listPolicyCameras } from './response-policy-client';
import { advanceRoutingGroup, captureRoutingGroupUpdate, readRoutingGroupUpdate, advanceRoutingSetup, loadPublishedRoutingRules, loadRoutingAreaAccess, createRoutingArea, loadRoutingCameras, loadRoutingChoices, type RoutingSetup } from './routing-matrix-live-api';

jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
jest.mock('@/components/iam/staff-groups-api', () => ({ staffGroupsApi: jest.fn() }));
jest.mock('@/components/supervision/supervision-client', () => ({ listWorkflows: jest.fn() }));
jest.mock('./response-policy-client', () => ({ listPolicyCameras: jest.fn() }));

const fetcher = jest.mocked(authenticatedFetch);
const scope = 'verified-session';
const tenantId = 'tenant';
const siteId = 'site';
const registryId = 'camera';
const areaId = 'area';
const alertTypeKey = 'staff-help';
const areaRevision = 'ledger-area:11111111-1111-4111-8111-111111111111';
const policy = { tenantId, siteId, policyId: 'policy',
  schemaVersion: 'ticketingGroupRoutingV3' as const, state: 'draft' as const, revision: 1,
  rules: [{ ruleId: 'rule', areaId, areaRevision, alertTypeKey, alertTypeRevision: 'a'.repeat(64), staffGroupId: 'group',
    staffGroupRevision: 3, workflowId: 'workflow', workflowRevision: 'workflow-1', defaultPriority: 'high' as const }],
};
const setup: RoutingSetup = { draftRequest: { policy, expectedRevision: 0, commandId: 'save-command' },
  registryId, publishCommandId: 'publish-command' };
const draft = { tenantId, siteId, policyId: policy.policyId, revision: 1, digest: 'b'.repeat(64) };
const published = { ...draft, revision: 2, digest: 'c'.repeat(64) };
const cameraSelections = [{ ruleId: 'rule', registryId }];
const ready = { status: 'ready', draft, readinessDigest: 'd'.repeat(64) };
const publication = { status: 'published', draft, published, commandId: setup.publishCommandId };
const bindingDigest = 'e'.repeat(64);
const response = (data: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data } as Response);
const posted = () => fetcher.mock.calls.map(([, , init]) => JSON.parse(init?.body as string));

beforeEach(() => { jest.resetAllMocks(); });

it('loads the saved routing list across pages using the exact authorized site and cameras', async () => {
  const item = { registryId, published, rule: policy.rules[0] };
  const cursor = { afterKey: '1'.repeat(64), scopeDigest: '2'.repeat(64) };
  fetcher.mockResolvedValueOnce(response({ status: 'available', items: [], nextCursor: cursor }));
  fetcher.mockResolvedValueOnce(response({ status: 'available', items: [item] }));
  const signal = new AbortController().signal;
  await expect(loadPublishedRoutingRules(scope, tenantId, siteId, [registryId], signal)).resolves.toEqual([item]);
  expect(posted()).toEqual([
    { siteId, registryIds: [registryId], limit: 20 },
    { siteId, registryIds: [registryId], limit: 20, cursor },
  ]);
  expect(fetcher).toHaveBeenCalledWith(scope, '/web-api/alerts/response-policies/ticketing-published-list',
    expect.objectContaining({ method: 'POST', cache: 'no-store', signal }));
});

it.each([
  ['other tenant', { registryId, published: { ...published, tenantId: 'other' }, rule: policy.rules[0] }],
  ['other site', { registryId, published: { ...published, siteId: 'other' }, rule: policy.rules[0] }],
  ['other camera', { registryId: 'other', published, rule: policy.rules[0] }],
])('refuses a published rule for an %s', async (_label, item) => {
  fetcher.mockResolvedValueOnce(response({ status: 'available', items: [item] }));
  await expect(loadPublishedRoutingRules(scope, tenantId, siteId, [registryId], new AbortController().signal))
    .rejects.toThrow('Ambiguous published routing scope');
});

it('distinguishes an unavailable published list from a verified empty list', async () => {
  fetcher.mockResolvedValueOnce(response({ status: 'unavailable' }));
  fetcher.mockResolvedValueOnce(response({ status: 'available', items: [] }));
  const signal = new AbortController().signal;
  await expect(loadPublishedRoutingRules(scope, tenantId, siteId, [registryId], signal)).rejects.toThrow('Published routing list unavailable');
  await expect(loadPublishedRoutingRules(scope, tenantId, siteId, [registryId], signal)).resolves.toEqual([]);
});

it('requires a fresh exact site and registry camera permission before offering area creation', async () => {
  const signal = new AbortController().signal;
  const expected = { siteId, cameraId: registryId, allowed: true, areas: [] };
  for (const [reply, allowed] of [
    [response(expected), true], [response({ ...expected, siteId: 'elsewhere' }), false],
    [response({ ...expected, cameraId: 'other' }), false], [response({ ...expected, allowed: false }), false],
    [response(expected, 403), false], [response({}, 404), false],
  ] as const) {
    fetcher.mockResolvedValueOnce(reply);
    await expect(loadRoutingAreaAccess(scope, tenantId, siteId, registryId, signal)).resolves.toEqual(allowed ? expected : null);
  }
  expect(fetcher.mock.calls).toEqual(Array.from({ length: 6 }, () => [
    scope, '/web-api/operations-ledger/v1/routing-areas?siteId=site&cameraId=camera', { method: 'GET', cache: 'no-store', signal },
  ]));
});

it('discards a matching area permission that arrives after a camera change cancels its lookup', async () => {
  const controller = new AbortController();
  fetcher.mockImplementationOnce(async () => {
    controller.abort();
    return response({ siteId, cameraId: registryId, allowed: true, areas: [] });
  });
  await expect(loadRoutingAreaAccess(scope, tenantId, siteId, registryId, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
});

it('creates an area only for the selected site and camera and requires the matching owner receipt', async () => {
  const signal = new AbortController().signal;
  const input = { id: areaId, siteId, registryId, name: 'Entrance' };
  const receipt = { id: areaId, siteId, name: input.name, cameraIds: [registryId], enabled: true, routingRevision: areaRevision };
  fetcher.mockResolvedValueOnce(response(receipt, 201))
    .mockResolvedValueOnce(response({ ...receipt, cameraIds: ['wrong'] }, 201))
    .mockResolvedValueOnce(response({ ...receipt, siteId: 'wrong' }, 201))
    .mockResolvedValueOnce(response({ code: 'already-mapped' }, 409));
  await expect(createRoutingArea(scope, input, signal)).resolves.toBeUndefined();
  await expect(createRoutingArea(scope, input, signal)).rejects.toThrow('receipt did not match');
  await expect(createRoutingArea(scope, input, signal)).rejects.toThrow('receipt did not match');
  await expect(createRoutingArea(scope, input, signal)).rejects.toThrow('creation unavailable');
  expect(fetcher.mock.calls).toEqual(Array.from({ length: 4 }, () => [
    scope, '/web-api/operations-ledger/v1/routing-areas',
    { cache: 'no-store', method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) },
  ]));
});

it('keeps routing camera pagination on its original site and stops a cancelled search', async () => {
  const camera = { registryId, siteId, name: 'Entrance' };
  const second = { ...camera, registryId: 'second' };
  const first = { data: { items: [camera], nextCursor: 'next' }, runtimeAvailable: false };
  const list = jest.mocked(listPolicyCameras);
  const signal = new AbortController().signal;
  list.mockResolvedValueOnce(first).mockResolvedValueOnce({ data: { items: [second], nextCursor: null }, runtimeAvailable: false });
  await expect(loadRoutingCameras(scope, signal, siteId)).resolves.toEqual([camera, second]);
  expect(list.mock.calls).toEqual([[scope, null, signal, siteId], [scope, 'next', signal, siteId]]);
  const request = new AbortController();
  list.mockImplementationOnce(async () => { request.abort(); return first; });
  await expect(loadRoutingCameras(scope, request.signal, siteId)).rejects.toMatchObject({ name: 'AbortError' });
  expect(list).toHaveBeenCalledTimes(3);
});

it('retains a published policy as incomplete and retries its exact binding without republishing', async () => {
  fetcher.mockResolvedValueOnce(response({ status: 'saved', draft })).mockResolvedValueOnce(response(ready))
    .mockResolvedValueOnce(response(publication)).mockResolvedValueOnce(response({ status: 'blocked', code: 'authority_unavailable' }));
  let state = setup;
  const retain = (current: RoutingSetup) => { state = current; };
  const signal = new AbortController().signal;
  await expect(advanceRoutingSetup(scope, setup, signal, retain)).rejects.toMatchObject({ reason: 'blocked' });
  expect(state).toEqual({ ...setup, draft, readinessDigest: ready.readinessDigest, published });
  fetcher.mockResolvedValueOnce(response({ status: 'bound', bindingDigest }));
  await advanceRoutingSetup(scope, state, signal, retain);
  expect(state).toEqual({ ...setup, draft, readinessDigest: ready.readinessDigest, published, bindingDigest });
  const bindRequest = { operation: 'bindSource', request: { tenantId, siteId, registryId, areaId, alertTypeKey, published, expectedBindingDigest: null } };
  expect(posted()).toEqual([
    { operation: 'saveDraft', request: setup.draftRequest, cameraSelections },
    { operation: 'readiness', request: { draft, cameraSelections } },
    { operation: 'publish', request: { draft, cameraSelections, readinessDigest: ready.readinessDigest, commandId: setup.publishCommandId } },
    bindRequest, bindRequest,
  ]);
  expect(fetcher.mock.calls.every(([session, path]) => session === scope && path === '/web-api/alerts/response-policies/ticketing-routing')).toBe(true);
});

it('holds a foreign publication receipt before attempting any camera binding', async () => {
  fetcher.mockResolvedValueOnce(response(ready)).mockResolvedValueOnce(response({ ...publication, published: { ...published, siteId: 'other' } }));
  const retain = jest.fn();
  await expect(advanceRoutingSetup(scope, { ...setup, draft }, new AbortController().signal, retain)).rejects.toThrow();
  expect(retain).toHaveBeenCalledTimes(1);
  expect(retain).toHaveBeenCalledWith({ ...setup, draft, readinessDigest: ready.readinessDigest });
  expect(posted().map(body => body.operation)).toEqual(['readiness', 'publish']);
});

it('resumes an uncertain publication with the same command and readiness digest', async () => {
  fetcher.mockResolvedValueOnce(response(ready)).mockRejectedValueOnce(new Error('response interrupted'));
  let state: RoutingSetup = { ...setup, draft };
  const retain = (current: RoutingSetup) => { state = current; };
  const signal = new AbortController().signal;
  await expect(advanceRoutingSetup(scope, state, signal, retain)).rejects.toThrow('response interrupted');
  expect(state).toEqual({ ...setup, draft, readinessDigest: ready.readinessDigest });
  fetcher.mockResolvedValueOnce(response(publication)).mockResolvedValueOnce(response({ status: 'bound', bindingDigest }));
  await advanceRoutingSetup(scope, state, signal, retain);
  expect(posted()[1]).toEqual(posted()[2]);
  expect(posted().map(body => body.operation)).toEqual(['readiness', 'publish', 'publish', 'bindSource']);
  expect(state.bindingDigest).toBe(bindingDigest);
});

const typesPath = '/web-api/alerts/response-policies/ticketing-type-choices';
const areasPath = '/web-api/operations-ledger/v1/routing-areas?siteId=site&cameraId=camera';
const selectedCamera = { siteId, registryId, name: 'Entrance' };
const nativeType = { alertTypeKey, alertTypeRevision: 'a'.repeat(64), label: 'Staff help' };
const native = { version: 3, tenantId, siteId, registryId, types: [nativeType] };

function choicesFixture(nativeResponse = response(native, 201), areas: unknown[] = []) {
  const matchingWorkflow = { workflowId: 'workflow', name: 'Current Workflow', revision: 'workflow-1', cameraIds: [registryId] };
  const groups = jest.fn().mockResolvedValue({ groups: [] });
  jest.mocked(staffGroupsApi).mockReturnValue({ list: groups } as never);
  jest.mocked(listWorkflows).mockResolvedValue({
    defaultAvailable: false, items: [matchingWorkflow, { ...matchingWorkflow, workflowId: 'other', cameraIds: ['another-camera'] }],
    nextCursor: null,
  });
  fetcher.mockImplementation(async (_scope, path) => {
    if (path === typesPath) return nativeResponse;
    if (path === areasPath) return response({ siteId, cameraId: registryId, allowed: true, areas });
    throw new Error('unexpected lookup');
  });
  return { matchingWorkflow, groups };
}

it('offers only owner-proven Ledger area revisions for the selected camera', async () => {
  const base = { id: areaId, tenantId, siteId, name: 'Operations area' };
  const ticketingRoutingV3 = { revision: areaRevision, registryIds: [registryId] };
  const { matchingWorkflow, groups } = choicesFixture(response(native, 201), [
    { ...base, id: 'ready-area', ticketingRoutingV3 },
  ]);
  const signal = new AbortController().signal;
  const result = await loadRoutingChoices(scope, tenantId, selectedCamera, signal, true);
  expect(result).toEqual({
    areas: [{ ...base, id: 'ready-area', revision: areaRevision, registryIds: [registryId] }],
    canCreateArea: true,
    types: [nativeType], workflows: [matchingWorkflow], groups: [],
  });
  expect(fetcher).toHaveBeenCalledWith(scope, typesPath, {
    cache: 'no-store', method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ siteId, registryId }),
  });
  expect(fetcher).toHaveBeenCalledWith(scope, areasPath, { method: 'GET', cache: 'no-store', signal });
  expect(groups).toHaveBeenCalledWith({ siteId, limit: 50 }, signal);
  expect(listWorkflows).toHaveBeenCalledWith(scope, undefined, signal);
});

it('rejects stale or foreign area facts without suggesting another write', async () => {
  const area = { id: areaId, tenantId, siteId, name: 'Entrance' };
  const ticketingRoutingV3 = { revision: areaRevision, registryIds: [registryId] };
  for (const areas of [
    [area],
    [{ ...area, tenantId: 'foreign', ticketingRoutingV3 }],
    [{ ...area, siteId: 'foreign', ticketingRoutingV3 }],
    [{ ...area, ticketingRoutingV3: { ...ticketingRoutingV3, registryIds: ['foreign-camera'] } }],
    [{ ...area, ticketingRoutingV3 }, { ...area, ticketingRoutingV3 }],
  ]) {
    choicesFixture(response(native, 201), areas);
    const result = await loadRoutingChoices(scope, tenantId, selectedCamera, new AbortController().signal, true);
    expect(result).toMatchObject({ areas: [], canCreateArea: false, types: [nativeType] });
  }
});

it('fails closed on foreign, duplicate or malformed native type choices', async () => {
  for (const choice of [
    { ...native, tenantId: 'other' }, { ...native, siteId: 'other' }, { ...native, registryId: 'other' },
    { ...native, types: [nativeType, nativeType] },
    { ...native, types: [{ ...nativeType, alertTypeRevision: 'invalid' }] },
    { ...native, types: [{ ...nativeType, providerAvailable: true }] },
  ]) {
    choicesFixture(response(choice));
    await expect(loadRoutingChoices(scope, tenantId, selectedCamera, new AbortController().signal, true)).rejects.toThrow();
  }
});

it('keeps native type denial and unavailability closed without a catalog fallback', async () => {
  for (const status of [403, 503]) {
    fetcher.mockClear();
    choicesFixture(response(native, status));
    await expect(loadRoutingChoices(scope, tenantId, selectedCamera, new AbortController().signal, true))
      .rejects.toThrow('Native Ticketing alert types unavailable');
    expect(fetcher.mock.calls.map(([, path]) => path)).toEqual([typesPath, areasPath]);
  }
});

it('retains and retries the exact group update after an unconfirmed response', async () => {
  const signal = new AbortController().signal;
  const item = { registryId, published, rule: policy.rules[0], bindingDigest };
  const captured = captureRoutingGroupUpdate(item, 'actor');
  expect(readRoutingGroupUpdate(JSON.stringify(captured), tenantId, 'other', siteId)).toBeNull();
  expect(readRoutingGroupUpdate(JSON.stringify(captured), tenantId, 'actor', 'other')).toBeNull();
  const read = jest.fn().mockResolvedValue({ tenantId, groupId: 'group', siteIds: [siteId], archived: false, rev: 4 });
  jest.mocked(staffGroupsApi).mockReturnValue({ read } as never);
  let retained = captured;
  fetcher.mockRejectedValueOnce(new Error('response lost'));
  await expect(advanceRoutingGroup(scope, captured, signal, value => { retained = value; })).rejects.toThrow();
  expect(retained.staffGroupRevision).toBe(4);
  const first = posted()[0];
  fetcher.mockResolvedValueOnce(response({ status: 'advanced', commandId: captured.commandId,
    published: { ...published, revision: 3, digest: 'f'.repeat(64) }, bindingDigest: '1'.repeat(64) }));
  await advanceRoutingGroup(scope, retained, signal, () => { throw new Error('must not reread'); });
  expect(posted()[1]).toEqual(first);
  expect(read).toHaveBeenCalledTimes(1);
});
