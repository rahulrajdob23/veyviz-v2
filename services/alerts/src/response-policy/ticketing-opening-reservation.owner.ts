import { ServiceUnavailableException } from '@nestjs/common';
import type { ClientSession, Connection } from 'mongoose';
import { z } from 'zod';
import type { ResolveGenericLedgerOpeningResultSchema } from '@veyviz/contracts/dist/generic-staff-opening-v1';
import {
  makeTicketingOpenReservationV3, parseTicketingLedgerOpenLookupResultV3, TicketingOpenLookupV3Schema,
  TicketingOpenReservationV3Schema, ticketingOpenLookupV3, type TicketingOpenLookupV3,
  type TicketingOpenReservationV3,
} from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import { sourceCausalActionId } from '../notification-decisions/source-owner/notification-source-owner.contract';
import { touchActiveAlertsTenant } from '../notification-decisions/alerts-tenant-fence';
import { policyHash, type PolicyTransaction } from './response-policy.contract';
import { MongoResponsePolicyStore, policyCatalogFenceScope } from './response-policy.store';
import type { ResponsePolicyV2GenericLedgerOpening } from './response-policy-v2-generic-ledger-opening';
import { GenericStaffEventSchema, readCommittedGenericStaffStage, type GenericStaffEvent } from './response-policy-generic-staff-dispatch';
import { readGenericStaffAnchor } from './response-policy-generic-staff-anchor';
import {
  TICKETING_NATIVE_OPENING_KIND, TicketingNativeOpeningOriginSchema, TicketingNativeOpeningWorkSchema,
  type TicketingNativeOpeningOrigin,
} from './ticketing-native-opening.producer';
import type { TicketingGroupRoutingPublicationOwner } from './ticketing-group-routing-publication.owner';

const sourceKey = TicketingOpenLookupV3Schema.pick({
  tenantId: true, incidentId: true, sourceActionableId: true, registryId: true,
});
type SourceKey = z.infer<typeof sourceKey>;
type Opening = z.infer<typeof ResolveGenericLedgerOpeningResultSchema>;
type PublishedSource = Extract<Awaited<ReturnType<TicketingGroupRoutingPublicationOwner['resolvePublishedSourceInSession']>>,
  { status: 'resolved' }>;
type Committed = Extract<NonNullable<ReturnType<typeof parseTicketingLedgerOpenLookupResultV3>>, { status: 'committed' }>;

export type ResolveTicketingOpeningFacts = (session: ClientSession, opening: Opening,
  source: Awaited<ReturnType<ResponsePolicyV2GenericLedgerOpening['resolveRoutingSourceInSession']>>['source'],
) => Promise<{
  publishedSource: PublishedSource;
} | null>;

const kind = 'ticketing.v3-opening-reservation';
const decisionSchema = z.union([GenericStaffEventSchema, TicketingNativeOpeningWorkSchema]);
type NativeWork = z.infer<typeof TicketingNativeOpeningWorkSchema>;
type Decision = z.infer<typeof decisionSchema>;
const record = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending'), decision: decisionSchema, reservation: TicketingOpenReservationV3Schema }).strict(),
  z.object({ status: z.literal('linked'), decision: decisionSchema, reservation: TicketingOpenReservationV3Schema, receipt: z.unknown() }).strict(),
]);
type Retained = { status: 'pending'; reservation: TicketingOpenReservationV3 } |
  { status: 'linked'; reservation: TicketingOpenReservationV3; receipt: Committed };
type Saved = Retained & { decision: Decision };
const retained = ({ decision: _decision, ...value }: Saved): Retained => value;
const unavailable = { status: 'unavailable' } as const;
const conflict = { status: 'conflict' } as const;
const equalLookup = (reservation: TicketingOpenReservationV3, lookup: TicketingOpenLookupV3) =>
  policyHash(ticketingOpenLookupV3(reservation)) === policyHash(lookup);

/** Unmounted owner. Composition supplies verified current Alerts facts and an authenticated Ledger outcome reader. */
export class TicketingOpeningReservationOwner {
  constructor(
    private readonly connection: Connection,
    private readonly store: MongoResponsePolicyStore,
    private readonly opening: Pick<ResponsePolicyV2GenericLedgerOpening, 'resolveRoutingSourceInSession' | 'usesConnection'> & Partial<Pick<ResponsePolicyV2GenericLedgerOpening, 'projectNativeOpeningInSession'>>,
    private readonly resolveFacts: ResolveTicketingOpeningFacts,
    private readonly enabled = process.env.TICKETING_GROUP_ROUTING_ENABLED === 'true',
  ) {
    if (!store.usesConnection(connection) || !opening.usesConnection(connection))
      throw new ServiceUnavailableException('ticketing_opening_owner_connection_unavailable');
  }

  async reserve(raw: unknown, committedDecision: GenericStaffEvent) {
    const parsed = sourceKey.safeParse(raw);
    const witness = GenericStaffEventSchema.safeParse(committedDecision);
    if (!this.enabled || !parsed.success || !witness.success) return unavailable;
    const scope = parsed.data;
    const decision = witness.data;
    return this.withOwner(scope.tenantId, async (tx, session) => {
      const prior = await this.read(tx, scope);
      if (prior && prior.reservation.witness.opening.sourceActionableId !== scope.sourceActionableId) return conflict;
      if (prior && policyHash(prior.decision) !== policyHash(decision)) return conflict;
      const reservation = await this.current(session, scope, decision);
      if (!reservation) return unavailable;
      if (prior) return prior.reservation.reservationDigest === reservation.reservationDigest ? retained(prior) : conflict;
      const pending = { status: 'pending', reservation } as const;
      await tx.append(kind, scope.incidentId, { ...pending, decision });
      return pending;
    });
  }

  async reserveNative(raw: unknown) {
    const parsed = TicketingNativeOpeningWorkSchema.safeParse(raw);
    if (!this.enabled || !parsed.success) return unavailable;
    const decision = parsed.data;
    return this.withOwner(decision.tenantId, async (tx, session) => {
      const prior = await this.read(tx, decision);
      if (prior) return policyHash(prior.decision) === policyHash(decision) ? retained(prior) : conflict;
      const current = await this.currentNative(tx, session, decision);
      if (!current) return unavailable;
      const pending = { status: 'pending', reservation: current.reservation } as const;
      await tx.append(kind, decision.incidentId, { ...pending, decision });
      return pending;
    });
  }

  /** The authenticated peer adapter must supply the complete, purpose-bound lookup. */
  async readNativeSource(raw: unknown) {
    const parsed = TicketingOpenLookupV3Schema.safeParse(raw);
    if (!this.enabled || !parsed.success) return null;
    const lookup = parsed.data;
    return this.withOwner(lookup.tenantId, async (tx, session) => {
      const saved = await this.read(tx, lookup);
      if (saved?.decision.version !== 3 || !equalLookup(saved.reservation, lookup)) return null;
      const current = await this.currentNative(tx, session, saved.decision, lookup.workspaceGeneration);
      return current && equalLookup(current.reservation, lookup) ? current.source : null;
    });
  }

  /** Recovers the stored lookup after a restart. A new write still requires readCurrent. */
  async readRetained(raw: unknown) {
    const parsed = sourceKey.safeParse(raw);
    if (!this.enabled || !parsed.success) return unavailable;
    const scope = parsed.data;
    return this.withOwner(scope.tenantId, async tx => {
      const saved = await this.read(tx, scope);
      if (!saved) return unavailable;
      const opening = saved.reservation.witness.opening;
      if (opening.sourceActionableId !== scope.sourceActionableId || opening.registryId !== scope.registryId)
        return conflict;
      return retained(saved);
    });
  }

  async readCurrent(raw: unknown) {
    const parsed = TicketingOpenLookupV3Schema.safeParse(raw);
    if (!parsed.success) return unavailable;
    const lookup = parsed.data;
    if (!this.enabled) return { ...unavailable, lookup };
    return this.withOwner(lookup.tenantId, async (tx, session) => {
      const saved = await this.read(tx, lookup);
      if (!saved) return { ...unavailable, lookup };
      if (!equalLookup(saved.reservation, lookup)) return { ...conflict, lookup };
      const current = saved.decision.version === 3
        ? (await this.currentNative(tx, session, saved.decision, lookup.workspaceGeneration))?.reservation
        : await this.current(session, lookup, saved.decision);
      if (!current || !equalLookup(current, lookup)) return { ...unavailable, lookup };
      return { status: 'reserved' as const, lookup, reservation: saved.reservation };
    });
  }

  async reconcile(raw: unknown, readLedgerOutcome: (lookup: TicketingOpenLookupV3) => Promise<unknown>) {
    const parsed = TicketingOpenLookupV3Schema.safeParse(raw);
    if (!this.enabled || !parsed.success) return unavailable;
    const lookup = parsed.data;
    const prior = await this.withOwner(lookup.tenantId, tx => this.read(tx, lookup));
    if (!prior) return unavailable;
    if (!equalLookup(prior.reservation, lookup)) return conflict;
    if (prior.status === 'linked') return retained(prior);
    let rawOutcome: unknown = null;
    try { rawOutcome = await readLedgerOutcome(lookup); } catch { /* The durable reservation remains pending. */ }
    const outcome = parseTicketingLedgerOpenLookupResultV3(prior.reservation, rawOutcome);
    return this.withOwner(lookup.tenantId, async tx => {
      const saved = await this.read(tx, lookup);
      if (!saved) return unavailable;
      if (!equalLookup(saved.reservation, lookup)) return conflict;
      if (saved.status === 'linked') {
        return outcome?.status === 'committed' && policyHash(outcome) !== policyHash(saved.receipt) ? conflict : retained(saved);
      }
      if (outcome?.status !== 'committed') {
        return { ...retained(saved), ledgerStatus: outcome?.status ?? 'unavailable' };
      }
      const linked = { status: 'linked' as const, reservation: saved.reservation, receipt: outcome };
      await tx.put(kind, lookup.incidentId, { ...linked, decision: saved.decision });
      return linked;
    });
  }

  private async withOwner<T>(tenantId: string, work: (tx: PolicyTransaction, session: ClientSession) => Promise<T>) {
    return this.store.transaction(tenantId, policyCatalogFenceScope(tenantId).policyId, async tx => {
      if (!tx.session) throw new ServiceUnavailableException('ticketing_opening_owner_fence_unavailable');
      await touchActiveAlertsTenant(this.connection, tx.session, tenantId);
      return work(tx, tx.session);
    });
  }

  private async read(tx: PolicyTransaction, scope: Pick<SourceKey, 'tenantId' | 'incidentId'>): Promise<Saved | null> {
    const raw = await tx.get<unknown>(kind, scope.incidentId);
    if (raw === null) return null;
    const parsed = record.safeParse(raw);
    if (parsed.success) {
      const row = parsed.data;
      const { tenantId, opening } = row.reservation.witness;
      if (tenantId === scope.tenantId && opening.incidentId === scope.incidentId &&
          row.decision.tenantId === tenantId && row.decision.incidentId === opening.incidentId &&
          row.decision.decisionId === row.reservation.witness.decisionId &&
          (row.decision.version === 3
            ? row.decision.decisionId === opening.sourceActionableId && row.decision.originDigest === opening.sourceActionableHash
            : row.decision.registryId === opening.registryId && row.decision.factId === opening.sourceActionableId &&
              row.decision.sourceFactHash === opening.sourceActionableHash &&
              row.decision.policyRevision === row.reservation.witness.decisionRevision)) {
        if (row.status === 'pending') return row;
        const receipt = parseTicketingLedgerOpenLookupResultV3(row.reservation, row.receipt);
        if (receipt?.status === 'committed') return { ...row, receipt };
      }
    }
    throw new ServiceUnavailableException('ticketing_opening_reservation_unavailable');
  }

  private async currentNative(tx: PolicyTransaction, session: ClientSession, work: NativeWork, workspaceGeneration?: number) {
    const parsed = TicketingNativeOpeningOriginSchema.safeParse(await tx.get(TICKETING_NATIVE_OPENING_KIND, work.incidentId));
    if (!parsed.success) return null;
    const origin = parsed.data;
    if (origin.tenantId !== work.tenantId || origin.incidentId !== work.incidentId ||
        origin.decisionId !== work.decisionId || origin.digest !== work.originDigest) return null;
    const source = await this.opening.projectNativeOpeningInSession?.(session, origin, workspaceGeneration);
    if (!source) return null;
    const { tenantId, siteId, registryId } = origin;
    const facts = await this.resolveFacts(session, source, {
      tenantId, siteId, registryId, principalId: origin.admission.principalId,
      alertTypeKey: origin.catalog.key, alertTypeRevision: origin.catalog.revision,
    });
    if (!facts || !this.matchesNativeRoute(origin, facts.publishedSource)) return null;
    const { binding, rule } = facts.publishedSource;
    const reservation = makeTicketingOpenReservationV3({
      version: 3, tenantId, opening: source.opening, workspaceGeneration: source.workspaceGeneration,
      decisionId: origin.decisionId, decisionRevision: origin.decisionRevision,
      routing: { policyId: binding.published.policyId, revision: binding.published.revision, digest: binding.published.digest,
        ruleId: rule.ruleId, areaId: rule.areaId, areaRevision: rule.areaRevision },
      workflowId: rule.workflowId, policyRevision: rule.workflowRevision,
      groupId: rule.staffGroupId, groupRevision: rule.staffGroupRevision,
    });
    return { reservation, source };
  }

  private matchesNativeRoute(origin: TicketingNativeOpeningOrigin, facts: PublishedSource) {
    const { binding, bindingDigest, rule } = facts;
    const route = origin.routing;
    return bindingDigest === policyHash(binding) && bindingDigest === route.bindingDigest &&
      binding.tenantId === origin.tenantId && binding.siteId === origin.siteId && binding.registryId === origin.registryId &&
      binding.alertTypeKey === origin.catalog.key && binding.alertTypeRevision === origin.catalog.revision &&
      binding.published.policyId === route.policyId && binding.published.digest === route.digest &&
      binding.published.revision === origin.decisionRevision && rule.ruleId === route.ruleId &&
      rule.areaId === route.areaId && rule.areaRevision === route.areaRevision && rule.workflowId === route.workflowId &&
      rule.workflowRevision === route.workflowRevision && rule.staffGroupId === route.groupId && rule.staffGroupRevision === route.groupRevision;
  }

  private async current(session: ClientSession, scope: SourceKey, decision: GenericStaffEvent) {
    const { tenantId, incidentId, registryId, sourceActionableId } = scope;
    if (decision.tenantId !== tenantId || decision.incidentId !== incidentId ||
        decision.factId !== sourceActionableId || decision.registryId !== registryId) return null;
    const committed = await this.store.inSession(tenantId, decision.policyId, session, async tx => {
      const stage = await readCommittedGenericStaffStage(tx, decision);
      if (!stage || await readGenericStaffAnchor(tx, stage.state)) return null;
      return stage;
    });
    if (!committed) return null;
    const { result: current, source } = await this.opening.resolveRoutingSourceInSession(session, {
      tenantId, incidentId, sourceActionableId, allowedCameraIds: [registryId],
    });
    const { opening, workspaceGeneration } = current;
    if (current.tenantId !== tenantId || opening.incidentId !== incidentId || opening.registryId !== registryId ||
        opening.sourceActionableId !== sourceActionableId || opening.sourceActionableHash !== decision.sourceFactHash ||
        committed.origin.causalActionId !== sourceCausalActionId(tenantId, registryId, opening.openingAlertId) ||
        !committed.decision.facts.some(fact => fact.id === sourceActionableId && fact.registryId === registryId &&
          fact.incidentId === incidentId && fact.eventId === opening.sourceEventId)) return null;
    if (!committed.policy.selectors.some(selector => selector.kind === 'alert_type' && selector.sourceId === source.alertTypeKey &&
        selector.sourceRevision === source.alertTypeRevision && selector.registryIds.includes(registryId))) return null;
    const facts = await this.resolveFacts(session, current, source);
    if (!facts) return null;
    const { binding, bindingDigest, rule } = facts.publishedSource;
    const published = binding.published;
    if (bindingDigest !== policyHash(binding) || binding.tenantId !== tenantId || binding.siteId !== opening.siteId ||
        binding.registryId !== registryId || source.alertTypeRevision !== binding.alertTypeRevision ||
        published.tenantId !== tenantId || published.siteId !== opening.siteId ||
        binding.alertTypeKey !== current.display.typeKey || binding.alertTypeKey !== rule.alertTypeKey ||
        binding.alertTypeRevision !== rule.alertTypeRevision || binding.ruleId !== rule.ruleId ||
        binding.areaId !== rule.areaId || binding.areaRevision !== rule.areaRevision) return null;
    return makeTicketingOpenReservationV3({
      version: 3, tenantId, opening, workspaceGeneration,
      decisionId: decision.decisionId, decisionRevision: decision.policyRevision,
      routing: { policyId: published.policyId, revision: published.revision, digest: published.digest,
        ruleId: rule.ruleId, areaId: rule.areaId, areaRevision: rule.areaRevision },
      workflowId: rule.workflowId, policyRevision: rule.workflowRevision,
      groupId: rule.staffGroupId, groupRevision: rule.staffGroupRevision,
    });
  }
}
