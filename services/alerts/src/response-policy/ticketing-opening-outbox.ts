import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import {
  signTicketingLedgerAdmissionV3, TICKETING_LEDGER_ADMISSION_V3,
} from '@veyviz/contracts/dist/ticketing-ledger-admission-v3';
import {
  parseTicketingLedgerOpenLookupResultV3, signTicketingOpenReadV3, TICKETING_OPEN_RESERVATION_V3,
  ticketingOpenLookupV3, type TicketingOpenLookupV3,
} from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import { createTicketingLedgerTcpClient } from './ticketing-ledger-transport';
import type { GenericStaffEvent } from './response-policy-generic-staff-dispatch';
import { TicketingNativeOpeningWorkSchema } from './ticketing-native-opening.producer';
import type { TicketingOpeningReservationOwner } from './ticketing-opening-reservation.owner';

async function callLedger(lookup: TicketingOpenLookupV3, purpose: 'read' | 'open') {
  const path = process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim();
  if (process.env.TICKETING_GROUP_ROUTING_ENABLED !== 'true' || !path) return null;
  const key = readFileSync(path, 'utf8').trim();
  if (!key) return null;

  const { tenantId, ...body } = lookup;
  const command = purpose === 'read' ? TICKETING_OPEN_RESERVATION_V3.readOutcome.command : TICKETING_LEDGER_ADMISSION_V3.open;
  const proof = purpose === 'read' ? signTicketingOpenReadV3(TICKETING_OPEN_RESERVATION_V3.readOutcome.command, lookup, key)
    : signTicketingLedgerAdmissionV3({ tenantId, command: TICKETING_LEDGER_ADMISSION_V3.open, body }, key);
  const client = createTicketingLedgerTcpClient();
  if (!client) return null;
  try {
    return await firstValueFrom(client.send<unknown>({ cmd: command }, proof).pipe(timeout(5000)));
  } finally {
    await client.close();
  }
}

export class TicketingOpeningOutbox {
  constructor(
    private readonly owner: Pick<TicketingOpeningReservationOwner, 'readRetained' | 'reserve' | 'readCurrent' | 'reconcile'> & Partial<Pick<TicketingOpeningReservationOwner, 'reserveNative'>>,
    private readonly ledger = callLedger,
  ) {}

  async process(event: GenericStaffEvent, bindingSelected: boolean): Promise<'unselected' | 'held' | 'linked'> {
    const { tenantId, incidentId, registryId, factId: sourceActionableId } = event;
    const scope = { tenantId, incidentId, registryId, sourceActionableId };
    let saved = await this.owner.readRetained(scope);
    if (saved.status === 'unavailable') {
      if (!bindingSelected) return 'unselected';
      saved = await this.owner.reserve(scope, event);
    }
    if (saved.status === 'unavailable' || saved.status === 'conflict') return 'held';

    const { reservation } = saved;
    const lookup = ticketingOpenLookupV3(reservation);
    if (lookup.decisionId !== event.decisionId || lookup.decisionRevision !== event.policyRevision ||
        reservation.witness.opening.sourceActionableHash !== event.sourceFactHash) return 'held';
    if (saved.status === 'linked') return 'linked';
    return this.reconcile(lookup, reservation);
  }

  async processNative(raw: unknown): Promise<'held' | 'linked'> {
    const parsed = TicketingNativeOpeningWorkSchema.safeParse(raw);
    if (!parsed.success) return 'held';
    const work = parsed.data;
    const saved = await this.owner.reserveNative?.(work);
    if (!saved || saved.status === 'unavailable' || saved.status === 'conflict') return 'held';
    const { reservation } = saved;
    const lookup = ticketingOpenLookupV3(reservation);
    if (lookup.tenantId !== work.tenantId || lookup.incidentId !== work.incidentId ||
        lookup.decisionId !== work.decisionId || lookup.sourceActionableId !== work.decisionId ||
        reservation.witness.opening.sourceActionableHash !== work.originDigest) return 'held';
    if (saved.status === 'linked') return 'linked';
    return this.reconcile(lookup, reservation);
  }

  private async reconcile(lookup: TicketingOpenLookupV3, reservation: Parameters<typeof ticketingOpenLookupV3>[0]) {
    const result = await this.owner.reconcile(lookup, async currentLookup => {
      const observed = parseTicketingLedgerOpenLookupResultV3(reservation, await this.ledger(currentLookup, 'read'));
      if (observed?.status !== 'absent') return observed;
      const current = await this.owner.readCurrent(currentLookup);
      if (current.status !== 'reserved') return null;
      return this.ledger(currentLookup, 'open');
    });
    return result.status === 'linked' ? 'linked' : 'held';
  }
}
