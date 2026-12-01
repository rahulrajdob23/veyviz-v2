import { randomUUID } from 'node:crypto';
import { decodeJwt } from 'jose';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { TICKET_TASK_STATES_V3 } from '@veyviz/contracts/dist/incident-task-context-v3';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { createInternalTcpClient } from '../../common/internal-tcp-client';

const exactRef = ref.refine(value => !/[*?]/.test(value) && !/^(all|any)$/i.test(value));
const revision = z.number().int().positive().safe();
const requestSchema = z.object({ tenantId:exactRef, siteId:exactRef, registryId:exactRef, actorId:exactRef,
  eventId:exactRef, incidentId:exactRef, cycleId:exactRef, expectedVersion:revision,
  action:z.enum(['claim','release','attend','resolve','verify']), commandId:exactRef, nonce:z.string().uuid() }).strict();
const factsFields = z.object({ tenantId:exactRef, siteId:exactRef, registryId:exactRef, actorId:exactRef,
  eventId:exactRef, incidentId:exactRef, cycleId:exactRef, eventVersion:revision, groupId:ref,
  groupRevision:revision, workflowId:ref, policyRevision:ref, state:z.enum(TICKET_TASK_STATES_V3),
  areaId:exactRef.optional(),
  receiptVersion:revision.optional(),
  assigneeId:ref.nullable() }).strict();
const factsSchema = factsFields.extend({ acceptRoleIds:z.array(ref).min(1).max(16) })
  .refine(value => (value.state === 'unclaimed') === (value.assigneeId === null));
const closeFactsSchema = factsFields.extend({
  action:z.enum(['attend','resolve','verify']), actionRoleIds:z.array(ref).min(1).max(16),
  evidenceRefs:z.object({ snapshotObjectId:z.string().min(1).max(512).optional(),
    clipObjectId:z.string().min(1).max(512).optional(), recordingId:z.string().min(1).max(512).optional() }).strict(),
  evidenceRequired:z.boolean(), verificationRequired:z.boolean(),
  recordingAt:z.number().int().nonnegative().safe().optional(),
});
const receiptSchema = z.object({ version:z.literal(3), requestDigest:z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt:z.number().int().positive().safe(), facts:factsSchema }).strict();
type ActionScope = {tenantId:string; siteId:string; registryId:string; actorId:string};
type ActionTarget = {eventId:string; incidentId:string; cycleId:string; expectedVersion:number};

export function createTicketActionLedgerClient() {
  return createInternalTcpClient({ hostEnvKeys:[], portEnvKeys:[], defaultHost:'operations-ledger-service',
    defaultPort:7441, tlsServername:'operations-ledger-service', tlsEnabledEnvKeys:['OPERATIONS_LEDGER_TICKETING_TLS_ENABLED'],
    tlsRequired:true, tlsCaFile:'/run/ledger-ticketing-trust/ca.crt' });
}

export async function requestTicketingWorkloadProof(audience: string, maxAgeMs: number) {
  const metadata = new URL('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity');
  metadata.searchParams.set('audience', audience);
  const response = await fetch(metadata, {
    headers: { 'Metadata-Flavor': 'Google' }, redirect: 'error', signal: AbortSignal.timeout(3000),
  });
  if (!response.ok || response.headers.get('Metadata-Flavor') !== 'Google') return null;
  const workloadToken = (await response.text()).trim();
  if (workloadToken.length > 8192 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(workloadToken)) return null;
  const token = decodeJwt(workloadToken);
  if (token.aud !== audience || !Number.isSafeInteger(token.iat) || !Number.isSafeInteger(token.exp) ||
      token.iat! * 1000 > Date.now() || token.exp! <= token.iat!) return null;
  const maximumExpiry = Math.min(token.exp! * 1000, token.iat! * 1000 + maxAgeMs);
  return Date.now() < maximumExpiry ? { workloadToken, maximumExpiry } : null;
}

async function readFacts<Details extends z.infer<typeof factsFields>>(
  scope: ActionScope, target: ActionTarget, action: z.infer<typeof requestSchema>['action'], commandId: string,
  schema: z.ZodType<Details>,
) {
  if (process.env.TICKETING_ACTION_FACTS_READ_ENABLED !== 'true') return null;
  const parsed = requestSchema.safeParse({ ...scope, ...target, action, commandId, nonce:randomUUID() });
  if (!parsed.success) return null;
  const request = parsed.data;
  const digest = ruleEpisodeHash(request);
  const audience = 'https://operations-ledger.veyviz.internal/ticketing/action-facts/v3/' + digest;
  let client: ReturnType<typeof createInternalTcpClient> | undefined;
  try {
    const proof = await requestTicketingWorkloadProof(audience, 30_000);
    if (!proof) return null;
    const { workloadToken, maximumExpiry } = proof;
    client = createTicketActionLedgerClient();
    const receipt = receiptSchema.extend({ facts: schema }).safeParse(await firstValueFrom(client.send(
      {cmd:'operations.ledger.tickets.action-facts.read.v3'}, {request,workloadToken},
    ).pipe(timeout(5000))));
    if (!receipt.success || receipt.data.requestDigest !== digest || receipt.data.expiresAt > maximumExpiry || Date.now() >= receipt.data.expiresAt) return null;
    const facts = receipt.data.facts;
    if (!facts || facts.tenantId !== request.tenantId || facts.siteId !== request.siteId || facts.registryId !== request.registryId ||
        facts.actorId !== request.actorId || facts.eventId !== request.eventId || facts.incidentId !== request.incidentId ||
        facts.cycleId !== request.cycleId) return null;
    if (facts.receiptVersion === undefined ? facts.eventVersion !== request.expectedVersion :
        facts.receiptVersion !== request.expectedVersion + 1 || facts.eventVersion < facts.receiptVersion) return null;
    return facts;
  } catch { return null; }
  finally { await client?.close(); }
}

export const readTicketActionFacts = (scope: ActionScope, target: ActionTarget, action: 'claim' | 'release', commandId: string) =>
  readFacts(scope, target, action, commandId, factsSchema);

export const readTicketCloseFacts = (scope: ActionScope, target: ActionTarget, action: 'attend' | 'resolve' | 'verify', commandId: string) =>
  readFacts(scope, target, action, commandId, closeFactsSchema);
