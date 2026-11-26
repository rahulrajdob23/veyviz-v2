import type { Connection } from 'mongoose';
import type { ResponsePolicyV2GenericLedgerOpening } from './response-policy-v2-generic-ledger-opening';
import type { MongoResponsePolicyStore } from './response-policy.store';
import type { TicketingGroupRoutingPublicationOwner } from './ticketing-group-routing-publication.owner';
import { TicketingOpeningReservationOwner } from './ticketing-opening-reservation.owner';

export function createTicketingOpeningReservationOwner(
  connection: Connection,
  store: MongoResponsePolicyStore,
  opening: Pick<ResponsePolicyV2GenericLedgerOpening, 'resolveRoutingSourceInSession' | 'usesConnection'> & Partial<Pick<ResponsePolicyV2GenericLedgerOpening, 'projectNativeOpeningInSession'>>,
  publication: Pick<TicketingGroupRoutingPublicationOwner, 'resolvePublishedSourceInSession'>,
): TicketingOpeningReservationOwner {
  return new TicketingOpeningReservationOwner(connection, store, opening, async (session, current, source) => {
    const { tenantId, siteId, registryId, alertTypeKey, alertTypeRevision, principalId } = source;
    if (tenantId !== current.tenantId || siteId !== current.opening.siteId || registryId !== current.opening.registryId ||
        alertTypeKey !== current.display.typeKey) return null;

    const publishedSource = await publication.resolvePublishedSourceInSession(session, {
      tenantId, siteId, registryId, alertTypeKey, alertTypeRevision, principalId,
    });
    return publishedSource.status === 'resolved' ? { publishedSource } : null;
  });
}
