import assert from 'node:assert/strict';
import test from 'node:test';
import { ruleEpisodeHash } from '../dist/rule-episode-v1.js';
import {
  TICKETING_LEDGER_ADMISSION_V3, signTicketingLedgerAdmissionV3, verifyTicketingLedgerAdmissionV3,
} from '../dist/ticketing-ledger-admission-v3.js';
import {
  TICKETING_OPEN_RESERVATION_V3,
  TicketingOpenLookupV3Schema,
  TicketingOpenReservationV3Schema,
  makeTicketingOpenReservationV3,
  parseTicketingLedgerOpenLookupResultV3,
  parseTicketingOpenReservationReadV3,
  isTicketingNativeOpeningV3, parseTicketingNativeOpenSourceV3, usesTicketingNativeOpeningV3,
  ticketingOpenCommandIdV3,
  ticketingOpenLookupV3,
  signTicketingOpenReadV3, verifyTicketingOpenReadV3,
} from '../dist/ticketing-open-reservation-v3.js';

const areaRevision = 'ledger-area:11111111-1111-4111-8111-111111111111';
const witness = {
  version: 3, tenantId: 'tenant', decisionId: 'decision', decisionRevision: 7, workspaceGeneration: 8,
  opening: {
    sourceKind: 'generic_alert', incidentId: 'incident', siteId: 'site', registryId: 'camera',
    openingAlertId: 'alert', sourceEventId: 'alert', sourceActionableId: 'actionable',
    sourceActionableHash: 'a'.repeat(64), admissionDigest: 'b'.repeat(64), catalogBindingDigest: 'c'.repeat(64),
  },
  routing: { policyId: 'matrix', revision: 2, digest: 'd'.repeat(64), ruleId: 'rule', areaId: 'area', areaRevision },
  workflowId: 'workflow', policyRevision: 'workflow-revision', groupId: 'group', groupRevision: 11,
};
const reservation = makeTicketingOpenReservationV3(witness);
const lookup = ticketingOpenLookupV3(reservation);
const commandId = ticketingOpenCommandIdV3(lookup);
const committed = {
  status: 'committed', lookup,
  transition: {
    version: 3, eventType: 'operations.ledger.ticket.transition.v3',
    tenantId: witness.tenantId, siteId: witness.opening.siteId, registryId: witness.opening.registryId,
    incidentId: witness.opening.incidentId, openingAlertId: 'alert', sourceEventId: 'alert',
    eventId: 'generic-alert:' + ruleEpisodeHash([witness.tenantId, witness.opening.sourceActionableId]),
    cycleId: commandId, commandId, eventVersion: 2, actorId: 'response-policy-service', occurredAt: 1,
    action: 'open', state: 'unclaimed', severity: 'high', assignedGroupId: witness.groupId,
    staffGroupRevision: witness.groupRevision, assigneeId: null, policyRevision: witness.policyRevision,
  },
};

test('derives one reservation key per tenant incident and binds the full stable witness', () => {
  const reordered = Object.fromEntries(Object.entries(witness).reverse());
  assert.deepEqual(makeTicketingOpenReservationV3(reordered), reservation);
  assert.deepEqual(TicketingOpenReservationV3Schema.parse(reservation), reservation);
  for (const patch of [
    { tenantId: 'other' }, { decisionId: 'other' }, { decisionRevision: 8 }, { workspaceGeneration: 9 },
    { workflowId: 'other' }, { policyRevision: 'other' }, { groupId: 'other' }, { groupRevision: 12 },
    ...Object.entries(witness.routing).map(([key, value]) => ({
      routing: { ...witness.routing, [key]: key === 'areaRevision' ? areaRevision.replaceAll('1', '2') :
        typeof value === 'number' ? 3 : key === 'digest' ? 'e'.repeat(64) : 'other' },
    })),
    ...['incidentId', 'siteId', 'registryId', 'sourceActionableId', 'sourceActionableHash',
      'admissionDigest', 'catalogBindingDigest'].map(key => ({
      opening: { ...witness.opening, [key]: key.endsWith('Hash') || key.endsWith('Digest') ? 'e'.repeat(64) : 'other' },
    })),
    { opening: { ...witness.opening, openingAlertId: 'later', sourceEventId: 'later' } },
  ]) {
    const updated = makeTicketingOpenReservationV3({ ...witness, ...patch });
    assert.notEqual(updated.reservationDigest, reservation.reservationDigest, Object.keys(patch).join(','));
    const crossed = patch.tenantId || patch.opening?.incidentId === 'other';
    assert.equal(updated.reservationId === reservation.reservationId, !crossed);
    assert.equal(TicketingOpenReservationV3Schema.safeParse({ ...updated, reservationDigest: reservation.reservationDigest }).success, false);
  }
  assert.throws(() => makeTicketingOpenReservationV3({ ...witness, clientRole: 'operator' }));
});

test('preserves the signed open lookup shape and splits owner-call directions', () => {
  assert.deepEqual(TicketingOpenLookupV3Schema.parse(lookup), lookup);
  assert.equal(commandId, 'ticket-open-v3:' + ruleEpisodeHash([witness.tenantId, witness.decisionId]));
  assert.deepEqual(TICKETING_OPEN_RESERVATION_V3, {
    readReservation: { command: 'alerts.ledger.ticket-opening.reservation.resolve.v3', direction: 'operations-ledger-to-alerts' },
    readNativeSource: { command: 'alerts.ledger.ticket-opening.native-source.resolve.v3', direction: 'operations-ledger-to-alerts' },
    readOutcome: { command: 'operations.ledger.tickets.open.lookup.v3', direction: 'alerts-to-operations-ledger' },
  });
  const { tenantId, ...body } = lookup;
  const request = { tenantId, body, command: TICKETING_LEDGER_ADMISSION_V3.open };
  const envelope = signTicketingLedgerAdmissionV3(request, 'fixture-key', 1);
  assert.deepEqual(verifyTicketingLedgerAdmissionV3(envelope, request.command, 'fixture-key', 2), request);
  assert.equal(verifyTicketingLedgerAdmissionV3(
    envelope, TICKETING_OPEN_RESERVATION_V3.readReservation.command, 'fixture-key', 2), null);
});

test('accepts a reverse reservation only when the stored witness and lookup agree', () => {
  const response = { status: 'reserved', lookup, reservation };
  assert.deepEqual(parseTicketingOpenReservationReadV3(lookup, response), response);
  assert.equal(parseTicketingOpenReservationReadV3(lookup, {
    ...response, reservation: makeTicketingOpenReservationV3({ ...witness, workspaceGeneration: 9 }),
  }), null);
  assert.equal(parseTicketingOpenReservationReadV3({ ...lookup, sourceActionableId: 'other' }, response), null);
  assert.equal(parseTicketingOpenReservationReadV3(lookup, { status: 'absent', lookup }), null);
});

test('parses only the committed original opening receipt for the exact reservation', () => {
  assert.deepEqual(parseTicketingLedgerOpenLookupResultV3(reservation, committed), committed);
  for (const key of ['tenantId', 'siteId', 'registryId', 'incidentId', 'openingAlertId', 'sourceEventId',
    'eventId', 'cycleId', 'commandId', 'assignedGroupId', 'policyRevision']) {
    assert.equal(parseTicketingLedgerOpenLookupResultV3(reservation, {
      ...committed, transition: { ...committed.transition, [key]: 'other' },
    }), null, key);
  }
  for (const patch of [{ action: 'assign' }, { state: 'assigned' }, { staffGroupRevision: 12 }, { assigneeId: 'user' }]) {
    assert.equal(parseTicketingLedgerOpenLookupResultV3(reservation, {
      ...committed, transition: { ...committed.transition, ...patch },
    }), null);
  }
  for (const patch of [{ reservationId: 'other' }, { reservationDigest: 'f'.repeat(64) }, { decisionRevision: 8 },
    { workspaceGeneration: 9 }, { sourceActionableId: 'other' }]) {
    assert.equal(parseTicketingLedgerOpenLookupResultV3(reservation, { ...committed, lookup: { ...lookup, ...patch } }), null);
  }
});

test('keeps authoritative absence distinct from unavailable, conflict, and malformed evidence', () => {
  for (const status of ['absent', 'unavailable', 'conflict']) {
    const result = { status, lookup };
    assert.deepEqual(parseTicketingLedgerOpenLookupResultV3(reservation, result), result);
    assert.equal(parseTicketingLedgerOpenLookupResultV3(reservation, { ...result, transition: committed.transition }), null);
    assert.equal(parseTicketingLedgerOpenLookupResultV3(reservation, { ...result, lookup: { ...lookup, siteId: 'other' } }), null);
  }
  assert.equal(parseTicketingLedgerOpenLookupResultV3(reservation, { status: 'committed', lookup }), null);
  assert.equal(parseTicketingLedgerOpenLookupResultV3(reservation, null), null);
});

test('authenticates each opening read for its own command and direction', () => {
  const { readOutcome, readReservation } = TICKETING_OPEN_RESERVATION_V3;
  const signed = signTicketingOpenReadV3(readOutcome.command, lookup, 'pair-key', 1000);
  assert.deepEqual(verifyTicketingOpenReadV3(signed, readOutcome.command, 'pair-key', 1001), lookup);
  assert.equal(verifyTicketingOpenReadV3(signed, readReservation.command, 'pair-key', 1001), null);
  assert.equal(verifyTicketingOpenReadV3({ ...signed, command: readReservation.command,
    direction: readReservation.direction }, readReservation.command, 'pair-key', 1001), null);
  const reverse = signTicketingOpenReadV3(readReservation.command, lookup, 'pair-key', 1000);
  assert.deepEqual(verifyTicketingOpenReadV3(reverse, readReservation.command, 'pair-key', 1001), lookup);
});

test('rejects modified scope, malformed proof, wrong key and stale opening reads', () => {
  const { command } = TICKETING_OPEN_RESERVATION_V3.readReservation;
  const verify = (input, key = 'pair-key', now = 10_001) => verifyTicketingOpenReadV3(input, command, key, now);
  const proof = signTicketingOpenReadV3(command, lookup, 'pair-key', 10_000);
  assert.equal(verify({ ...proof, lookup: { ...lookup, tenantId: 'another-tenant' } }), null);
  assert.equal(verify({ ...proof, extra: true }), null);
  assert.equal(verify({ ...proof, nonce: 'invalid' }), null);
  assert.equal(verify(proof, 'other-key'), null);
  assert.equal(verify(proof, 'pair-key', 40_000), null);
  assert.equal(verify(proof, 'pair-key', 4_999), null);
});


test('authenticates the complete native source purpose separately and binds the response to the native lookup', () => {
  const decisionId = 'ticket-native-v3:' + 'a'.repeat(64);
  const nativeLookup = { ...lookup, decisionId, sourceActionableId: decisionId };
  const { readNativeSource, readReservation, readOutcome } = TICKETING_OPEN_RESERVATION_V3;
  const proof = signTicketingOpenReadV3(readNativeSource.command, nativeLookup, 'key', 10);
  assert.deepEqual(verifyTicketingOpenReadV3(proof, readNativeSource.command, 'key', 12), nativeLookup);
  for (const purpose of [readReservation, readOutcome])
    assert.equal(verifyTicketingOpenReadV3(proof, purpose.command, 'key', 12), null);
  assert.equal(verifyTicketingOpenReadV3({ ...proof, lookup: { ...nativeLookup, registryId: 'foreign' } },
    readNativeSource.command, 'key', 12), null);
  assert.equal(verifyTicketingOpenReadV3(proof, readNativeSource.command, 'key', 30_010), null);
  assert.equal(isTicketingNativeOpeningV3(nativeLookup), true);
  assert.equal(usesTicketingNativeOpeningV3({ ...lookup, sourceActionableId: 'ticket-native-v3:bad' }), true);
  assert.equal(isTicketingNativeOpeningV3({ ...nativeLookup, sourceActionableId: 'other' }), false);
  assert.equal(usesTicketingNativeOpeningV3(lookup), false);

  const source = {
    tenantId: nativeLookup.tenantId, version: 1, workspaceGeneration: nativeLookup.workspaceGeneration,
    opening: { ...witness.opening, sourceActionableId: nativeLookup.sourceActionableId },
    display: { typeKey: 'staff_help', typeLabel: 'Staff help', category: 'operational', severity: 'high',
      occurredAtMs: 1, receivedAtMs: 2, timeAssurance: 'unverified' },
    evidence: { available: false, reason: 'source_media_unavailable' },
  };
  const result = { status: 'available', lookup: nativeLookup, source };
  assert.deepEqual(parseTicketingNativeOpenSourceV3(nativeLookup, result), result);
  assert.equal(parseTicketingNativeOpenSourceV3(nativeLookup, { ...result, requestRole: 'admin' }), null);
  assert.equal(parseTicketingNativeOpenSourceV3(nativeLookup, { ...result, source: {
    ...source, opening: { ...source.opening, siteId: 'other' },
  } }), null);
  assert.equal(parseTicketingNativeOpenSourceV3(lookup, { status: 'unavailable', lookup }), null);
});
