import { z } from 'zod';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import {
  TicketingGroupRoutingDraftSaveV3RequestSchema,
  TicketingGroupRoutingPublishV3ResultSchema,
  TicketingGroupRoutingReadinessV3RequestSchema,
  TicketingGroupRoutingReadinessV3ResultSchema,
} from '@veyviz/contracts/dist/ticketing-group-routing-v3';
import {
  TicketingPublishedListQueryV3Schema,
  TicketingPublishedListResultV3Schema,
} from '@veyviz/contracts/dist/ticketing-routing-published-list-v3';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { staffGroupsApi } from '@/components/iam/staff-groups-api';
import { listWorkflows } from '@/components/supervision/supervision-client';
import { listPolicyCameras } from './response-policy-client';

const custody = TicketingGroupRoutingReadinessV3RequestSchema.shape.draft;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const nativeTypeChoices = z.object({
  version: z.literal(3), tenantId: ref, siteId: ref, registryId: ref,
  types: z.array(z.object({ alertTypeKey: ref, alertTypeRevision: digest, label: ref }).strict()).max(1000),
}).strict();
const blocked = z.object({ status: z.literal('blocked'), code: ref }).passthrough();
const draftResult = z.union([z.object({ status: z.literal('saved'), draft: custody }).strict(), blocked]);
const bindResult = z.union([z.object({ status: z.literal('bound'), bindingDigest: digest }).strict(), blocked]);
const areaRevision = z.string().regex(/^ledger-area:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const areaCreation = z.object({
  id: ref, siteId: ref, name: ref, cameraIds: z.tuple([ref]), enabled: z.literal(true), routingRevision: areaRevision,
}).strict();
const areaChoices = z.array(z.object({
  id: ref, tenantId: ref, siteId: ref, name: ref,
  ticketingRoutingV3: z.object({
    revision: areaRevision, registryIds: z.array(ref).min(1).max(64),
  }).strict(),
}).strict()).max(1000);
const settingSchema = z.object({
  draftRequest: TicketingGroupRoutingDraftSaveV3RequestSchema,
  registryId: ref, publishCommandId: ref,
  draft: custody.optional(), readinessDigest: digest.optional(), published: custody.optional(), bindingDigest: digest.optional(),
}).strict();
export type RoutingSetup = z.infer<typeof settingSchema>;
export type RoutingCamera = Awaited<ReturnType<typeof listPolicyCameras>>['data']['items'][number];

async function collect<T>(read: (cursor?: string) => Promise<{ items: T[]; nextCursor?: string | null }>) {
  const items: T[] = [], cursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const result = await read(cursor);
    items.push(...result.items);
    if (!result.nextCursor) return items;
    if (cursors.has(result.nextCursor)) break;
    cursor = result.nextCursor;
    cursors.add(cursor);
  }
  throw new Error('Too many routing choices');
}

export async function loadRoutingCameras(scope: string, signal: AbortSignal, siteId?: string) {
  const cameras = await collect(async cursor => {
    signal.throwIfAborted();
    return (await listPolicyCameras(scope, cursor ?? null, signal, siteId)).data;
  });
  if (new Set(cameras.map(camera => camera.registryId)).size !== cameras.length) throw new Error('Ambiguous camera scope');
  return cameras;
}

export function sameCameraCohort(left: string[], right: string[]) {
  return left.length === right.length && new Set(left).size === left.length && new Set(right).size === right.length &&
    left.every(id => right.includes(id));
}

export async function loadRoutingAreaAccess(scope: string, tenantId: string, siteId: string, cameraId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const query = new URLSearchParams({ siteId, cameraId });
  const response = await authenticatedFetch(scope, `/web-api/operations-ledger/v1/routing-areas?${query}`, {
    method: 'GET', cache: 'no-store', signal,
  });
  signal.throwIfAborted();
  if (response.status !== 200) return null;
  const result = z.object({
    siteId: z.literal(siteId), cameraId: z.literal(cameraId), allowed: z.literal(true), areas: areaChoices,
  }).strict().safeParse(await response.json());
  signal.throwIfAborted();
  if (!result.success) return null;
  const { areas } = result.data;
  if (areas.some(({ tenantId: owner, siteId: site, ticketingRoutingV3: fact }) =>
    owner !== tenantId || site !== siteId || !fact.registryIds.includes(cameraId) ||
    new Set(fact.registryIds).size !== fact.registryIds.length
  ) || new Set(areas.map(area => area.id)).size !== areas.length) return null;
  return result.data;
}

export async function createRoutingArea(
  scope: string,
  input: { id: string; siteId: string; registryId: string; name: string },
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const { id, siteId, registryId, name } = input;
  const response = await authenticatedFetch(scope, '/web-api/operations-ledger/v1/routing-areas', {
    cache: 'no-store', method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, siteId, registryId, name }),
  });
  if (!response.ok) throw new Error('Routing area creation unavailable');
  const result = areaCreation.parse(await response.json());
  signal.throwIfAborted();
  if (result.id !== id || result.siteId !== siteId || result.cameraIds[0] !== registryId || result.name !== name) {
    throw new Error('Routing area receipt did not match the selected camera');
  }
}

async function loadRoutingTypes(scope: string, tenantId: string, camera: RoutingCamera, signal: AbortSignal) {
  signal.throwIfAborted();
  const { registryId, siteId } = camera;
  const response = await authenticatedFetch(scope, '/web-api/alerts/response-policies/ticketing-type-choices', {
    cache: 'no-store', method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ siteId, registryId }),
  });
  if (!response.ok) throw new Error('Native Ticketing alert types unavailable');
  const native = nativeTypeChoices.parse(await response.json());
  signal.throwIfAborted();
  if (native.tenantId !== tenantId || native.siteId !== siteId || native.registryId !== registryId ||
      new Set(native.types.map(type => type.alertTypeKey)).size !== native.types.length)
    throw new Error('Ambiguous routing choices');
  return native.types;
}

async function loadRoutingStaffChoices(scope: string, tenantId: string, siteId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const [groups, workflows] = await Promise.all([
    collect(async cursor => {
      const result = await staffGroupsApi(scope, tenantId, scope).list({ siteId, limit: 50, ...(cursor ? { cursor } : {}) }, signal);
      return { items: result.groups, nextCursor: result.nextCursor };
    }),
    collect(cursor => listWorkflows(scope, cursor, signal)),
  ]);
  signal.throwIfAborted();
  if (groups.some(group => group.tenantId !== tenantId || group.siteIds.length > 0 && !group.siteIds.includes(siteId)) ||
      new Set(groups.map(group => group.groupId)).size !== groups.length ||
      new Set(workflows.map(workflow => workflow.workflowId)).size !== workflows.length) throw new Error('Ambiguous routing choices');
  return { groups: groups.filter(group => !group.archived), workflows };
}

export async function loadRoutingChoices(scope: string, tenantId: string, camera: RoutingCamera, signal: AbortSignal, canReadAreas: boolean) {
  const { registryId, siteId } = camera;
  const [types, areaAccess, staff] = await Promise.all([
    loadRoutingTypes(scope, tenantId, camera, signal),
    canReadAreas ? loadRoutingAreaAccess(scope, tenantId, siteId, registryId, signal) : null,
    loadRoutingStaffChoices(scope, tenantId, siteId, signal),
  ]);
  signal.throwIfAborted();
  return {
    areas: (areaAccess?.areas ?? []).map(({ ticketingRoutingV3: fact, ...area }) =>
      ({ ...area, revision: fact.revision, registryIds: fact.registryIds })),
    canCreateArea: areaAccess !== null,
    types,
    groups: staff.groups,
    workflows: staff.workflows.filter(workflow => workflow.cameraIds.includes(registryId)),
  };
}

export type RoutingChoices = Awaited<ReturnType<typeof loadRoutingChoices>>;

type PublishedRule = Extract<z.infer<typeof TicketingPublishedListResultV3Schema>, { status: 'available' }>['items'][number];
type PublishedCursor = z.infer<typeof TicketingPublishedListQueryV3Schema>['cursor'];

export async function loadPublishedRoutingRules(
  scope: string, tenantId: string, siteId: string, registryIds: readonly string[], signal: AbortSignal, includeBindingDigest = false,
) {
  const items: PublishedRule[] = [];
  const rules = new Set<string>();
  if (new Set(registryIds).size !== registryIds.length) throw new Error('Ambiguous published camera scope');
  for (let start = 0; start < registryIds.length; start += 64) {
    const cameraSet = registryIds.slice(start, start + 64);
    const permitted = new Set(cameraSet);
    const cursors = new Set<string>();
    let cursor: PublishedCursor = undefined;
    for (let page = 0; page < 20; page += 1) {
      signal.throwIfAborted();
      const body = TicketingPublishedListQueryV3Schema.parse({ siteId, registryIds: cameraSet, limit: 20, ...(includeBindingDigest ? { includeBindingDigest: true } : {}), ...(cursor ? { cursor } : {}) });
      const response = await authenticatedFetch(scope, '/web-api/alerts/response-policies/ticketing-published-list', {
        cache: 'no-store', method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error('Published routing list unavailable');
      const result = TicketingPublishedListResultV3Schema.parse(await response.json());
      signal.throwIfAborted();
      if (result.status !== 'available') throw new Error('Published routing list unavailable');
      for (const item of result.items) {
        const { registryId, published, rule } = item;
        const identity = JSON.stringify([registryId, published.policyId, rule.ruleId]);
        if (!permitted.has(registryId) || published.tenantId !== tenantId || published.siteId !== siteId || rules.has(identity))
          throw new Error('Ambiguous published routing scope');
        items.push(item);
        rules.add(identity);
      }
      cursor = result.nextCursor;
      if (!cursor) break;
      const key = JSON.stringify([cursor.scopeDigest, cursor.afterKey]);
      if (cursors.has(key) || page === 19) throw new Error('Published routing pagination unavailable');
      cursors.add(key);
    }
  }
  return items;
}

export type PublishedRoutingRow = {
  id: string;
  camera: string;
  area?: string;
  type?: string;
  group?: string;
  workflow?: string;
  binding?: PublishedRule;
};

export async function loadPublishedRoutingRows(
  scope: string, tenantId: string, siteId: string, cameras: readonly RoutingCamera[],
  signal: AbortSignal, canReadAreas: boolean,
) {
  const cameraMap = new Map(cameras.filter(camera => camera.siteId === siteId).map(camera => [camera.registryId, camera]));
  let rules: PublishedRule[];
  try { rules = await loadPublishedRoutingRules(scope, tenantId, siteId, [...cameraMap.keys()], signal, true); }
  catch {
    signal.throwIfAborted();
    rules = await loadPublishedRoutingRules(scope, tenantId, siteId, [...cameraMap.keys()], signal);
  }
  if (!rules.length) return [];
  const staff = loadRoutingStaffChoices(scope, tenantId, siteId, signal).catch(() => null);
  const perCamera = new Map<string, {
    types: Awaited<ReturnType<typeof loadRoutingTypes>>;
    areaAccess: Awaited<ReturnType<typeof loadRoutingAreaAccess>>;
  }>();
  const registryIds = [...new Set(rules.map(rule => rule.registryId))];
  for (let start = 0; start < registryIds.length; start += 4) {
    await Promise.all(registryIds.slice(start, start + 4).map(async registryId => {
      const camera = cameraMap.get(registryId);
      if (!camera) throw new Error('Published camera details unavailable');
      const [types, areaAccess] = await Promise.all([
        loadRoutingTypes(scope, tenantId, camera, signal).catch(() => []),
        canReadAreas ? loadRoutingAreaAccess(scope, tenantId, siteId, registryId, signal).catch(() => null) : null,
      ]);
      signal.throwIfAborted();
      perCamera.set(registryId, { types, areaAccess });
    }));
  }
  const staffChoices = await staff;
  signal.throwIfAborted();
  return rules.map((item): PublishedRoutingRow => {
    const { registryId, published, rule } = item;
    const choices = perCamera.get(registryId);
    return {
      id: JSON.stringify([registryId, published.policyId, rule.ruleId]),
      binding: item.bindingDigest ? item : undefined,
      camera: cameraMap.get(registryId)?.name ?? registryId,
      area: choices?.areaAccess?.areas.find(area => area.id === rule.areaId && area.ticketingRoutingV3.revision === rule.areaRevision)?.name,
      type: choices?.types.find(type => type.alertTypeKey === rule.alertTypeKey && type.alertTypeRevision === rule.alertTypeRevision)?.label,
      group: staffChoices?.groups.find(group => group.groupId === rule.staffGroupId && group.rev === rule.staffGroupRevision)?.name,
      workflow: staffChoices?.workflows.find(workflow => workflow.workflowId === rule.workflowId &&
        workflow.revision === rule.workflowRevision && workflow.cameraIds.includes(registryId))?.name,
    };
  });
}

export function readRoutingSetup(raw: string | null, tenantId: string): RoutingSetup | null {
  if (!raw) return null;
  try {
    const value = settingSchema.safeParse(JSON.parse(raw));
    if (!value.success || value.data.draftRequest.policy.tenantId !== tenantId || value.data.draftRequest.policy.rules.length !== 1)
      return null;
    const { draftRequest: { policy }, draft, readinessDigest, published, bindingDigest } = value.data;
    if (draft && !sameCustody(draft, policy, policy.revision) || readinessDigest && !draft ||
        published && (!readinessDigest || !sameCustody(published, policy, policy.revision + 1)) || bindingDigest && !published) return null;
    return value.data;
  } catch { return null; }
}

function sameCustody(value: z.infer<typeof custody>, policy: Pick<z.infer<typeof custody>, 'tenantId' | 'siteId' | 'policyId'>, revision: number) {
  return value.tenantId === policy.tenantId && value.siteId === policy.siteId && value.policyId === policy.policyId && value.revision === revision;
}

export class RoutingSetupError extends Error {
  constructor(readonly reason: 'denied' | 'unavailable' | 'blocked') { super('Routing setup could not be confirmed'); }
}

export async function advanceRoutingSetup(
  scope: string, starting: RoutingSetup, signal: AbortSignal, retain: (setup: RoutingSetup) => void,
) {
  const { draftRequest, registryId, publishCommandId } = starting;
  const { policy } = draftRequest;
  const [rule] = policy.rules;
  if (policy.rules.length !== 1 || !rule) throw new RoutingSetupError('unavailable');
  const cameraSelections = [{ ruleId: rule.ruleId, registryId }];
  let setup = starting;
  const update = (value: Partial<RoutingSetup>) => {
    signal.throwIfAborted();
    setup = { ...setup, ...value };
    retain(setup);
  };
  async function request(body: object) {
    signal.throwIfAborted();
    const response = await authenticatedFetch(scope, '/web-api/alerts/response-policies/ticketing-routing', {
      cache: 'no-store', method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!response.ok) throw new RoutingSetupError([401, 403, 409].includes(response.status) ? 'denied' : 'unavailable');
    return response.json();
  }

  let { draft, published } = setup;
  if (!draft) {
    const saved = draftResult.parse(await request({ operation: 'saveDraft', request: draftRequest, cameraSelections }));
    if (saved.status === 'blocked') throw new RoutingSetupError('blocked');
    if (!sameCustody(saved.draft, policy, policy.revision)) throw new RoutingSetupError('unavailable');
    draft = saved.draft;
    update({ draft });
  }
  if (!published) {
    let readinessDigest = setup.readinessDigest;
    if (!readinessDigest) {
      const check = TicketingGroupRoutingReadinessV3ResultSchema.parse(await request({ operation: 'readiness', request: { draft, cameraSelections } }));
      if (check.status === 'blocked') throw new RoutingSetupError('blocked');
      if (!sameCustody(check.draft, policy, policy.revision) || check.draft.digest !== draft.digest) throw new RoutingSetupError('unavailable');
      readinessDigest = check.readinessDigest;
      update({ readinessDigest });
    }
    const result = TicketingGroupRoutingPublishV3ResultSchema.parse(await request({
      operation: 'publish', request: { draft, cameraSelections, readinessDigest, commandId: publishCommandId },
    }));
    if (result.status === 'blocked') throw new RoutingSetupError('blocked');
    if (!sameCustody(result.draft, policy, policy.revision) || result.draft.digest !== draft.digest ||
        !sameCustody(result.published, policy, policy.revision + 1) || result.commandId !== publishCommandId)
      throw new RoutingSetupError('unavailable');
    published = result.published;
    update({ published });
  }
  if (!setup.bindingDigest) {
    const result = bindResult.parse(await request({
      operation: 'bindSource',
      request: { tenantId: policy.tenantId, siteId: policy.siteId, registryId, areaId: rule.areaId,
        alertTypeKey: rule.alertTypeKey, published, expectedBindingDigest: null },
    }));
    if (result.status === 'blocked') throw new RoutingSetupError('blocked');
    update({ bindingDigest: result.bindingDigest });
  }
}

const groupUpdateSchema = z.object({
  actorId: ref, tenantId: ref, siteId: ref, registryId: ref, areaId: ref, alertTypeKey: ref,
  published: custody, expectedBindingDigest: digest, groupId: ref, oldRevision: z.number().int().positive().safe(),
  commandId: ref, staffGroupRevision: z.number().int().positive().safe().optional(),
}).strict().refine(value => value.published.tenantId === value.tenantId && value.published.siteId === value.siteId &&
  (value.staffGroupRevision === undefined || value.staffGroupRevision > value.oldRevision));
export type RoutingGroupUpdate = z.infer<typeof groupUpdateSchema>;
export function readRoutingGroupUpdate(raw: string | null, tenantId: string, actorId: string, siteId: string): RoutingGroupUpdate | null {
  try {
    const value = groupUpdateSchema.safeParse(JSON.parse(raw ?? 'null'));
    return value.success && value.data.tenantId === tenantId && value.data.actorId === actorId && value.data.siteId === siteId ? value.data : null;
  } catch { return null; }
}
export function captureRoutingGroupUpdate(item: PublishedRule, actorId: string): RoutingGroupUpdate {
  if (!item.bindingDigest) throw new Error('Binding unavailable');
  return groupUpdateSchema.parse({ actorId, tenantId: item.published.tenantId, siteId: item.published.siteId,
    registryId: item.registryId, areaId: item.rule.areaId, alertTypeKey: item.rule.alertTypeKey,
    published: item.published, expectedBindingDigest: item.bindingDigest, groupId: item.rule.staffGroupId,
    oldRevision: item.rule.staffGroupRevision, commandId: crypto.randomUUID() });
}
export async function advanceRoutingGroup(scope: string, value: RoutingGroupUpdate, signal: AbortSignal,
  retain: (value: RoutingGroupUpdate) => void) {
  let current = groupUpdateSchema.parse(value);
  if (current.staffGroupRevision === undefined) {
    const group = await staffGroupsApi(scope, current.tenantId, scope).read({ groupId: current.groupId }, signal);
    signal.throwIfAborted();
    if (group.archived || (group.siteIds.length && !group.siteIds.includes(current.siteId)) || group.rev <= current.oldRevision)
      throw new Error('Current staff group revision unavailable');
    current = groupUpdateSchema.parse({ ...current, staffGroupRevision: group.rev });
    retain(current);
  }
  signal.throwIfAborted();
  const { actorId: _actor, groupId: _group, oldRevision: _old, ...request } = current;
  const response = await authenticatedFetch(scope, '/web-api/alerts/response-policies/ticketing-routing', {
    cache: 'no-store', method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operation: 'advanceStaffGroup', request }),
  });
  if (!response.ok) throw new Error('Routing update unavailable');
  const result = z.union([z.object({ status: z.literal('advanced'), published: custody, bindingDigest: digest, commandId: ref }).strict(), blocked]).parse(await response.json());
  if (result.status !== 'advanced' || result.commandId !== current.commandId || result.published.tenantId !== current.tenantId ||
      result.published.siteId !== current.siteId || result.published.policyId !== current.published.policyId ||
      result.published.revision !== current.published.revision + 1 || result.published.digest === current.published.digest ||
      result.bindingDigest === current.expectedBindingDigest) throw new Error('Routing update unconfirmed');
  return result;
}
