import { TICKET_TRANSITION_EVENT_V3, type TicketTransitionV3 } from '@veyviz/contracts/dist/incident-task-context-v3';
import type { ClientSession, Connection } from 'mongoose';
import type { MongoResponsePolicyStore } from '../response-policy/response-policy.store';
import { DeliveryOutboxService } from '../services/delivery-outbox.service';
import type { NotificationRoutingService } from '../services/notification-routing.service';
import { RuntimeSourceOutbox } from './notification-runtime-outbox';
import { buildTicketTransitionDelivery } from './ticket-transition-delivery';
import { sourceControlPolicyId } from './source-owner/notification-source-owner.contract';
import { SourceLegacyGate } from './source-owner/source-legacy-gate';
import {
  TicketTransitionOutboxOwner,
  type TicketTransitionOutboxV3Authority,
  type TicketTransitionOutboxV3Request,
} from './ticket-transition-outbox.owner';

const request: TicketTransitionOutboxV3Request = {
  version: 3, eventType: TICKET_TRANSITION_EVENT_V3, tenantId: 'tenant-a', siteId: 'site-a',
  registryId: 'camera-a', eventId: 'ticket-a', cycleId: 'cycle-a', commandId: 'command-a', eventVersion: 4,
};
const transition: TicketTransitionV3 = {
  ...request, incidentId: 'incident-a', openingAlertId: 'opening-a', sourceEventId: 'source-a',
  actorId: 'operator-a', occurredAt: 1_000, action: 'force_assign', state: 'assigned', severity: 'critical',
  assignedGroupId: 'group-a', staffGroupRevision: 3, assigneeId: 'staff-a', policyRevision: 'policy-2',
};
const verified = {
  transition,
  opening: { ...transition, firstCycleId: 'cycle-a' },
  recipients: { ...transition, targetPrincipalIds: ['staff-a'] },
};

function fixture(activeSession = true) {
  const isolation = jest.fn().mockResolvedValue(null);
  const connection = { model: () => ({ exists: () => ({ session: jest.fn(), exec: isolation }) }) } as unknown as Connection;
  const client = {};
  const session = { client, inTransaction: () => activeSession } as unknown as ClientSession;
  const stored = new Map<string, unknown>();
  const append = jest.fn(async (kind: string, key: string, value: unknown) => {
    stored.set(`${kind}:${key}`, structuredClone(value));
  });
  const store = {
    usesConnection: jest.fn().mockReturnValue(true),
    transaction: jest.fn((_tenantId, _policyId, work) => work({
      session, append, get: async (kind: string, key: string) => stored.get(`${kind}:${key}`) ?? null,
    })),
  };
  const concrete = store as unknown as MongoResponsePolicyStore;
  const readVerified = jest.fn().mockResolvedValue(verified);
  const authority: TicketTransitionOutboxV3Authority = { readVerified };
  const owner = new TicketTransitionOutboxOwner(connection, concrete, authority, true);
  const jobs = { db: { getClient: () => client }, create: jest.fn(), updateOne: jest.fn(), findOne: jest.fn() };
  const outbox = new DeliveryOutboxService(jobs as never, {} as never);
  const admission = jest.spyOn(SourceLegacyGate.prototype, 'legacyAdmissionInSession').mockResolvedValue(true);
  return { connection, session, store, concrete, readVerified, owner, authority, admission, isolation, outbox, jobs, append };
}

async function attemptFixture() {
  const f = fixture();
  const escalated: TicketTransitionV3 = { ...transition, action: 'escalate', escalationLevel: 1 };
  f.readVerified.mockResolvedValue({
    ...verified, transition: escalated, recipients: { ...escalated, targetPrincipalIds: ['staff-a'] },
  });
  const owner = new TicketTransitionOutboxOwner(f.connection, f.concrete, f.authority, true, f.outbox);
  const book = {
    tenantId: 'tenant-a', routingRevision: 5, routingAuthorityRef: 'routing-owner',
    recipients: [
      { id: 'staff-a-email', channel: 'email', locale: 'ar', contact: 'recipient@fixture.invalid',
        i4Binding: { principalId: 'staff-a', consent: 'opted_in' } },
      { id: 'staff-a-wa', channel: 'whatsapp', contact: '+15550000001',
        i4Binding: { principalId: 'staff-a', consent: 'opted_in' } },
    ],
  };
  const routing = { readVersioned: jest.fn().mockResolvedValue(book), assertVersionInSession: jest.fn().mockResolvedValue(true) };
  const config = {
    templateId: 'approved-ticket-escalation', templateRevision: 'r1', providerConfigRevision: 'smtp-5',
    from: 'owner@fixture.invalid', subject: 'Escalation', text: 'An authorized ticket requires review.',
  };
  const templates = { readApprovedSmtp: jest.fn().mockResolvedValue(config) };
  const makeDispatcher = (approved = true) => new RuntimeSourceOutbox(
    {} as never, f.outbox, routing as unknown as NotificationRoutingService, {} as never, {} as never,
    approved ? templates : undefined,
  );
  const dispatcher = makeDispatcher();
  const staged = await owner.stageEscalation(request);
  if (staged.status !== 'staged') throw new Error('fixture escalation pending expected');
  const batchHash = staged.receipt.batchHash;
  const adopted = await dispatcher.adoptTicketEscalation(owner, request, batchHash);
  if (adopted.status !== 'destinations_bound') throw new Error('fixture adoption expected');
  const target = (channel: 'email' | 'whatsapp') => {
    const destination = adopted.receipt.destinations.find(row => row.channel === channel);
    if (!destination) throw new Error('fixture destination expected');
    return { ...destination, batchHash, adoptionHash: adopted.adoptionHash };
  };
  return { f, owner, book, routing, config, templates, makeDispatcher, dispatcher, target };
}

describe('Alerts V3 ticket outbox preflight', () => {
  afterEach(() => jest.restoreAllMocks());

  it('holds an exact fixture opening before any escalation destinations or jobs are prepared', async () => {
    const f = fixture();
    const escalated: TicketTransitionV3 = { ...transition, action: 'escalate', escalationLevel: 1 };
    f.isolation.mockResolvedValue({ _id: 'fixture-opening' });
    f.readVerified.mockResolvedValue({ ...verified, transition: escalated, recipients: { ...escalated, targetPrincipalIds: ['staff-a'] } });
    expect(await f.owner.stageEscalation(request)).toEqual({ status: 'held', reason: 'source_admission_held' });
    expect(f.admission).not.toHaveBeenCalled();
    expect(f.append).not.toHaveBeenCalled();
    expect(f.jobs.create).not.toHaveBeenCalled();
  });

  it('stays dormant by default and refuses calls without an installed authority', async () => {
    const f = fixture();
    const dormant = new TicketTransitionOutboxOwner(f.connection, f.concrete, f.authority);
    const unmounted = new TicketTransitionOutboxOwner(f.connection, f.concrete, undefined, true);
    expect(await dormant.prepare(request)).toEqual({ status: 'held', reason: 'feature_disabled' });
    expect(await unmounted.prepare(request)).toEqual({ status: 'held', reason: 'authority_unavailable' });
    expect(f.store.transaction).not.toHaveBeenCalled();
    expect(f.readVerified).not.toHaveBeenCalled();
    expect(f.admission).not.toHaveBeenCalled();
  });

  it('rejects unversioned requests and caller supplied targeting or provider controls before authority', async () => {
    const f = fixture();
    for (const raw of [
      { ...request, version: 2 }, { ...request, eventType: 'operations.ledger.ticket.transition.v2' },
      { ...request, targetPrincipalIds: ['staff-b'] }, { ...request, provider: 'meta' },
    ]) {
      expect(await f.owner.prepare(raw)).toEqual({ status: 'held', reason: 'invalid_request' });
    }
    expect(f.store.transaction).not.toHaveBeenCalled();
    expect(f.readVerified).not.toHaveBeenCalled();
    expect(f.admission).not.toHaveBeenCalled();
  });

  it('requires the same Alerts store connection and an active transaction before owner lookup', async () => {
    const f = fixture(false);
    f.store.usesConnection.mockReturnValueOnce(false);
    expect(await f.owner.prepare(request)).toEqual({ status: 'held', reason: 'authority_unavailable' });
    expect(f.store.transaction).not.toHaveBeenCalled();
    expect(await f.owner.prepare(request)).toEqual({ status: 'held', reason: 'authority_unavailable' });
    expect(f.store.usesConnection).toHaveBeenCalledWith(f.connection);
    expect(f.readVerified).not.toHaveBeenCalled();
    expect(f.admission).not.toHaveBeenCalled();
  });

  it('never asks for source admission on a missing or mismatched committed transition', async () => {
    const f = fixture();
    f.readVerified.mockResolvedValueOnce(null);
    expect(await f.owner.prepare(request)).toEqual({ status: 'held', reason: 'authority_unavailable' });
    for (const override of [
      { tenantId: 'tenant-b' }, { siteId: 'site-b' }, { registryId: 'camera-b' }, { eventId: 'ticket-b' },
      { cycleId: 'cycle-b' }, { commandId: 'command-b' }, { eventVersion: 5 },
    ]) {
      f.readVerified.mockResolvedValueOnce({ ...verified, transition: { ...transition, ...override } });
      expect(await f.owner.prepare(request)).toEqual({ status: 'held', reason: 'scope_mismatch' });
    }
    expect(f.admission).not.toHaveBeenCalled();
  });

  it('holds foreign opening media or missing targeting and skips an explicitly empty target set', async () => {
    const f = fixture();
    f.readVerified.mockResolvedValueOnce({ ...verified, opening: { ...verified.opening, openingAlertId: 'other' } });
    expect(await f.owner.prepare(request)).toEqual({ status: 'held', reason: 'scope_mismatch' });
    f.readVerified.mockResolvedValueOnce({ ...verified, recipients: { ...verified.recipients, targetPrincipalIds: undefined } });
    expect(await f.owner.prepare(request)).toEqual({ status: 'held', reason: 'invalid_targets' });
    f.readVerified.mockResolvedValueOnce({ ...verified, recipients: { ...verified.recipients, targetPrincipalIds: [] } });
    expect(await f.owner.prepare(request)).toEqual({ status: 'skipped', reason: 'no_targets' });
    expect(f.admission).not.toHaveBeenCalled();
  });

  it('prepares the pinned V3 input only after exact existing source admission in the same session', async () => {
    const f = fixture();
    const result = await f.owner.prepare(request);
    expect(f.store.transaction).toHaveBeenCalledWith(request.tenantId, sourceControlPolicyId(request.tenantId), expect.any(Function));
    expect(f.readVerified).toHaveBeenCalledWith(f.session, request);
    expect(f.admission).toHaveBeenCalledTimes(1);
    expect(f.admission).toHaveBeenCalledWith(f.session, request.tenantId, 'enqueue', 'opening-a:tx:command-a');
    expect(result).toMatchObject({
      status: 'prepared',
      input: {
        sourceDomain: 'alerts', sourceId: 'opening-a:tx:command-a', parentAlertId: 'opening-a',
        tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a', assignedGroupId: 'group-a',
        notificationKind: 'ticket_direct_assign', targetPrincipalIds: ['staff-a'], pushEligible: true,
        ownerMedia: { version: 1, tenantId: 'tenant-a', cameraId: 'camera-a', alertId: 'opening-a' },
      },
    });
    for (const key of ['provider', 'payload', 'recipient', 'snapshotUrl', 'i4Reference', 'deliveryJobId']) {
      expect(result).not.toHaveProperty(`input.${key}`);
    }
  });

  it('holds cutover-denied work and propagates existing tenant fence errors without a plan', async () => {
    const f = fixture();
    f.admission.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('ALERTS_WORKSPACE_PURGED'));
    expect(await f.owner.prepare(request)).toEqual({ status: 'held', reason: 'source_admission_held' });
    await expect(f.owner.prepare(request)).rejects.toThrow('ALERTS_WORKSPACE_PURGED');
  });

  it('composes one deterministic native V3 handoff per exact source and principal without outbox writes', async () => {
    const f = fixture();
    const open: TicketTransitionV3 = { ...transition, action: 'open', state: 'unclaimed', assigneeId: null };
    f.readVerified.mockResolvedValue({
      ...verified, transition: open, recipients: { ...open, targetPrincipalIds: ['staff-b', 'staff-a', 'staff-b'] },
    });
    const owner = new TicketTransitionOutboxOwner(f.connection, f.concrete, f.authority, true, f.outbox);
    const prepare = jest.spyOn(f.outbox, 'prepareTicketTransitionIntentsInSession');
    const register = jest.spyOn(f.outbox, 'registerAdapter');
    const result = await owner.prepare(request);
    expect(result).toMatchObject({
      status: 'prepared', intents: [
        { version: 3, kind: 'alerts.ticket-transition.intent.v3', targetPrincipalId: 'staff-a',
          sourceId: 'opening-a', ownerMedia: { alertId: 'opening-a', tenantId: 'tenant-a', cameraId: 'camera-a' } },
        { version: 3, kind: 'alerts.ticket-transition.intent.v3', targetPrincipalId: 'staff-b', sourceId: 'opening-a' },
      ],
    });
    if (result.status !== 'prepared' || !result.intents) throw new Error('fixture native handoff expected');
    expect(prepare).toHaveBeenCalledWith(result.input, f.session);
    expect(new Set(result.intents.map(intent => intent.intentKey)).size).toBe(2);
    expect(await owner.prepare(request)).toEqual(result);
    const modified = { ...result.input, policyRevision: 'policy-new', provider: 'meta' };
    const changed = f.outbox.prepareTicketTransitionIntentsInSession(modified, f.session);
    expect(changed[0].intentKey).toBe(result.intents[0].intentKey);
    expect(changed[0].bindingHash).not.toBe(result.intents[0].bindingHash);
    expect(changed[0]).not.toHaveProperty('provider');
    expect(result.intents[0]).not.toHaveProperty('provider');
    expect(result.intents[0]).not.toHaveProperty('i4Reference');
    expect(result.intents[0]).not.toHaveProperty('status');
    expect(f.jobs.create).not.toHaveBeenCalled();
    expect(f.jobs.updateOne).not.toHaveBeenCalled();
    expect(f.jobs.findOne).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it('holds the native outbox handoff until the current owner and cutover gate approve it', async () => {
    const f = fixture();
    const prepare = jest.spyOn(f.outbox, 'prepareTicketTransitionIntentsInSession');
    const owner = new TicketTransitionOutboxOwner(f.connection, f.concrete, f.authority, true, f.outbox);
    f.readVerified.mockResolvedValueOnce(null);
    await expect(owner.prepare(request)).resolves.toEqual({ status: 'held', reason: 'authority_unavailable' });
    f.admission.mockResolvedValueOnce(false);
    await expect(owner.prepare(request)).resolves.toEqual({ status: 'held', reason: 'source_admission_held' });
    expect(prepare).not.toHaveBeenCalled();
  });

  it('enforces the same Mongo client, opening media scope and 500-target handoff bound', () => {
    const f = fixture();
    const open: TicketTransitionV3 = { ...transition, action: 'open', state: 'unclaimed', assigneeId: null };
    const targets = Array.from({ length: 500 }, (_, index) => `staff-${index}`);
    const plan = buildTicketTransitionDelivery(open, {
      ...verified, enabled: true, recipients: { ...open, targetPrincipalIds: targets },
    });
    if (plan.status !== 'ready') throw new Error('fixture plan expected');
    const foreign = { client: {}, inTransaction: () => true } as unknown as ClientSession;
    expect(() => f.outbox.prepareTicketTransitionIntentsInSession(plan.input, foreign))
      .toThrow('Ticket transition outbox transaction required');
    expect(() => f.outbox.prepareTicketTransitionIntentsInSession({
      ...plan.input, ownerMedia: { ...plan.input.ownerMedia, tenantId: 'tenant-b' },
    }, f.session)).toThrow('Invalid ticket transition outbox media identity');
    expect(f.outbox.prepareTicketTransitionIntentsInSession(plan.input, f.session)).toHaveLength(500);
    for (const targetPrincipalIds of [[], ['staff-a', 'staff-a'], [...targets, 'overflow']]) {
      expect(() => f.outbox.prepareTicketTransitionIntentsInSession({ ...plan.input, targetPrincipalIds }, f.session))
        .toThrow('Invalid ticket transition outbox targets');
    }
  });

  it('stages and adopts one exact escalation through the existing dispatcher without native jobs or contact exposure', async () => {
    const f = fixture();
    const escalated: TicketTransitionV3 = { ...transition, action: 'escalate', escalationLevel: 1 };
    f.readVerified.mockResolvedValue({
      ...verified, transition: escalated, recipients: { ...escalated, targetPrincipalIds: ['staff-a', 'staff-b'] },
    });
    const owner = new TicketTransitionOutboxOwner(f.connection, f.concrete, f.authority, true, f.outbox);
    const book = {
      tenantId: 'tenant-a', routingRevision: 5, routingAuthorityRef: 'routing-owner',
      recipients: [
        { id: 'staff@fixture.invalid', channel: 'email', contact: 'staff@fixture.invalid',
          i4Binding: { principalId: 'staff-a', consent: 'opted_in' } },
        { id: 'staff-b-row', channel: 'whatsapp', contact: '+15550000001',
          i4Binding: { principalId: 'staff-b', consent: 'opted_out' } },
        { id: 'foreign-row', channel: 'email', contact: 'foreign@fixture.invalid',
          i4Binding: { principalId: 'other', consent: 'opted_in' } },
      ],
    };
    const routing = { readVersioned: jest.fn().mockResolvedValue(book), assertVersionInSession: jest.fn().mockResolvedValue(true) };
    const dispatcher = new RuntimeSourceOutbox({} as never, f.outbox, routing as unknown as NotificationRoutingService, {} as never, {} as never);
    const staged = await owner.stageEscalation(request);
    if (staged.status !== 'staged') throw new Error('fixture escalation expected');
    expect(staged.receipt).toMatchObject({ sourceId: 'opening-a:esc:1', parentAlertId: 'opening-a', intentCount: 2 });
    expect(await owner.stageEscalation(request)).toEqual(staged);
    const adopted = await dispatcher.adoptTicketEscalation(owner, request, staged.receipt.batchHash);
    expect(adopted).toMatchObject({
      status: 'destinations_bound',
      receipt: { source: staged.receipt, routingRevision: 5,
        destinations: [{ channel: 'email', recipientRef: expect.stringMatching(/^[a-f0-9]{64}$/) }] },
    });
    expect(JSON.stringify(adopted)).not.toContain('fixture.invalid');
    expect(await dispatcher.adoptTicketEscalation(owner, request, staged.receipt.batchHash)).toEqual(adopted);
    expect(routing.assertVersionInSession).toHaveBeenCalledWith(f.session,
      { tenantId: 'tenant-a', routingRevision: 5, routingAuthorityRef: 'routing-owner' });
    expect(f.append.mock.calls.map(([kind]) => kind)).toEqual(['ticketing.v3.delivery-pending', 'ticketing.v3.delivery-adoption']);
    expect(f.jobs.create).not.toHaveBeenCalled();
    expect(f.jobs.updateOne).not.toHaveBeenCalled();
  });

  it('holds opening collisions, changed target custody and stale routing without creating an adoption', async () => {
    const f = fixture();
    const owner = new TicketTransitionOutboxOwner(f.connection, f.concrete, f.authority, true, f.outbox);
    const open: TicketTransitionV3 = { ...transition, action: 'open', state: 'unclaimed', assigneeId: null };
    f.readVerified.mockResolvedValueOnce({ ...verified, transition: open, recipients: { ...open, targetPrincipalIds: ['staff-a'] } });
    expect(await owner.stageEscalation(request)).toEqual({ status: 'held', reason: 'escalation_required' });
    const escalated: TicketTransitionV3 = { ...transition, action: 'escalate', escalationLevel: 1 };
    const current = { ...verified, transition: escalated, recipients: { ...escalated, targetPrincipalIds: ['staff-a'] } };
    f.readVerified.mockResolvedValue(current);
    const staged = await owner.stageEscalation(request);
    if (staged.status !== 'staged') throw new Error('fixture escalation expected');
    const routing = {
      readVersioned: jest.fn().mockResolvedValue({
        tenantId: 'tenant-a', routingRevision: 5, routingAuthorityRef: 'routing-owner',
        recipients: [{ id: 'bound-recipient', channel: 'email', i4Binding: { principalId: 'staff-a', consent: 'opted_in' } }],
      }),
      assertVersionInSession: jest.fn().mockResolvedValue(false),
    };
    const dispatcher = new RuntimeSourceOutbox({} as never, f.outbox, routing as unknown as NotificationRoutingService, {} as never, {} as never);
    f.readVerified.mockResolvedValueOnce({ ...current, recipients: { ...current.recipients, targetPrincipalIds: ['staff-b'] } });
    expect(await dispatcher.adoptTicketEscalation(owner, request, staged.receipt.batchHash))
      .toEqual({ status: 'held', reason: 'pending_conflict' });
    expect(routing.readVersioned).not.toHaveBeenCalled();
    expect(await dispatcher.adoptTicketEscalation(owner, request, staged.receipt.batchHash))
      .toEqual({ status: 'held', reason: 'routing_unavailable' });
    expect(f.append.mock.calls.map(([kind]) => kind)).toEqual(['ticketing.v3.delivery-pending']);
  });

  it('prepares one attributable SMTP attempt with the approved template and current destination', async () => {
    const { f, owner, templates, dispatcher, target } = await attemptFixture();
    const selected = target('email');
    const actual = await dispatcher.prepareTicketEscalationAttempt(owner, request, selected);
    expect(actual).toMatchObject({
      status: 'attempt_prepared', attempt: {
        version: 3, kind: 'alerts.ticket-escalation.attempt.v3', provider: 'smtp', channel: 'email',
        sourceId: 'opening-a:esc:1', parentAlertId: 'opening-a', intentKey: selected.intentKey,
        batchHash: selected.batchHash, adoptionHash: selected.adoptionHash, templateRevision: 'r1',
        ownerMedia: { tenantId: 'tenant-a', alertId: 'opening-a', cameraId: 'camera-a' },
        payload: { from: 'owner@fixture.invalid', to: 'recipient@fixture.invalid' },
      },
    });
    expect(templates.readApprovedSmtp).toHaveBeenCalledWith(f.session,
      expect.objectContaining({ tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a', locale: 'ar' }));
    expect(await dispatcher.prepareTicketEscalationAttempt(owner, request, selected)).toEqual(actual);
    expect(f.append).toHaveBeenCalledTimes(2);
    expect(f.jobs.create).not.toHaveBeenCalled();
  });

  it('holds stale adoption receipts, revoked consent and channels without an approved ticket template', async () => {
    const { owner, book, routing, templates, makeDispatcher, dispatcher, target } = await attemptFixture();
    const selected = target('email');
    expect(await makeDispatcher(false).prepareTicketEscalationAttempt(owner, request, selected))
      .toEqual({ status: 'held', reason: 'provider_template_unavailable' });
    expect(await dispatcher.prepareTicketEscalationAttempt(owner, request, target('whatsapp')))
      .toEqual({ status: 'held', reason: 'provider_template_unavailable' });
    expect(await dispatcher.prepareTicketEscalationAttempt(owner, request, { ...selected, adoptionHash: 'a'.repeat(64) }))
      .toEqual({ status: 'held', reason: 'adoption_conflict' });
    routing.readVersioned.mockResolvedValueOnce({
      ...book, routingRevision: 6, recipients: book.recipients.filter(row => row.channel !== 'email'),
    });
    expect(await dispatcher.prepareTicketEscalationAttempt(owner, request, selected))
      .toEqual({ status: 'held', reason: 'adoption_conflict' });
    expect(templates.readApprovedSmtp).not.toHaveBeenCalled();
  });

  it('keeps a stable attempt key while binding the exact provider configuration and rejecting unsafe templates', async () => {
    const { owner, config, templates, dispatcher, target } = await attemptFixture();
    const selected = target('email');
    const first = await dispatcher.prepareTicketEscalationAttempt(owner, request, selected);
    templates.readApprovedSmtp.mockResolvedValueOnce({ ...config, providerConfigRevision: 'smtp-6' });
    const changed = await dispatcher.prepareTicketEscalationAttempt(owner, request, selected);
    if (first.status !== 'attempt_prepared' || changed.status !== 'attempt_prepared') throw new Error('fixture attempts expected');
    expect(changed.attempt.attemptKey).toBe(first.attempt.attemptKey);
    expect(changed.attempt.bindingHash).not.toBe(first.attempt.bindingHash);
    templates.readApprovedSmtp.mockResolvedValueOnce({ ...config, subject: 'Bad\r\nHeader' });
    expect(await dispatcher.prepareTicketEscalationAttempt(owner, request, selected))
      .toEqual({ status: 'held', reason: 'provider_template_unavailable' });
    templates.readApprovedSmtp.mockRejectedValueOnce(new Error('template provider unavailable'));
    expect(await dispatcher.prepareTicketEscalationAttempt(owner, request, selected))
      .toEqual({ status: 'held', reason: 'provider_template_unavailable' });
  });
});
