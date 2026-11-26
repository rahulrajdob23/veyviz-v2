import { z } from 'zod';
import { ref, location, type ResponsePolicyV1 } from '@veyviz/contracts/dist/response-policy-v1';
import { DrawingRulePredicateSchema } from '@veyviz/shared/dist/domain/measurement-v2';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { ResponsePolicyCatalogAlertTypeV2Schema, ResponsePolicySchema, ResponsePolicySupportedSchemasSchema, type ResponsePolicy } from '@veyviz/contracts/dist/response-policy-v2';
import {PolicyProducerTimeReadRequestSchema,PolicyProducerTimeSaveRequestSchema,PolicyProducerTimeResultSchema} from '@veyviz/contracts/dist/response-policy-producer-time-v1';

const capabilities = ResponsePolicySupportedSchemasSchema.optional();
const listSchema = z.object({ data: z.object({ policies: z.array(ResponsePolicySchema), nextCursor: z.string() }).strict(), runtimeAvailable: z.boolean(), supportedPolicySchemas: capabilities }).strict();
const readSchema = z.object({ data: ResponsePolicySchema, runtimeAvailable: z.boolean(), supportedPolicySchemas: capabilities }).strict();
const saveSchema = z.object({ data: z.object({ hash: z.string().min(1), revision: z.number().int().positive().safe() }).strict(), runtimeAvailable: z.boolean(), supportedPolicySchemas: capabilities }).strict();
const catalogSchema = z.object({ data: z.object({ camera: z.object({ registryId: z.string().min(1), name: z.string().trim().min(1), siteId: z.string().min(1) }).strict(),
  drawings: z.array(z.object({ geometryId: z.string().min(1), geometryRevisionId: z.string().min(1),geometryHash:z.string().min(1).max(200).refine(value=>value.trim().length>0), calibrationVersion: z.number().int().positive().safe(), name: z.string().trim().min(1),
    rules: z.array(z.object({ ruleId: z.string().min(1), ruleRevisionId: z.string().min(1), name: z.string().trim().min(1), alertTypeKey: z.string().optional(),
      predicates: z.array(z.object({ predicateIndex: z.number().int().nonnegative(), predicate: DrawingRulePredicateSchema }).strict()) }).strict()) }).strict()),
  catalogAlertTypes: z.array(ResponsePolicyCatalogAlertTypeV2Schema).max(1000).optional(), catalogAlertTypesAvailable: z.boolean().optional(),
  externalSources: z.array(z.object({ sourceId: ref, sourceRevision: ref, name: z.string().trim().min(1).max(120),
    kind: z.enum(['legacy_alert','coverage_observation','watchlist_match','task_state','visit_state']), domainClass: z.enum(['security','health','operational']),
    siteId: ref, registryIds: z.array(ref).min(1).max(64).refine(ids => new Set(ids).size === ids.length), location, providerAvailable: z.boolean() }).strict()).max(100).optional() }).strict(), runtimeAvailable: z.boolean(), supportedPolicySchemas: capabilities }).strict().superRefine((value, ctx) => {
  const data=value.data;
  if ((data.catalogAlertTypes===undefined)!==(data.catalogAlertTypesAvailable===undefined) ||
      data.catalogAlertTypesAvailable===false && data.catalogAlertTypes?.length) ctx.addIssue({code:'custom',message:'inconsistent catalog availability'});
  if (data.catalogAlertTypes?.some(type=>type.siteId!==data.camera.siteId || type.registryIds.length!==1 || type.registryIds[0]!==data.camera.registryId)) {
    ctx.addIssue({code:'custom',message:'catalog type camera binding mismatch'});
  }
});
export type ResponsePolicyCatalog = z.infer<typeof catalogSchema>['data'];
const camerasSchema = z.object({ data: z.object({ items: z.array(z.object({ registryId: ref, name: z.string().trim().min(1), siteId: ref }).strict()).max(10),
  nextCursor: z.string().min(1).max(1024).nullable() }).strict(), runtimeAvailable: z.boolean() }).strict().superRefine((value, context) => {
  if (new Set(value.data.items.map((item) => item.registryId)).size !== value.data.items.length) context.addIssue({ code: 'custom', message: 'Duplicate camera identity' });
});
const previewSchema = z.object({ data: z.object({ state: z.record(z.unknown()),
  reasons: z.array(z.object({ stageId: ref, state: z.enum(['qualified', 'unknown', 'not_matched']), code: ref, factIds: z.array(ref) }).strict()),
  decisions: z.array(z.object({ stageId: ref, factIds: z.array(ref), reason: ref, kind: z.enum(['stage', 'reminder']), hypothetical: z.literal(true).optional(), explanation: z.string().min(1).max(4000).optional() }).strict()),
  hypothetical: z.literal(true).optional(), externalEffects: z.literal(0), recipientCounts: z.object({ state: z.literal('unavailable'), reason: z.literal('I4_readonly_resolver_not_installed') }).strict() }).strict(),
  runtimeAvailable: z.boolean(), supportedPolicySchemas: capabilities }).strict();
export type PolicyPreview = z.infer<typeof previewSchema>['data'];
const base = '/web-api/alerts/response-policies';

export class PolicyRequestError extends Error {
  constructor(public status: number) { super('Response policy request failed'); }
}
async function request<S extends z.ZodTypeAny>(scope: string, path: string, schema: S, init?: RequestInit): Promise<z.output<S>> {
  const response = await authenticatedFetch(scope, path, { cache: 'no-store', ...init,
    headers: { Accept: 'application/json', ...init?.headers } });
  if (!response.ok) throw new PolicyRequestError(response.status);
  return schema.parse(await response.json());
}
export function listPolicies(scope: string, signal?: AbortSignal, cursor?: string) {
  const query = cursor ? `?${new URLSearchParams({ cursor }).toString()}` : '';
  return request(scope, `${base}${query}`, listSchema, { signal });
}
export function readPolicyCatalog(scope: string, registryId: string, signal?: AbortSignal) {
  return request(scope, `${base}/catalog`, catalogSchema, { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ registryId }) }).then(result=>{
      if(result.data.camera.registryId!==registryId)throw new Error('Catalog camera binding mismatch');
      return result;
    });
}
export async function readPolicyProducerTime(scope:string,registryId:string,clientId:string,signal?:AbortSignal){
  const body=PolicyProducerTimeReadRequestSchema.parse({registryId,clientId});
  const result=await request(scope,`${base}/producer-time/read`,PolicyProducerTimeResultSchema,{method:'POST',signal,
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(result.data&&(result.data.registryId!==registryId||result.data.clientId!==clientId))throw new Error('Producer timing scope mismatch');
  return result;
}
export async function savePolicyProducerTime(scope:string,input:z.input<typeof PolicyProducerTimeSaveRequestSchema>,signal?:AbortSignal){
  const body=PolicyProducerTimeSaveRequestSchema.parse(input);
  const result=await request(scope,`${base}/producer-time`,PolicyProducerTimeResultSchema,{method:'PUT',signal,
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const saved=result.data;
  if(!saved||saved.registryId!==body.registryId||saved.clientId!==body.clientId||saved.revision!==body.expectedRevision+1||
    saved.enabled!==body.enabled||JSON.stringify(saved.assumptions)!==JSON.stringify(body.assumptions))throw new Error('Producer timing save readback mismatch');
  return result;
}
export async function listPolicyCameras(scope: string, cursor: string | null, signal?: AbortSignal, selectedSiteId?: string) {
  const siteId = selectedSiteId === undefined || selectedSiteId === 'all' ? undefined : ref.parse(selectedSiteId);
  const result = await request(scope, `${base}/cameras`, camerasSchema, { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ limit: 10, ...(cursor ? { cursor } : {}), ...(siteId ? { siteId } : {}) }) });
  if (siteId && result.data.items.some(camera => camera.siteId !== siteId)) throw new Error('Camera site binding mismatch');
  return result;
}
export function readPolicy(scope: string, policyId: string, revision?: number, signal?: AbortSignal) {
  return request(scope, `${base}/read`, readSchema, { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ policyId, ...(revision === undefined ? {} : { revision }) }) });
}
export function savePolicy(scope: string, policy: ResponsePolicy, expectedRevision: number, commandId: string, signal?: AbortSignal) {
  return request(scope, base, saveSchema, { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ policy, expectedRevision, commandId }) });
}

export function previewPolicyWithoutEvents(scope: string, policy: ResponsePolicy, now: number, signal?: AbortSignal) {
  return request(scope, `${base}/preview`, previewSchema, { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ policy, facts: [], now }) });
}

export function previewPolicySimulationV2(scope: string, policy: ResponsePolicy, simulation: unknown, now: number, signal?: AbortSignal) {
  return request(scope, `${base}/preview`, previewSchema, { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ policy, facts: [], simulation, now }) });
}

export type HypotheticalOccurrence = { id: string; sourceId: string; kind: 'rule'; tenantId: string; registryId: string; incidentId: string; episodeId: string; ruleRevisionId: string; domainClass: ResponsePolicyV1['selectors'][number]['domainClass']; location: ResponsePolicyV1['location']; qualifiedAtOpen: boolean; occurredAt: number; firstSeenAt: number; status: 'active'; originalSeverity: 'low' | 'medium' | 'high' | 'critical'; roots: string[]; openingSourceId: string; sourceRevision: string; clockErrorMs: number; clockVerified: boolean; simulation: boolean; predicateIndex: number; predicateTrue: boolean };
export function previewHypotheticalOccurrence(scope: string, policy: ResponsePolicyV1, fact: HypotheticalOccurrence, now: number, signal?: AbortSignal) {
  return request(scope, `${base}/preview`, previewSchema, { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ policy, facts: [fact], now }) });
}

export function previewHypotheticalOccurrences(scope: string, policy: ResponsePolicyV1, facts: HypotheticalOccurrence[], now: number, signal?: AbortSignal) {
  return request(scope, `${base}/preview`, previewSchema, { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ policy, facts, now }) });
}
