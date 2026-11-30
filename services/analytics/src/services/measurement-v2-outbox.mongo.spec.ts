import { createConnection, type Connection } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { AnalyticsBusinessOutboxSchema } from '../models/measurement-v2.model';
import { MeasurementV2OutboxService } from './measurement-v2-outbox.service';
import { episodeOutboxRow, measurementPayloadHash } from './measurement-v2-episode';
import { buildRuleCheckpoint, checkpointMilestone, milestoneOutboxRow } from './measurement-v2-rule-checkpoint';
import { evaluateMeasurementRulePredicates } from './measurement-v2-evaluator';
import { validateMeasurementProjection } from './measurement-config-projection.service';
import { projectionFixture } from './__fixtures__/measurement-config.fixture';

const uri = process.env.ANALYTICS_V2_MONGO_URI;
(uri ? describe : describe.skip)('REAL Mongo D4 bounded outbox scheduling (fixture owner ACKs, no provider proof)', () => {
  let connection: Connection;
  const oldEnv = { ...process.env };
  const model = () => connection.model<Record<string, any>>('AnalyticsBusinessOutbox');
  const payload = (tenantId: string, ruleId: string, sourceEventId: string) => ({ tenantId, registryId: `camera-${tenantId}`,
    ruleId, episodeId: `episode-${ruleId}`, sourceEventId });
  const ack = (command: string, body: Record<string, any>) => ({ data: { status: 'accepted', tenantId: body.tenantId, ruleId: body.ruleId,
    episodeId: body.episodeId, operation: command.split('.').at(-1), incidentId: 'fixture-owner-incident',
    ...(body.sourceEventId ? { sourceEventId: body.sourceEventId } : {}) } });
  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName: `d4_outbox_${randomUUID().replaceAll('-', '')}` }).asPromise();
    await connection.model('AnalyticsBusinessOutbox', AnalyticsBusinessOutboxSchema).createIndexes();
  });
  beforeEach(async () => {
    await model().deleteMany({}); process.env.MEASUREMENT_V2_INGEST_ENABLED = 'true';
    process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'active'; process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = 'tenant-a,tenant-b';
  });
  afterAll(async () => { process.env = oldEnv; await connection?.close(); });

  it('one unresolved tenant send cannot occupy all workers or block the control tenant open/close; all jobs are awaited on shutdown', async () => {
    const poison = payload('tenant-a', 'poison', 'poison-original'), control = payload('tenant-b', 'control', 'control-original');
    await model().create([episodeOutboxRow('open', poison, poison.registryId, 1), episodeOutboxRow('open', control, control.registryId, 1),
      episodeOutboxRow('close', { tenantId: control.tenantId, registryId: control.registryId, ruleId: control.ruleId, episodeId: control.episodeId,
        closedAt: new Date().toISOString(), reason: 'condition_cleared' }, control.registryId, 2)]);
    let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
    const service = new MeasurementV2OutboxService(connection);
    const send = jest.spyOn(service as any, 'send').mockImplementation(async (...args:any[]) => {
      const input = args[1] as Record<string, any>; if (input.tenantId === 'tenant-a') await held;
      return ack(String(args[0]), input);
    });
    service.onModuleInit();
    try {
      const deadline = Date.now() + 10_000;
      while (await model().countDocuments({ tenantId: 'tenant-b', status: 'delivered' }) !== 2) {
        if (Date.now() >= deadline) throw new Error('Control tenant blocked behind unresolved foreign send');
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect((await model().findOne({ tenantId: 'tenant-a' }).lean())?.status).toBe('sending');
      expect(service.health().inFlight).toBeLessThanOrEqual(4);
      expect(send.mock.calls.filter(call => (call[1] as Record<string, unknown>).tenantId === 'tenant-b').map(call => call[0]))
        .toEqual(['alerts.rule-episode.open', 'alerts.rule-episode.close']);
    } finally { release(); await service.onModuleDestroy(); send.mockRestore(); }
    expect((await model().findOne({ tenantId: 'tenant-a' }).lean())?.status).toBe('delivered');
  }, 15000);

  it('bad persisted digest is durably quarantined without a send; control scope still advances and temporary failures retain the original intent', async () => {
    const bad = payload('tenant-a', 'bad', 'bad-original'), good = payload('tenant-b', 'good', 'good-original');
    await model().create([{ ...episodeOutboxRow('open', bad, bad.registryId, 1), payloadHash: '0'.repeat(64) }, episodeOutboxRow('open', good, good.registryId, 1)]);
    const service = new MeasurementV2OutboxService(connection), send = jest.fn(async (command:string, body:Record<string,any>) => ack(command, body));
    expect(await service.drainOnce(send)).toBe(false);
    expect((await model().findOne({ tenantId: 'tenant-a' }).lean())?.quarantineReason).toBe('intent_digest_conflict'); expect(send).not.toHaveBeenCalled();
    expect(await service.drainOnce(send)).toBe(true);
    const later = payload('tenant-b', 'transient', 'transient-original'); await model().create(episodeOutboxRow('open', later, later.registryId, 1));
    const time = Date.now(); expect(await service.drainOnce(async () => { throw new Error('temporary owner unavailable'); }, time)).toBe(false);
    const retained = await model().findOne({ ruleId: later.ruleId }).lean();
    expect(retained?.status).toBe('pending'); expect(retained?.payloadHash).toBe(measurementPayloadHash(later));
    expect(await service.drainOnce(send, time + 60_000)).toBe(true);
    expect((await model().findOne({ ruleId: later.ruleId }).lean())?.payload.sourceEventId).toBe('transient-original');
    await service.onModuleDestroy();
  });

  it('selects urgent claims before ordinary work and fences completion after takeover', async () => {
    const urgent = payload('tenant-a', 'urgent', 'original-urgent');
    const ordinary = payload('tenant-a', 'ordinary', 'original-ordinary');
    const now = Date.now();
    await model().create([
      { ...episodeOutboxRow('open', urgent, urgent.registryId, 1), status: 'sending',
        claimToken: 'expired-original', claimExpiresAt: now - 1 },
      { ...episodeOutboxRow('observe', ordinary, ordinary.registryId, 2), status: 'sending',
        claimToken: 'expired-ordinary', claimExpiresAt: now - 2 },
    ]);
    const first = new MeasurementV2OutboxService(connection);
    const second = new MeasurementV2OutboxService(connection);
    let entered!: () => void;
    let release!: () => void;
    const firstSend = new Promise<void>((resolve) => { entered = resolve; });
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const effects = new Set<string>();
    const calls: string[] = [];
    const deliver = async (command: string, input: Record<string, unknown>) => {
      calls.push(command);
      const effect = String(input.sourceEventId);
      const duplicate = effects.has(effect);
      effects.add(effect);
      const receipt = ack(command, input);
      return { data: { ...receipt.data, status: duplicate ? 'duplicate' : 'accepted' } };
    };
    const oldWorker = first.drainOnce(async (command, input) => {
      entered();
      await hold;
      return deliver(command, input);
    }, now);
    try {
      await Promise.race([firstSend, oldWorker.then(() => { throw new Error('Urgent claim did not reach its sender'); })]);
      expect(await second.drainOnce(deliver, now + 31_000)).toBe(true);
      expect(calls).toEqual(['alerts.rule-episode.open']);
    } finally {
      release();
      expect(await oldWorker).toBe(false);
    }
    expect(effects).toEqual(new Set(['original-urgent']));
    const winner = await model().findOne({ idempotencyKey: episodeOutboxRow('open', urgent, urgent.registryId, 1).idempotencyKey }).lean();
    expect(winner?.status).toBe('delivered');
    expect(winner?.ownerReceipt).toMatchObject({ status: 'accepted' });
    expect((await model().findOne({ ruleId: ordinary.ruleId }).lean())?.claimToken).toBe('expired-ordinary');
  });

  it('new milestone requires exact camera/hash/sequence receipt; held means durable intake and is not an actionable policy result', async () => {
    const p = validateMeasurementProjection('tenant-a', projectionFixture()), binding = p.bindings[0], at = new Date().toISOString();
    const observation = { measurementBindingId: binding.measurementBindingId, bindingRevisionId: binding.bindingRevisionId, bindingHash: binding.bindingHash,
      geometryId: binding.geometryId, measurementKind: 'queue_depth' as const, queueDepth: 12, objectClass: 'person' as const };
    const checkpoint = buildRuleCheckpoint({ projection: p, rule: p.rules[0], result: evaluateMeasurementRulePredicates(p.rules[0], p.bindings, [observation]),
      sources: [{ measurementBindingId: binding.measurementBindingId, bindingRevisionId: binding.bindingRevisionId, bindingHash: binding.bindingHash,
        geometryId: binding.geometryId, geometryRevisionId: p.geometryRevisionIdByMeasurementBindingId[binding.measurementBindingId], eventId: 'source-original',
        payloadHash: 'a'.repeat(64), publisherId: 'fixture-worker', sourceInstanceId: 'fixture-source', sequence: 1, occurredAt: at,
        assignmentId: 'fixture-assignment', workGeneration: 1, configuredEvaluationAuthorityRef: 'fixture-issued', configuredEvaluationExpiresAt: at,
        workAuthorityEventId: 'fixture-work-event' }], occurredAt: at, committedAt: at, maxGapMs: 10_000, episodeId: 'source-episode', episodeActive: true, qualifying: true });
    const milestone = checkpointMilestone(checkpoint, 'opened', 'open'); await model().create(milestoneOutboxRow(milestone));
    const service = new MeasurementV2OutboxService(connection), time = Date.now();
    const receipt = { data: { contractVersion: 'analytics.rule-milestone.v1', status: 'held', tenantId: p.tenantId, registryId: p.registryId,
      ruleId: milestone.ruleId, episodeId: milestone.episodeId, streamGeneration: milestone.streamGeneration, operationSequence: 1,
      milestoneId: milestone.milestoneId, payloadHash: milestone.payloadHash, receivedThrough: 1, appliedThrough: 0, reason: 'predecessor_pending' } };
    expect(await service.drainOnce(async () => ({ data: { ...receipt.data, registryId: 'wrong-camera' } }), time)).toBe(false);
    expect((await model().findOne({}).lean())?.status).toBe('pending');
    expect(await service.drainOnce(async () => receipt, time + 60_000)).toBe(true);
    const stored = await model().findOne({}).lean(); expect(stored?.status).toBe('delivered'); expect(stored?.ownerReceipt.status).toBe('held');
    expect(stored?.ownerReceipt.appliedThrough).toBe(0); await service.onModuleDestroy();
  });
});
