import type {z} from 'zod';
import {PolicyLocationSaveV1Schema,PolicyLocationReadV1Schema,PolicyLocationCurrentV1Schema,
  PolicyLocationReadResultV1Schema,PolicyLocationCurrentResultV1Schema} from '@veyviz/contracts/dist/policy-location-v1';
import {authenticatedFetch} from '@/lib/authenticated-fetch';
import {PolicyRequestError} from './response-policy-client';

export type PolicyLocationSave=z.infer<typeof PolicyLocationSaveV1Schema>;
async function request<S extends z.ZodTypeAny>(scope:string,path:string,body:unknown,schema:S,signal?:AbortSignal):Promise<z.output<S>>{
  const result=await authenticatedFetch(scope,`/web-api/alerts/response-policy-locations/${path}`,{method:'POST',cache:'no-store',signal,
    headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!result.ok)throw new PolicyRequestError(result.status);return schema.parse(await result.json());
}
export function savePolicyLocation(scope:string,body:PolicyLocationSave,signal?:AbortSignal){
  return request(scope,'save',PolicyLocationSaveV1Schema.parse(body),PolicyLocationReadResultV1Schema,signal);
}
export function readPolicyLocation(scope:string,body:z.infer<typeof PolicyLocationReadV1Schema>,signal?:AbortSignal){
  return request(scope,'read',PolicyLocationReadV1Schema.parse(body),PolicyLocationReadResultV1Schema,signal);
}
export function currentPolicyLocation(scope:string,body:z.infer<typeof PolicyLocationCurrentV1Schema>,signal?:AbortSignal){
  return request(scope,'current',PolicyLocationCurrentV1Schema.parse(body),PolicyLocationCurrentResultV1Schema,signal);
}
