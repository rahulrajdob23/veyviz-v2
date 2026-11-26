// Disposable Cloud Mongo only. No worker init, registered adapter, or external provider.
import { randomUUID } from 'node:crypto';
import { TICKET_TRANSITION_EVENT_V3, type TicketTransitionV3 } from '@veyviz/contracts/dist/incident-task-context-v3';
import { createConnection, type Connection } from 'mongoose';
import { AlertEntity, AlertSchema } from '../models/alert.model';
import { AlertTriageGenerationEntity, AlertTriageGenerationSchema } from '../models/alert-triage.model';
import { DeliveryAttemptEntity, DeliveryAttemptSchema } from '../models/delivery-attempt.model';
import { DeliveryJobEntity, DeliveryJobSchema } from '../models/delivery-job.model';
import { NotificationRoutingEntity, NotificationRoutingSchema } from '../models/notification-routing.model';
import {
  MongoResponsePolicyStore, RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema,
} from '../response-policy/response-policy.store';
import { DeliveryOutboxService } from '../services/delivery-outbox.service';
import { NotificationRoutingService } from '../services/notification-routing.service';
import { RuntimeSourceOutbox } from './notification-runtime-outbox';
import { TicketTransitionOutboxOwner, type TicketTransitionOutboxV3Request } from './ticket-transition-outbox.owner';
import { TICKET_ESCALATION_JOB_STATUS } from '../services/ticket-escalation-native';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const request: TicketTransitionOutboxV3Request = {
  version: 3, eventType: TICKET_TRANSITION_EVENT_V3, tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a',
  eventId: 'ticket-a', cycleId: 'cycle-a', eventVersion: 3, commandId: 'escalate-a',
};
const transition: TicketTransitionV3 = {
  ...request, openingAlertId: 'opening-a', incidentId: 'incident-a', sourceEventId: 'source-a',
  action: 'escalate', escalationLevel: 1, state: 'unclaimed', assigneeId: null, severity: 'critical',
  actorId: 'worker-a', occurredAt: 1_000, assignedGroupId: 'group-a', staffGroupRevision: 2, policyRevision: 'routing-a',
};

(uri ? describe : describe.skip)('Alerts ticket escalation durable dispatcher adoption', () => {
  const dbName = `ticket_escalation_${randomUUID().replace(/-/g, '')}`;
  let connection: Connection;
  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName }).asPromise();
    const hello = await connection.db!.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('transactional Mongo required');
    await connection.model(RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema).init();
    await connection.model(AlertTriageGenerationEntity.name, AlertTriageGenerationSchema).init();
    await connection.model(AlertEntity.name, AlertSchema).init();
    await connection.model(DeliveryJobEntity.name, DeliveryJobSchema).init();
    await connection.model(DeliveryAttemptEntity.name, DeliveryAttemptSchema).init();
    await connection.model(NotificationRoutingEntity.name, NotificationRoutingSchema).init();
  }, 30_000);

  afterAll(async () => {
    if (!connection) return;
    try {
      if (connection.name !== dbName || !/^ticket_escalation_[a-f0-9]{32}$/.test(dbName)) {
        throw new Error('incorrect isolated fixture database');
      }
      await connection.dropDatabase();
    } finally { await connection.close(); }
  });

  it('persists one pending escalation and one fenced destination receipt across retry without creating a provider job', async () => {
    const store = new MongoResponsePolicyStore(connection);
    const jobModel = connection.model<DeliveryJobEntity>(DeliveryJobEntity.name);
    const outbox = new DeliveryOutboxService(jobModel, connection.model<DeliveryAttemptEntity>(DeliveryAttemptEntity.name));
    const routingRows = connection.model(NotificationRoutingEntity.name);
    await routingRows.create({
      tenantId: request.tenantId, routingRevision: 2,
      recipients: [
        { id: 'route-a', label: 'Fixture', channel: 'email', contact: 'fixture@example.invalid',
          i4Binding: { principalId: 'staff-a', consent: 'opted_in' } },
        { id: 'route-b', label: 'Outsider', channel: 'email', contact: 'outsider@example.invalid',
          i4Binding: { principalId: 'outside', consent: 'opted_in' } },
      ],
    });
    const routing = new NotificationRoutingService(routingRows as never, {} as never);
    const dispatcher = new RuntimeSourceOutbox(jobModel, outbox, routing, {} as never, {} as never);
    const makeOwner = () => new TicketTransitionOutboxOwner(connection, store, {
      readVerified: async () => ({
        transition, opening: { ...transition, firstCycleId: 'cycle-a' },
        recipients: { ...transition, targetPrincipalIds: ['staff-a'] },
      }),
    }, true, outbox);
    const owner = makeOwner();
    const staged = await Promise.all([owner.stageEscalation(request), makeOwner().stageEscalation(request)]);
    expect(staged[1]).toEqual(staged[0]);
    if (staged[0].status !== 'staged') throw new Error('fixture expected escalation receipt');
    const { batchHash } = staged[0].receipt;
    const adopted = await dispatcher.adoptTicketEscalation(makeOwner(), request, batchHash);
    expect(adopted).toMatchObject({
      status: 'destinations_bound', receipt: { routingRevision: 2, destinations: [{ channel: 'email' }] },
    });
    expect(await dispatcher.adoptTicketEscalation(makeOwner(), request, batchHash)).toEqual(adopted);

    await routingRows.updateOne({ tenantId: request.tenantId },
      { $inc: { routingRevision: 1 }, $set: { 'recipients.0.i4Binding.consent': 'opted_out' } }).exec();
    expect(await dispatcher.adoptTicketEscalation(makeOwner(), request, batchHash))
      .toEqual({ status: 'held', reason: 'routing_unavailable' });
    const rows = connection.model(RESPONSE_POLICY_MODEL);
    expect(await rows.countDocuments({ tenantId: request.tenantId, kind: 'ticketing.v3.delivery-pending' }).exec()).toBe(1);
    expect(await rows.countDocuments({ tenantId: request.tenantId, kind: 'ticketing.v3.delivery-adoption' }).exec()).toBe(1);
    expect(await jobModel.countDocuments({ tenantId: request.tenantId }).exec()).toBe(0);
    expect(await connection.model(DeliveryAttemptEntity.name).countDocuments({}).exec()).toBe(0);
  }, 25_000);

  it('claims an SMTP escalation with no stored transport payload and settles only the exact SMTP accepted recipient', async () => {
    const jobModel = connection.model<DeliveryJobEntity>(DeliveryJobEntity.name);
    const attempts = connection.model<DeliveryAttemptEntity>(DeliveryAttemptEntity.name);
    const routingRows = connection.model(NotificationRoutingEntity.name);
    const flags = ['TICKETING_GROUP_ROUTING_ENABLED', 'ALERTS_NOTIFICATION_NO_SEND_ENABLED', 'ALERTS_NOTIFICATION_PROVIDER_MODE'] as const;
    const environment = flags.map(key => [key, process.env[key]] as const);
    const tenantId = 'tenant-native-v3';
    const providerConfigRevision = 'smtp-approved-v3';
    await routingRows.create({
      tenantId, routingRevision: 2,
      recipients: [{ id: 'route-native', label: 'Fixture', channel: 'email', contact: 'fixture@example.invalid',
        i4Binding: { principalId: 'staff-a', consent: 'opted_in' } }],
    });
    const routing = new NotificationRoutingService(routingRows as never, {} as never);
    const templates = {
      readApprovedSmtp: async () => ({
        templateId: 'smtp-approved', templateRevision: 'r1', providerConfigRevision,
        from: 'owner@example.invalid', subject: 'Ticket escalation', text: 'Fixture only.',
      }),
    };
    const send = jest.fn();
    const make = () => {
      const outbox = new DeliveryOutboxService(jobModel, attempts);
      // No drain or transport lifecycle runs in this controlled receipt fixture.
      Reflect.set(outbox, 'requestDrain', () => undefined);
      const adapter = { channel: 'email', provider: 'smtp', send, ticketEscalationSmtpConfigRevision: providerConfigRevision } as const;
      outbox.registerAdapter(adapter);
      const forEvent = (committed: TicketTransitionV3) => new TicketTransitionOutboxOwner(connection,
        new MongoResponsePolicyStore(connection), { readVerified: async () => ({
          transition: committed, opening: { ...committed, firstCycleId: committed.cycleId },
          recipients: { ...committed, targetPrincipalIds: ['staff-a'] },
        }) }, true, outbox);
      return { outbox, forEvent, dispatcher: new RuntimeSourceOutbox(jobModel, outbox, routing, {} as never, {} as never, templates) };
    };
    const issue = async (id: string) => {
      const exact = { ...request, tenantId, eventId: id, commandId: `command-${id}` };
      const committed = { ...transition, ...exact, openingAlertId: `opening-${id}` };
      const service = make(), owner = service.forEvent(committed);
      const stage = await owner.stageEscalation(exact);
      if (stage.status !== 'staged') throw new Error('fixture pending stage expected');
      const { batchHash } = stage.receipt;
      const adoption = await service.dispatcher.adoptTicketEscalation(owner, exact, batchHash);
      if (adoption.status !== 'destinations_bound') throw new Error('fixture adoption expected');
      const target = { ...adoption.receipt.destinations[0], batchHash, adoptionHash: adoption.adoptionHash };
      return { exact, committed, service, owner, target };
    };

    try {
      process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
      process.env.ALERTS_NOTIFICATION_NO_SEND_ENABLED = 'true';
      process.env.ALERTS_NOTIFICATION_PROVIDER_MODE = 'no-send';
      const accepted = await issue('accepted');
      const dispatch = async () => accepted.service.dispatcher.dispatchTicketEscalation(accepted.owner, accepted.exact, accepted.target);
      expect(await dispatch()).toEqual({ status: 'held', reason: 'feature_disabled' });
      expect(send).not.toHaveBeenCalled();
      process.env.ALERTS_NOTIFICATION_NO_SEND_ENABLED = 'false';
      process.env.ALERTS_NOTIFICATION_PROVIDER_MODE = 'live';
      send.mockResolvedValueOnce({ smtpAcceptedRecipient: 'fixture@example.invalid', providerMessageId: 'smtp-fixture' });
      expect(await dispatch()).toEqual({ status: 'accepted' });
      const fresh = make();
      expect(await fresh.dispatcher.dispatchTicketEscalation(fresh.forEvent(accepted.committed), accepted.exact, accepted.target))
        .toEqual({ status: 'accepted' });
      expect(send).toHaveBeenCalledTimes(1);
      expect(await jobModel.findOne({ tenantId }).lean().exec()).toMatchObject({
        status: TICKET_ESCALATION_JOB_STATUS, providerAcceptanceState: 'accepted',
        payload: { kind: 'alerts.ticket-escalation.attempt.v3' }, ticketV3: { state: 'accepted' },
      });
      expect(await fresh.outbox.listForTenant({ tenantId })).toEqual([]);

      const uncertain = await issue('uncertain');
      send.mockResolvedValueOnce({ providerMessageId: 'message-id-is-insufficient' });
      expect(await uncertain.service.dispatcher.dispatchTicketEscalation(uncertain.owner, uncertain.exact, uncertain.target))
        .toEqual({ status: 'unknown' });
      expect(await fresh.dispatcher.dispatchTicketEscalation(fresh.forEvent(uncertain.committed), uncertain.exact, uncertain.target))
        .toEqual({ status: 'unknown' });
      expect(send).toHaveBeenCalledTimes(2);

      const retry = await issue('retry');
      send.mockRejectedValueOnce(Object.assign(new Error('fixture SMTP refusal'), { smtpResponseCode: 450 }));
      expect(await retry.service.dispatcher.dispatchTicketEscalation(retry.owner, retry.exact, retry.target)).toEqual({ status: 'retry' });
      await jobModel.updateOne({ tenantId, sourceId: 'opening-retry:esc:1' }, { $set: { retryAfter: new Date(0) } }).exec();
      send.mockRejectedValueOnce(Object.assign(new Error('fixture permanent SMTP refusal'), { smtpResponseCode: 550 }));
      expect(await fresh.dispatcher.dispatchTicketEscalation(fresh.forEvent(retry.committed), retry.exact, retry.target))
        .toEqual({ status: 'failed' });
      expect(send).toHaveBeenCalledTimes(4);
      expect(await attempts.countDocuments({ tenantId, sourceId: 'opening-retry:esc:1', providerAcceptanceState: 'rejected' }).exec()).toBe(2);

      const abandoned = await issue('abandoned');
      const reserved = await abandoned.owner.claimEscalationAttempt(
        abandoned.exact, abandoned.target, routing, templates, abandoned.service.outbox,
      );
      expect(reserved.status).toBe('ticket_claimed');
      await jobModel.updateOne({ tenantId, sourceId: 'opening-abandoned:esc:1' },
        { $set: { claimExpiresAt: new Date(0) } }).exec();
      expect(await fresh.dispatcher.dispatchTicketEscalation(fresh.forEvent(abandoned.committed), abandoned.exact, abandoned.target))
        .toEqual({ status: 'unknown' });
      expect(send).toHaveBeenCalledTimes(4);

      // Simulate expiry of the execution row; durable owner custody still prevents a fresh write or send.
      await jobModel.deleteOne({ tenantId, sourceId: 'opening-abandoned:esc:1' }).exec();
      expect(await fresh.dispatcher.dispatchTicketEscalation(fresh.forEvent(abandoned.committed), abandoned.exact, abandoned.target))
        .toEqual({ status: 'held', reason: 'attempt_custody_unavailable' });
      expect(send).toHaveBeenCalledTimes(4);
    } finally {
      for (const [key, value] of environment) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  }, 40_000);
});
