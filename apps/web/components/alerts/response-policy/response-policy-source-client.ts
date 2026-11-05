import {z} from 'zod';
import {PolicySourceManageResultSchema,PolicySourceSaveRequestSchema,PolicySourceApprovalSchema} from '@veyviz/contracts/dist/response-policy-source-approval-v1';
import {authenticatedFetch} from '@/lib/authenticated-fetch';
import {PolicyRequestError} from './response-policy-client';
export type SourceApproval=z.infer<typeof PolicySourceApprovalSchema>;
export type SourceSave=z.infer<typeof PolicySourceSaveRequestSchema>;
async function post<S extends z.ZodTypeAny>(scope:string,path:string,body:unknown,schema:S,signal?:AbortSignal):Promise<z.output<S>>{
  const response=await authenticatedFetch(scope,`/web-api/alerts/response-policy-sources/${path}`,{method:'POST',cache:'no-store',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!response.ok)throw new PolicyRequestError(response.status);return schema.parse(await response.json());
}
export const manageSources=(scope:string,registryId:string,registryIds?:string[],signal?:AbortSignal)=>post(scope,'manage',{registryId,...(registryIds?{registryIds}: {})},PolicySourceManageResultSchema,signal);
export const saveSource=(scope:string,body:SourceSave,signal?:AbortSignal)=>post(scope,'save',PolicySourceSaveRequestSchema.parse(body),z.object({data:PolicySourceApprovalSchema}).strict(),signal);
