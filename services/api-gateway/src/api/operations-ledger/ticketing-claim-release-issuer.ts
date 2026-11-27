import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { TICKET_TASK_STATES_V3 } from '@veyviz/contracts/dist/incident-task-context-v3';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import type { RequestUser } from '../../auth/types';
import type { IamService } from '../iam/iam.service';
import type { OperationsLedgerObjectAuth } from './operations-ledger.object-auth';

export const TICKETING_CLAIM_RELEASE_COMMAND_V3 = 'operations.ledger.tickets.claim-release.v3';
const purpose = 'api-gateway-core-to-ledger:ticketing-claim-release:v3';
const audiencePrefix = 'https://operations-ledger.veyviz.internal/ticketing/claim-release/v3/';
const proofLifetimeMs = 15_000;
const revision = z.number().int().positive().safe();
const scope = z.object({ tenantId: ref, actorId: ref, siteId: ref, registryId: ref }).strict();
const target = z.object({ eventId: ref, incidentId: ref, cycleId: ref, expectedVersion: revision }).strict();
const note = z.string().trim().min(1).max(2000);
const actionFields = { eventId: ref, cycleId: ref, expectedVersion: revision, commandId: ref };
// This gateway lineage predates the shared V3 action parser. Keep the subset exact to the pinned Ledger writer.
const claimRelease = z.discriminatedUnion('action', [
  z.object({ ...actionFields, action: z.literal('claim'), note: note.optional() }).strict(),
  z.object({ ...actionFields, action: z.literal('release'), note: note.optional() }).strict(),
]);
const actionFacts = scope.extend({
  eventId: ref, incidentId: ref, cycleId: ref, eventVersion: revision,
  groupId: ref, groupRevision: revision, workflowId: ref, policyRevision: ref,
  areaId: ref.optional(),
  receiptVersion: revision.optional(),
  state: z.enum(TICKET_TASK_STATES_V3), assigneeId: ref.nullable(),
  acceptRoleIds: z.array(ref).min(1).max(16),
}).strict().refine(facts => (facts.state === 'unclaimed') === (facts.assigneeId === null));
const taskRoles = z.object({
  activeRoleIds: z.array(ref).max(16),
  matchedRoleIds: z.array(ref).max(16),
}).strict();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const groupVerdict = z.object({
  eligible: z.literal(true),
  bindingDigest: digest,
  checkedAt: z.number().int().nonnegative().safe(),
  expiresAt: z.number().int().nonnegative().safe(),
}).strict();

type Scope = z.infer<typeof scope>;
type Target = z.infer<typeof target>;
export type TicketingActionGroupCheck = {
  scope: Scope; target: Target;
  action: 'claim' | 'release'; commandId: string; nonce: string;
  groupId: string; groupRevision: number; workflowId: string; policyRevision: string;
  areaId?: string;
  sid?: string; jti?: string; sourceIp?: string;
};

type Dependencies = {
  objectAuth: Pick<OperationsLedgerObjectAuth, 'resolveAllowedCameraIds'>;
  iam: Pick<IamService, 'resolveTaskRoles'>;
  readActionFacts: (scope: Scope, target: Target, action: 'claim' | 'release', commandId: string) => Promise<unknown>;
  readActorGroupEligibility: (request: TicketingActionGroupCheck) => Promise<unknown>;
  getWriteWorkloadToken: (audience: string) => Promise<string | null>;
  now?: () => number;
};

type ClaimReleaseInput = {
  tenantId: string; siteId: string; registryId: string; incidentId: string;
  user?: RequestUser; sourceIp?: string; rawBody: unknown;
};

export async function prepareTicketingClaimRelease(input: ClaimReleaseInput, deps: Omit<Dependencies, 'getWriteWorkloadToken'>) {
  const user = input.user;
  if (user?.authnMethod !== 'bearer' || user.principalType !== 'user' ||
      user.tenantId !== input.tenantId || (!ref.safeParse(user.sid).success && !ref.safeParse(user.jti).success)) return null;
  const scoped = scope.safeParse({ tenantId: input.tenantId, actorId: user.sub, siteId: input.siteId, registryId: input.registryId });
  const request = claimRelease.safeParse(input.rawBody);
  if (!scoped.success || !request.success) return null;
  const body = request.data;
  const selected = target.safeParse({ eventId: body.eventId, incidentId: input.incidentId, cycleId: body.cycleId, expectedVersion: body.expectedVersion });
  if (!selected.success) return null;
  const verifiedScope = scoped.data;
  const exactTarget = selected.data;
  const { tenantId, actorId, siteId, registryId } = verifiedScope;
  const now = deps.now ?? Date.now;

  try {
    const camera = async (permissionId: string) => (await deps.objectAuth.resolveAllowedCameraIds({
      tenantId, permissionId, user, sourceIp: input.sourceIp, requireExplicitCameraIds: true,
    }))?.includes(registryId) === true;
    const [readable, reviewable] = await Promise.all([camera('operations.ledger.read'), camera('operations.events.review')]);
    if (!readable || !reviewable) return null;

    const parsed = actionFacts.safeParse(await deps.readActionFacts(verifiedScope, exactTarget, body.action, body.commandId));
    if (!parsed.success) return null;
    const facts = parsed.data;
    const recovered = facts.receiptVersion === exactTarget.expectedVersion + 1 && facts.eventVersion >= facts.receiptVersion;
    if (facts.tenantId !== tenantId || facts.actorId !== actorId || facts.siteId !== siteId || facts.registryId !== registryId ||
        facts.eventId !== exactTarget.eventId || facts.incidentId !== exactTarget.incidentId ||
        facts.cycleId !== exactTarget.cycleId || (facts.receiptVersion !== undefined && !recovered) || (!recovered &&
        (facts.eventVersion !== exactTarget.expectedVersion || (body.action === 'claim' ? facts.state !== 'unclaimed' :
          facts.assigneeId !== actorId || (facts.state !== 'assigned' && facts.state !== 'accepted'))))) return null;

    const { groupId, groupRevision, workflowId, policyRevision, acceptRoleIds, areaId } = facts;
    const groupCheck = { scope: verifiedScope, target: exactTarget, action: body.action, commandId: body.commandId, nonce: randomUUID(),
      groupId, groupRevision, workflowId, policyRevision, ...(areaId ? { areaId } : {}),
      sid: user.sid, jti: user.jti, sourceIp: input.sourceIp };
    const cutStartedAt = now();
    const [group, membership] = await Promise.all([
      deps.readActorGroupEligibility(groupCheck).then(value => groupVerdict.safeParse(value)),
      deps.iam.resolveTaskRoles(tenantId, { mode: 'membership', principalId: actorId, cameraId: registryId,
        roleIds: acceptRoleIds, sourceIp: input.sourceIp }).then(value => taskRoles.safeParse(value)),
    ]);
    const issuedAt = now();
    if (!Number.isSafeInteger(cutStartedAt) || !Number.isSafeInteger(issuedAt) || issuedAt < cutStartedAt ||
        !group.success || !membership.success || group.data.bindingDigest !== ruleEpisodeHash(groupCheck) ||
        group.data.checkedAt < cutStartedAt || group.data.checkedAt > issuedAt || group.data.expiresAt <= issuedAt ||
        group.data.expiresAt - group.data.checkedAt > proofLifetimeMs) return null;
    const actorRole = acceptRoleIds.find(role => membership.data.activeRoleIds.includes(role) && membership.data.matchedRoleIds.includes(role));
    if (!actorRole) return null;

    const authority = { ...verifiedScope, actorRole, groupId, groupRevision, workflowId, policyRevision };
    const expiresAt = Math.min(group.data.expiresAt, issuedAt + proofLifetimeMs);
    return { authority, body, issuedAt, expiresAt };
  } catch {
    return null;
  }
}

/** The action-fact, IAM group, and signing ports require separate authenticated owner bindings. */
export async function issueTicketingClaimRelease(input: ClaimReleaseInput, deps: Dependencies) {
  const grants = await prepareTicketingClaimRelease(input, deps);
  if (!grants) return null;
  const { authority, body, issuedAt, expiresAt } = grants;
  try {
    const audience = audiencePrefix + ruleEpisodeHash([
      purpose, TICKETING_CLAIM_RELEASE_COMMAND_V3, issuedAt, expiresAt, ruleEpisodeHash([authority, body]),
    ]);
    const workloadToken = await deps.getWriteWorkloadToken(audience);
    if (!workloadToken || (deps.now ?? Date.now)() >= expiresAt) return null;
    return { authority, body, proof: { purpose, issuedAt, expiresAt, workloadToken } };
  } catch {
    return null;
  }
}
