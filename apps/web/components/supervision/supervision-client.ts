import { z } from 'zod';
import { authenticatedFetch } from '@/lib/authenticated-fetch';

const ref = z.string().min(1).max(200).refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value));
const camera = z.object({ registryId: ref, geometryRevisionId: ref }).strict();
const config = z.object({ configId: ref, name: z.string().trim().min(1).max(100), siteId: ref, cameras: z.array(camera).min(1).max(64), policyId: ref, workflowId: ref }).strict();
const view = z.object({ configuration: config, revision: z.number().int().positive().safe(), state: z.literal('draft'), cameras: z.array(z.object({ registryId: ref, geometry: z.enum(['observed_active_at_snapshot', 'unavailable']), observedAt: z.string().datetime() }).strict()), references: z.object({ policy: z.literal('unverified'), workflow: z.literal('unverified') }).strict(), activation: z.literal('unverified'), runtimeAvailable: z.literal(false) }).strict();
const page = z.object({ items: z.array(view).max(10), nextCursor: z.string().min(1).max(1024).nullable(), runtimeAvailable: z.literal(false) }).strict();
const workflows = z.object({ defaultAvailable: z.boolean(), items: z.array(z.object({ workflowId: ref, name: z.string().min(1).max(100), revision: ref, cameraIds: z.array(ref).min(1).max(64) }).strict()).max(10), nextCursor: z.string().min(1).max(1024).nullable() }).strict();
const roles = z.object({ data: z.array(z.object({ id: ref, name: z.string().trim().min(1), status: z.string() }).passthrough()) }).passthrough();
const actions = z.enum(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen']);
const taskPolicy = z.object({ revision: ref, attendanceDueMs: z.number().int().positive().safe().max(31536000000), acceptanceDueMs: z.number().int().positive().safe().max(86400000).optional(), reminderMs: z.number().int().positive().safe().max(86400000).optional(), escalationRoleId: ref,
  transitionRoles: z.record(actions, z.array(ref).max(16)), evidenceKinds: z.record(actions, z.array(z.enum(['snapshotObjectId', 'clipObjectId', 'recordingId'])).max(3)) }).strict();
const ticketingClosure = z.object({ verificationRequired: z.boolean() }).strict();
const workflowResult = z.object({
  policy: taskPolicy,
  workflow: z.object({ id: ref, name: z.string().min(1).max(100), cameraIds: z.array(ref).min(1).max(64) }).strict(),
  ticketingClosure: ticketingClosure.optional(),
}).strict();
export type WorkflowSave = { workflowId: string; name: string; cameraIds: string[]; commandId: string; expectedRevision: null; policy: z.infer<typeof taskPolicy>; ticketingClosure?: z.infer<typeof ticketingClosure> };
export type Configuration = z.infer<typeof config>;
export type SupervisionPage = z.infer<typeof page>;
export type WorkflowPage = z.infer<typeof workflows>;
async function request<S extends z.ZodTypeAny>(scope: string, url: string, schema: S, init: RequestInit = {}): Promise<z.output<S>> {
  const result = await authenticatedFetch(scope, url, { cache: 'no-store', ...init, headers: { Accept: 'application/json', ...init.headers } });
  if (!result.ok) throw new Error('Supervision request unavailable');
  return schema.parse(await result.json());
}
const json = (body: unknown, signal?: AbortSignal): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
export const listConfigurations = (scope: string, cursor?: string, signal?: AbortSignal) => request(scope, '/web-api/topology/supervision-configurations/list', page, json({ limit: 10, ...(cursor ? { cursor } : {}) }, signal));
export const readConfiguration = (scope: string, configId: string, signal?: AbortSignal) => request(scope, '/web-api/topology/supervision-configurations/read', view, json({ configId }, signal));
export const saveConfiguration = (scope: string, body: { configuration: Configuration; expectedRevision: number; commandId: string }, signal?: AbortSignal) => request(scope, '/web-api/topology/supervision-configurations', view, json(body, signal));
export const listWorkflows = (scope: string, cursor?: string, signal?: AbortSignal) => request(scope, '/web-api/operations-ledger/v1/task-policies/list', workflows, json({ limit: 10, ...(cursor ? { cursor } : {}) }, signal));
export const listRoles = (scope: string, signal?: AbortSignal) => request(scope, '/web-api/iam/roles', roles, { signal });
export async function saveWorkflow(scope: string, body: WorkflowSave, signal?: AbortSignal) {
  const result = await request(scope, '/web-api/operations-ledger/v1/task-policy', workflowResult, { ...json(body, signal), method: 'PUT' });
  if (result.workflow.id !== body.workflowId || result.workflow.name !== body.name || JSON.stringify(result.workflow.cameraIds) !== JSON.stringify(body.cameraIds) || JSON.stringify(result.policy) !== JSON.stringify(body.policy) ||
      result.ticketingClosure?.verificationRequired !== body.ticketingClosure?.verificationRequired) throw new Error('Workflow request unavailable');
  return result;
}
