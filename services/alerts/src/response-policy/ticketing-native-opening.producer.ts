import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { isTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import type { ClientSession, Connection } from 'mongoose';
import { z } from 'zod';
import { AlertEntity } from '../models/alert.model';
import { AlertIncidentEntity } from '../models/alert-incident.model';
import { touchActiveAlertsTenant } from '../notification-decisions/alerts-tenant-fence';
import type { CatalogEventSelection } from '../notification-decisions/source-owner/catalog-event-binding';
import { ALERTS_OUTBOX_MODEL, type AlertsWorkflowOutboxEntity } from '../workflow/alerts-outbox.store';
import { policyHash, ref } from './response-policy.contract';
import { MongoResponsePolicyStore, policyCatalogFenceScope } from './response-policy.store';
import { GenericHttpAdmissionSchema, validateGenericHttpAdmission, type GenericHttpAdmissionInput } from './response-policy-v2-generic-admission';
import { assertTicketingFixtureSource, type TicketingNotificationFixturePermit } from './ticketing-notification-isolation';
import type { TicketingGroupRoutingPublicationOwner } from './ticketing-group-routing-publication.owner';

export const TICKETING_NATIVE_OPENING_KIND = 'ticketing.v3.native-origin';
export const TICKETING_NATIVE_OPENING_EVENT = 'alerts.ticketing.native-opening.pending.v3';

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const originBody = z.object({
  version: z.literal(3), decisionId: ref, decisionRevision: z.number().int().positive().safe(),
  tenantId: ref, siteId: ref, registryId: ref, incidentId: ref, openingEventId: ref,
  incidentJournalRevision: z.number().int().positive().safe(),
  admission: GenericHttpAdmissionSchema,
  catalog: z.object({ id: ref, key: ref, revision: digest }).strict(),
  routing: z.object({
    policyId: ref, digest, bindingDigest: digest, ruleId: ref, areaId: ref, areaRevision: ref,
    workflowId: ref, workflowRevision: ref, groupId: ref, groupRevision: z.number().int().positive().safe(),
  }).strict(),
}).strict();

function decisionIdFor(tenantId: string, incidentId: string, openingEventId: string) {
  return `ticket-native-v3:${policyHash([tenantId, incidentId, openingEventId])}`;
}

export const TicketingNativeOpeningOriginSchema = originBody.extend({ digest }).strict().refine(value => {
  const { digest: retainedDigest, ...body } = value;
  const { admission, tenantId, registryId, incidentId, openingEventId, decisionId } = body;
  return admission.tenantId === tenantId && admission.registryId === registryId && admission.eventId === openingEventId &&
    decisionId === decisionIdFor(tenantId, incidentId, openingEventId) && retainedDigest === policyHash(body);
});

export type TicketingNativeOpeningOrigin = z.infer<typeof TicketingNativeOpeningOriginSchema>;

export const TicketingNativeOpeningWorkSchema = z.object({
  version: z.literal(3), tenantId: ref, incidentId: ref, decisionId: ref, originDigest: digest,
}).strict();

export class TicketingNativeOpeningProducer {
  constructor(
    private readonly connection: Connection,
    private readonly store: MongoResponsePolicyStore,
    private readonly publication: Pick<TicketingGroupRoutingPublicationOwner, 'resolveNativeSourceInSession'>,
    private readonly enabledFor: (tenantId: string) => boolean,
  ) {}

  /** Called only by the ordinary authenticated alert transaction after a new group opens. */
  async capture(session: ClientSession | undefined, source: GenericHttpAdmissionInput, selection: CatalogEventSelection, incidentId: string, fixture?: TicketingNotificationFixturePermit) {
    if (!this.enabledFor(source.tenantId)) return;
    if (!session?.inTransaction() || Reflect.get(session, 'client') !== this.connection.getClient() ||
        !this.store.usesConnection(this.connection)) throw new ServiceUnavailableException('Ticketing opening transaction required');

    const admission = validateGenericHttpAdmission(source, undefined);
    if (!admission) return;
    const { tenantId, registryId, eventId, principalId } = admission;
    const { siteId } = selection.context;
    if (!siteId || selection.context.cameraId !== registryId) return;
    if (fixture) assertTicketingFixtureSource(fixture, source, siteId, selection.revision);

    const alert = await this.connection.model<AlertEntity>(AlertEntity.name)
      .findOne({ tenantId, id: eventId, cameraId: registryId, siteId, incidentId }).session(session).lean().exec();
    if (!alert || alert.ts !== admission.occurredAtMs || alert.type !== selection.definition.key || isTestReplay(alert)) return;
    const incident = await this.connection.model<AlertIncidentEntity>(AlertIncidentEntity.name)
      .findOne({ tenantId, id: incidentId, cameraId: registryId, siteId, status: 'active', detectionCount: 1,
        firstSeenAt: alert.ts, latestEventId: eventId, 'sourceEventIds.0': eventId })
      .session(session).lean().exec();
    if (!incident) return;

    const published = await this.publication.resolveNativeSourceInSession(session, {
      tenantId, registryId, siteId, principalId, alertTypeKey: alert.type, alertTypeRevision: selection.revision,
    });
    if (published.status !== 'resolved') return;

    const { binding, bindingDigest, rule } = published;
    if (fixture && (bindingDigest !== fixture.bindingDigest || Date.now() >= fixture.expiresAtMs)) return;
    const decisionId = decisionIdFor(tenantId, incidentId, eventId);
    const parsed = originBody.safeParse({
      version: 3, decisionId, decisionRevision: binding.published.revision, tenantId, siteId, registryId, incidentId,
      openingEventId: eventId, incidentJournalRevision: alert.incidentJournalRevision, admission,
      catalog: { id: selection.definition.id, key: alert.type, revision: selection.revision },
      routing: { policyId: binding.published.policyId, digest: binding.published.digest, bindingDigest,
        ruleId: rule.ruleId, areaId: rule.areaId, areaRevision: rule.areaRevision, workflowId: rule.workflowId,
        workflowRevision: rule.workflowRevision, groupId: rule.staffGroupId, groupRevision: rule.staffGroupRevision },
    });
    if (!parsed.success) return;
    const body = parsed.data;
    const originDigest = policyHash(body);
    const origin = TicketingNativeOpeningOriginSchema.parse({ ...body, digest: originDigest });
    await this.store.inSession(tenantId, policyCatalogFenceScope(tenantId).policyId, session, async tx => {
      await touchActiveAlertsTenant(this.connection, session, tenantId);
      const existing = await tx.get(TICKETING_NATIVE_OPENING_KIND, incidentId);
      if (existing !== null) {
        const prior = TicketingNativeOpeningOriginSchema.safeParse(existing);
        if (!prior.success || prior.data.digest !== originDigest) throw new ConflictException('Ticketing native opening changed');
      } else {
        await tx.append(TICKETING_NATIVE_OPENING_KIND, incidentId, origin);
        const payload = TicketingNativeOpeningWorkSchema.parse({ version: 3, tenantId, incidentId, decisionId, originDigest });
        await this.connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL).create([{
          tenantId, eventType: TICKETING_NATIVE_OPENING_EVENT, aggregateId: decisionId, idempotencyKey: decisionId,
          payload, status: 'pending', attemptCount: 0, nextAttemptAt: new Date(),
        }], { session });
      }
      if (fixture) {
        if (Date.now() >= fixture.expiresAtMs) throw new ConflictException('ticketing_notification_fixture_expired');
        const isolation = { principalId, inputHash: admission.inputHash, cameraIdentityHash: admission.cameraIdentityHash,
          incidentId, decisionId, originDigest };
        if (existing !== null) {
          if (!alert.ticketingNotificationIsolation || policyHash(alert.ticketingNotificationIsolation) !== policyHash(isolation))
            throw new ConflictException('ticketing_notification_fixture_disposition_conflict');
        } else {
          const result = await this.connection.model<AlertEntity>(AlertEntity.name)
            .updateOne({ tenantId, id: eventId, incidentId, ticketingNotificationIsolation: { $exists: false } },
              { $set: { ticketingNotificationIsolation: isolation } }, { session }).exec();
          if (result.matchedCount !== 1) throw new ConflictException('ticketing_notification_fixture_disposition_conflict');
        }
      }
    });
    return origin;
  }
}
