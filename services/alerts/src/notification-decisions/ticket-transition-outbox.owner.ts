import {
  TICKET_TRANSITION_EVENT_V3,
  TicketTransitionV3Schema,
} from '@veyviz/contracts/dist/incident-task-context-v3';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import type { ClientSession, Connection } from 'mongoose';
import { z } from 'zod';
import { ruleEpisodeHash } from '../dto/rule-episode.dto';
import type { PolicyTransaction } from '../response-policy/response-policy.contract';
import type { MongoResponsePolicyStore } from '../response-policy/response-policy.store';
import type {
  DeliveryOutboxService, PreparedTicketTransitionDelivery, TicketTransitionOutboxIntentV3,
} from '../services/delivery-outbox.service';
import type { NotificationRoutingService } from '../services/notification-routing.service';
import type { TicketEscalationNativeAttempt } from '../services/ticket-escalation-native';
import { isValidRecipientContact } from '@veyviz/shared/dist/domain/notification-recipient';
import { sourceControlPolicyId } from './source-owner/notification-source-owner.contract';
import { AlertEntity } from '../models/alert.model';
import { ticketingNotificationHeld } from '../response-policy/ticketing-notification-isolation';
import { SourceLegacyGate } from './source-owner/source-legacy-gate';
import { buildTicketTransitionDelivery, type TicketTransitionDeliveryAuthority } from './ticket-transition-delivery';

const TicketTransitionOutboxV3RequestSchema = z.object({
  version: z.literal(3),
  eventType: z.literal(TICKET_TRANSITION_EVENT_V3),
  tenantId: ref,
  siteId: ref,
  registryId: ref,
  eventId: ref,
  cycleId: ref,
  commandId: ref,
  eventVersion: z.number().int().positive().safe(),
}).strict();

export type TicketTransitionOutboxV3Request = z.infer<typeof TicketTransitionOutboxV3RequestSchema>;

const PENDING = 'ticketing.v3.delivery-pending';
const ADOPTION = 'ticketing.v3.delivery-adoption';
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const attemptTarget = z.object({
  batchHash: digest, adoptionHash: digest, intentKey: digest, recipientRef: digest,
  channel: z.enum(['email', 'whatsapp']),
}).strict();
const approvedSmtpTemplate = z.object({
  templateId: ref, templateRevision: ref, providerConfigRevision: ref,
  from: z.string().email().max(320),
  subject: z.string().min(1).max(240).refine(value => !/[\r\n]/.test(value)),
  text: z.string().min(1).max(8_192),
}).strict();
type EscalationRouting = Pick<NotificationRoutingService, 'readVersioned' | 'assertVersionInSession'>;
type Route = NonNullable<Awaited<ReturnType<EscalationRouting['readVersioned']>>>['recipients'][number];
type Prepared = {
  input: PreparedTicketTransitionDelivery;
  intents?: readonly TicketTransitionOutboxIntentV3[];
  tx: PolicyTransaction;
  session: ClientSession;
};

function pendingEscalation(input: PreparedTicketTransitionDelivery, intents: readonly TicketTransitionOutboxIntentV3[]) {
  const bindings = intents.map(({ intentKey, bindingHash }) => ({ intentKey, bindingHash }));
  const receipt = {
    version: 3, kind: 'alerts.ticket-escalation.pending.v3', tenantId: input.tenantId, siteId: input.siteId,
    registryId: input.registryId, incidentId: input.incidentId, parentAlertId: input.parentAlertId,
    sourceId: input.sourceId, commandId: input.commandId, batchHash: ruleEpisodeHash([input, bindings]),
    intentCount: bindings.length,
  } as const;
  return { receipt, input, bindings };
}

type Destination = { intentKey: string; recipientRef: string; channel: Route['channel'] };
type Adoption = {
  readonly version: 3;
  readonly kind: 'alerts.ticket-escalation.destinations.v3';
  readonly source: ReturnType<typeof pendingEscalation>['receipt'];
  readonly routingRevision: number;
  readonly routingAuthorityRef: string;
  readonly destinations: readonly Destination[];
};
type Routed = {
  tx: PolicyTransaction; session: ClientSession; key: string; receipt: Adoption;
  input: PreparedTicketTransitionDelivery; routes: readonly { destination: Destination; row: Route }[];
};

/** Native sender owner must supply the approved V3 template and current SMTP configuration. No send API. */
export interface TicketEscalationAttemptTemplate {
  readApprovedSmtp(session: ClientSession, input: {
    tenantId: string; siteId: string; registryId: string; incidentId: string;
    sourceId: string; parentAlertId: string; severity: PreparedTicketTransitionDelivery['severity'];
    locale?: Route['locale'];
  }): Promise<unknown>;
}

export interface TicketTransitionOutboxV3Authority {
  /** Obtain the committed Ledger receipt and current opening-alert and recipient proofs from authenticated owners. */
  readVerified(session: ClientSession, request: TicketTransitionOutboxV3Request):
    Promise<(Omit<TicketTransitionDeliveryAuthority, 'enabled'> & { transition: unknown }) | null>;
}

/** Dormant preflight for the outbox's existing tenant and source-admission boundary. */
export class TicketTransitionOutboxOwner {
  private readonly gate: SourceLegacyGate;

  constructor(
    private readonly connection: Connection,
    private readonly store: MongoResponsePolicyStore,
    private readonly authority?: TicketTransitionOutboxV3Authority,
    private readonly enabled = false,
    private readonly outbox?: Pick<DeliveryOutboxService, 'prepareTicketTransitionIntentsInSession'>,
  ) {
    this.gate = new SourceLegacyGate(connection);
  }

  async prepare(raw: unknown) {
    return this.withPrepared(raw, async ({ input, intents }) =>
      ({ status: 'prepared', input, ...(intents && { intents }) } as const));
  }

  async stageEscalation(raw: unknown) {
    return this.withPrepared(raw, async ({ input, intents, tx }) => {
      // An opening shares its original alert's legacy identity and needs an explicit suppression receipt.
      if (input.action !== 'escalate') return { status: 'held', reason: 'escalation_required' } as const;
      if (!intents?.length) return { status: 'held', reason: 'outbox_unavailable' } as const;
      const pending = pendingEscalation(input, intents);
      const key = ruleEpisodeHash(input.sourceId);
      const previous = await tx.get<typeof pending>(PENDING, key);
      if (previous !== null && ruleEpisodeHash(previous) !== ruleEpisodeHash(pending)) {
        return { status: 'held', reason: 'pending_conflict' } as const;
      }
      if (previous === null) await tx.append(PENDING, key, pending);
      return { status: 'staged', receipt: pending.receipt } as const;
    });
  }

  async adoptEscalation(raw: unknown, rawBatchHash: unknown, routing: EscalationRouting) {
    return this.withRoutedEscalation(raw, rawBatchHash, routing, async ({ tx, key, receipt }) => {
      const adopted = await tx.get<Adoption>(ADOPTION, key);
      const adoptionHash = ruleEpisodeHash(receipt);
      if (adopted !== null && ruleEpisodeHash(adopted) !== adoptionHash) {
        return { status: 'held', reason: 'adoption_conflict' } as const;
      }
      if (adopted === null) await tx.append(ADOPTION, key, receipt);
      return { status: 'destinations_bound', receipt, adoptionHash } as const;
    });
  }

  async prepareEscalationAttempt(
    raw: unknown, rawTarget: unknown, routing: EscalationRouting, templates?: TicketEscalationAttemptTemplate,
  ) {
    return this.withEscalationAttempt(raw, rawTarget, routing, templates,
      async attempt => ({ status: 'attempt_prepared', attempt } as const));
  }

  async claimEscalationAttempt(
    raw: unknown, rawTarget: unknown, routing: EscalationRouting, templates: TicketEscalationAttemptTemplate | undefined,
    outbox: Pick<DeliveryOutboxService, 'claimTicketEscalationInSession'>,
  ) {
    return this.withEscalationAttempt(raw, rawTarget, routing, templates,
      (attempt, tx) => outbox.claimTicketEscalationInSession(attempt, tx));
  }

  private async withEscalationAttempt<T>(
    raw: unknown, rawTarget: unknown, routing: EscalationRouting, templates: TicketEscalationAttemptTemplate | undefined,
    work: (attempt: TicketEscalationNativeAttempt, tx: PolicyTransaction) => Promise<T>,
  ) {
    if (this.enabled !== true) return { status: 'held', reason: 'feature_disabled' } as const;
    const selected = attemptTarget.safeParse(rawTarget);
    if (!selected.success) return { status: 'held', reason: 'invalid_attempt_target' } as const;
    const target = selected.data;
    if (!templates || target.channel !== 'email') return { status: 'held', reason: 'provider_template_unavailable' } as const;
    return this.withRoutedEscalation(raw, target.batchHash, routing, async ({ tx, session, key, receipt, input, routes }) => {
      const stored = await tx.get<Adoption>(ADOPTION, key);
      if (!stored || ruleEpisodeHash(stored) !== target.adoptionHash || ruleEpisodeHash(receipt) !== target.adoptionHash) {
        return { status: 'held', reason: 'adoption_conflict' } as const;
      }
      const selectedRoute = routes.filter(({ destination }) => destination.intentKey === target.intentKey &&
        destination.recipientRef === target.recipientRef && destination.channel === target.channel);
      if (selectedRoute.length !== 1 || !isValidRecipientContact('email', selectedRoute[0].row.contact)) {
        return { status: 'held', reason: 'routing_unavailable' } as const;
      }
      const { tenantId, siteId, registryId, incidentId, sourceId, parentAlertId, severity, ownerMedia } = input;
      const { contact, locale } = selectedRoute[0].row;
      let rendered: unknown;
      try {
        rendered = await templates.readApprovedSmtp(session, {
          tenantId, siteId, registryId, incidentId, sourceId, parentAlertId, severity, locale,
        });
      } catch {
        return { status: 'held', reason: 'provider_template_unavailable' } as const;
      }
      const template = approvedSmtpTemplate.safeParse(rendered);
      if (!template.success) return { status: 'held', reason: 'provider_template_unavailable' } as const;
      const { from, subject, text, templateId, templateRevision, providerConfigRevision } = template.data;
      const kind = 'alerts.ticket-escalation.attempt.v3';
      const keyParts = [kind, tenantId, target.intentKey, target.recipientRef, 'email'];
      const payload = { from, to: contact, subject, text };
      return work({
        version: 3, kind, attemptKey: ruleEpisodeHash(keyParts), sourceDomain: 'alerts',
        tenantId, siteId, registryId, incidentId, sourceId, parentAlertId, ownerMedia,
        channel: 'email', provider: 'smtp', intentKey: target.intentKey, recipientRef: target.recipientRef,
        batchHash: target.batchHash, adoptionHash: target.adoptionHash, routingRevision: receipt.routingRevision,
        templateId, templateRevision, providerConfigRevision, payload,
        bindingHash: ruleEpisodeHash([target, receipt.routingRevision, templateId, templateRevision, providerConfigRevision, payload]),
      }, tx);
    });
  }

  private async withRoutedEscalation<T>(
    raw: unknown, rawBatchHash: unknown, routing: EscalationRouting, work: (input: Routed) => Promise<T>,
  ) {
    if (this.enabled !== true) return { status: 'held', reason: 'feature_disabled' } as const;
    const batchHash = digest.safeParse(rawBatchHash);
    if (!batchHash.success) return { status: 'held', reason: 'invalid_receipt' } as const;
    return this.withPrepared(raw, async ({ input, intents, tx, session }) => {
      if (input.action !== 'escalate' || !intents?.length) {
        return { status: 'held', reason: 'pending_unavailable' } as const;
      }
      const pending = pendingEscalation(input, intents);
      const key = ruleEpisodeHash(input.sourceId);
      const previous = await tx.get<typeof pending>(PENDING, key);
      if (!previous || pending.receipt.batchHash !== batchHash.data ||
        ruleEpisodeHash(previous) !== ruleEpisodeHash(pending)) {
        return { status: 'held', reason: 'pending_conflict' } as const;
      }

      const book = await routing.readVersioned(input.tenantId);
      if (!book || book.tenantId !== input.tenantId) return { status: 'held', reason: 'routing_unavailable' } as const;
      const { routingRevision, routingAuthorityRef } = book;
      const byPrincipal = new Map(intents.map(intent => [intent.targetPrincipalId, intent.intentKey]));
      const routes = book.recipients.flatMap(row => {
        const binding = row.i4Binding;
        const intentKey = binding?.consent === 'opted_in' ? byPrincipal.get(binding.principalId) : undefined;
        return intentKey ? [{ destination: { intentKey, recipientRef: ruleEpisodeHash([row.channel, row.id]), channel: row.channel }, row }] : [];
      }).sort(({ destination: a }, { destination: b }) =>
        a.intentKey.localeCompare(b.intentKey) || a.channel.localeCompare(b.channel) || a.recipientRef.localeCompare(b.recipientRef));
      const destinations = routes.map(route => route.destination);
      const targetChannels = new Set(destinations.map(row => `${row.intentKey}:${row.channel}`));
      if (!destinations.length || destinations.length > 1_000 || targetChannels.size !== destinations.length ||
        !await routing.assertVersionInSession(session, {
        tenantId: input.tenantId, routingRevision, routingAuthorityRef,
      })) {
        return { status: 'held', reason: 'routing_unavailable' } as const;
      }

      // This receipt records destination binding only; it conveys no provider acceptance or send state.
      const receipt: Adoption = {
        version: 3, kind: 'alerts.ticket-escalation.destinations.v3', source: pending.receipt,
        routingRevision, routingAuthorityRef, destinations,
      };
      return work({ tx, session, key, receipt, routes, input });
    });
  }

  private async withPrepared<T>(raw: unknown, work: (prepared: Prepared) => Promise<T>) {
    if (this.enabled !== true) return { status: 'held', reason: 'feature_disabled' } as const;
    const parsed = TicketTransitionOutboxV3RequestSchema.safeParse(raw);
    if (!parsed.success) return { status: 'held', reason: 'invalid_request' } as const;
    const request = parsed.data;
    const authority = this.authority;
    if (!authority || !this.store.usesConnection(this.connection)) {
      return { status: 'held', reason: 'authority_unavailable' } as const;
    }

    return this.store.transaction(request.tenantId, sourceControlPolicyId(request.tenantId), async tx => {
      const session = tx.session;
      if (!session?.inTransaction()) return { status: 'held', reason: 'authority_unavailable' } as const;
      const verified = await authority.readVerified(session, request);
      if (!verified) return { status: 'held', reason: 'authority_unavailable' } as const;
      const transition = TicketTransitionV3Schema.safeParse(verified.transition);
      const keys = Object.keys(request) as Array<keyof TicketTransitionOutboxV3Request>;
      if (!transition.success || !keys.every(key => request[key] === transition.data[key])) {
        return { status: 'held', reason: 'scope_mismatch' } as const;
      }
      const result = buildTicketTransitionDelivery(transition.data, {
        enabled: true, opening: verified.opening, recipients: verified.recipients,
      });
      if (result.status !== 'ready') return result;
      if (await ticketingNotificationHeld(this.connection.model<AlertEntity>(AlertEntity.name),
        request.tenantId, result.input.parentAlertId, session)) {
        return { status: 'held', reason: 'source_admission_held' } as const;
      }
      // Match the exact identity the existing outbox would use. A permit here is only advisory for a future write.
      if (await this.gate.legacyAdmissionInSession(session, request.tenantId, 'enqueue', result.input.sourceId) !== true) {
        return { status: 'held', reason: 'source_admission_held' } as const;
      }
      const intents = this.outbox?.prepareTicketTransitionIntentsInSession(result.input, session);
      return work({ input: result.input, intents, tx, session });
    });
  }
}
