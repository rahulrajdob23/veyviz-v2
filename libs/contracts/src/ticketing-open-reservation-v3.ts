import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { GenericStaffTaskOpeningSchema, ResolveGenericLedgerOpeningResultSchema } from './generic-staff-opening-v1';
import { TicketTransitionV3Schema } from './incident-task-context-v3';
import { ref } from './response-policy-v1';
import { ruleEpisodeHash } from './rule-episode-v1';
import {
  TICKETING_LEDGER_ADMISSION_V3, TicketingLedgerRoutingAreaBodyV3Schema,
  type TicketingLedgerAdmissionRequestV3,
} from './ticketing-ledger-admission-v3';

export const TICKETING_OPEN_RESERVATION_V3 = {
  readReservation: {
    command: 'alerts.ledger.ticket-opening.reservation.resolve.v3',
    direction: 'operations-ledger-to-alerts',
  },
  readNativeSource: {
    command: 'alerts.ledger.ticket-opening.native-source.resolve.v3',
    direction: 'operations-ledger-to-alerts',
  },
  readOutcome: {
    command: 'operations.ledger.tickets.open.lookup.v3',
    direction: 'alerts-to-operations-ledger',
  },
} as const;

const revision = z.number().int().positive().safe();
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const decisionScope = {
  decisionId: ref,
  decisionRevision: revision,
  workspaceGeneration: ResolveGenericLedgerOpeningResultSchema.innerType().shape.workspaceGeneration,
};
const reservationIdentity = { reservationId: ref, reservationDigest: digest };
const reservationWitness = z.object({
  version: z.literal(3),
  tenantId: ref,
  ...decisionScope,
  opening: GenericStaffTaskOpeningSchema,
  routing: z.object({
    policyId: ref,
    revision,
    digest,
    ruleId: ref,
    areaId: TicketingLedgerRoutingAreaBodyV3Schema.shape.areaId,
    areaRevision: TicketingLedgerRoutingAreaBodyV3Schema.shape.expectedRevision.unwrap(),
  }).strict(),
  workflowId: ref,
  policyRevision: ref,
  groupId: ref,
  groupRevision: revision,
}).strict();
type Witness = z.infer<typeof reservationWitness>;

function reservationIds(witness: Witness) {
  // Grouped incidents can have several actionable events. They share one reservation key.
  const reservationId = 'ticket-opening-v3:' + ruleEpisodeHash([witness.tenantId, witness.opening.incidentId]);
  const reservationDigest = ruleEpisodeHash(['veyviz.ticketing.open-reservation.v3', reservationId, witness]);
  return { reservationId, reservationDigest };
}

export const TicketingOpenReservationV3Schema = z.object({
  ...reservationIdentity,
  witness: reservationWitness,
}).strict().refine(({ reservationId, reservationDigest, witness }) => {
  const expected = reservationIds(witness);
  return reservationId === expected.reservationId && reservationDigest === expected.reservationDigest;
}, 'Opening reservation identity changed');
export type TicketingOpenReservationV3 = z.infer<typeof TicketingOpenReservationV3Schema>;

export function makeTicketingOpenReservationV3(raw: unknown): TicketingOpenReservationV3 {
  const witness = reservationWitness.parse(raw);
  return { ...reservationIds(witness), witness };
}

export const TicketingOpenLookupV3Schema = z.object({
  tenantId: ref,
  siteId: ref,
  registryId: ref,
  incidentId: ref,
  sourceActionableId: ref,
  ...decisionScope,
  ...reservationIdentity,
}).strict();
type SignedOpenBody = Extract<TicketingLedgerAdmissionRequestV3, {
  command: typeof TICKETING_LEDGER_ADMISSION_V3.open;
}>['body'];
export type TicketingOpenLookupV3 = SignedOpenBody & { tenantId: string };

export function ticketingOpenLookupV3(reservation: TicketingOpenReservationV3): TicketingOpenLookupV3 {
  const { reservationId, reservationDigest, witness } = reservation;
  const { tenantId, decisionId, decisionRevision, workspaceGeneration, opening } = witness;
  const { siteId, registryId, incidentId, sourceActionableId } = opening;
  return {
    tenantId, siteId, registryId, incidentId, sourceActionableId,
    decisionId, decisionRevision, workspaceGeneration, reservationId, reservationDigest,
  };
}

export function ticketingOpenCommandIdV3(lookup: Pick<TicketingOpenLookupV3, 'tenantId' | 'decisionId'>): string {
  return 'ticket-open-v3:' + ruleEpisodeHash([lookup.tenantId, lookup.decisionId]);
}

// A shared pair key authenticates the services. Each read has its own direction and purpose.
const openingReadPurposes = {
  [TICKETING_OPEN_RESERVATION_V3.readReservation.command]: TICKETING_OPEN_RESERVATION_V3.readReservation.direction,
  [TICKETING_OPEN_RESERVATION_V3.readNativeSource.command]: TICKETING_OPEN_RESERVATION_V3.readNativeSource.direction,
  [TICKETING_OPEN_RESERVATION_V3.readOutcome.command]: TICKETING_OPEN_RESERVATION_V3.readOutcome.direction,
} as const;
type OpeningReadCommand = keyof typeof openingReadPurposes;
const openingReadTime = z.number().int().nonnegative().safe();
const openingReadProof = z.object({
  command: z.enum([TICKETING_OPEN_RESERVATION_V3.readReservation.command,
    TICKETING_OPEN_RESERVATION_V3.readNativeSource.command, TICKETING_OPEN_RESERVATION_V3.readOutcome.command]),
  direction: z.enum(['operations-ledger-to-alerts', 'alerts-to-operations-ledger']),
  lookup: TicketingOpenLookupV3Schema,
  issuedAt: openingReadTime,
  nonce: z.string().uuid(),
  mac: digest,
}).strict();
type OpeningReadProof = z.infer<typeof openingReadProof>;
const openingReadLifetimeMs = 30_000;
const openingReadClockSkewMs = 5_000;

function openingReadMac(key: string, proof: Omit<OpeningReadProof, 'mac'>) {
  return createHmac('sha256', key).update(ruleEpisodeHash(['veyviz.ticketing.open-read.v3',
    proof.command, proof.direction, proof.lookup, proof.issuedAt, proof.nonce,
  ])).digest();
}

export function signTicketingOpenReadV3(command: OpeningReadCommand, raw: unknown, key: string, now = Date.now()): OpeningReadProof {
  if (!key.trim()) throw new Error('ticketing_open_read_unavailable');
  const proof = openingReadProof.omit({ mac: true }).parse({
    command, direction: openingReadPurposes[command], lookup: raw, issuedAt: now, nonce: randomUUID(),
  });
  return { ...proof, mac: openingReadMac(key, proof).toString('hex') };
}

export function verifyTicketingOpenReadV3(raw: unknown, command: OpeningReadCommand, key: string, now = Date.now()) {
  if (!key.trim() || !openingReadTime.safeParse(now).success) return null;
  const parsed = openingReadProof.safeParse(raw);
  if (!parsed.success) return null;
  const proof = parsed.data;
  if (proof.command !== command || proof.direction !== openingReadPurposes[command] ||
      proof.issuedAt - now > openingReadClockSkewMs || now - proof.issuedAt >= openingReadLifetimeMs) return null;
  if (!timingSafeEqual(openingReadMac(key, proof), Buffer.from(proof.mac, 'hex'))) return null;
  return proof.lookup;
}

const lookup = TicketingOpenLookupV3Schema;
const unavailable = z.object({ status: z.literal('unavailable'), lookup }).strict();
const conflict = z.object({ status: z.literal('conflict'), lookup }).strict();

const reservationRead = z.discriminatedUnion('status', [
  z.object({ status: z.literal('reserved'), lookup, reservation: TicketingOpenReservationV3Schema }).strict(),
  unavailable,
  conflict,
]);

// The caller must separately authenticate the Alerts reservation owner.
export function parseTicketingOpenReservationReadV3(expectedLookup: unknown, raw: unknown) {
  const expected = lookup.safeParse(expectedLookup);
  const result = reservationRead.safeParse(raw);
  if (!expected.success || !result.success || ruleEpisodeHash(result.data.lookup) !== ruleEpisodeHash(expected.data)) return null;
  if (result.data.status === 'reserved' &&
      ruleEpisodeHash(ticketingOpenLookupV3(result.data.reservation)) !== ruleEpisodeHash(expected.data)) return null;
  return result.data;
}

const nativeDecisionPrefix = 'ticket-native-v3:';

/** Reserved identities, including malformed ones, must never fall back to the legacy owner. */
export function usesTicketingNativeOpeningV3(lookup: Pick<TicketingOpenLookupV3, 'decisionId' | 'sourceActionableId'>) {
  return lookup.decisionId.startsWith(nativeDecisionPrefix) || lookup.sourceActionableId.startsWith(nativeDecisionPrefix);
}

export function isTicketingNativeOpeningV3(lookup: Pick<TicketingOpenLookupV3, 'decisionId' | 'sourceActionableId'>) {
  return lookup.decisionId === lookup.sourceActionableId && /^ticket-native-v3:[a-f0-9]{64}$/u.test(lookup.decisionId);
}

const nativeSourceRead = z.discriminatedUnion('status', [
  z.object({ status: z.literal('available'), lookup, source: ResolveGenericLedgerOpeningResultSchema }).strict(),
  unavailable,
]);

/** Called only after authenticating the dedicated Alerts owner and separately checking its reservation. */
export function parseTicketingNativeOpenSourceV3(expectedLookup: unknown, raw: unknown) {
  const expected = lookup.safeParse(expectedLookup);
  const result = nativeSourceRead.safeParse(raw);
  if (!expected.success || !isTicketingNativeOpeningV3(expected.data) || !result.success ||
      ruleEpisodeHash(result.data.lookup) !== ruleEpisodeHash(expected.data)) return null;
  if (result.data.status === 'unavailable') return result.data;
  const { tenantId, registryId, siteId, incidentId, sourceActionableId, workspaceGeneration } = expected.data;
  const { source } = result.data;
  if (source.tenantId !== tenantId || source.workspaceGeneration !== workspaceGeneration ||
      source.opening.registryId !== registryId || source.opening.siteId !== siteId ||
      source.opening.incidentId !== incidentId || source.opening.sourceActionableId !== sourceActionableId) return null;
  return result.data;
}

const ledgerOpenLookupResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('committed'), lookup, transition: TicketTransitionV3Schema }).strict(),
  z.object({ status: z.literal('absent'), lookup }).strict(),
  unavailable,
  conflict,
]);

// The caller must separately authenticate the Ledger audit owner.
export function parseTicketingLedgerOpenLookupResultV3(expectedReservation: unknown, raw: unknown) {
  const reservation = TicketingOpenReservationV3Schema.safeParse(expectedReservation);
  const result = ledgerOpenLookupResult.safeParse(raw);
  if (!reservation.success || !result.success) return null;
  const expected = ticketingOpenLookupV3(reservation.data);
  if (ruleEpisodeHash(result.data.lookup) !== ruleEpisodeHash(expected)) return null;
  if (result.data.status !== 'committed') return result.data;

  const { transition } = result.data;
  const { opening, groupId, groupRevision, policyRevision } = reservation.data.witness;
  const commandId = ticketingOpenCommandIdV3(expected);
  const eventId = 'generic-alert:' + ruleEpisodeHash([expected.tenantId, opening.sourceActionableId]);
  if (transition.action !== 'open' || transition.state !== 'unclaimed' ||
      transition.commandId !== commandId || transition.cycleId !== commandId || transition.eventId !== eventId ||
      transition.tenantId !== expected.tenantId || transition.siteId !== opening.siteId ||
      transition.registryId !== opening.registryId || transition.incidentId !== opening.incidentId ||
      transition.openingAlertId !== opening.openingAlertId || transition.sourceEventId !== opening.sourceEventId ||
      transition.assignedGroupId !== groupId || transition.staffGroupRevision !== groupRevision ||
      transition.policyRevision !== policyRevision) return null;
  return result.data;
}
