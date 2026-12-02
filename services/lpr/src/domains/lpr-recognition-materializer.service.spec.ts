import { LprRecognitionMaterializer } from './lpr-recognition-materializer.service';
import { of, throwError } from 'rxjs';
import { LPR_POLICY_EVALUATION_INDEX } from './lpr-read.schemas';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as tenantFence from './lpr-tenant-fence';

describe('LprRecognitionMaterializer', () => {
  beforeEach(() => { jest.spyOn(tenantFence, 'withLprTenantWrite').mockImplementation(async (_db, _tenant, operation) => operation(undefined as never)); });
  afterEach(() => { jest.restoreAllMocks(); });
  function createService(cameraFlow: Record<string, unknown> = {}) {
    const rows = new Map<string, Record<string, unknown>>();
    const lnprEventModel = {
      collection: { indexes: jest.fn().mockResolvedValue([{ name: LPR_POLICY_EVALUATION_INDEX, unique: true,
        key: { tenantId: 1, sourceEventId: 1 }, partialFilterExpression: { 'policyEvaluation.schemaVersion': 1 } }]) },
      find: jest.fn((query: Record<string, unknown>) => ({ limit: () => ({ lean: async () =>
        rows.has(String(query.sourceEventId)) ? [rows.get(String(query.sourceEventId))] : [] }) })),
      findOneAndUpdate: jest.fn((query: Record<string, unknown>, update: Record<string, any>) => ({ lean: async () => {
        const id = String(query.sourceEventId);
        if (!rows.has(id)) rows.set(id, update.$setOnInsert);
        return rows.get(id);
      } })),
    };
    const visitSessionModel = {
      updateOne: jest.fn().mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 }),
    };
    const vehiclePolicyModel = { findOne: jest.fn().mockReturnValue({ lean: async () => null }) };
    const topologyClient = { send: jest.fn((_pattern, payload) => of({ data: [{ id: 'camera-registry-1', cameraId: 'camera-1',
      tenantId: 'tenant-a', agentId: 'agent-1', siteId: 'site-1', ...cameraFlow }], meta: { page: payload.query.page, limit: payload.query.limit } })) };
    return {
      service: new LprRecognitionMaterializer(lnprEventModel as never, visitSessionModel as never, vehiclePolicyModel as never, topologyClient as never),
      lnprEventModel,
      visitSessionModel,
      vehiclePolicyModel, topologyClient, rows,
    };
  }

  describe('mounted outgoing Topology authority', () => {
    let directory: string;
    let previousFile: string | undefined;
    let previousValue: string | undefined;
    beforeEach(() => {
      previousFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
      previousValue = process.env.INTERNAL_SERVICE_TOKEN;
      directory = mkdtempSync(join(tmpdir(), 'lpr-topology-token-'));
      delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
      delete process.env.INTERNAL_SERVICE_TOKEN;
    });
    afterEach(() => {
      rmSync(directory, { recursive: true, force: true });
      for (const [key, value] of [['INTERNAL_SERVICE_TOKEN_FILE', previousFile], ['INTERNAL_SERVICE_TOKEN', previousValue]]) {
        if (value === undefined) delete process.env[key!]; else process.env[key!] = value;
      }
    });
    const event = (id: string) => ({ tenantId: 'tenant-a', eventId: id, occurredAt: '2026-10-01T00:00:00Z',
      cameraId: 'camera-1', agentId: 'agent-1', plateText: 'MH12AB1234' });
    it('prefers the mounted value and reads its rotation on each public materialization', async () => {
      const path = join(directory, 'token');
      writeFileSync(path, ' mounted-first\n', { mode: 0o600 });
      process.env.INTERNAL_SERVICE_TOKEN_FILE = path;
      process.env.INTERNAL_SERVICE_TOKEN = 'direct-fallback';
      const { service, topologyClient } = createService();
      await service.materialize(event('file-1'));
      expect(topologyClient.send).toHaveBeenLastCalledWith({ cmd: 'cameras.list' }, expect.objectContaining({ internalToken: 'mounted-first' }));
      writeFileSync(path, 'mounted-rotated');
      await service.materialize(event('file-2'));
      expect(topologyClient.send).toHaveBeenLastCalledWith({ cmd: 'cameras.list' }, expect.objectContaining({ internalToken: 'mounted-rotated' }));
      expect(process.env.INTERNAL_SERVICE_TOKEN).toBe('direct-fallback');
    });
    it('refuses an unreadable configured file before sending or writing recognition data', async () => {
      process.env.INTERNAL_SERVICE_TOKEN_FILE = join(directory, 'missing');
      process.env.INTERNAL_SERVICE_TOKEN = 'must-not-bypass-file';
      const { service, topologyClient, lnprEventModel, visitSessionModel } = createService();
      await expect(service.materialize(event('unreadable-file'))).rejects.toThrow();
      expect(topologyClient.send).not.toHaveBeenCalled();
      expect(lnprEventModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(visitSessionModel.updateOne).not.toHaveBeenCalled();
    });
  });

  it('materializes an AI-rule LPR recognition into private event and visit-session read models', async () => {
    const { service, lnprEventModel, visitSessionModel } = createService();

    await expect(
      service.materialize({
        tenantId: 'tenant-a',
        eventId: 'evt-lpr-1',
        occurredAt: '2026-06-12T00:00:00.000Z',
        siteId: 'site-1',
        registryId: 'camera-registry-1',
        cameraId: 'camera-1',
        agentId: 'agent-1',
        zoneId: 'zone-1',
        plateText: 'mh 12 ab 1234',
        confidence: 0.96,
        direction: 'inbound',
        ruleId: 'rule_lpr_gate_1',
        geometryId: 'line_lpr_gate_1',
        criteriaHash: 'hash',
        criteriaRevisionId: 'crit-lpr-1',
        calibrationVersion: 7,
        topologyCursor: 'cursor-1',
      }),
    ).resolves.toMatchObject({
      materialized: true,
      lnprUpserted: 1,
      visitSessionUpserted: 1,
    });

    expect(lnprEventModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', sourceEventId: 'evt-lpr-1' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          normalizedPlateText: 'MH12AB1234',
          cameraId: 'camera-registry-1',
          aiRuleId: 'rule_lpr_gate_1',
          criteriaRevisionId: 'crit-lpr-1',
        }),
      }),
      { upsert: true, new: true, session: undefined },
    );
    expect(visitSessionModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', sourceEventId: 'evt-lpr-1' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          id: 'evt-lpr-1',
          plateText: 'mh 12 ab 1234',
          normalizedPlateText: 'MH12AB1234',
          sourceEventId: 'evt-lpr-1',
          aiRuleLineId: 'line_lpr_gate_1',
          status: 'open',
        }),
      }),
      { upsert: true, session: undefined },
    );
  });

  it('preserves legacy nested watchlist and evidence metadata as opaque owner references', async () => {
    const { service, lnprEventModel } = createService();

    await service.materialize({
      tenantId: 'tenant-a',
      eventId: 'evt-lpr-compat',
      occurredAt: '2026-06-12T00:00:00.000Z',
      cameraId: 'camera-1',
      agentId: 'agent-1',
      plateText: 'MH 12 AB 1234',
      watchlist: { status: 'blacklisted', label: 'High-risk vehicle' },
      evidence: { id: 'evidence-1', alertId: 'alert-1' },
      recording: { id: 'recording-1' },
    });

    expect(lnprEventModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', sourceEventId: 'evt-lpr-compat' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          watchlistStatus: 'blacklisted',
          watchlistLabel: 'High-risk vehicle',
          alertId: 'alert-1',
          snapshotId: 'evidence-1',
          recordingId: 'recording-1',
        }),
      }),
      { upsert: true, new: true, session: undefined },
    );
  });

  it.each(['outbound', 'unknown', undefined, 'unverified'])(
    'keeps recognition direction %s as raw evidence without creating entry or departure',
    async direction => {
      const { service, rows, visitSessionModel, lnprEventModel } = createService();
      const recognition = {
        tenantId: 'tenant-a', siteId: 'site-1', sourceEventId: 'unresolved-gate',
        ts: 1_781_222_400_000, cameraId: 'camera-1', agentId: 'agent-1',
        plateText: 'MH 12 AB 1234', direction, snapshotId: 'private-raw-evidence',
      };
      await expect(service.materialize(recognition)).resolves.toMatchObject({
        materialized: true, lnprUpserted: 1, visitSessionUpserted: 0,
      });
      expect(rows.get(recognition.sourceEventId)).toMatchObject({
        tenantId: 'tenant-a', siteId: 'site-1', direction: direction ?? 'unknown', snapshotId: 'private-raw-evidence',
      });
      expect(rows.get(recognition.sourceEventId)).not.toHaveProperty('entryAt');
      expect(rows.get(recognition.sourceEventId)).not.toHaveProperty('exitAt');
      await expect(service.materialize({ ...recognition, direction: 'inbound' })).resolves.toMatchObject({
        materialized: true, lnprUpserted: 0, visitSessionUpserted: 0,
      });
      expect(lnprEventModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
      expect(visitSessionModel.updateOne).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['entry', 'inbound', 1],
    ['entry', undefined, 0],
    ['bidirectional', 'inbound', 1],
    ['exit', 'outbound', 0],
  ] as const)('keeps authored %s gate and reader direction %s independent', async (role, direction, visitSessionUpserted) => {
    const { service, rows } = createService({
      lprFlowRole: role, lprFlowRoleConfig: { flowRole: role, updatedAt: 1_781_222_400_000 },
    });
    await expect(service.materialize({
      tenantId: 'tenant-a', eventId: 'authored-gate', ts: 1_781_222_400_100,
      cameraId: 'camera-1', agentId: 'agent-1', plateText: 'MH12AB1234', direction,
    })).resolves.toMatchObject({ lnprUpserted: 1, visitSessionUpserted });
    expect(rows.get('authored-gate')).toMatchObject({
      direction: direction ?? 'unknown', lprFlowRoleAtRecognition: role,
    });
  });

  it('retains conflicting inbound evidence at an authored exit without creating a visit on replay', async () => {
    const cameraFlow = { lprFlowRole: 'exit', lprFlowRoleConfig: { flowRole: 'exit', updatedAt: 1_781_222_400_000 } };
    const { service, rows, topologyClient, visitSessionModel } = createService(cameraFlow);
    const event = {
      tenantId: 'tenant-a', eventId: 'exit-gate-conflict', ts: 1_781_222_400_100, cameraId: 'camera-1',
      agentId: 'agent-1', plateText: 'MH12AB1234', direction: 'inbound', snapshotId: 'private-original',
    };
    await expect(service.materialize(event)).resolves.toMatchObject({ lnprUpserted: 1, visitSessionUpserted: 0 });
    expect(rows.get(event.eventId)).toMatchObject({
      direction: 'inbound', lprFlowRoleAtRecognition: 'exit', snapshotId: 'private-original', siteId: 'site-1',
    });
    expect(rows.get(event.eventId)).not.toHaveProperty('entryAt');
    expect(rows.get(event.eventId)).not.toHaveProperty('exitAt');

    cameraFlow.lprFlowRole = 'entry';
    cameraFlow.lprFlowRoleConfig = { flowRole: 'entry', updatedAt: 1_781_222_400_200 };
    await expect(service.materialize(event)).resolves.toMatchObject({ lnprUpserted: 0, visitSessionUpserted: 0 });
    expect(topologyClient.send).toHaveBeenCalledTimes(1);
    expect(visitSessionModel.updateOne).not.toHaveBeenCalled();
  });

  it.each([
    { lprFlowRole: 'exit' },
    { lprFlowRole: 'entry', lprFlowRoleConfig: { flowRole: 'exit', updatedAt: 1_781_222_400_000 } },
  ])('preserves explicit inbound when no current authored role can be established (%j)', async cameraFlow => {
    const { service, rows } = createService(cameraFlow);
    await expect(service.materialize({
      tenantId: 'tenant-a', eventId: 'unqualified-role', ts: 1_781_222_400_100,
      cameraId: 'camera-1', agentId: 'agent-1', plateText: 'MH12AB1234', direction: 'inbound',
    })).resolves.toMatchObject({ lnprUpserted: 1, visitSessionUpserted: 1 });
    expect(rows.get('unqualified-role')).not.toHaveProperty('lprFlowRoleAtRecognition');
  });

  it('materializes a registered service private object pointer without a read URL', async () => {
    const { service, visitSessionModel } = createService();
    await service.materialize({
      tenantId: 'tenant-a',
      eventId: 'external-lpr-1',
      timestamp: 1_781_222_400_000,
      camera: { id: 'camera-1' },
      agent: { id: 'agent-1' },
      plate: { text: 'MH 12 AB 1234', confidence: 0.96 },
      direction: 'inbound',
      snapshot: { bucket: 'private-evidence', objectKey: 'tenant-a/entry.jpg' },
    });

    expect(visitSessionModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', sourceEventId: 'external-lpr-1' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          snapshotUrl: 'gs://private-evidence/tenant-a/entry.jpg',
          entrySnapshot: expect.objectContaining({
            imageUrl: 'gs://private-evidence/tenant-a/entry.jpg',
          }),
        }),
      }),
      { upsert: true, session: undefined },
    );
  });

  it('does not write incomplete recognitions', async () => {
    const { service, lnprEventModel, visitSessionModel } = createService();

    await expect(service.materialize({ tenantId: 'tenant-a' })).resolves.toEqual({
      materialized: false,
      reason: 'missing-required-recognition-fields',
    });
    expect(lnprEventModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(visitSessionModel.updateOne).not.toHaveBeenCalled();
  });

  it('applies matching tenant vehicle policies while materializing visit sessions', async () => {
    const { lnprEventModel, visitSessionModel, topologyClient } = createService();
    const vehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          _id: 'policy-1',
          tenantId: 'tenant-a',
          normalizedPlateText: 'MH12AB1234',
          mode: 'restrict',
          enabled: true,
          alertOnDetection: true,
          restrictEntry: true,
          alertTypeKey: 'lpr_restricted_vehicle',
          severity: 'high',
          notes: 'Block at gate',
        }),
      }),
    };
    const service = new LprRecognitionMaterializer(
      lnprEventModel as never,
      visitSessionModel as never,
      vehiclePolicyModel as never,
      topologyClient as never,
    );

    await service.materialize({
      tenantId: 'tenant-a',
      eventId: 'evt-lpr-1',
      occurredAt: '2026-06-12T00:00:00.000Z',
      cameraId: 'camera-1',
      agentId: 'agent-1',
      plateText: 'MH 12 AB 1234',
      confidence: 0.96,
      direction: 'inbound',
    });

    expect(vehiclePolicyModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      normalizedPlateText: 'MH12AB1234',
      enabled: { $ne: false },
      $or: [
        { expiresAt: { $exists: false } },
        { expiresAt: null },
        { expiresAt: { $gte: 1_781_222_400_000 } },
      ],
    });
    expect(visitSessionModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', sourceEventId: 'evt-lpr-1' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          policyStatus: 'restrict',
          policyId: 'policy-1',
          alertOnDetection: true,
          restrictEntry: true,
          alertTypeKey: 'lpr_restricted_vehicle',
          severity: 'high',
          policyNotes: 'Block at gate',
        }),
      }),
      { upsert: true, session: undefined },
    );
  });

  it('rebuilds tenant visit sessions from native LNPR events with scoped clearExisting', async () => {
    const events = [
      {
        tenantId: 'tenant-a',
        sourceEventId: 'evt-1',
        ts: 1_776_384_000_000,
        cameraId: 'cam-1',
        plateText: 'MH 12 AB 1234',
        direction: 'inbound',
      },
      {
        tenantId: 'tenant-a',
        sourceEventId: 'evt-2',
        ts: 1_776_384_001_000,
        cameraId: 'cam-1',
        plateText: 'MH 12 AB 1234',
        direction: 'outbound',
      },
    ];
    const cursor = async function* () {
      yield* events;
    };
    const findChain = {
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      cursor: jest.fn().mockReturnValue(cursor()),
    };
    const lnprEventModel = {
      countDocuments: jest.fn().mockResolvedValue(events.length),
      find: jest.fn((query: Record<string, unknown>) => ({ ...findChain,
        limit: () => ({ lean: async () => events.filter(event => event.sourceEventId === query.sourceEventId) }) })),
      findOneAndUpdate: jest.fn(),
    };
    const visitSessionModel = {
      countDocuments: jest.fn().mockResolvedValue(1),
      deleteMany: jest.fn().mockResolvedValue({ deletedCount: 1 }),
      updateOne: jest.fn().mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 }),
    };
    const service = new LprRecognitionMaterializer(
      lnprEventModel as never,
      visitSessionModel as never,
    );

    await expect(
      service.rebuildVisitSessions({
        tenantId: 'tenant-a',
        cameraId: 'cam-1',
        fromTs: 1_776_384_000_000,
        toTs: 1_776_384_002_000,
        clearExisting: true,
        batchSize: 1,
      }),
    ).resolves.toEqual({
      existingSessionCount: 1,
      eventCount: 2,
      processed: 2,
      deletedSessionCount: 1,
      skipped: false,
      requiresClearExisting: false,
    });

    expect(lnprEventModel.countDocuments).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      ts: { $gte: 1_776_384_000_000, $lte: 1_776_384_002_000 },
    });
    expect(visitSessionModel.deleteMany).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      entryAt: { $gte: 1_776_384_000_000, $lte: 1_776_384_002_000 },
    }, { session: undefined });
    expect(visitSessionModel.updateOne).toHaveBeenCalledTimes(1);
    expect(visitSessionModel.updateOne.mock.calls[0][0]).toEqual({ tenantId: 'tenant-a', sourceEventId: 'evt-1' });
    expect(lnprEventModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(events.every(event => !('policyEvaluation' in event))).toBe(true);
  });

  const input = { tenantId: 'tenant-a', sourceEventId: 'stable-evaluation', cameraId: 'camera-1', agentId: 'agent-1',
    plateText: 'MH12AB1234', ts: 1_781_222_400_000, direction: 'inbound' };

  it('repeats the same scoped Topology read once after a socket reset before committing recognition', async () => {
    const f = createService();
    f.topologyClient.send.mockReturnValueOnce(throwError(() => new Error('Connection closed')));

    await expect(f.service.materialize(input)).resolves.toMatchObject({ lnprUpserted: 1 });
    expect(f.topologyClient.send).toHaveBeenCalledTimes(2);
    expect(f.topologyClient.send.mock.calls[1]).toEqual(f.topologyClient.send.mock.calls[0]);
    expect(f.lnprEventModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
    await expect(f.service.materialize(input)).resolves.toMatchObject({ lnprUpserted: 0 });
    expect(f.topologyClient.send).toHaveBeenCalledTimes(2);
  });

  it('leaves recognition uncommitted when both scoped lookup attempts lose their socket', async () => {
    const f = createService();
    f.topologyClient.send.mockReturnValue(throwError(() => Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })));

    await expect(f.service.materialize(input)).rejects.toMatchObject({ status: 503 });
    expect(f.topologyClient.send).toHaveBeenCalledTimes(2);
    expect(f.lnprEventModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(f.visitSessionModel.updateOne).not.toHaveBeenCalled();
  });

  it('retains the first committed policy through a visit failure, changed policy, retry and rebuild', async () => {
    const { service, rows, lnprEventModel, visitSessionModel, vehiclePolicyModel } = createService();
    vehiclePolicyModel.findOne.mockReturnValueOnce({ lean: async () => ({ _id: 'policy-first', mode: 'monitor' }) } as never);
    visitSessionModel.updateOne.mockRejectedValueOnce(new Error('actual visit boundary failed'));
    await expect(service.materialize({ ...input, policyEvaluation: { policyStatus: 'restrict' } })).rejects.toThrow('visit boundary');
    const committed = JSON.stringify(rows.get(input.sourceEventId));
    vehiclePolicyModel.findOne.mockReturnValue({ lean: async () => ({ _id: 'policy-later', mode: 'restrict' }) } as never);
    await expect(service.materialize(input)).resolves.toMatchObject({ lnprUpserted: 0 });
    expect(JSON.stringify(rows.get(input.sourceEventId))).toBe(committed);
    expect(visitSessionModel.updateOne.mock.calls.at(-1)?.[1]).toEqual(expect.objectContaining({ $setOnInsert:
      expect.objectContaining({ policyStatus: 'monitor', policyId: 'policy-first', cameraId: 'camera-registry-1', siteId: 'site-1' }) }));
    const event = rows.get(input.sourceEventId)!;
    const cursor = async function* () { yield event; };
    lnprEventModel.find.mockImplementation((query: Record<string, unknown>) => query.sourceEventId ?
      { limit: () => ({ lean: async () => [event] }) } : { sort: () => ({ lean: () => ({ cursor }) }) } as never);
    Object.assign(lnprEventModel, { countDocuments: jest.fn().mockResolvedValue(1) });
    Object.assign(visitSessionModel, { countDocuments: jest.fn().mockResolvedValue(1), deleteMany: jest.fn().mockResolvedValue({ deletedCount: 1 }) });
    await service.rebuildVisitSessions({ tenantId: 'tenant-a', cameraId: 'camera-registry-1', clearExisting: true });
    expect(JSON.stringify(rows.get(input.sourceEventId))).toBe(committed);
    expect(vehiclePolicyModel.findOne).toHaveBeenCalledTimes(1);
    expect(visitSessionModel.updateOne.mock.calls.at(-1)?.[1]).toEqual(expect.objectContaining({ $setOnInsert:
      expect.objectContaining({ policyStatus: 'monitor', policyId: 'policy-first' }) }));
  });

  it('projects the persisted race winner rather than a losing current-policy candidate', async () => {
    const first = createService();
    first.vehiclePolicyModel.findOne.mockReturnValue({ lean: async () => ({ _id: 'policy-first', mode: 'monitor' }) } as never);
    await first.service.materialize(input);
    const second = createService(), winner = first.rows.get(input.sourceEventId)!;
    second.vehiclePolicyModel.findOne.mockReturnValue({ lean: async () => ({ _id: 'policy-later', mode: 'restrict' }) } as never);
    second.lnprEventModel.findOneAndUpdate.mockReturnValue({ lean: async () => winner });
    await expect(second.service.materialize(input)).resolves.toMatchObject({ lnprUpserted: 0 });
    expect(second.visitSessionModel.updateOne).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      $setOnInsert: expect.objectContaining({ policyStatus: 'monitor', policyId: 'policy-first' }),
    }), expect.anything());
  });

  it('distinguishes a successful no-match from missing wiring and ignores body snapshot/tenant spoofing', async () => {
    const f = createService();
    await f.service.materialize({ tenantId: 'tenant-a', body: { ...input, tenantId: 'tenant-spoof',
      policyEvaluation: { schemaVersion: 1, outcome: 'matched', policyId: 'spoof' } } });
    expect(f.rows.get(input.sourceEventId)).toEqual(expect.objectContaining({ tenantId: 'tenant-a', policyEvaluation:
      expect.objectContaining({ outcome: 'no_match', policyStatus: 'unconfigured', basis: 'current_policy_at_first_recognition_commit' }) }));
    const g = createService(), unwired = new LprRecognitionMaterializer(g.lnprEventModel as never, g.visitSessionModel as never, undefined, g.topologyClient as never);
    await expect(unwired.materialize(input)).rejects.toThrow('not wired');
    expect(g.rows.size).toBe(0);
  });

  it('refuses missing index, ambiguous/unavailable scope, conflicting input and malformed retained evidence', async () => {
    const missing = createService(); missing.lnprEventModel.collection.indexes.mockResolvedValue([]);
    await expect(missing.service.materialize(input)).rejects.toThrow('index is unavailable'); expect(missing.rows.size).toBe(0);
    const unavailable = createService(); unavailable.topologyClient.send.mockReturnValue(throwError(() => new Error('topology unavailable')));
    await expect(unavailable.service.materialize(input)).rejects.toThrow('topology unavailable'); expect(unavailable.rows.size).toBe(0);
    const ambiguous = createService(); ambiguous.topologyClient.send.mockReturnValue(of({ data: [
      { id: 'camera-registry-1', cameraId: 'camera-1', tenantId: 'tenant-a', agentId: 'agent-1', siteId: 'site-1' },
      { id: 'camera-registry-2', cameraId: 'camera-1', tenantId: 'tenant-a', agentId: 'agent-1', siteId: 'site-1' },
    ], meta: { page: 1, limit: 2 } }));
    await expect(ambiguous.service.materialize(input)).rejects.toThrow('ambiguous'); expect(ambiguous.rows.size).toBe(0);
    const conflict = createService(); await conflict.service.materialize(input);
    await expect(conflict.service.materialize({ ...input, ts: input.ts + 1 })).rejects.toThrow('conflicts');
    const row = conflict.rows.get(input.sourceEventId)!; (row.policyEvaluation as Record<string, unknown>).outcome = 'invented';
    await expect(conflict.service.materialize(input)).rejects.toThrow('Invalid retained');
  });

  it('resolves only the exact canonical/local reference with an optional agent and refuses unrelated or inconsistent replies', async () => {
    for (const [cameraId, agentId] of [['camera-1', 'agent-1'], ['camera-registry-1', undefined]]) {
      const f = createService();
      await f.service.materialize({ ...input, cameraId, agentId });
      expect(f.topologyClient.send).toHaveBeenCalledTimes(1);
      expect(f.topologyClient.send).toHaveBeenCalledWith({ cmd: 'cameras.list' }, expect.objectContaining({
        tenantId: 'tenant-a', query: { page: 1, limit: 2, cameraRef: cameraId, ...(agentId ? { agentId } : {}) },
      }));
    }
    const unrelated = createService();
    unrelated.topologyClient.send.mockReturnValue(of({ data: [{ id: 'unrelated-id', cameraId: 'unrelated-local',
      tenantId: 'tenant-a', agentId: 'agent-1', siteId: 'site-1' }], meta: { page: 1, limit: 2 } }));
    await expect(unrelated.service.materialize(input)).rejects.toThrow('malformed');
    expect(unrelated.rows.size).toBe(0);
    const invalidMeta = createService();
    invalidMeta.topologyClient.send.mockReturnValue(of({ data: [], meta: { page: 1, limit: 200 } }));
    await expect(invalidMeta.service.materialize(input)).rejects.toThrow('Invalid bounded');
    expect(invalidMeta.rows.size).toBe(0);
  });
});
