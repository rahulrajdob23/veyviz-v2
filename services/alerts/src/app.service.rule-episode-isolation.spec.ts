import { AlertsWorkspaceStore } from './services/alerts-workspace.store';
import { AlertsLedgerFactsService } from './services/alerts-ledger-facts.service';
import { AlertsTriageService } from './services/alerts-triage.service';
// Cloud Build isolated transactional Mongo only; no provider effects or staging database access.
import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import { from, of } from 'rxjs';
import { AppService } from './app.service';
import { AlertEntity, AlertSchema } from './models/alert.model';
import { AlertTypeEntity, AlertTypeSchema } from './models/alert-type.model';
import { CameraEntity, CameraSchema } from './models/camera.model';
import { ZoneEntity, ZoneSchema } from './models/zone.model';
import { AgentEntity, AgentSchema } from './models/agent.model';
import { AlertIncidentEntity, AlertIncidentSchema } from './models/alert-incident.model';
import { AlertsIncidentJournalEntity, AlertsIncidentJournalSchema, AlertsIncidentJournalCursorEntity, AlertsIncidentJournalCursorSchema } from './models/alerts-incident-journal.model';
import { AlertsIncidentChangeEntity, AlertsIncidentChangeSchema, AlertsIncidentChangeCursorEntity, AlertsIncidentChangeCursorSchema } from './models/alerts-incident-change.model';
import { AlertTriageGenerationEntity, AlertTriageGenerationSchema, AlertTriageReceiptEntity, AlertTriageReceiptSchema } from './models/alert-triage.model';
import { LedgerFactDispatcher } from '../../operations-ledger/src/services/ledger-fact-dispatcher';
import { AlertsTriageProjectionService } from '../../operations-ledger/src/alerts-triage-projection.service';
import { OperationsLedgerService } from '../../operations-ledger/src/operations-ledger.service';
import { OperationsAlertTriageTenantFenceEntity, OperationsAlertTriageTenantFenceSchema } from '../../operations-ledger/src/models/operations-alert-triage-tenant-fence.model';
import { OperationsLedgerOutboxEventEntity, OperationsLedgerOutboxEventSchema } from '../../operations-ledger/src/models/operations-ledger-outbox-event.model';
import { OperationsAlertTriageTransitionEntity, OperationsAlertTriageTransitionSchema } from '../../operations-ledger/src/models/operations-alert-triage-transition.model';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALERTS_OUTBOX_MODEL, AlertsOutboxStore, AlertsWorkflowOutboxSchema } from './workflow/alerts-outbox.store';
import { AlertsIncidentJournalService } from './services/alerts-incident-journal.service';
import { AlertsIncidentChangesService } from './services/alerts-incident-changes.service';
import { AlertTypesService } from './services/alert-types.service';
import { RuleEpisodeOpenSchema, ruleEpisodeEventId, ruleEpisodeHash } from './dto/rule-episode.dto';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri ? describe : describe.skip)('I1 canonical camera episode owner isolation', () => {
  const dbName = `i1_episode_${randomUUID().replaceAll('-', '')}`;
  let connection: Connection, owner: AppService;
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
  const notify = jest.fn().mockResolvedValue(undefined);
  const model = (name: string) => connection.model<Record<string, any>>(name);
  const opening = (registryId = 'registry-a', tenantId = 'tenant-a') => RuleEpisodeOpenSchema.parse({
    tenantId, registryId, ruleId: 'shared-rule', episodeId: `ep-camera-${registryId}`, cameraId: `display-${registryId}`,
    siteId: 'site-a', ruleRevisionId: 'original-revision', ruleHash: 'original-hash', calibrationVersion: 1,
    geometryId: 'geometry-a', geometryRevisionId: 'geometry-revision', geometryHash: 'geometry-hash',
    alertTypeKey: 'i1-fixture', openedAt: new Date(Date.now() - 5000).toISOString(), sourceEventId: `open-${registryId}`,
    measurementBindingIds: ['count'], measuredEvidence: { occupancy: 10 },
  });
  const observation = (input: ReturnType<typeof opening>, registryId: string | undefined = input.registryId) => ({
    tenantId: input.tenantId, ruleId: input.ruleId, episodeId: input.episodeId,
    ...(registryId === undefined ? {} : { registryId }), sourceEventId: `observe-${input.registryId}`,
    occurredAt: new Date(Date.parse(input.openedAt) + 1000).toISOString(), measuredEvidence: { occupancy: 12 },
  });
  const closing = (input: ReturnType<typeof opening>) => ({ tenantId: input.tenantId,
    registryId: input.registryId, ruleId: input.ruleId, episodeId: input.episodeId,
    closedAt: new Date(Date.parse(input.openedAt) + 2000).toISOString(), reason: 'condition_cleared' as const,
    sourceEventId: `close-${input.registryId}` });
  const makeOwner = () => Object.assign(Object.create(AppService.prototype), {
    alertModel: model(AlertEntity.name), incidentModel: model(AlertIncidentEntity.name),
    triageGenerationModel: model(AlertTriageGenerationEntity.name), cameraModel: model(CameraEntity.name),
    zoneModel: model(ZoneEntity.name), agentModel: model(AgentEntity.name),
    alertTypes: new AlertTypesService(model(AlertTypeEntity.name) as never),
    incidentJournal: new AlertsIncidentJournalService(model(AlertsIncidentJournalEntity.name) as never, model(AlertsIncidentJournalCursorEntity.name) as never),
    incidentChanges: new AlertsIncidentChangesService(model(AlertsIncidentChangeEntity.name) as never,
      model(AlertsIncidentChangeCursorEntity.name) as never, model(AlertEntity.name) as never),
    alertsOutbox: new AlertsOutboxStore(model(ALERTS_OUTBOX_MODEL) as never),
    topologyClient: { send: (pattern: { cmd: string }, payload: { tenantId: string }) => of({ tenantId: payload.tenantId,
      items: pattern.cmd === 'cameras.registry' ? ['registry-a', 'registry-b'].map(id => ({ id,
        tenantId: payload.tenantId, cameraId: `display-${id}`, agentId: 'floor-a', siteId: 'site-a', name: id, permitted: true })) :
        pattern.cmd === 'sites.list' ? [{ id: 'site-a', tenantId: payload.tenantId, name: 'Site' }] :
          pattern.cmd === 'agents.list' ? [{ id: 'floor-a', tenantId: payload.tenantId, siteId: 'site-a', name: 'Floor' }] : [] }) },
    notifier: { notify }, storage: { isEnabled: () => false }, watchlistEvents: {}, redis: null,
    signedUrlCache: new Map(), logger: { log: jest.fn(), warn: jest.fn(), verbose: jest.fn() },
  }) as AppService;

  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName }).asPromise();
    const hello = await connection.db!.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('I1 requires transactional Mongo');
    connection.model(AlertEntity.name, AlertSchema);
    connection.model(AlertTypeEntity.name, AlertTypeSchema);
    connection.model(CameraEntity.name, CameraSchema);
    connection.model(ZoneEntity.name, ZoneSchema);
    connection.model(AgentEntity.name, AgentSchema);
    connection.model(AlertIncidentEntity.name, AlertIncidentSchema);
    connection.model(AlertsIncidentJournalEntity.name, AlertsIncidentJournalSchema);
    connection.model(AlertsIncidentJournalCursorEntity.name, AlertsIncidentJournalCursorSchema);
    connection.model(AlertsIncidentChangeEntity.name, AlertsIncidentChangeSchema);
    connection.model(AlertsIncidentChangeCursorEntity.name, AlertsIncidentChangeCursorSchema);
    connection.model(AlertTriageGenerationEntity.name, AlertTriageGenerationSchema);
    connection.model(AlertTriageReceiptEntity.name, AlertTriageReceiptSchema);
    connection.model(OperationsLedgerOutboxEventEntity.name, OperationsLedgerOutboxEventSchema);
    connection.model(OperationsAlertTriageTenantFenceEntity.name, OperationsAlertTriageTenantFenceSchema);
    connection.model(OperationsAlertTriageTransitionEntity.name, OperationsAlertTriageTransitionSchema);
    connection.model(ALERTS_OUTBOX_MODEL, AlertsWorkflowOutboxSchema);
    await Promise.all(Object.values(connection.models).map(value => value.init()));
    process.env.INTERNAL_SERVICE_TOKEN = 'synthetic-i1-fixture';
  }, 30000);
  beforeEach(async () => {
    notify.mockClear();
    await Promise.all(Object.values(connection.models).map(value => value.deleteMany({})));
    await connection.collection('alerts_daily').deleteMany({});
    await model(AlertTypeEntity.name).create(['tenant-a', 'tenant-b'].map(tenantId => ({ tenantId,
      key: 'i1-fixture', label: 'I1 fixture', category: 'suspicious', defaultSeverity: 'high', enabled: true })));
    owner = makeOwner();
  });
  afterAll(async () => {
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
    if (connection) {
      if (connection.name !== dbName || !/^i1_episode_[a-f0-9]{32}$/.test(dbName)) throw new Error('Foreign fixture cleanup refused');
      await connection.dropDatabase(); await connection.close();
    }
  });

  it('keeps A open with only A evidence after both open, restart/lost ACK, B observe and B close', async () => {
    const a = opening(), b = opening('registry-b');
    const aReceipt = await owner.openRuleEpisode(a), bReceipt = await owner.openRuleEpisode(b);
    expect(aReceipt.data.incidentId).not.toBe(bReceipt.data.incidentId);
    const restarted = makeOwner();
    expect((await restarted.openRuleEpisode(a)).data).toMatchObject({ status: 'duplicate', incidentId: aReceipt.data.incidentId });
    const { registryId: _registry, ...compatibleObserve } = observation(a);
    await restarted.observeRuleEpisode(compatibleObserve);
    expect((await restarted.observeRuleEpisode(compatibleObserve)).data.status).toBe('duplicate');
    await restarted.observeRuleEpisode(observation(b));
    await restarted.closeRuleEpisode(closing(b));
    expect(await model(AlertIncidentEntity.name).findOne({ id: aReceipt.data.incidentId }).lean()).toMatchObject({
      status: 'active', cameraId: 'registry-a', registryId: 'registry-a', detectionCount: 2, ruleVersion: 'original-revision' });
    expect(await model(AlertIncidentEntity.name).findOne({ id: bReceipt.data.incidentId }).lean()).toMatchObject({ status: 'closed', detectionCount: 2 });
    expect(await model(AlertEntity.name).countDocuments({ incidentId: aReceipt.data.incidentId, cameraId: { $ne: 'registry-a' } })).toBe(0);
    await expect(owner.getIncidentDetail(aReceipt.data.incidentId, 'tenant-a', ['registry-b'])).rejects.toThrow();
    await expect(owner.getIncidentDetail(aReceipt.data.incidentId, 'tenant-b', ['registry-a'])).rejects.toThrow();
  });

  it('captures the actual source and opening edge in the original transaction; failed routing capture rolls every fact back', async () => {
    let fail = true;
    const captured: Array<{ eventId: string; incidentId: string; groupOpened: boolean }> = [];
    Object.assign(owner, { notificationSourceCapture: {
      captureInSession: async (session: import('mongoose').ClientSession, input: {
        tenantId: string; eventId: string; incidentId: string; groupOpened: boolean;
      }) => {
        expect(session.inTransaction()).toBe(true);
        const row = await model(AlertEntity.name).findOne({ tenantId: input.tenantId, id: input.eventId }).session(session).lean();
        expect(row).toMatchObject({ incidentId: input.incidentId, cameraId: 'registry-a' });
        expect(Number.isSafeInteger(row!.incidentJournalRevision) && row!.incidentJournalRevision > 0).toBe(true);
        await model(ALERTS_OUTBOX_MODEL).create([{ tenantId: input.tenantId, eventType: 'i4.source-capture.fixture',
          aggregateId: input.eventId, payload: input }], { session });
        if (fail) throw new Error('fixture failure after source routing intent');
        captured.push(input);
      },
    } });
    const source = opening();
    await expect(owner.openRuleEpisode(source)).rejects.toThrow('fixture failure after source routing intent');
    for (const name of [AlertEntity.name, AlertIncidentEntity.name, AlertsIncidentJournalEntity.name, ALERTS_OUTBOX_MODEL])
      expect(await model(name).countDocuments()).toBe(0);
    expect(await connection.collection('alerts_daily').countDocuments()).toBe(0);
    expect(notify).not.toHaveBeenCalled();
    fail = false;
    await owner.openRuleEpisode(source);
    await owner.openRuleEpisode(source);
    await owner.observeRuleEpisode(observation(source));
    expect(captured).toHaveLength(2);
    expect(captured.map(value => value.groupOpened)).toEqual([true, false]);
    expect(captured[0].incidentId).toBe(captured[1].incidentId);
    expect(captured[0].eventId).not.toBe(captured[1].eventId);
    expect(await model(ALERTS_OUTBOX_MODEL).countDocuments({ eventType: 'i4.source-capture.fixture' })).toBe(2);
  });

  it('commits and replays one owner-verified Ledger journal fact, refusing cross-camera and altered replay', async () => {
    const a = opening(); const opened = await owner.openRuleEpisode(a);
    const reference = await owner.verifiedRuleEpisodeOpening({ tenantId: a.tenantId, ruleId: a.ruleId, episodeId: a.episodeId, registryId: a.registryId, sourceEventId: a.sourceEventId });
    const journal = new AlertsIncidentJournalService(model(AlertsIncidentJournalEntity.name) as never, model(AlertsIncidentJournalCursorEntity.name) as never);
    const workspace = new AlertsWorkspaceStore(model(AlertTriageGenerationEntity.name) as never,
      model(AlertIncidentEntity.name) as never, model(AlertIncidentEntity.name) as never,
      model(AlertIncidentEntity.name) as never, model(AlertIncidentEntity.name) as never, model(ALERTS_OUTBOX_MODEL) as never);
    const facts = new AlertsLedgerFactsService(owner, journal, workspace);
    const input = { tenantId: a.tenantId, factId: 'fact-i5', incidentId: opened.data.incidentId, cameraId: a.registryId,
      opening: { ruleId: a.ruleId, episodeId: a.episodeId, registryId: a.registryId, openingAlertId: reference.openingAlertId, sourceEventId: a.sourceEventId },
      eventId: 'ledger-event', sourceEventIds: [a.sourceEventId], taskVersion: 3, eventType: 'operations.ledger.task.transition.v1',
      actorId: 'operator-a', occurredAt: Date.now(), action: 'resolve', evidenceRefs: { recordingId: 'recording-a' } };
    const first = await facts.accept(input);
    expect(await facts.accept(input)).toEqual(first);
    await expect(facts.accept({ ...input, cameraId: 'registry-b' })).rejects.toThrow('LEDGER_FACT_CAMERA_CONFLICT');
    await expect(facts.accept({ ...input, actorId: 'different-actor' })).rejects.toThrow('LEDGER_FACT_JOURNAL_CONFLICT');
    const rows = await model(AlertsIncidentJournalEntity.name).find({ tenantId: a.tenantId, type: input.eventType }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ incidentId: opened.data.incidentId, cameraId: a.registryId, actorId: 'operator-a', action: 'resolve' });
    await journal.append({ tenantId: a.tenantId, sourceEventId: 'unverified-lookalike', incidentId: opened.data.incidentId,
      cameraId: a.registryId, occurredAt: Date.now(), type: input.eventType, severity: 'high' });
    const visible = await journal.readIncidentLedgerFacts(a.tenantId, opened.data.incidentId, a.registryId);
    expect(visible).toHaveLength(1);
    expect(visible[0]).toMatchObject({ actorId: 'operator-a', action: 'resolve', hasEvidence: true });
    expect(await journal.readIncidentLedgerFacts(a.tenantId, opened.data.incidentId, 'registry-b')).toEqual([]);

  });

  it('blocks a late Ledger projection and rejects an ambiguous actual owner opening', async () => {
    const a = opening(); const opened = await owner.openRuleEpisode(a);
    const incidents = model(AlertIncidentEntity.name), receipts = model(AlertTriageReceiptEntity.name);
    const generations = model(AlertTriageGenerationEntity.name), workflow = model(ALERTS_OUTBOX_MODEL);
    const workspace = new AlertsWorkspaceStore(generations as never, incidents as never, receipts as never,
      incidents as never, incidents as never, workflow as never);
    const triage = new AlertsTriageService(incidents as never, receipts as never, generations as never, workflow as never, workspace, owner);
    const scope = { tenantId: a.tenantId, incidentId: opened.data.incidentId, actorId: 'operator-a', allowedCameraIds: [a.registryId] };
    await triage.transition({ ...scope, targetStatus: 'acknowledged', expectedVersion: 0, idempotencyKey: 'ack-i5' });
    await triage.transition({ ...scope, targetStatus: 'resolved', expectedVersion: 1, idempotencyKey: 'resolve-i5' });
    const events = await receipts.find({ tenantId: a.tenantId }).sort({ triageVersion: 1 }).lean();
    expect(events).toHaveLength(2);
    expect(events[0].event.opening).toEqual(events[1].event.opening);
    const projections = model(OperationsAlertTriageTransitionEntity.name), outbox = model(OperationsLedgerOutboxEventEntity.name);
    for (const row of events) await projections.create({ tenantId: a.tenantId, transitionId: row.transitionId,
      incidentId: opened.data.incidentId, cameraId: a.registryId, triageVersion: row.triageVersion,
      occurredAt: row.event.occurredAt, payloadDigest: row.transitionId, event: row.event });
    const factType = 'operations.ledger.task.transition.v1';
    await outbox.create({ id: 'race-i5', tenantId: a.tenantId, eventId: 'race-i5', eventType: factType,
      sourceService: 'operations-ledger', direction: 'outbound', idempotencyKey: 'race-i5', status: 'pending',
      availableAt: new Date(0), envelope: { tenantId: a.tenantId, eventId: 'race-i5', eventType: factType,
        cameraId: a.registryId, sourceEventIds: [a.sourceEventId], actorId: 'operator-a', taskVersion: 2, action: 'resolve', occurredAt: Date.now() } });
    const journal = new AlertsIncidentJournalService(model(AlertsIncidentJournalEntity.name) as never, model(AlertsIncidentJournalCursorEntity.name) as never);
    const facts = new AlertsLedgerFactsService(owner, journal, workspace);
    let sent: any; const attempts: any[] = [];
    let release!: () => void, remoteFinished!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const remoteDone = new Promise<void>(resolve => { remoteFinished = resolve; });
    const projection = new AlertsTriageProjectionService(projections as never, model(OperationsAlertTriageTenantFenceEntity.name) as never, new OperationsLedgerService({} as never));
    const directory = mkdtempSync(join(tmpdir(), 'i5-owner-')); const token = join(directory, 'token');
    const previous = process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE;
    const previousInternal = process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const previousEnabled = process.env.LEDGER_FACT_RESERVATIONS_ENABLED;
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.LEDGER_FACT_RESERVATIONS_ENABLED = 'true';
    writeFileSync(token, 'fixture-token'); process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE = token;
    try {
      const dispatcher = new LedgerFactDispatcher(outbox as never, projections as never) as any;
      dispatcher.client = { send: (_pattern: unknown, request: any) => from((async () => {
        sent = request.body; attempts.push(request.body);
        await expect(projection.project({ tenantId: a.tenantId, internalToken: 'synthetic-i1-fixture', body: {
          ...events[0].event, transitionId: 'late-conflict', incidentId: 'other-incident',
          opening: { ...events[0].event.opening, episodeId: 'other-episode' },
        } })).rejects.toBeDefined();
        await expect(projection.purgeTenant(a.tenantId)).rejects.toThrow('alert_triage_purge_delivery_unresolved');
        if (attempts.length === 1) await held;
        const receipt = await facts.accept(request.body);
        if (attempts.length === 1) remoteFinished();
        return receipt;
      })()) };
      const now = new Date();
      expect(await dispatcher.dispatchOne(now)).toBe(false);
      expect((await outbox.findOne({ tenantId: a.tenantId }).lean())?.ledgerFactDelivery.state).toBe('reserved');
      process.env.LEDGER_FACT_RESERVATIONS_ENABLED = 'false';
      release(); await remoteDone;
      expect(await dispatcher.dispatchOne(new Date(now.getTime() + 61000))).toBe(true);
      expect(attempts).toHaveLength(2); expect(attempts[1]).toEqual(attempts[0]);
      expect(await facts.accept(sent)).toMatchObject({ accepted: true, factId: 'race-i5' });
      expect(await model(AlertsIncidentJournalEntity.name).countDocuments({ tenantId: a.tenantId, type: factType })).toBe(1);
      const stored = await model(AlertEntity.name).findOne({ id: ruleEpisodeEventId(a, 'open') }).lean();
      const { _id: _originalId, ...copy } = stored!;
      await model(AlertEntity.name).create({ ...copy, id: 'ambiguous-opening', dedupeKey: 'ambiguous-opening' });
      await expect(facts.accept({ ...sent, factId: 'after-owner-conflict' })).rejects.toThrow(/ambiguous/);
      expect(await model(AlertsIncidentJournalEntity.name).countDocuments({ tenantId: a.tenantId, type: factType })).toBe(1);
    } finally {
      if (previous === undefined) delete process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE; else process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE = previous;
      if (previousInternal === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = previousInternal;
      if (previousEnabled === undefined) delete process.env.LEDGER_FACT_RESERVATIONS_ENABLED; else process.env.LEDGER_FACT_RESERVATIONS_ENABLED = previousEnabled;
      rmSync(directory, { recursive: true, force: true });
    }
  }, 60000);

  it('returns an opening reference only after validating the owner provenance and source', async () => {
    const a = opening(); const receipt = await owner.openRuleEpisode(a);
    const reference = { tenantId: a.tenantId, ruleId: a.ruleId, episodeId: a.episodeId,
      registryId: a.registryId, sourceEventId: a.sourceEventId };
    await expect(owner.verifiedRuleEpisodeOpening(reference)).resolves.toMatchObject({
      incidentId: receipt.data.incidentId, cameraId: a.registryId, sourceEventId: a.sourceEventId });
    await expect(owner.verifiedRuleEpisodeOpening({ ...reference, sourceEventId: 'unrelated' })).rejects.toThrow(/source does not match/);
    await expect(owner.verifiedRuleEpisodeOpening({ ...reference, registryId: 'registry-b' })).rejects.toThrow(/provenance conflicts/);
    await expect(owner.verifiedRuleEpisodeOpening({ ...reference, tenantId: 'tenant-b' })).rejects.toThrow();
  });

  it('denies mismatched camera, tenant and immutable content before adding evidence or closing', async () => {
    const a = opening(); await owner.openRuleEpisode(a);
    await expect(owner.observeRuleEpisode(observation(a, 'registry-b'))).rejects.toThrow(/provenance conflicts/);
    await expect(owner.closeRuleEpisode({ ...closing(a), registryId: 'registry-b' })).rejects.toThrow(/provenance conflicts/);
    await expect(owner.observeRuleEpisode({ ...observation(a), tenantId: 'tenant-b' })).rejects.toThrow(/not known/);
    await expect(owner.openRuleEpisode({ ...a, measuredEvidence: { occupancy: 11 } })).rejects.toThrow(/conflicts/);
    const first = observation(a); await owner.observeRuleEpisode(first);
    expect((await owner.observeRuleEpisode(first)).data.status).toBe('duplicate');
    await expect(owner.observeRuleEpisode({ ...first, measuredEvidence: { occupancy: 13 } })).rejects.toThrow(/conflicts/);
    await owner.closeRuleEpisode(closing(a));
    expect((await owner.closeRuleEpisode(closing(a))).data.status).toBe('duplicate');
    await expect(owner.closeRuleEpisode({ ...closing(a), sourceEventId: 'changed' })).rejects.toThrow(/conflicts/);
    expect(await model(AlertEntity.name).countDocuments({})).toBe(2);
  });

  it('replays committed legacy namespaces and hashes without backfill; quarantines unverified openings', async () => {
    const a = { ...opening(), episodeId: 'legacy-episode' }; const receipt = await owner.openRuleEpisode(a);
    const legacyIdentity = { tenantId: a.tenantId, ruleId: a.ruleId, episodeId: a.episodeId };
    const oldId = ruleEpisodeEventId(legacyIdentity, 'open');
    await model(AlertIncidentEntity.name).updateOne({ id: receipt.data.incidentId }, { $unset: { registryId: 1 }, $set: { sourceEventIds: [oldId] } });
    expect((await owner.openRuleEpisode(a)).data.status).toBe('duplicate');
    const { registryId: _registry, ...legacyObserve } = observation(a);
    await owner.observeRuleEpisode(legacyObserve);
    expect((await makeOwner().observeRuleEpisode(legacyObserve)).data.status).toBe('duplicate');
    expect(await model(AlertEntity.name).findOne({ id: ruleEpisodeEventId(legacyIdentity, 'observe', legacyObserve.sourceEventId) }).lean()).toMatchObject({ ruleEpisodePayloadHash: ruleEpisodeHash(legacyObserve) });
    const { registryId: _closeRegistry, ...legacyClose } = closing(a);
    await owner.closeRuleEpisode(legacyClose);
    expect((await owner.closeRuleEpisode(legacyClose)).data.status).toBe('duplicate');
    await model(AlertEntity.name).updateOne({ id: oldId }, { $set: { ruleEpisodePayloadHash: 'unverified' } });
    const calls = notify.mock.calls.length;
    await expect(owner.observeRuleEpisode({ ...legacyObserve, sourceEventId: 'unverified' })).rejects.toThrow(/provenance conflicts/);
    expect(notify).toHaveBeenCalledTimes(calls);
  });

  it('refuses ambiguous committed owner openings without emitting effects', async () => {
    const a = opening(); await owner.openRuleEpisode(a);
    const stored = await model(AlertEntity.name).findOne({ id: ruleEpisodeEventId(a, 'open') }).lean();
    const { _id: _originalId, ...copy } = stored!;
    await model(AlertEntity.name).create({ ...copy, id: 'ambiguous-opening', dedupeKey: 'ambiguous-opening' });
    const calls = notify.mock.calls.length;
    await expect(owner.observeRuleEpisode(observation(a))).rejects.toThrow(/ambiguous/);
    await expect(owner.closeRuleEpisode(closing(a))).rejects.toThrow(/ambiguous/);
    expect(notify).toHaveBeenCalledTimes(calls);
  });

  it('keeps repeated camera/rule/episode/source IDs in separate tenants', async () => {
    const a = opening(), b = { ...a, tenantId: 'tenant-b' };
    const first = await owner.openRuleEpisode(a), other = await owner.openRuleEpisode(b);
    expect(first.data.incidentId).not.toBe(other.data.incidentId);
    await owner.closeRuleEpisode(closing(b));
    expect(await model(AlertIncidentEntity.name).findOne({ id: first.data.incidentId }).lean()).toMatchObject({ tenantId: 'tenant-a', status: 'active' });
    expect(await model(AlertIncidentEntity.name).findOne({ id: other.data.incidentId }).lean()).toMatchObject({ tenantId: 'tenant-b', status: 'closed' });
  });
});
