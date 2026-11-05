import {PolicyRouteChoicesRequestSchema,PolicyRouteChoicesResponseSchema,PolicyRouteSaveRequestSchema,PolicyRouteSaveResponseSchema,PolicyDefaultRecipientsResponseSchema,PolicyLedgerChoicesResponseSchema} from '@veyviz/contracts/dist/response-policy-route-v1';
import type {z} from 'zod';
import {authenticatedFetch} from '@/lib/authenticated-fetch';
import {PolicyRequestError} from './response-policy-client';
export type PolicyRouteChoices=z.infer<typeof PolicyRouteChoicesResponseSchema>['data'];
export type PolicyRouteConfiguration=z.infer<typeof PolicyRouteSaveRequestSchema>['configuration'];
async function request<S extends z.ZodTypeAny>(scope:string,path:string,body:unknown,schema:S,signal?:AbortSignal):Promise<z.output<S>>{
  const result=await authenticatedFetch(scope,`/web-api/alerts/response-policies/routes/${path}`,{method:'POST',cache:'no-store',signal,
    headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!result.ok)throw new PolicyRequestError(result.status);return schema.parse(await result.json());
}
export function readPolicyRouteChoices(scope:string,body:z.infer<typeof PolicyRouteChoicesRequestSchema>,signal?:AbortSignal){
  return request(scope,'choices',PolicyRouteChoicesRequestSchema.parse(body),PolicyRouteChoicesResponseSchema,signal);
}
export function savePolicyRoute(scope:string,body:z.infer<typeof PolicyRouteSaveRequestSchema>,signal?:AbortSignal){
  return request(scope,'save',PolicyRouteSaveRequestSchema.parse(body),PolicyRouteSaveResponseSchema,signal);
}

export function readPolicyDefaultRecipients(scope:string,body:z.infer<typeof PolicyRouteChoicesRequestSchema>,signal?:AbortSignal){
  return request(scope,'default-recipients',PolicyRouteChoicesRequestSchema.parse(body),PolicyDefaultRecipientsResponseSchema,signal);
}

export function readPolicyLedgerChoices(scope:string,body:z.infer<typeof PolicyRouteChoicesRequestSchema>,signal?:AbortSignal){
  return request(scope,'ledger-choices',PolicyRouteChoicesRequestSchema.parse(body),PolicyLedgerChoicesResponseSchema,signal);
}
