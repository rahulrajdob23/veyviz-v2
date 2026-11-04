// Source contract fixtures with Cloud Build's isolated Mongo; these are not staging incident acceptance.
import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import { QueueIncidentProjectionService, queueProjectionRow } from './queue-projection.service';
import { QueueIncidentDetectionEntity, QueueIncidentDetectionSchema, QueueIncidentCursorEntity, QueueIncidentCursorSchema } from './queue-projection.model';
import { AnalyticsQueriesService } from '../services/analytics-queries.service';

const uri = process.env.ANALYTICS_V2_MONGO_URI;
(uri ? describe : describe.skip)('I2 committed queue projection source contract', () => {
  let connection: Connection;
  let projection: QueueIncidentProjectionService;
  let queries: AnalyticsQueriesService;
  let revision: number;
  let mutations: any[];
  let source: any[];
  let send: jest.Mock;
  const at = 1_800_000_000_000;
  const proof = { version: 1, classification: 'verified_queue', reason: 'historical_queue_marker',
    evidenceSource: 'legacy_marker', ruleId: 'queue-rule', geometryId: 'queue-geometry',
    ruleRevisionId: 'revision-1', measurementKind: 'queue_depth', value: 6, intent: 'queue_zone' };
  const fact = (id: string, patch: Record<string, unknown> = {}) => ({ sourceEventId: id,
    incidentId: 'incident-queue', occurredAt: at, cameraId: 'camera-a', siteId: 'site-a',
    type: 'open_checkout', severity: 'high', status: 'active', incidentFirstSeenAt: at, queueProvenance: proof, ...patch });
  const model = (name: string) => connection.model(name);
  const read = (allowedCameraIds: string[] = ['camera-a']) => queries.getQueueBreaches('tenant-a', {
    from: String(at - 1), to: String(at + 100), siteId: 'site-a',
  }, allowedCameraIds);

  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName: `i2_queue_${randomUUID().replaceAll('-', '')}` }).asPromise();
    connection.model(QueueIncidentDetectionEntity.name, QueueIncidentDetectionSchema);
    connection.model(QueueIncidentCursorEntity.name, QueueIncidentCursorSchema);
  });
  afterAll(async () => { await connection.dropDatabase(); await connection.close(); });
  beforeEach(async () => {
    await Promise.all([model(QueueIncidentDetectionEntity.name).deleteMany({}), model(QueueIncidentCursorEntity.name).deleteMany({})]);
    revision = 0; mutations = []; source = [fact('source-1'), fact('source-2'), fact('nonqueue', {
      incidentId: 'incident-crowd', queueProvenance: { version: 1, classification: 'unknown', reason: 'not_queue' },
    }), fact('other-camera', { incidentId: 'incident-other-camera', cameraId: 'camera-b' })];
    projection = new QueueIncidentProjectionService(model(QueueIncidentDetectionEntity.name) as never,
      model(QueueIncidentCursorEntity.name) as never);
    await projection.onModuleInit();
    send = jest.fn(async (command: string, request: any) => command.includes('snapshot') ? {
      sourceContractVersion: 'alerts.incidents.changes.page.v2', tenantId: request.tenantId,
      queueContractVersion: 'alerts.incidents.queue.v1',
      throughRevision: revision, capturedAt: new Date(at).toISOString(), queueDetections: request.tenantId === 'tenant-a' ? source : [],
      baselineComplete: true, resetRequired: false, overflow: false, hasMore: false, nextCursor: null,
    } : { sourceContractVersion: 'alerts.incidents.changes.page.v2', queueContractVersion: 'alerts.incidents.queue.v1', afterRevision: request.afterRevision,
      nextCursor: revision, highWatermark: revision, resetRequired: false, hasMore: false,
      events: mutations.filter(event => event.revision > request.afterRevision).map(event => ({ ...event,
        queueContractVersion: 'alerts.incidents.queue.v1', queueOperation: event.queueOperation ?? (event.after?.status === 'closed' ? 'incident_status' : 'detection'),
        queueBefore: event.queueOperation === 'no_queue_change' ? null : event.before, queueAfter: event.queueOperation === 'no_queue_change' ? null : event.after,
      })) });
    (projection as any).send = send;
    queries = new AnalyticsQueriesService({} as never, {} as never, {} as never, {} as never, {} as never,
      {} as never, {} as never, {} as never, {} as never, {} as never, undefined, undefined, undefined, projection);
  });

  it('advances past a manual report without adding a queue detection and survives restart', async () => {
    await read(); const before = await model(QueueIncidentDetectionEntity.name).countDocuments({ tenantId: 'tenant-a' });
    revision = 1; mutations.push({ tenantId: 'tenant-a', revision: 1, sourceEventId: 'manual-1', operation: 'create', before: null,
      after: { sourceEventId: 'manual-1', sourceKind: 'manual', incidentId: 'manual-case', occurredAt: at, cameraId: 'camera-a', siteId: 'site-a', type: 'manual_incident', severity: 'high' }, queueOperation: 'no_queue_change' });
    expect(await read()).toMatchObject({ total: 1, detectionTotal: 2, quality: { throughRevision: 1 } });
    expect(await model(QueueIncidentDetectionEntity.name).countDocuments({ tenantId: 'tenant-a' })).toBe(before);
    const restarted = new QueueIncidentProjectionService(model(QueueIncidentDetectionEntity.name) as never, model(QueueIncidentCursorEntity.name) as never);
    (restarted as any).send = send;
    expect(await restarted.synchronize('tenant-a')).toMatchObject({ revision: 1 });
    expect(await model(QueueIncidentDetectionEntity.name).countDocuments({ tenantId: 'tenant-a' })).toBe(before);
  });
  it('rejects a forged no-queue mutation without advancing the cursor', async () => {
    await read();
    revision = 1; mutations.push({tenantId:'tenant-a',revision:1,sourceEventId:'forged',operation:'create',before:null,
      after:fact('forged'),queueOperation:'no_queue_change'});
    await expect(projection.synchronize('tenant-a')).rejects.toThrow('Queue source revision gap or invalid mutation');
    expect(await model(QueueIncidentCursorEntity.name).findOne({tenantId:'tenant-a'}).lean()).toMatchObject({revision:0});
  });
  it('counts distinct incidents/detections and preserves same-type nonqueue and camera isolation', async () => {
    expect(await read()).toMatchObject({ total: 1, detectionTotal: 2, openTotal: 1,
      quality: { status: 'incomplete', unclassifiedDetectionTotal: 1, throughRevision: 0 }, items: [{ queueDepth: 6 }] });
    expect(await read(['forbidden-camera'])).toMatchObject({ total: 0, detectionTotal: 0 });
    expect(await queries.getQueueBreaches('tenant-b', { from: String(at - 1), to: String(at + 100) }, ['camera-a']))
      .toMatchObject({ total: 0, detectionTotal: 0 });
    expect(await model(QueueIncidentDetectionEntity.name).countDocuments({ tenantId: 'tenant-a' })).toBe(4);
    expect(await model(QueueIncidentDetectionEntity.name).countDocuments({ tenantId: 'tenant-b' })).toBe(0);
  });

  it('discloses unknown-only evidence instead of presenting a complete genuine zero', async () => {
    source = [fact('unknown-only', { queueProvenance: { version: 1, classification: 'unknown', reason: 'matched_predicate_unavailable' } })];
    expect(await read()).toMatchObject({ total: 0, detectionTotal: 0, quality: {
      status: 'incomplete', reason: 'unclassified_incidents_present', knownCountsOnly: true,
      unclassifiedDetectionTotal: 1, unclassifiedIncidentTotal: 1, source: 'alerts.incidents.queue.v1',
      revisionBasis: 'alerts.incidents.changes.page.v2', throughRevision: 0,
    } });
  });

  it.each([false, true])('keeps an explicitly unknown legacy queue key out of verified counts, with known evidence=%s', async includeKnown => {
    source = [fact('unknown-legacy-key', { type: 'ai_rule_queue_threshold',
      queueProvenance: { version: 1, classification: 'unknown', reason: 'source_classification_unverified' },
    }), ...(includeKnown ? [fact('known')] : [])];
    expect(await read()).toMatchObject({ total: includeKnown ? 1 : 0, detectionTotal: includeKnown ? 1 : 0,
      quality: { status: 'incomplete', knownCountsOnly: true, unclassifiedDetectionTotal: 1,
        unclassifiedIncidentTotal: 1, throughRevision: 0 } });
  });

  it('reports a complete verified zero only when caught up and no scoped unknown evidence exists', async () => {
    source = [fact('outside-window', { occurredAt: at + 1_000 }),
      fact('unknown-other-camera', { cameraId: 'camera-b', queueProvenance: { version: 1, classification: 'unknown', reason: 'not_proved' } })];
    expect(await read()).toMatchObject({ total: 0, detectionTotal: 0, quality: {
      status: 'available', knownCountsOnly: false, unclassifiedDetectionTotal: 0, unclassifiedIncidentTotal: 0, throughRevision: 0,
    } });
  });

  it('preserves known counts while disclosing unknown detections and distinct unknown incident memberships', async () => {
    const unknown = { version: 1, classification: 'unknown', reason: 'not_queue' };
    source = [fact('known-1'), fact('known-2'), fact('same-incident-unknown', { queueProvenance: unknown }),
      fact('unknown-incident', { incidentId: 'unknown-incident', queueProvenance: unknown })];
    expect(await read()).toMatchObject({ total: 1, detectionTotal: 2, newTotal: 1, ongoingTotal: 0,
      quality: { status: 'incomplete', knownCountsOnly: true, unclassifiedDetectionTotal: 2, unclassifiedIncidentTotal: 2 } });
  });

  it('keeps unknown disclosure within authorized time/location scope without guessing missing rule identity', async () => {
    const unknown = { version: 1, classification: 'unknown', reason: 'matched_predicate_unavailable' };
    source = [fact('known'), fact('missing-rule', { queueProvenance: unknown }),
      fact('different-rule', { queueProvenance: { ...unknown, ruleId: 'another-rule' } }),
      fact('other-camera', { cameraId: 'camera-b', queueProvenance: unknown }),
      fact('other-site', { siteId: 'site-b', queueProvenance: unknown }),
      fact('end-exclusive', { occurredAt: at + 100, queueProvenance: unknown })];
    expect(await queries.getQueueBreaches('tenant-a', { from: String(at - 1), to: String(at + 100),
      siteId: 'site-a', ruleId: 'queue-rule' }, ['camera-a']))
      .toMatchObject({ total: 1, detectionTotal: 1, quality: {
        status: 'incomplete', unclassifiedDetectionTotal: 1, unclassifiedIncidentTotal: 1, throughRevision: 0,
      } });
    expect(await read(['forbidden-camera'])).toMatchObject({ total: 0, quality: {
      status: 'available', unclassifiedDetectionTotal: 0, unclassifiedIncidentTotal: 0,
    } });
  });

  it('continues from the durable cursor after reconstruction and journals close without another detection', async () => {
    await read();
    const after = fact('source-1', { status: 'closed' });
    revision = 1; mutations = [{ tenantId: 'tenant-a', revision, sourceEventId: 'source-1',
      operation: 'correct', before: fact('source-1'), after }];
    expect(await read()).toMatchObject({ total: 1, detectionTotal: 2, openTotal: 0, quality: { throughRevision: 1 } });
    projection = new QueueIncidentProjectionService(model(QueueIncidentDetectionEntity.name) as never,
      model(QueueIncidentCursorEntity.name) as never);
    (projection as any).send = send;
    await projection.synchronize('tenant-a');
    expect(await model(QueueIncidentDetectionEntity.name).countDocuments({ tenantId: 'tenant-a' })).toBe(4);
    expect(send.mock.calls.at(-1)?.[1]).toMatchObject({ afterRevision: 1 });
  });

  it('applies delete once and never regains an old mirror row', async () => {
    await read(); revision = 1;
    mutations = [{ tenantId: 'tenant-a', revision, sourceEventId: 'source-1', operation: 'delete', before: fact('source-1'), after: null }];
    expect(await read()).toMatchObject({ total: 1, detectionTotal: 1 });
    expect(await read()).toMatchObject({ total: 1, detectionTotal: 1 });
    expect(await model(QueueIncidentDetectionEntity.name).findOne({ tenantId: 'tenant-a', id: 'source-1' }).lean())
      .toMatchObject({ deleted: true, incidentId: 'incident-queue' });
  });

  it('preserves the literal 200-second and 35-second detection windows and original opening across deletion', async () => {
    source = [fact('opening'), fact('second', { occurredAt: at + 20_000 }), fact('third', { occurredAt: at + 40_000 }),
      fact('later-incident', { incidentId: 'later', occurredAt: at + 100_000, incidentFirstSeenAt: at + 100_000 })];
    const selected = () => queries.getQueueBreaches('tenant-a', { from: String(at + 10_000), to: String(at + 45_000) }, ['camera-a']);
    expect(await queries.getQueueBreaches('tenant-a', { from: String(at), to: String(at + 200_000) }, ['camera-a']))
      .toMatchObject({ total: 2, detectionTotal: 4, newTotal: 2, ongoingTotal: 0 });
    expect(await selected()).toMatchObject({ total: 1, detectionTotal: 2, newTotal: 0, ongoingTotal: 1 });
    revision = 1;
    mutations = [{ tenantId: 'tenant-a', revision, sourceEventId: 'opening', operation: 'delete', before: fact('opening'), after: null }];
    expect(await selected()).toMatchObject({ total: 1, detectionTotal: 2, newTotal: 0, ongoingTotal: 1 });
    expect(await queries.getQueueBreaches('tenant-a', { from: String(at + 40_000), to: String(at + 100_000) }, ['camera-a']))
      .toMatchObject({ total: 1, detectionTotal: 1, newTotal: 0, ongoingTotal: 1 });
  });

  it('keeps owner opening time when a detection is corrected into the selected window', async () => {
    source = [fact('opening')];
    await read(); revision = 1;
    mutations = [{ tenantId: 'tenant-a', revision, sourceEventId: 'opening', operation: 'correct', before: fact('opening'),
      after: fact('opening', { occurredAt: at + 20_000 }) }];
    expect(await queries.getQueueBreaches('tenant-a', { from: String(at + 10_000), to: String(at + 45_000) }, ['camera-a']))
      .toMatchObject({ total: 1, detectionTotal: 1, newTotal: 0, ongoingTotal: 1 });
  });

  it('does not infer a new incident from the first retained detection of truncated history', async () => {
    source = [fact('retained-only', { incidentFirstSeenAt: undefined })];
    await expect(read()).rejects.toThrow('opening history is unavailable');
  });

  it.each(['wrong_tenant', 'gap'])('refuses %s before cursor/effects commit', async kind => {
    await read(); revision = 1;
    mutations = [{ tenantId: kind === 'wrong_tenant' ? 'tenant-b' : 'tenant-a', revision: kind === 'gap' ? 2 : 1,
      sourceEventId: 'source-3', operation: 'create', before: null, after: fact('source-3') }];
    await expect(read()).rejects.toThrow();
    expect(await connection.model<QueueIncidentCursorEntity>(QueueIncidentCursorEntity.name).findOne({ tenantId: 'tenant-a' }).lean()).toMatchObject({ revision: 0 });
    expect(await model(QueueIncidentDetectionEntity.name).countDocuments({ tenantId: 'tenant-a', id: 'source-3' })).toBe(0);
  });

  it('stages a new generation after a reset and does not report incomplete history as a count', async () => {
    await read();
    const old = await connection.model<QueueIncidentCursorEntity>(QueueIncidentCursorEntity.name).findOne({ tenantId: 'tenant-a' }).lean();
    send.mockImplementation(async (command: string, request: any) => command.includes('snapshot') ? {
      sourceContractVersion: 'alerts.incidents.changes.page.v2', tenantId: 'tenant-a', throughRevision: 0,
      queueContractVersion: 'alerts.incidents.queue.v1',
      capturedAt: new Date(at).toISOString(), queueDetections: [], baselineComplete: false,
      resetRequired: false, overflow: false, hasMore: false, nextCursor: null,
    } : { sourceContractVersion: 'alerts.incidents.changes.page.v2', queueContractVersion: 'alerts.incidents.queue.v1', afterRevision: request.afterRevision,
      nextCursor: 0, highWatermark: 0, resetRequired: true, hasMore: false, events: [] });
    await expect(read()).rejects.toThrow('snapshot');
    expect(await model(QueueIncidentDetectionEntity.name).countDocuments({ tenantId: 'tenant-a', generation: old!.generation })).toBe(4);
    expect(await connection.model<QueueIncidentCursorEntity>(QueueIncidentCursorEntity.name).findOne({ tenantId: 'tenant-a' }).lean()).toMatchObject({ ready: false });
  });

  it('bounds recovery to four pages and keeps the pinned snapshot cursor for the next read', async () => {
    let count = 0;
    send.mockImplementation(async () => {
      count++;
      return { sourceContractVersion: 'alerts.incidents.changes.page.v2', tenantId: 'tenant-a',
        queueContractVersion: 'alerts.incidents.queue.v1',
        throughRevision: 0, capturedAt: new Date(at).toISOString(), queueDetections: [fact(`page-${count}`)],
        baselineComplete: true, resetRequired: false, overflow: false, hasMore: true,
        nextCursor: count.toString(16).padStart(24, '0') };
    });
    await expect(read()).rejects.toThrow('catch-up pending');
    expect(send).toHaveBeenCalledTimes(4);
    expect(await connection.model<QueueIncidentCursorEntity>(QueueIncidentCursorEntity.name).findOne({ tenantId: 'tenant-a' }).lean())
      .toMatchObject({ ready: false, afterId: '000000000000000000000004', throughRevision: 0 });
    expect(send.mock.calls[1][1]).toMatchObject({ capturedAt: new Date(at).toISOString(), throughRevision: 0,
      afterId: '000000000000000000000001' });
  });

  it('rebuilds at a pinned owner snapshot when a valid original mutation has no queue sub-contract payload', async () => {
    await read();
    const old = await connection.model<QueueIncidentCursorEntity>(QueueIncidentCursorEntity.name).findOne({ tenantId: 'tenant-a' }).lean();
    const normal = send.getMockImplementation()!;
    revision = 1;
    send.mockImplementation(async (command: string, request: any) => {
      if (!command.includes('snapshot') && request.afterRevision === 0) return {
        sourceContractVersion: 'alerts.incidents.changes.page.v2', queueContractVersion: 'alerts.incidents.queue.v1',
        afterRevision: 0, nextCursor: 1, highWatermark: 1, hasMore: false, resetRequired: false,
        events: [{ tenantId: 'tenant-a', revision: 1, sourceEventId: 'source-1', operation: 'correct', before: fact('source-1'), after: fact('source-1') }],
      };
      return normal(command, request);
    });
    expect(await read()).toMatchObject({ total: 1, detectionTotal: 2, quality: { throughRevision: 1 } });
    const current = await connection.model<QueueIncidentCursorEntity>(QueueIncidentCursorEntity.name).findOne({ tenantId: 'tenant-a' }).lean();
    expect(current!.generation).not.toBe(old!.generation);
    expect(await model(QueueIncidentDetectionEntity.name).countDocuments({ tenantId: 'tenant-a', generation: old!.generation })).toBe(4);
  });

  it('reports unavailable when the deployed owner lacks the queue sub-contract', async () => {
    await read();
    send.mockResolvedValue({ sourceContractVersion: 'alerts.incidents.changes.page.v2', afterRevision: 0,
      nextCursor: 0, highWatermark: 0, hasMore: false, resetRequired: false, events: [] });
    await expect(read()).rejects.toThrow('Queue change contract is unavailable');
    expect(await connection.model<QueueIncidentCursorEntity>(QueueIncidentCursorEntity.name).findOne({ tenantId: 'tenant-a' }).lean()).toMatchObject({ revision: 0 });
  });
});

it('does not accept a custom type or an unbound matched-predicate claim as queue meaning', () => {
  expect(queueProjectionRow({ sourceEventId: 's', incidentId: 'i', occurredAt: 1, cameraId: 'c', type: 'open_checkout', severity: 'high' }))
    .toMatchObject({ queueProvenance: { classification: 'unknown' }, status: 'unknown' });
  expect(() => queueProjectionRow({ sourceEventId: 's', incidentId: 'i', occurredAt: 1, cameraId: 'c', type: 'open_checkout', severity: 'high',
    queueProvenance: { version: 1, classification: 'verified_queue', reason: 'matched', evidenceSource: 'matched_predicate' } })).toThrow();
});
