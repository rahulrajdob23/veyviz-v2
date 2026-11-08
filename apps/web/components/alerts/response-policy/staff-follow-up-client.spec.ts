import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { readStaffFollowUpChoices } from './staff-follow-up-client';

jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));

it('accepts scoped staff choices and rejects an unexpected response', async () => {
  const fetch = jest.mocked(authenticatedFetch);
  const body = { items: [{ workflowId: 'north', name: 'North', revision: 'r1', attendanceDueMs: 60000, cameraIds: ['camera'], principals: [{ id: 'staff', label: 'Staff' }] }], nextCursor: null, principalSearchLimited: false };
  fetch.mockResolvedValueOnce({ ok: true, json: async () => body } as Response);
  await expect(readStaffFollowUpChoices('scope', {} as never)).resolves.toEqual(body);
  expect(fetch).toHaveBeenCalledWith('scope', '/web-api/alerts/response-policies/follow-up/choices', expect.objectContaining({ method: 'POST' }));
  fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ ...body, unexpected: true }) } as Response);
  await expect(readStaffFollowUpChoices('scope', {} as never)).rejects.toThrow();
});


it('opts into a current pair decision without changing legacy requests',async()=>{
  const fetch=jest.mocked(authenticatedFetch),body={items:[],nextCursor:null,principalSearchLimited:false};
  fetch.mockResolvedValueOnce({ok:true,json:async()=>body} as Response);
  await readStaffFollowUpChoices('scope',{} as never);expect(JSON.parse(String(fetch.mock.calls[fetch.mock.calls.length-1]![2]!.body))).not.toHaveProperty('validateSelection');
  fetch.mockResolvedValueOnce({ok:true,json:async()=>({...body,selectionValid:true})} as Response);
  await expect(readStaffFollowUpChoices('scope',{} as never,undefined,undefined,undefined,true)).resolves.toMatchObject({selectionValid:true});
  expect(JSON.parse(String(fetch.mock.calls[fetch.mock.calls.length-1]![2]!.body))).toHaveProperty('validateSelection',true);
});


it('forwards the exact V2 policy to the existing staff owner validation', async () => {
  const fetch = jest.mocked(authenticatedFetch);
  const policy = {schemaVersion: 'responsePolicyV2', policyId: 'policy', selectors: [{id: 's', sourceId: 'custom'}]};
  fetch.mockResolvedValueOnce({ok: true, json: async () => ({items: [], nextCursor: null, principalSearchLimited: false, selectionValid: false})} as Response);
  await readStaffFollowUpChoices('scope', policy as never, undefined, undefined, undefined, true);
  expect(JSON.parse(String(fetch.mock.calls[fetch.mock.calls.length - 1]![2]!.body))).toEqual({policy, validateSelection: true});
});
