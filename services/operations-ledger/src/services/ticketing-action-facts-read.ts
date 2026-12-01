import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { TcpContext } from '@nestjs/microservices';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { TicketTaskActionV3BodySchema, TICKET_TASK_STATES_V3 } from '@veyviz/contracts/dist/incident-task-context-v3';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { z } from 'zod';
import { isLedgerTicketingTlsContext } from '../ticketing-ledger-transport';
import { ticketClosureActionV3, type OperationsLedgerDomainService } from '../domain/operations-ledger-domain.service';

const exactRef = ref.refine(value => !/[*?]/.test(value) && !/^(all|any)$/i.test(value));
const revision = z.number().int().positive().safe();
export const ticketActionFactsRequest = z.object({
  tenantId: exactRef, siteId: exactRef, registryId: exactRef, actorId: exactRef,
  eventId: exactRef, incidentId: exactRef, cycleId: exactRef, expectedVersion: revision,
  action: z.enum(['claim', 'release', ...ticketClosureActionV3.options]), commandId: exactRef,
  nonce: z.string().uuid(),
}).strict();
const envelope = z.object({ request: ticketActionFactsRequest, workloadToken: z.string().min(1).max(8192) }).strict();
const factScope = z.object({
  tenantId: exactRef, siteId: exactRef, registryId: exactRef, actorId: exactRef,
  eventId: exactRef, incidentId: exactRef, cycleId: exactRef, eventVersion: revision,
  groupId: ref, groupRevision: revision, workflowId: ref, policyRevision: ref,
  areaId: exactRef.optional(),
  receiptVersion: revision.optional(),
  state: z.enum(TICKET_TASK_STATES_V3), assigneeId: ref.nullable(),
}).strict();
const roleIds = z.array(ref).min(1).max(16);
const facts = factScope.extend({ acceptRoleIds: roleIds });
const closureFacts = factScope.extend({
  action: ticketClosureActionV3,
  actionRoleIds: roleIds,
  evidenceRefs: TicketTaskActionV3BodySchema.innerType().shape.evidenceRefs.unwrap(),
  evidenceRequired: z.boolean(),
  verificationRequired: z.boolean(),
  recordingAt: z.number().int().nonnegative().safe().optional(),
});
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), { timeoutDuration: 2500 });
const maxAgeSeconds = 30;

export async function verifyTicketingGatewayWorkload(workloadToken: string, subject: string, audience: string,
  maxAge: number, now = Date.now()) {
  const { payload } = await jwtVerify(workloadToken, googleKeys, {
    algorithms: ['RS256'], issuer: ['https://accounts.google.com', 'accounts.google.com'], subject, audience,
    requiredClaims: ['aud', 'exp', 'iat', 'iss', 'sub'], maxTokenAge: maxAge, clockTolerance: 2,
    currentDate: new Date(now),
  });
  if (payload.aud !== audience || !Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp) ||
      payload.iat! * 1000 > now || payload.exp! <= payload.iat!) return null;
  const expiresAt = Math.min(payload.exp!, payload.iat! + maxAge) * 1000;
  return now < expiresAt ? expiresAt : null;
}

export function ticketActionFactsAudience(raw: z.infer<typeof ticketActionFactsRequest>) {
  return 'https://operations-ledger.veyviz.internal/ticketing/action-facts/v3/' +
    ruleEpisodeHash(ticketActionFactsRequest.parse(raw));
}

/** Workload identity protects the facts read. The caller independently obtains scoped human authority. */
export async function readTicketActionFactsTransport(
  raw: unknown, context: TcpContext | undefined,
  owner: Pick<OperationsLedgerDomainService, 'readTicketActionFactsV3'>,
  env: NodeJS.ProcessEnv = process.env,
) {
  const parsed = envelope.safeParse(raw);
  const subject = env.TICKETING_ACTION_FACTS_GATEWAY_WORKLOAD_SUBJECT?.trim();
  if (env.TICKETING_ACTION_FACTS_READ_ENABLED !== 'true' || env.TICKETING_GROUP_ROUTING_ENABLED !== 'true' ||
      !subject || !/^[0-9]{10,30}$/.test(subject) || !parsed.success ||
      parsed.data.request.tenantId !== env.TICKETING_STAFF_GROUPS_TENANT_ID || !isLedgerTicketingTlsContext(context, env)) return null;
  const { request, workloadToken } = parsed.data;
  const isClosure = ticketClosureActionV3.safeParse(request.action).success;
  if (isClosure && env.TICKETING_LEDGER_CLOSE_ENABLED !== 'true') return null;
  const audience = ticketActionFactsAudience(request);
  try {
    const expiresAt = await verifyTicketingGatewayWorkload(workloadToken, subject, audience, maxAgeSeconds);
    if (expiresAt === null || Date.now() >= expiresAt) return null;
    const { tenantId, siteId, registryId, actorId, eventId, incidentId, cycleId, expectedVersion, action, commandId } = request;
    const projected = await owner.readTicketActionFactsV3({ tenantId, siteId, registryId, actorId },
      { eventId, incidentId, cycleId, expectedVersion }, { action, commandId });
    const result = isClosure ? closureFacts.safeParse(projected) : facts.safeParse(projected);
    if (!result.success || Date.now() >= expiresAt || result.data.tenantId !== tenantId || result.data.siteId !== siteId ||
        result.data.registryId !== registryId || result.data.actorId !== actorId || result.data.eventId !== eventId ||
        result.data.incidentId !== incidentId || result.data.cycleId !== cycleId ||
        (result.data.state === 'unclaimed') !== (result.data.assigneeId === null) ||
        ('action' in result.data && result.data.action !== action)) return null;
    const { eventVersion, receiptVersion } = result.data;
    if (receiptVersion === undefined ? eventVersion !== expectedVersion :
        receiptVersion !== expectedVersion + 1 || eventVersion < receiptVersion) return null;
    return { version: 3 as const, requestDigest: ruleEpisodeHash(request), expiresAt, facts: result.data };
  } catch {
    return null;
  }
}
