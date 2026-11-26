import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import {
  makeTicketingOpenReservationV3, parseTicketingLedgerOpenLookupResultV3, ticketingOpenCommandIdV3,
  ticketingOpenLookupV3, type TicketingOpenLookupV3,
} from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import type { GenericStaffEvent } from './response-policy-generic-staff-dispatch';
import { TicketingOpeningOutbox } from './ticketing-opening-outbox';

const event: GenericStaffEvent = {
  version: 2, tenantId: 'tenant', policyId: 'source-policy', policyRevision: 2, decisionId: 'decision',
  caseId: 'case', factId: 'source', incidentId: 'incident', registryId: 'camera', sourceFactHash: 'b'.repeat(64),
};
const reservation = makeTicketingOpenReservationV3({
  version: 3, tenantId: event.tenantId, decisionId: event.decisionId, decisionRevision: event.policyRevision, workspaceGeneration: 7,
  opening: { sourceKind: 'generic_alert', incidentId: event.incidentId, siteId: 'site', registryId: event.registryId,
    openingAlertId: 'alert', sourceEventId: 'alert', sourceActionableId: event.factId, sourceActionableHash: event.sourceFactHash,
    admissionDigest: 'c'.repeat(64), catalogBindingDigest: 'd'.repeat(64) },
  routing: { policyId: 'routing', revision: 2, digest: 'a'.repeat(64), ruleId: 'rule',
    areaId: 'area', areaRevision: 'ledger-area:11111111-1111-4111-8111-111111111111' },
  workflowId: 'workflow', policyRevision: 'workflow-2', groupId: 'group', groupRevision: 2,
});
const lookup = ticketingOpenLookupV3(reservation);
const commandId = ticketingOpenCommandIdV3(lookup);
const committed = { status: 'committed', lookup, transition: {
  version: 3, eventType: 'operations.ledger.ticket.transition.v3', tenantId: lookup.tenantId, siteId: lookup.siteId,
  registryId: lookup.registryId, incidentId: lookup.incidentId, openingAlertId: 'alert', sourceEventId: 'alert',
  eventId: 'generic-alert:' + ruleEpisodeHash([lookup.tenantId, lookup.sourceActionableId]), commandId, cycleId: commandId,
  state: 'unclaimed', action: 'open', eventVersion: 2, actorId: 'response-policy-service', severity: 'high', occurredAt: 5,
  assignedGroupId: 'group', staffGroupRevision: 2, assigneeId: null, policyRevision: 'workflow-2',
} };
const pending = { status: 'pending', reservation } as const;

function fixture() {
  const ledger = jest.fn<Promise<unknown>, [TicketingOpenLookupV3, 'read' | 'open']>();
  const owner = {
    readRetained: jest.fn().mockResolvedValue({ status: 'unavailable' }),
    reserve: jest.fn().mockResolvedValue(pending),
    reserveNative: jest.fn(),
    readCurrent: jest.fn().mockResolvedValue({ status: 'reserved', lookup, reservation }),
    reconcile: jest.fn(async (input: TicketingOpenLookupV3, read: (current: TicketingOpenLookupV3) => Promise<unknown>) => {
      const parsed = parseTicketingLedgerOpenLookupResultV3(reservation, await read(input));
      return parsed?.status === 'committed' ? { status: 'linked' as const, reservation, receipt: parsed } : pending;
    }),
  };
  return { ledger, owner, processor: new TicketingOpeningOutbox(owner, ledger) };
}

it('reconciles a lost opening response on retry without opening twice', async () => {
  const { ledger, owner, processor } = fixture();
  ledger.mockResolvedValueOnce({ status: 'absent', lookup }).mockResolvedValueOnce(null).mockResolvedValueOnce(committed);
  await expect(processor.process(event, true)).resolves.toBe('held');
  owner.readRetained.mockResolvedValue(pending);
  await expect(new TicketingOpeningOutbox(owner, ledger).process(event, false)).resolves.toBe('linked');
  expect(ledger.mock.calls).toEqual([[lookup, 'read'], [lookup, 'open'], [lookup, 'read']]);
  expect(owner.reserve).toHaveBeenCalledWith({
    tenantId: event.tenantId, incidentId: event.incidentId, registryId: event.registryId, sourceActionableId: event.factId,
  }, event);
  expect(owner.reserve).toHaveBeenCalledTimes(1);
  expect(owner.readCurrent).toHaveBeenCalledTimes(1);
});

it('holds invalid owner replies and an unavailable reservation without issuing an opening', async () => {
  const { ledger, owner, processor } = fixture();
  await expect(processor.process(event, false)).resolves.toBe('unselected');
  expect(owner.reserve).not.toHaveBeenCalled();
  ledger.mockResolvedValueOnce({ status: 'absent', lookup: { ...lookup, registryId: 'foreign' } })
    .mockResolvedValueOnce({ status: 'absent', lookup });
  owner.readRetained.mockResolvedValue(pending);
  owner.readCurrent.mockResolvedValue({ status: 'unavailable', lookup });
  await expect(processor.process(event, true)).resolves.toBe('held');
  await expect(processor.process(event, false)).resolves.toBe('held');
  expect(ledger.mock.calls).toEqual([[lookup, 'read'], [lookup, 'read']]);
});


it('uses native provenance to reconcile an unknown outcome and blocks changed work before calling Ledger', async () => {
  const { ledger, owner, processor } = fixture();
  const native = makeTicketingOpenReservationV3({
    ...reservation.witness, opening: { ...reservation.witness.opening, sourceActionableId: event.decisionId },
  });
  const nativeLookup = ticketingOpenLookupV3(native);
  const work = { version: 3, tenantId: event.tenantId, incidentId: event.incidentId, decisionId: event.decisionId,
    originDigest: native.witness.opening.sourceActionableHash };
  owner.reserveNative.mockResolvedValue({ status: 'pending', reservation: native });
  await expect(processor.processNative({ ...work, originDigest: 'f'.repeat(64) })).resolves.toBe('held');
  expect(ledger).not.toHaveBeenCalled();

  owner.readCurrent.mockResolvedValue({ status: 'reserved', lookup: nativeLookup, reservation: native });
  const nativeReceipt = { ...committed, lookup: nativeLookup, transition: { ...committed.transition,
    eventId: 'generic-alert:' + ruleEpisodeHash([nativeLookup.tenantId, nativeLookup.sourceActionableId]) } };
  ledger.mockResolvedValueOnce({ status: 'absent', lookup: nativeLookup }).mockRejectedValueOnce(new Error('lost response'))
    .mockResolvedValueOnce(nativeReceipt);
  owner.reconcile.mockImplementation(async (input, read) => {
    try {
      const result = parseTicketingLedgerOpenLookupResultV3(native, await read(input));
      if (result?.status === 'committed') return { status: 'linked' as const, reservation: native, receipt: result };
    } catch { /* The retained Mongo owner holds the reservation. */ }
    return { status: 'pending' as const, reservation: native };
  });
  await expect(processor.processNative(work)).resolves.toBe('held');
  await expect(processor.processNative(work)).resolves.toBe('linked');
  expect(ledger.mock.calls).toEqual([[nativeLookup, 'read'], [nativeLookup, 'open'], [nativeLookup, 'read']]);
  expect(owner.readCurrent).toHaveBeenCalledTimes(1);
  expect(owner.reserve).not.toHaveBeenCalled();
});
