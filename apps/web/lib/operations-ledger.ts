import { AlertTriageEventSchema, type AlertTriageEvent } from '@veyviz/contracts/dist/alerts-workspace';
import { z } from 'zod';
import { authenticatedFetch } from './authenticated-fetch';
import { AUTHENTICATED_SCOPE_HEADER } from './authenticated-scope';
import {OperationsGenericAlertSourceSchema} from '@veyviz/shared/dist/domain/operations-ledger';

export class OperationsAlertTriageReadError extends Error {
  constructor(public readonly status: number) { super(`Alert triage audit request failed: ${status}`); }
}

export function parseOperationsAuditIncidentId(value: unknown): string | null {
  const parsed = AlertTriageEventSchema.shape.incidentId.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const alertTriageAuditResponse = z.object({
  items: z.array(AlertTriageEventSchema).max(200),
  total: z.number().int().nonnegative(), latest: AlertTriageEventSchema.nullable(),
  generatedAt: z.number().int().nonnegative(),
});
export type OperationsAlertTriageAudit = {
  items: AlertTriageEvent[]; total: number; latest: AlertTriageEvent | null; generatedAt: number;
};

export async function readOperationsAlertTriage(scope: string, incidentId: string, signal?: AbortSignal): Promise<OperationsAlertTriageAudit> {
  const id = parseOperationsAuditIncidentId(incidentId);
  if (!id) throw new OperationsAlertTriageReadError(400);
  const query = new URLSearchParams({ incidentId: id, limit: '200' });
  const response = await authenticatedFetch(scope, `/web-api/operations-ledger/alert-triage?${query}`, { cache: 'no-store', signal });
  if (!response.ok) throw new OperationsAlertTriageReadError(response.status);
  const result = alertTriageAuditResponse.parse(await response.json());
  if (result.total < result.items.length || result.items.some((item) => item.incidentId !== id) ||
    (result.latest && result.latest.incidentId !== id)) throw new OperationsAlertTriageReadError(502);
  return result;
}

export type OperationsEvidenceHealth = {
  status: 'strong' | 'warning' | 'weak';
  message: string;
  reasons?: string[];
};

export type OperationsRuleTemplate = {
  id: string;
  label: string;
  observationType: string;
  requiredGeometry?: string[];
  contextUse?: string;
};

type OperationsLedgerEventFields = {
  id: string;
  tenantId: string;
  siteId: string;
  i5Managed?: boolean;
  title: string;
  plainLanguageIssue?: string;
  limitation?: string;
  status: string;
  version?: number;
  taskLabels?: Array<{ id: string; label: string }>;
  task?: { state?: string; assigneeId?: string; backupId?: string; dueAt?: string; overdueAt?: string; acceptanceDueAt?: string; acceptanceOverdueAt?: string; acceptanceReminderMs?: number };
  occurredAt: string;
  cameraId: string;
  registryId?: string;
  lineId?: string;
  polygonId?: string;
  calibrationVersion?: number;
  evidenceHealth?: OperationsEvidenceHealth;
  financialBasisStatus?: string;
  measurement?: {
    count?: number;
    countIn?: number;
    countOut?: number;
    dwellSeconds?: number;
    occupancy?: number;
    identityStatus?: string;
    identityDisplayName?: string;
  };
  review?: {
    decision?: string;
    reviewedBy?: string;
    reviewedAt?: string;
    note?: string;
    assignToUserId?: string;
  };
};

export type OperationsLedgerEvent=OperationsLedgerEventFields & (
  {sourceKind?:'operations_rule';areaId:string;ruleId?:string;rulePackId:string;genericSource?:never} |
  {sourceKind:'generic_alert';areaId?:never;ruleId?:never;rulePackId?:never;genericSource:z.infer<typeof OperationsGenericAlertSourceSchema>;
    sourceTimeAssurance:'unverified'|'bounded';sourceReceivedAt:string;registryId:string;sourceEventIds:string[]}
);

export type OperationsArea = {
  id: string;
  siteId: string;
  name: string;
  areaType: string;
  cameraIds?: string[];
  drawingRefs?: Array<{
    registryId: string;
    calibrationVersion: number;
    lineIds?: string[];
    polygonIds?: string[];
    ignoreRegionIds?: string[];
  }>;
  enabledRulePackIds?: string[];
};

export type OperationsRule = {
  id: string;
  areaId: string;
  rulePackId: string;
  name?: string;
  enabled: boolean;
  deployabilityStatus: string;
  financialBasisStatus: string;
  parameters?: Record<string, unknown>;
};

export type OperationsReport = {
  id: string;
  module: 'operations_ledger';
  siteId: string;
  from: string;
  to: string;
  sections: string[];
  status: string;
  preview?: {
    totalExceptions?: number;
    openExceptions?: number;
    resolvedExceptions?: number;
    weakEvidence?: number;
    billingPending?: number;
    amountStatus?: string;
  };
};

export type OperationsContext = {
  id: string;
  siteId: string;
  areaIds?: string[];
  type: string;
  label: string;
  startsAt: string;
  endsAt: string;
  timezone?: string;
  expectedPeopleMin?: number;
  expectedPeopleMax?: number;
  allowedOccupancy?: number;
};

export type OperationsCameraCapability = {
  id: string;
  cameraId: string;
  cameraName?: string;
  detectionEnabled?: boolean;
  trackingEnabled?: boolean;
  faceDetectionEnabled?: boolean;
  faceRecognitionEnabled?: boolean;
  faceEligible?: boolean;
  // The real server field. This type used to declare `faceIneligibleReason` and `recommendation`,
  // neither of which any producer sets — see libs/shared OperationsCameraCapabilitySchema.
  faceEligibilityReason?: string;
};

export type OperationsAreaCameraMapping = {
  id: string;
  areaId: string;
  cameraId: string;
  role: string;
  drawingRef?: {
    registryId: string;
    calibrationVersion: number;
    lineIds?: string[];
    polygonIds?: string[];
  };
};

export class OperationsLedgerRequestError extends Error {
  constructor(public readonly status: number) { super(`Operations Ledger request failed: ${status}`); }
}

async function requestJson<T>(input: string, init?: RequestInit, scope?: string): Promise<T> {
  const options: RequestInit = {
    ...init,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  };
  const response = scope ? await authenticatedFetch(scope, input, options) : await fetch(input, options);
  if (!response.ok) {
    if (scope && response.status === 409 && response.headers?.get(AUTHENTICATED_SCOPE_HEADER) === 'changed') {
      throw new OperationsLedgerRequestError(401);
    }
    throw new OperationsLedgerRequestError(response.status);
  }
  return (await response.json()) as T;
}

function queryString(query: Record<string, string | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value) params.set(key, value);
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
}

const linkedRuleEventSchema = z.object({ id: z.string().min(1), tenantId: z.string().min(1), siteId: z.string().min(1),
  areaId: z.string().min(1), ruleId: z.string().min(1).optional(), rulePackId: z.string().min(1), cameraId: z.string().min(1),
  title: z.string(), plainLanguageIssue: z.string(), limitation: z.string(), status: z.string(), occurredAt: z.string(),
  version: z.number().int().nonnegative().optional(), i5Managed: z.boolean().optional(),
  taskLabels: z.array(z.object({ id: z.string().min(1).max(200), label: z.string().trim().min(1).max(200) }).strict()).max(2).optional(),
  sourceKind:z.literal('operations_rule').optional(),genericSource:z.never().optional() }).passthrough();
const linkedGenericEventSchema=linkedRuleEventSchema.omit({areaId:true,ruleId:true,rulePackId:true,sourceKind:true,genericSource:true})
  .extend({sourceKind:z.literal('generic_alert'),genericSource:OperationsGenericAlertSourceSchema,
    registryId:z.string().min(1),sourceEventIds:z.array(z.string().min(1)).min(1).max(100),
    sourceTimeAssurance:z.enum(['unverified','bounded']),sourceReceivedAt:z.string().datetime(),
    plainLanguageIssue:z.string().optional(),limitation:z.string().optional(),
    areaId:z.never().optional(),ruleId:z.never().optional(),rulePackId:z.never().optional(),
  }).refine(value=>value.registryId===value.cameraId&&value.sourceEventIds.includes(value.genericSource.sourceEventId));
const linkedEventSchema=z.union([linkedRuleEventSchema,linkedGenericEventSchema]);
export async function readOperationsException(id: string, signal: AbortSignal): Promise<OperationsLedgerEvent> {
  return linkedEventSchema.parse(await requestJson<unknown>(`/web-api/operations-ledger/exceptions/${encodeURIComponent(id)}`, { signal })) as OperationsLedgerEvent;
}
export async function readLinkedIncidentEvent(scope: string, id: string, tenant: string, siteId: string, signal: AbortSignal): Promise<OperationsLedgerEvent> {
  const response = await authenticatedFetch(scope, `/web-api/operations-ledger/exceptions/${encodeURIComponent(id)}`, { cache: 'no-store', signal });
  if (!response.ok) throw new Error('Staff response unavailable');
  const event = linkedEventSchema.parse(await response.json());
  if (event.id !== id || event.tenantId !== tenant || (siteId !== 'all' && event.siteId !== siteId)) throw new Error('Staff response unavailable');
  return event as OperationsLedgerEvent;
}
export async function readLinkedTaskCapabilities(scope: string, id: string, signal: AbortSignal): Promise<OperationsTaskCapabilities> {
  const response = await authenticatedFetch(scope, `/web-api/operations-ledger/v1/events/${encodeURIComponent(id)}/task-capabilities`, { cache: 'no-store', signal });
  if (!response.ok) throw new Error('Staff response unavailable');
  return z.object({ available: z.boolean(), policyRevision: z.string().optional(), workflowId: z.string().min(1).max(200).refine(value => value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)).optional(), actions: z.array(z.object({
    action: z.enum(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen']), evidenceRefs: z.record(z.string()),
  }).strict()) }).strict().parse(await response.json());
}

const taskAssigneesSchema = z.object({ items: z.array(z.object({ id: z.string().trim().min(1).max(200), label: z.string().trim().min(1).max(200) }).strict()).max(50), limited: z.boolean() }).strict();
export async function readOperationsTaskAssignees(id: string, query: string, signal: AbortSignal, scope?: string) {
  const url = `/web-api/operations-ledger/v1/events/${encodeURIComponent(id)}/task-assignees${queryString({ query: query.trim() || undefined })}`;
  if (!scope) return taskAssigneesSchema.parse(await requestJson<unknown>(url, { signal }));
  const response = await authenticatedFetch(scope, url, { cache: 'no-store', signal });
  if (!response.ok) throw new OperationsLedgerRequestError(response.status);
  return taskAssigneesSchema.parse(await response.json());
}

export function listOperationsExceptions(query: {
  siteId?: string;
  status?: string;
  areaId?: string;
  from?: string;
  to?: string;
  limit?: string;
}) {
  return requestJson<OperationsLedgerEvent[]>(
    `/web-api/operations-ledger/exceptions${queryString(query)}`,
  );
}

export function decideOperationsException(
  exceptionId: string,
  body: { decision: string; commandId: string; expectedVersion: number; note?: string; assignToUserId?: string },
) {
  return requestJson(
    `/web-api/operations-ledger/v2/exceptions/${encodeURIComponent(exceptionId)}/decision`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  );
}

function decisionKey(event: OperationsLedgerEvent) {
  return `operations-ledger-decision:${JSON.stringify([event.tenantId, event.id])}`;
}

export function prepareOperationsDecision(event: OperationsLedgerEvent, decision: string) {
  const key = decisionKey(event);
  const saved = sessionStorage.getItem(key);
  if (saved) {
    const pending: unknown = JSON.parse(saved);
    const schema = z.object({ decision: z.string().min(1), commandId: z.string().uuid(),
      expectedVersion: z.number().int().nonnegative().safe(), note: z.string() }).strict();
    const parsed = schema.parse(pending);
    if (parsed.decision !== decision) throw new Error('Resolve the pending decision before choosing another.');
    return parsed;
  }
  if (!Number.isSafeInteger(event.version) || (event.version as number) < 0) throw new Error('Current event version is unavailable.');
  const body = { decision, commandId: crypto.randomUUID(), expectedVersion: event.version as number,
    note: 'Reviewed from Operations Ledger.' };
  sessionStorage.setItem(key, JSON.stringify(body));
  return body;
}

export function clearOperationsDecision(event: OperationsLedgerEvent) {
  sessionStorage.removeItem(decisionKey(event));
}

export type OperationsTaskAction = 'assign' | 'accept' | 'attend' | 'resolve' | 'verify' | 'reopen';
export type OperationsTaskPolicy = { revision: string; attendanceDueMs: number; acceptanceDueMs?: number; reminderMs?: number; escalationRoleId: string;
  transitionRoles: Record<OperationsTaskAction, string[]>; evidenceKinds: Record<OperationsTaskAction, string[]> };
export type OperationsTaskWorkflow = { id: string; name: string; cameraIds: string[] };
type OperationsTaskPolicyBody = { commandId: string; expectedRevision: string | null; policy: OperationsTaskPolicy }
  & Partial<{ workflowId: string; name: string; cameraIds: string[] }>;
const taskPolicyPath = '/web-api/operations-ledger/v1/task-policy';
export function readOperationsTaskPolicy(scope?: string, workflowId?: string, signal?: AbortSignal) {
  return requestJson<{ policy: OperationsTaskPolicy | null; workflow?: OperationsTaskWorkflow }>(
    taskPolicyPath + queryString({ workflowId }), { signal }, scope,
  );
}
export function readOperationsTenantRoles(scope?: string, signal?: AbortSignal) {
  return requestJson<{ data: Array<{ id: string; name: string; status: string }> }>('/web-api/iam/roles', { signal }, scope);
}
export async function saveOperationsTaskPolicy(body: OperationsTaskPolicyBody, scope?: string) {
  const result = await requestJson<{ policy?: OperationsTaskPolicy; workflow?: OperationsTaskWorkflow }>(
    taskPolicyPath, { method: 'PUT', body: JSON.stringify(body) }, scope,
  );
  const saved = result?.workflow;
  if (body.workflowId && (!saved || saved.id !== body.workflowId || saved.name !== body.name ||
      JSON.stringify(saved.cameraIds) !== JSON.stringify(body.cameraIds) ||
      result.policy?.revision !== body.policy.revision)) throw new OperationsLedgerRequestError(503);
  return result;
}
export function prepareOperationsTaskPolicy(key: string, expectedRevision: string | null,
  policy: Omit<OperationsTaskPolicy, 'revision'>, workflow?: OperationsTaskWorkflow) {
  if (sessionStorage.getItem(key)) throw new Error('Retry the pending policy change first.');
  if (workflow && !expectedRevision) throw new Error('The current workflow revision is unavailable.');
  const raw = JSON.stringify({
    commandId: crypto.randomUUID(), expectedRevision, policy: { ...policy, revision: crypto.randomUUID() },
    ...(workflow ? { workflowId: workflow.id, name: workflow.name, cameraIds: workflow.cameraIds } : {}),
  });
  sessionStorage.setItem(key, raw);
  return raw;
}
export type OperationsTaskCapabilities = { available: boolean; policyRevision?: string; workflowId?: string; actions: Array<{
  action: OperationsTaskAction; evidenceRefs: Record<string, string>;
}> };
export function readOperationsTaskCapabilities(eventId: string) {
  return requestJson<OperationsTaskCapabilities | null>(`/web-api/operations-ledger/v1/events/${encodeURIComponent(eventId)}/task-capabilities`);
}
const pendingTaskSchema = z.object({ action: z.enum(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen']),
  commandId: z.string().uuid(), expectedVersion: z.number().int().nonnegative().safe(), assigneeId: z.string().optional(),
  evidenceRefs: z.record(z.string()).optional() }).strict();
function taskKey(event: OperationsLedgerEvent, scope?: string) { return `${decisionKey(event)}:task${scope ? `:${scope}` : ''}`; }
export function readPendingOperationsTask(event: OperationsLedgerEvent, scope?: string) {
  const saved = sessionStorage.getItem(taskKey(event, scope));
  return saved ? pendingTaskSchema.parse(JSON.parse(saved)) : null;
}
export function prepareOperationsTask(event: OperationsLedgerEvent, action: OperationsTaskAction, assigneeId?: string, evidenceRefs?: Record<string, string>, scope?: string) {
  const key = taskKey(event, scope);
  const requested = { action, ...(assigneeId ? { assigneeId } : {}), ...(evidenceRefs && Object.keys(evidenceRefs).length ? { evidenceRefs } : {}) };
  const saved = sessionStorage.getItem(key);
  if (saved) {
    const pending = pendingTaskSchema.parse(JSON.parse(saved));
    const { commandId: _id, expectedVersion: _version, ...previous } = pending;
    if (JSON.stringify(previous) !== JSON.stringify(requested)) throw new Error('Resolve the pending task action before changing it.');
    return pending;
  }
  if (!Number.isSafeInteger(event.version) || (event.version as number) < 0) throw new Error('Current event version is unavailable.');
  const body = { ...requested, commandId: crypto.randomUUID(), expectedVersion: event.version as number };
  sessionStorage.setItem(key, JSON.stringify(body));
  return body;
}
export function sendOperationsTask(eventId: string, body: ReturnType<typeof prepareOperationsTask>) {
  return requestJson(`/web-api/operations-ledger/v1/events/${encodeURIComponent(eventId)}/task-action`, { method: 'POST', body: JSON.stringify(body) });
}
export async function sendLinkedOperationsTask(scope: string, eventId: string, body: ReturnType<typeof prepareOperationsTask>) {
  const response = await authenticatedFetch(scope, `/web-api/operations-ledger/v1/events/${encodeURIComponent(eventId)}/task-action`, {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!response.ok) throw new OperationsLedgerRequestError(response.status);
  return response.json();
}
export function clearOperationsTask(event: OperationsLedgerEvent, scope?: string) { sessionStorage.removeItem(taskKey(event, scope)); }

export type OperationsRoleQueueItem = { id: string; event: OperationsLedgerEvent; createdAt: string };
export function readOperationsRoleQueue() {
  return requestJson<{ available: boolean; items: OperationsRoleQueueItem[]; hasMore: boolean }>('/web-api/operations-ledger/v1/role-queue');
}
export function prepareRoleQueueAck(item: OperationsRoleQueueItem, actor: string) {
  const key = `operations-ledger-role-ack:${JSON.stringify([item.event.tenantId, actor, item.id])}`;
  const saved = sessionStorage.getItem(key);
  const schema = z.object({ commandId: z.string().uuid(), expectedVersion: z.number().int().nonnegative().safe() }).strict();
  if (saved) return { key, body: schema.parse(JSON.parse(saved)) };
  if (!Number.isSafeInteger(item.event.version) || (item.event.version as number) < 0) throw new Error('Current event version is unavailable.');
  const body = { commandId: crypto.randomUUID(), expectedVersion: item.event.version as number };
  sessionStorage.setItem(key, JSON.stringify(body));
  return { key, body };
}
export function acknowledgeOperationsRoleQueue(item: OperationsRoleQueueItem, body: { commandId: string; expectedVersion: number }) {
  return requestJson(`/web-api/operations-ledger/v1/events/${encodeURIComponent(item.event.id)}/escalations/${encodeURIComponent(item.id)}/ack`,
    { method: 'POST', body: JSON.stringify(body) });
}

export function listOperationsAreas() {
  return requestJson<OperationsArea[]>('/web-api/operations-ledger/areas');
}

export function listOperationsRules(areaId?: string) {
  return requestJson<OperationsRule[]>(
    `/web-api/operations-ledger/rules${queryString({ areaId })}`,
  );
}

export function listOperationsRuleTemplates() {
  return requestJson<OperationsRuleTemplate[]>('/web-api/operations-ledger/rule-templates');
}

export function listOperationsRuleInstances(areaId?: string) {
  return requestJson<OperationsRule[]>(
    `/web-api/operations-ledger/rule-instances${queryString({ areaId })}`,
  );
}

export function createOperationsRuleInstance(body: {
  siteId: string;
  areaId: string;
  ruleTemplateId?: string;
  rulePackId?: string;
  name: string;
  enabled: boolean;
  deployabilityStatus: string;
  financialBasisStatus: string;
  parameters: Record<string, unknown>;
}) {
  return requestJson<OperationsRule>('/web-api/operations-ledger/rule-instances', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function listOperationsContexts(areaId?: string) {
  return requestJson<OperationsContext[]>(
    `/web-api/operations-ledger/contexts${queryString({ areaId })}`,
  );
}

export function createOperationsContext(body: {
  siteId: string;
  areaIds: string[];
  type: string;
  label: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  expectedPeopleMin?: number;
  expectedPeopleMax?: number;
  allowedOccupancy?: number;
  enabled: boolean;
}) {
  return requestJson<OperationsContext>('/web-api/operations-ledger/contexts', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function listOperationsCameraCapabilities() {
  return requestJson<OperationsCameraCapability[]>(
    '/web-api/operations-ledger/camera-capabilities',
  );
}

export function updateOperationsCameraCapability(
  cameraId: string,
  body: {
    siteId: string;
    detectionEnabled: boolean;
    trackingEnabled: boolean;
    faceDetectionEnabled: boolean;
    faceRecognitionEnabled: boolean;
    faceEligible: boolean;
    faceEligibilityReason: string;
  },
) {
  return requestJson<OperationsCameraCapability>(
    `/web-api/operations-ledger/camera-capabilities/${encodeURIComponent(cameraId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(body),
    },
  );
}

export function listOperationsEvidenceHealth() {
  return requestJson<
    Array<{
      id: string;
      siteId: string;
      cameraId: string;
      evidenceHealth: OperationsEvidenceHealth;
      updatedAt?: string;
    }>
  >('/web-api/operations-ledger/evidence-health');
}

export function listOperationsAreaCameraMappings(areaId?: string) {
  return requestJson<OperationsAreaCameraMapping[]>(
    `/web-api/operations-ledger/area-camera-mappings${queryString({ areaId })}`,
  );
}

export function createOperationsReport(body: {
  siteId: string;
  from: string;
  to: string;
  areaIds: string[];
  sections: string[];
}) {
  return requestJson<OperationsReport>('/web-api/operations-ledger/reports', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
