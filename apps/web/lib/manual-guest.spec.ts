import { createGuest, guestAreas, guestFollowUpChoices, guestFollowUpLabel, guestVisits, transitionGuest } from './manual-guest';
import { authenticatedFetch } from './authenticated-fetch';

jest.mock('./authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
const response = (value: unknown) => ({ ok: true, json: async () => value }) as Response;

it('requires exact site and tenant scope on choices and visit responses', async () => {
  jest.mocked(authenticatedFetch).mockResolvedValueOnce(response({choices:[{siteId:'site',areaId:'area',label:'Gate',cameras:[{registryId:'camera',label:'Entrance',writable:true}]}],hasMore:false,cameraChoicesAvailable:true,cameraBindingAvailable:true}));
  await expect(guestAreas('scope','site')).resolves.toMatchObject({choices:[{cameras:[{registryId:'camera',label:'Entrance',writable:true}]}]});
  jest.mocked(authenticatedFetch).mockResolvedValueOnce(response({ choices: [{ siteId: 'other', areaId: 'area', label: 'Gate',cameras:[] }], hasMore: false,cameraChoicesAvailable:false,cameraBindingAvailable:false }));
  await expect(guestAreas('scope', 'site')).rejects.toMatchObject({ status: 503 });
  jest.mocked(authenticatedFetch).mockResolvedValueOnce(response([{ id: 'visit:one', tenantId: 'other', siteId: 'site', areaId: 'area',
    visitRef: `v_${'a'.repeat(32)}`, hostRef: null, expectedFrom: '2026-11-04T09:00:00.000Z', expectedUntil: '2026-11-04T10:00:00.000Z',
    state: 'expected', version: 1, updatedAt: '2026-11-04T09:00:00.000Z' }]));
  await expect(guestVisits('scope', 'tenant', 'site', 'area')).rejects.toMatchObject({ status: 503 });
});

it('sends an exact versioned action in a JSON body and not the URL', async () => {
  jest.mocked(authenticatedFetch).mockResolvedValueOnce(response({ id: 'visit:one', state: 'arrived', version: 2 }));
  const body = { siteId: 'site', areaId: 'area', visitId: 'visit:one', commandId: 'command', expectedVersion: 1, action: 'arrive' as const };
  await transitionGuest('scope', body);
  expect(authenticatedFetch).toHaveBeenCalledWith('scope', '/web-api/operations-ledger/visits/actions', expect.objectContaining({ method: 'POST', body: JSON.stringify(body) }));
});

it('treats a changed login scope as revoked access rather than a visit conflict', async () => {
  jest.mocked(authenticatedFetch).mockResolvedValueOnce({ ok: false, status: 409,
    headers: new Headers({ 'x-veyviz-auth-scope': 'changed' }) } as Response);
  await expect(guestAreas('old-scope', 'site')).rejects.toMatchObject({ status: 401 });
});

it('rejects mutation receipts that do not match the requested operation', async () => {
  const create = { siteId: 'site', areaId: 'area', commandId: 'command', expectedVersion: 0 as const,
    visitRef: `v_${'a'.repeat(32)}`, hostRef: null, expectedFrom: '2026-11-04T09:00:00.000Z', expectedUntil: '2026-11-04T10:00:00.000Z' };
  jest.mocked(authenticatedFetch).mockResolvedValueOnce(response({ id: 'visit:one', state: 'arrived', version: 1 }));
  await expect(createGuest('scope', create)).rejects.toMatchObject({ status: 503 });
  jest.mocked(authenticatedFetch).mockResolvedValueOnce(response({ id: 'visit:other', state: 'arrived', version: 2 }));
  await expect(transitionGuest('scope', { siteId: 'site', areaId: 'area', visitId: 'visit:one', commandId: 'command',
    expectedVersion: 1, action: 'arrive' })).rejects.toMatchObject({ status: 503 });
});

it('falls back to strict legacy area choices only when an older Gateway rejects the opt-in query',async()=>{
  jest.mocked(authenticatedFetch).mockResolvedValueOnce({ok:false,status:400,headers:new Headers()} as Response).mockResolvedValueOnce(response({choices:[{siteId:'site',areaId:'area',label:'Gate'}],hasMore:false}));
  await expect(guestAreas('scope','site')).resolves.toEqual({choices:[{siteId:'site',areaId:'area',label:'Gate',cameras:[]}],hasMore:false,cameraChoicesAvailable:false,cameraBindingAvailable:false});
});

it('accepts only current camera source choices and an exact scoped saved label',async()=>{
 const binding={sourceId:'source',sourceRevision:1,sourceApprovalHash:'b'.repeat(64),policyId:'policy',policyRevision:1,policyHash:'a'.repeat(64),label:'Visitor response',location:{kind:'camera',id:'camera',siteId:'site',revision:'r'},typeKey:'visit-missed',registryId:'camera',registryIds:['camera'],siteId:'site'};
 jest.mocked(authenticatedFetch).mockResolvedValueOnce(response({available:true,items:[{binding,label:'Visitor response'}],limited:false}));
 await expect(guestFollowUpChoices('scope','site','camera')).resolves.toMatchObject({items:[{label:'Visitor response'}]});
 jest.mocked(authenticatedFetch).mockResolvedValueOnce(response({available:true,items:[{binding,label:'Visitor response'}],limited:false}));
 await expect(guestFollowUpChoices('scope','site','other')).rejects.toMatchObject({status:503});
 jest.mocked(authenticatedFetch).mockResolvedValueOnce(response({label:'Visitor response'}));
 await expect(guestFollowUpLabel('scope','site','area','visit')).resolves.toEqual({label:'Visitor response'});
});


it('sends the exclusive visit cursor and rejects a repeated cursor row',async()=>{
 const row={id:'visit:one',tenantId:'tenant',siteId:'site',areaId:'area',visitRef:`v_${'a'.repeat(32)}`,hostRef:null,expectedFrom:'2026-11-04T09:00:00.000Z',expectedUntil:'2026-11-04T10:00:00.000Z',state:'expected',version:1,updatedAt:'2026-11-04T09:00:00.000Z'};
 jest.mocked(authenticatedFetch).mockResolvedValueOnce(response([row]));
 await expect(guestVisits('scope','tenant','site','area',undefined,'visit:one')).rejects.toMatchObject({status:503});
 expect(authenticatedFetch).toHaveBeenCalledWith('scope','/web-api/operations-ledger/visits?siteId=site&areaId=area&limit=100&afterId=visit%3Aone',expect.anything());
});
