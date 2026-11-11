import { ManualGuestChoicesResultSchema, ManualGuestExtendedChoicesResultSchema, ManualGuestVisitSchema, ManualGuestMutationResultSchema,
  ManualGuestCreateBodySchema, ManualGuestTransitionBodySchema, type ManualGuestCreateBody,
  type ManualGuestTransitionBody } from '@veyviz/contracts/dist/manual-guest-v1';
import {VisitFollowUpChoicesResultSchema,VisitFollowUpLabelResultSchema} from '@veyviz/contracts/dist/visit-follow-up-v1';
import { GuestIdentityCreateV2Schema, GuestIdentityListV2Schema, GuestIdentityReadV2Schema, GuestArrivalV2Schema, type GuestIdentityCreateV2 } from '@veyviz/contracts/dist/manual-guest-identity-v2';
import type { z } from 'zod';
import { authenticatedFetch } from './authenticated-fetch';
import { AUTHENTICATED_SCOPE_HEADER } from './authenticated-scope';

export class ManualGuestError extends Error { constructor(public readonly status: number) { super('Guest desk request failed'); } }
const base = '/web-api/operations-ledger/visits';
async function request(scope: string, path: string, init?: RequestInit) {
  const response = await authenticatedFetch(scope, path, { cache: 'no-store', ...init });
  if (!response.ok) throw new ManualGuestError(response.status === 409 &&
    response.headers?.get(AUTHENTICATED_SCOPE_HEADER) === 'changed' ? 401 : response.status);
  return response.json();
}
export async function guestAreas(scope: string, siteId: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ siteId, limit: '100', includeCameras:'1' });
  let result:ReturnType<typeof ManualGuestExtendedChoicesResultSchema.parse>;
  try { result=ManualGuestExtendedChoicesResultSchema.parse(await request(scope, `${base}/choices?${query}`, { signal })); }
  catch(error){
    if(!(error instanceof ManualGuestError)||error.status!==400)throw error;
    query.delete('includeCameras');const legacy=ManualGuestChoicesResultSchema.parse(await request(scope, `${base}/choices?${query}`, { signal }));
    result={choices:legacy.choices.map(choice=>({...choice,cameras:[]})),hasMore:legacy.hasMore,cameraChoicesAvailable:false,cameraBindingAvailable:false};
  }
  if (result.choices.some(item => item.siteId !== siteId)) throw new ManualGuestError(503);
  return result;
}
export async function guestFollowUpChoices(scope:string,siteId:string,registryId:string,signal?:AbortSignal){
  const query=new URLSearchParams({siteId,registryId});
  const result=VisitFollowUpChoicesResultSchema.parse(await request(scope,`${base}/follow-up-choices?${query}`,{signal}));
  if(result.items.some(item=>item.binding.siteId!==siteId||item.binding.registryId!==registryId))throw new ManualGuestError(503);
  return result;
}
export async function guestFollowUpLabel(scope:string,siteId:string,areaId:string,visitId:string,signal?:AbortSignal){
  const query=new URLSearchParams({siteId,areaId});
  return VisitFollowUpLabelResultSchema.parse(await request(scope,`${base}/${encodeURIComponent(visitId)}/follow-up-binding?${query}`,{signal}));
}
export async function guestVisits(scope: string, tenantId: string, siteId: string, areaId: string, signal?: AbortSignal, afterId?: string) {
  const query = new URLSearchParams({ siteId, areaId, limit: '100' });
  if (afterId !== undefined) query.set('afterId', afterId);
  const result = ManualGuestVisitSchema.array().max(100).parse(await request(scope, `${base}?${query}`, { signal }));
  if (result.some(item => item.tenantId !== tenantId || item.siteId !== siteId || item.areaId !== areaId)) throw new ManualGuestError(503);
  if (new Set(result.map(item => item.id)).size !== result.length || (afterId !== undefined && result.some(item => item.id === afterId))) throw new ManualGuestError(503);
  return result;
}
export async function createGuest(scope: string, body: ManualGuestCreateBody, signal?: AbortSignal) {
  const result = ManualGuestMutationResultSchema.parse(await request(scope, base, { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ManualGuestCreateBodySchema.parse(body)) }));
  if (result.state !== 'expected' || result.version !== 1) throw new ManualGuestError(503);
  return result;
}
export async function createGuestV2(scope: string, body: GuestIdentityCreateV2, signal?: AbortSignal) {
  const result = ManualGuestMutationResultSchema.parse(await request(scope, '/web-api/operations-ledger/v2/guest-visits', { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(GuestIdentityCreateV2Schema.parse(body)) }));
  if (result.state !== 'expected' || result.version !== 1) throw new ManualGuestError(503);
  return result;
}
export async function guestIdentitiesV2(scope: string, siteId: string, areaId: string, signal?: AbortSignal, afterId?: string) {
  const body = GuestIdentityListV2Schema.parse({ siteId, areaId, limit: 100, ...(afterId === undefined ? {} : { afterId }) });
  const result = GuestIdentityReadV2Schema.array().max(100).parse(await request(scope, '/web-api/operations-ledger/v2/guest-visits/list', { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  if (result.some(item => item.siteId !== siteId || item.areaId !== areaId)) throw new ManualGuestError(503);
  return result;
}
export async function arriveGuestV2(scope: string, body: z.infer<typeof GuestArrivalV2Schema>, signal?: AbortSignal) {
  const result = ManualGuestMutationResultSchema.parse(await request(scope, '/web-api/operations-ledger/v2/guest-visits/arrive', { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(GuestArrivalV2Schema.parse(body)) }));
  if (result.id !== body.visitId || result.state !== 'arrived' || result.version !== body.expectedVersion + 1) throw new ManualGuestError(503);
  return result;
}
export async function transitionGuest(scope: string, body: ManualGuestTransitionBody, signal?: AbortSignal) {
  const result = ManualGuestMutationResultSchema.parse(await request(scope, `${base}/actions`, { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ManualGuestTransitionBodySchema.parse(body)) }));
  const state = { arrive: 'arrived', admit: 'admitted', deny: 'denied', depart: 'departed', bind_camera:'expected' } as const;
  if (result.id !== body.visitId || result.state !== state[body.action] || result.version !== body.expectedVersion + 1)
    throw new ManualGuestError(503);
  return result;
}
