import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { ref } from './response-policy-v1';
import { ruleEpisodeHash } from './rule-episode-v1';

export const TICKETING_LEDGER_ADMISSION_V3 = {
  open: 'operations.ledger.tickets.open.v3',
  acknowledge: 'operations.ledger.tickets.alert-ack.record.v3',
  routingWorkflow: 'operations.ledger.staff-workflow.routing-fact.read.v3',
  routingArea: 'operations.ledger.areas.routing-fact.read.v3',
  routingAreaAssertion: 'operations.ledger.areas.routing-fact.attest.v3',
} as const;

const direction = 'alerts-to-operations-ledger';
const lifetimeMs = 30_000;
const clockSkewMs = 5_000;
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const timestamp = z.number().int().nonnegative().safe();
const scope = { siteId: ref, registryId: ref, incidentId: ref };
const workflowRegistryIds = z.array(ref).min(1).max(64).refine(ids => new Set(ids).size === ids.length);
export const TicketingLedgerRoutingWorkflowBodyV3Schema = z.object({
  siteId: ref, areaId: ref, workflowId: ref, workflowRevision: ref, registryIds: workflowRegistryIds,
}).strict();
export const TicketingLedgerRoutingWorkflowResultV3Schema = z.discriminatedUnion('available', [
  z.object({ available: z.literal(false) }).strict(),
  z.object({ available: z.literal(true), tenantId: ref, siteId: ref, areaId: ref, registryIds: workflowRegistryIds,
    id: ref, revision: ref, active: z.literal(true) }).strict(),
]);
const areaRevision = z.string().regex(/^ledger-area:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
export const TicketingLedgerRoutingAreaBodyV3Schema = z.object({
  siteId: ref, areaId: ref, registryId: ref, expectedRevision: areaRevision.nullable(),
}).strict();
export const TicketingLedgerRoutingAreaResultV3Schema = z.discriminatedUnion('available', [
  z.object({ available: z.literal(false) }).strict(),
  z.object({ available: z.literal(true), tenantId: ref, siteId: ref, areaId: ref, registryId: ref,
    revision: areaRevision, registryIds: workflowRegistryIds, active: z.literal(true) }).strict(),
]);

const requestSchema = z.discriminatedUnion('command', [
  z.object({
    command: z.literal(TICKETING_LEDGER_ADMISSION_V3.open),
    tenantId: ref,
    body: z.object({
      ...scope, sourceActionableId: ref, decisionId: ref, decisionRevision: z.number().int().positive().safe(),
      reservationId: ref, reservationDigest: digest, workspaceGeneration: timestamp,
    }).strict(),
  }).strict(),
  z.object({
    command: z.literal(TICKETING_LEDGER_ADMISSION_V3.acknowledge),
    tenantId: ref,
    body: z.object({
      ...scope, cameraId: ref, eventId: ref, cycleId: ref, transitionId: ref, commandId: ref, receiptDigest: digest,
    }).strict(),
  }).strict(),
  z.object({
    command: z.literal(TICKETING_LEDGER_ADMISSION_V3.routingWorkflow),
    tenantId: ref,
    body: TicketingLedgerRoutingWorkflowBodyV3Schema,
  }).strict(),
  z.object({
    command: z.literal(TICKETING_LEDGER_ADMISSION_V3.routingArea),
    tenantId: ref,
    body: TicketingLedgerRoutingAreaBodyV3Schema,
  }).strict(),
  z.object({
    command: z.literal(TICKETING_LEDGER_ADMISSION_V3.routingAreaAssertion),
    tenantId: ref,
    body: TicketingLedgerRoutingAreaBodyV3Schema,
  }).strict(),
]);
const proofSchema = z.object({
  direction: z.literal(direction), issuedAt: timestamp, expiresAt: timestamp, payloadDigest: digest, mac: digest,
}).strict();
const envelopeSchema = z.object({ request: requestSchema, proof: proofSchema }).strict();
export type TicketingLedgerAdmissionRequestV3 = z.infer<typeof requestSchema>;
export type TicketingLedgerAdmissionEnvelopeV3 = z.infer<typeof envelopeSchema>;

function macFor(
  key: string,
  request: TicketingLedgerAdmissionRequestV3,
  proof: Omit<TicketingLedgerAdmissionEnvelopeV3['proof'], 'mac'>,
) {
  const input = JSON.stringify([
    'veyviz.ticketing.ledger-admission.v3', proof.direction, request.command, request.tenantId,
    proof.payloadDigest, proof.issuedAt, proof.expiresAt,
  ]);
  return createHmac('sha256', key).update(input).digest();
}

export function signTicketingLedgerAdmissionV3(
  request: TicketingLedgerAdmissionRequestV3,
  key: string,
  now = Date.now(),
): TicketingLedgerAdmissionEnvelopeV3 {
  const parsed = requestSchema.parse(request);
  if (!key.trim() || !timestamp.safeParse(now).success || !timestamp.safeParse(now + lifetimeMs).success)
    throw new Error('ticketing_ledger_admission_unavailable');
  const proof = {
    direction, issuedAt: now, expiresAt: now + lifetimeMs, payloadDigest: ruleEpisodeHash(parsed.body),
  } as const;
  return { request: parsed, proof: { ...proof, mac: macFor(key, parsed, proof).toString('hex') } };
}

/** Authenticates the pair and exact lookup request. Current owner readback authorizes the write. */
export function verifyTicketingLedgerAdmissionV3(
  envelope: unknown,
  command: TicketingLedgerAdmissionRequestV3['command'],
  key: string,
  now = Date.now(),
): TicketingLedgerAdmissionRequestV3 | null {
  if (!key.trim() || !timestamp.safeParse(now).success) return null;
  const parsed = envelopeSchema.safeParse(envelope);
  if (!parsed.success) return null;
  const { request, proof } = parsed.data;
  if (request.command !== command || proof.issuedAt - now > clockSkewMs ||
      proof.expiresAt <= now || proof.expiresAt <= proof.issuedAt || proof.expiresAt - proof.issuedAt > lifetimeMs ||
      proof.payloadDigest !== ruleEpisodeHash(request.body)) return null;
  return timingSafeEqual(macFor(key, request, proof), Buffer.from(proof.mac, 'hex')) ? request : null;
}
