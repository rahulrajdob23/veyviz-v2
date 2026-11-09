/** @jest-environment jsdom */
import { readLinkedIncidentEvent, readLinkedTaskCapabilities, prepareOperationsTask, readPendingOperationsTask } from '@/lib/operations-ledger';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
const fetchMock = jest.mocked(authenticatedFetch);
const event = { id: 'event-a', tenantId: 'tenant-a', siteId: 'site-a', areaId: 'area-a', rulePackId: 'pack-a', cameraId: 'camera-a', title: 'Staff response', plainLanguageIssue: 'Incident', limitation: 'Human review required', status: 'open', version: 1, occurredAt: '2026-11-04T00:00:00Z', i5Managed: true };
const response = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;
beforeEach(() => fetchMock.mockReset());
it('reads an exact authorized event without relying on the queue', async () => {
 fetchMock.mockResolvedValueOnce(response(event)); const signal = new AbortController().signal;
 expect(await readLinkedIncidentEvent('scope-a', 'event-a', 'tenant-a', 'site-a', signal)).toMatchObject(event);
 expect(fetchMock).toHaveBeenCalledWith('scope-a', '/web-api/operations-ledger/exceptions/event-a', expect.objectContaining({ signal }));
});
it('reads a committed generic Alert task without inventing Operations identities',async()=>{
 const {areaId:_area,rulePackId:_pack,...base}=event;
 const generic={...base,sourceKind:'generic_alert',registryId:'camera-a',sourceEventIds:['source'],sourceTimeAssurance:'unverified',
  sourceReceivedAt:'2026-11-04T00:00:01Z',genericSource:{incidentId:'incident',openingAlertId:'source',sourceEventId:'source',sourceActionableId:'SOURCE',
    sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)}};
 fetchMock.mockResolvedValueOnce(response(generic));
 expect(await readLinkedIncidentEvent('scope-a','event-a','tenant-a','site-a',new AbortController().signal)).toMatchObject(generic);
 for(const changed of [{...generic,areaId:'invented'},{...generic,rulePackId:'invented'},
  {...generic,registryId:'other'},{...generic,sourceEventIds:['other']},{...generic,genericSource:{...generic.genericSource,ruleId:'invented'}}]){
  fetchMock.mockResolvedValueOnce(response(changed));
  await expect(readLinkedIncidentEvent('scope-a','event-a','tenant-a','site-a',new AbortController().signal)).rejects.toThrow();
 }
});
it.each([{ ...event, id: 'other' }, { ...event, tenantId: 'tenant-b' }, { ...event, siteId: 'site-b' }, null])('rejects mismatched or missing event', async value => {
 fetchMock.mockResolvedValueOnce(response(value)); await expect(readLinkedIncidentEvent('scope-a', 'event-a', 'tenant-a', 'site-a', new AbortController().signal)).rejects.toThrow();
});
it('requires current capabilities and fails closed on malformed responses', async () => {
 fetchMock.mockResolvedValueOnce(response({ available: false, actions: [] }));
 expect(await readLinkedTaskCapabilities('scope-a', 'event-a', new AbortController().signal)).toEqual({ available: false, actions: [] });
 fetchMock.mockResolvedValueOnce(response({ available: true, actions: [], leaked: true }));
 await expect(readLinkedTaskCapabilities('scope-a', 'event-a', new AbortController().signal)).rejects.toThrow();
});

it('accepts a bounded owner workflow reference while rejecting malformed references', async () => {
 const signal = new AbortController().signal;
 fetchMock.mockResolvedValueOnce(response({ available: true, policyRevision: 'v1', workflowId: 'north', actions: [] }));
 expect(await readLinkedTaskCapabilities('scope-a', 'event-a', signal)).toMatchObject({ workflowId: 'north' });
 for (const workflowId of ['', ' north', 'x'.repeat(201), 'bad\nname', 3]) {
  fetchMock.mockResolvedValueOnce(response({ available: true, policyRevision: 'v1', workflowId, actions: [] }));
  await expect(readLinkedTaskCapabilities('scope-a', 'event-a', signal)).rejects.toThrow();
 }
});

it('keeps pending task commands scoped to the authenticated login', () => {
 sessionStorage.clear();
 Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => '00000000-0000-4000-8000-000000000001' });
 const pending = prepareOperationsTask(event, 'accept', undefined, undefined, 'scope-a');
 expect(readPendingOperationsTask(event, 'scope-a')).toEqual(pending);
 expect(readPendingOperationsTask(event, 'scope-b')).toBeNull();
});
