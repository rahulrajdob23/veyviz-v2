import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { TicketTaskActionV3BodySchema, TicketTransitionV3Schema } from '@veyviz/contracts/dist/incident-task-context-v3';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { firstValueFrom, timeout } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { extractRpcErrorCode, extractRpcErrorMessage, extractRpcStatusCode } from '../../common/rpc-http-error';
import type { IamService } from '../iam/iam.service';
import type { OperationsLedgerObjectAuth } from './operations-ledger.object-auth';
import { createTicketActionLedgerClient, readTicketCloseFacts, requestTicketingWorkloadProof } from './ticketing-action-facts-client';

const command = 'operations.ledger.tickets.close.v3';
const purpose = 'api-gateway-core-to-ledger:ticketing-close:v3';
const audiencePrefix = 'https://operations-ledger.veyviz.internal/ticketing/close/v3/';
const closeStates = { attend: 'attended', resolve: 'resolved', verify: 'verified' } as const;
const startingStates = { attend: 'accepted', resolve: 'attended', verify: 'resolved' } as const;
const allowedConflicts = new Set(['TICKET_COMMAND_CONFLICT', 'TICKET_CYCLE_CONFLICT', 'TICKET_POLICY_UNAVAILABLE',
  'TICKET_RESOLUTION_UNAVAILABLE', 'TICKET_TRANSITION_CONFLICT', 'TICKET_VERSION_CONFLICT']);

type ClosureInput = {
  tenantId: string; siteId: string; registryId: string; incidentId: string;
  user?: RequestUser; sourceIp?: string; rawBody: unknown;
};
type CloseAction = keyof typeof closeStates;
type ClosureTarget = { action: CloseAction; eventId: string; cycleId: string; expectedVersion: number; commandId: string };
type Dependencies = {
  objectAuth: Pick<OperationsLedgerObjectAuth, 'resolveAllowedCameraIds'>;
  iam: Pick<IamService, 'resolveTaskRoles'>;
  isRevoked: (tenantId: string, sid?: string, jti?: string) => Promise<boolean>;
};

export async function readTicketClosureAuthority(input: Omit<ClosureInput, 'rawBody'>, target: ClosureTarget, deps: Dependencies) {
  const { tenantId, siteId, registryId, incidentId, sourceIp, user } = input;
  if (process.env.TICKETING_LEDGER_CLOSE_ENABLED !== 'true' || tenantId !== process.env.TICKETING_STAFF_GROUPS_TENANT_ID ||
      user?.principalType !== 'user' || user.authnMethod !== 'bearer' || user.tenantId !== tenantId ||
      !user.sub?.trim() || (!user.sid?.trim() && !user.jti?.trim())) return null;
  const { action, eventId, cycleId, expectedVersion, commandId } = target;

  try {
    const hasCamera = async (permissionId: string) => (await deps.objectAuth.resolveAllowedCameraIds({
      tenantId, permissionId, user, sourceIp, requireExplicitCameraIds: true,
    }))?.includes(registryId) === true;
    const [readable, reviewable, revoked] = await Promise.all([
      hasCamera('operations.ledger.read'), hasCamera('operations.events.review'), deps.isRevoked(tenantId, user.sid, user.jti),
    ]);
    if (!readable || !reviewable || revoked) return null;

    const scope = { tenantId, siteId, registryId, actorId: user.sub };
    const facts = await readTicketCloseFacts(scope, { eventId, cycleId, incidentId, expectedVersion }, action, commandId);
    if (!facts || facts.action !== action) return null;
    const previous = facts.receiptVersion !== undefined;
    if (!previous && (facts.state !== startingStates[action] || (action === 'verify'
      ? !facts.verificationRequired || facts.assigneeId === user.sub : facts.assigneeId !== user.sub))) return null;
    const roles = await deps.iam.resolveTaskRoles(tenantId, { mode: 'membership', principalId: user.sub,
      cameraId: registryId, roleIds: facts.actionRoleIds, sourceIp });
    const actorRole = facts.actionRoleIds.find(role => roles.activeRoleIds.includes(role) && roles.matchedRoleIds?.includes(role));
    if (!actorRole || await deps.isRevoked(tenantId, user.sid, user.jti)) return null;

    const authority = { ...scope, incidentId, action, actorRole, groupId: facts.groupId, groupRevision: facts.groupRevision,
      workflowId: facts.workflowId, policyRevision: facts.policyRevision };
    return { authority, facts };
  } catch {
    return null;
  }
}

export async function executeTicketClosure(input: ClosureInput, deps: Dependencies) {
  const parsed = TicketTaskActionV3BodySchema.safeParse(input.rawBody);
  if (!parsed.success) return null;
  const body = parsed.data;
  const { action } = body;
  if (action !== 'attend' && action !== 'resolve' && action !== 'verify') return null;
  if (action !== 'resolve' && body.reasonCode !== undefined) return null;
  const eligible = await readTicketClosureAuthority(input, { ...body, action }, deps);
  if (!eligible) return null;
  const { authority, facts } = eligible;
  const allowedEvidence = new Map(Object.entries(facts.evidenceRefs));
  const evidence = Object.entries(body.evidenceRefs ?? {});
  if (evidence.some(([kind, value]) => typeof value !== 'string' || allowedEvidence.get(kind) !== value) ||
      (facts.evidenceRequired && evidence.length === 0)) return null;
  const issuedAt = Date.now();
  const expiresAt = issuedAt + 15_000;
  const audience = audiencePrefix + ruleEpisodeHash([purpose, command, issuedAt, expiresAt, ruleEpisodeHash([authority, body])]);
  let ledger: ReturnType<typeof createTicketActionLedgerClient> | undefined;
  let raw: unknown;
  try {
    const proof = await requestTicketingWorkloadProof(audience, 15_000);
    if (!proof || Date.now() >= expiresAt) return null;
    ledger = createTicketActionLedgerClient();
    raw = await firstValueFrom(ledger.send<unknown>({ cmd: 'operations.ledger.tickets.close.v3' }, {
      authority, body, proof: { purpose, issuedAt, expiresAt, workloadToken: proof.workloadToken },
    }).pipe(timeout(Math.min(5000, expiresAt - Date.now()))));
  } catch (error) {
    const code = extractRpcErrorCode(error) ?? extractRpcErrorMessage(error);
    if (extractRpcStatusCode(error) === 409 && code && allowedConflicts.has(code))
      throw new ConflictException({ statusCode: 409, code, message: code });
    throw new ServiceUnavailableException('TICKET_ACTION_OUTCOME_UNAVAILABLE');
  } finally {
    ledger?.close();
  }
  if (raw === null) return null;
  const receipt = TicketTransitionV3Schema.safeParse(raw);
  if (!receipt.success) throw new ServiceUnavailableException('TICKET_ACTION_OUTCOME_UNAVAILABLE');
  const row = receipt.data;
  if (row.tenantId !== authority.tenantId || row.siteId !== authority.siteId || row.registryId !== authority.registryId ||
      row.incidentId !== authority.incidentId || row.actorId !== authority.actorId || row.eventId !== body.eventId ||
      row.cycleId !== body.cycleId || row.commandId !== body.commandId || row.action !== authority.action ||
      row.state !== closeStates[authority.action] || row.eventVersion !== body.expectedVersion + 1 || row.assigneeId !== facts.assigneeId ||
      row.assignedGroupId !== authority.groupId || row.staffGroupRevision !== authority.groupRevision || row.policyRevision !== authority.policyRevision) {
    throw new ServiceUnavailableException('TICKET_ACTION_OUTCOME_UNAVAILABLE');
  }
  return row;
}
