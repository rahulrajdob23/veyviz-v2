import { ticketingFixtureEnvelopeHash, ticketingNotificationFixture, ticketingNotificationHeld } from './response-policy/ticketing-notification-isolation';
import { AppService } from './app.service';
import { RESPONSE_POLICY_MODEL } from './response-policy/response-policy.store';

/**
 * An alert could be saved and then never sent, permanently: anything between
 * the save and handleAlert could throw, and both duplicate paths returned the
 * same { id } shape as a real create without ever notifying. No delivery job
 * row was written, so the outbox poller had nothing to retry.
 */
describe('AppService.create re-drives notification for an already-stored alert', () => {
  const TS = 1_700_000_000_000;
  const client = {};
  const activeSession = () => ({ client, inTransaction: () => true });

  const leanExec = (value: unknown) => ({
    lean: () => ({ exec: async () => value }),
  });

  const storedAlert = (overrides: Record<string, unknown> = {}) => ({
    _id: { toString: () => 'mongo-1' },
    id: 'alert-1',
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    cameraName: 'Front Door',
    ts: TS,
    type: 'intrusion',
    category: 'suspicious',
    severity: 'high',
    payload: { note: 'stored payload' },
    alertTags: ['stored-tag'],
    notifications: { email: ['owner@example.com'] },
    ...overrides,
  });

  const buildService = (options: {
    findOneResults: unknown[];
    saveError?: unknown;
    saveErrors?: unknown[];
    session?: any;
    connection?: any;
    incidentModel?: any;
    incidentJournal?: any;
    camera?: Record<string, unknown>;
    mediaWinner?: Record<string, unknown>;
  }) => {
    const dailyUpdateOne = jest.fn(async () => undefined);
    const findOne = jest.fn(() => leanExec(options.findOneResults.shift()));
    const findOneAndUpdate = jest.fn((..._args: unknown[]) => leanExec(options.mediaWinner));
    const saved: Record<string, unknown>[] = [];
    const saveOptions: unknown[] = [];
    const saveOperations: string[] = [];
    const saveDocuments: Array<Record<string, any>> = [];

    function AlertModel(this: Record<string, unknown>, doc: any) {
      Object.assign(this, doc);
      this._id = { toString: () => 'mongo-1' };
      this.isNew = true;
      this.toObject = () => ({ ...doc });
      this.save = jest.fn(async (saveOption?: unknown) => {
        saveOptions.push(saveOption);
        const nextSaveError = options.saveErrors?.shift();
        if (nextSaveError) throw nextSaveError;
        if (options.saveError) throw options.saveError;
        saveOperations.push(this.isNew ? 'insert' : 'update');
        saveDocuments.push(this);
        saved.push(this);
        this.isNew = false;
      });
    }
    (AlertModel as any).findOne = findOne;
    (AlertModel as any).findOneAndUpdate = findOneAndUpdate;
    (AlertModel as any).db = Object.assign(
      {
        collection: jest.fn(() => ({ updateOne: dailyUpdateOne })),
        getClient: () => client,
        model: (name: string) => {
          if (name !== RESPONSE_POLICY_MODEL) throw new Error(`Unexpected fixture model ${name}`);
          return { exists: () => ({ session: async () => null }) };
        },
        ...(options.session
          ? { startSession: jest.fn(async () => options.session) }
          : {}),
      },
      options.connection,
    );

    const cameraModel = {
      find: () => ({limit: () => ({lean: async () => [{_id:'camera-row',tenantId:'tenant-a',id:'cam-1',cameraId:'cam-1',permitted:true,name:'Front Door',...options.camera}]})}),
      findOne: () => ({
        lean: async () => ({ id: 'cam-1', name: 'Front Door', ...options.camera }),
      }),
    };
    const emptyModel = { findOne: () => ({ lean: async () => null }) };
    const alertTypes = {
      resolve: async () => ({
        category: 'suspicious',
        alertTags: [],
        thresholds: {},
        defaultSeverity: 'high',
        notifications: { email: ['taxonomy-today@example.com'] },
      }),
      resolveSeverity: jest.fn(() => 'high'),
      loadDefaults: async () => undefined,
    };
    const storage = { isEnabled: () => false };
    const notifier = { notify: jest.fn(async () => undefined) };

    const service = new AppService(
      AlertModel as any,
      cameraModel as any,
      emptyModel as any,
      emptyModel as any,
      alertTypes as any,
      storage as any,
      notifier as any,
      {} as any,
      undefined,
      options.incidentModel,
      options.incidentJournal,
    );
    // This suite isolates catalog/redrive behavior. Native grant verification and
    // transactional consumption are exercised by alert-media-upload-grant.mongo.spec.
    const mediaUploads = {
      verify: jest.fn(async (tenantId: string, alertId: string, cameraId: string, siteId?: string, kind?: string) => ({
        grant: { id: kind === 'alertRecording' ? 'clip-grant' : '00000000-0000-4000-8000-000000000001', tenantId, alertId, cameraId, siteId: siteId ?? 'site-a' },
        reference: { owner: 'alerts', provider: 'gcs', tenantId, cameraId, bucketName: 'owned-alerts',
          objectKey: `tenants/${tenantId}/alerts/${alertId}/grant/${kind === 'alertRecording' ? 'clip.mp4' : 'snapshot.jpg'}`, version: '1' },
        fingerprint: 'fixture-owner-capture', contentType: kind === 'alertRecording' ? 'video/mp4' : 'image/jpeg', sizeBytes: 3, md5Base64: 'kAFQmDzST7DWlj99KOF/cg==',
      })),
      consume: jest.fn(async (_upload: unknown, _session: unknown) => undefined),
    };
    Reflect.set(service, 'mediaUploads', mediaUploads);

    const handleAlert = jest
      .spyOn(service, 'handleAlert')
      .mockResolvedValue({ acknowledged: true, alertId: 'alert-1' } as never);

    return {
      service,
      handleAlert,
      dailyUpdateOne,
      findOne,
      findOneAndUpdate,
      saved,
      saveOptions,
      saveOperations,
      saveDocuments,
      alertTypes,
      mediaUploads,
    };
  };

  const dto = () =>
    ({
      id: 'alert-1',
      cameraId: 'cam-1',
      ts: TS,
      type: 'intrusion',
      payload: { note: 'incoming payload' },
    }) as never;
  const ownerMedia = { snapshotUpload: { uploadGrantId: '00000000-0000-4000-8000-000000000001' } };

  beforeEach(() => {
    process.env.WATCHLIST_REDIS_URL = '';
    process.env.NODE_ENV = 'test';
  });

  it('rejects external media without an owner pointer before reading or writing alert facts', async () => {
    const f = buildService({ findOneResults: [null] });
    await expect(f.service.create(dto(), 'tenant-a', undefined, 'external')).rejects.toThrow('external alert media requires an owner upload reference');
    expect(f.findOne).not.toHaveBeenCalled(); expect(f.mediaUploads.verify).not.toHaveBeenCalled();
    expect(f.saved).toHaveLength(0); expect(f.dailyUpdateOne).not.toHaveBeenCalled();
  });

  it('binds an admitted detection box and time offset to the verified clip transaction', async () => {
    const session = activeSession();
    const f = buildService({ findOneResults: [null], camera: { siteId: 'site-a' },
      connection: { transaction: async (operation: (session: object) => Promise<unknown>) => operation(session) } });
    Object.assign(f.alertTypes, { resolveCatalogSelection: jest.fn().mockResolvedValue(null) });
    const frame = { atUtc: TS, box: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 }, clipOffsetMs: 50 };
    const input = { ...(dto() as any), ...ownerMedia, alertRecordingUpload: { uploadGrantId: 'clip-grant' },
      payload: { note: 'keep', recordingFrame: frame } };
    const preflight = await f.service.preflightAlertIngestCamera('tenant-a', input, 'a'.repeat(64));
    await f.service.create(input, 'tenant-a', undefined, 'external', undefined, { ...preflight, principalType: 'client', principalId: 'client-a' });
    expect(f.mediaUploads.verify).toHaveBeenCalledWith('tenant-a', 'alert-1', 'cam-1', 'site-a', 'alertRecording',
      input.alertRecordingUpload, expect.arrayContaining([frame]));
    expect(f.mediaUploads.consume).toHaveBeenCalledWith(expect.objectContaining({ grant: expect.objectContaining({ id: 'clip-grant' }) }), session);
    expect(f.saved[0].recordingFrameEvidence).toEqual({ grantId: 'clip-grant', objectVersion: '1', frame });
    expect(f.saved[0].payload).toMatchObject({ note: 'keep' });
    expect(f.saved[0].payload).not.toHaveProperty('recordingFrame');
  });

  it('rejects conflicting external AI-rule catalog mappings before an alert is written', async () => {
    const f = buildService({ findOneResults: [null] });
    await expect(f.service.create({ ...(dto() as any), ...ownerMedia, type:'custom', alertTypeKey:'custom',
      payload:{aiRule:{alertTypeKey:'different'}} }, 'tenant-a', undefined, 'external'))
      .rejects.toThrow('Alert type does not match the saved AI rule mapping');
    expect(f.saved).toHaveLength(0);
    expect(f.dailyUpdateOne).not.toHaveBeenCalled();
    expect(f.mediaUploads.verify).not.toHaveBeenCalled();
  });

  it('passes the selected raw revision for a camera-admitted external custom event with matching AI metadata', async () => {
    const session={withTransaction:jest.fn(async(operation:()=>Promise<unknown>)=>operation())};
    const connection={transaction:jest.fn(async(operation:(session:unknown)=>Promise<unknown>)=>session.withTransaction(()=>operation(session)))};
    const f=buildService({findOneResults:[null],connection,camera:{siteId:'site-a'}});
    const selection={definition:{tenantId:'tenant-a',key:'custom',label:'Custom',category:'operational',defaultSeverity:'high'},
      revision:'a'.repeat(64),context:{cameraId:'cam-1',siteId:'site-a'}};
    const resolveCatalogSelection=jest.fn().mockResolvedValue(selection);
    Object.assign(f.alertTypes,{resolveCatalogSelection});
    const capture={captureInSession:jest.fn().mockResolvedValue({status:'captured',trigger:{kind:'fixture'}}),process:jest.fn().mockResolvedValue(undefined)};
    (f.service as any).notificationSourceCapture=capture;
    jest.spyOn(f.service as any,'linkAlertToIncident').mockResolvedValue({id:'incident',groupOpened:true,shouldNotify:false});
    const input={...(dto() as any),...ownerMedia,type:'custom',alertTypeKey:'custom',payload:{aiRule:{alertTypeKey:'custom'}}};
    const preflight=await f.service.preflightAlertIngestCamera('tenant-a',input,'a'.repeat(64));
    await f.service.create(input,'tenant-a',undefined,'external',undefined,{...preflight,principalType:'client',principalId:'client-a'});
    expect(resolveCatalogSelection).toHaveBeenCalledWith('tenant-a','custom',{cameraId:'cam-1',siteId:'site-a'});
    expect(capture.captureInSession).toHaveBeenCalledWith(session,expect.objectContaining({tenantId:'tenant-a',eventId:'alert-1',incidentId:'incident'}),
      {eligible:true,selection},expect.objectContaining({tenantId:'tenant-a',registryId:'cam-1',eventId:'alert-1',principalType:'client',principalId:'client-a',
        inputHash:preflight.inputHash,cameraIdentityHash:preflight.resolutionIdentityHash,occurredAtMs:TS,receivedAtMs:expect.any(Number)}));
    expect(f.mediaUploads.consume).toHaveBeenCalledWith(expect.objectContaining({ fingerprint: 'fixture-owner-capture' }), session);
    expect(f.saved[0].type).toBe('custom');expect(f.saved[0].category).toBe('operational');
  });

  it('isolates the reserved source at normal ingest and returns its durable receipt on retry', async () => {
    const session = activeSession();
    const retained = [null] as unknown[];
    const f = buildService({ findOneResults: retained, camera: { siteId: 'site-a' },
      connection: { transaction: async (operation: (session: object) => Promise<unknown>) => operation(session) } });
    const input = { ...(dto() as any), ...ownerMedia, type: 'custom', alertTypeKey: 'custom' };
    const selection = {
      definition: { id: 'catalog-item', key: 'custom', label: 'Custom', category: 'operational', defaultSeverity: 'high' },
      revision: 'a'.repeat(64), context: { cameraId: 'cam-1', siteId: 'site-a' },
    };
    Object.assign(f.alertTypes, { resolveCatalogSelection: jest.fn().mockResolvedValue(selection) });
    const preflight = await f.service.preflightAlertIngestCamera('tenant-a', input, 'c'.repeat(64));
    const admission = { ...preflight, principalType: 'client' as const, principalId: 'fixture-principal' };
    const body = { alertId: 'alert-1', type: 'custom', severity: 'high', category: 'operational', timestamp: TS,
      camera: { id: 'cam-1' }, floor: { id: 'agent-1' }, zone: { id: 'zone-1' },
      snapshot: { ...ownerMedia.snapshotUpload, sizeBytes: 3 } };
    const envelopeHash = ticketingFixtureEnvelopeHash('tenant-a', body);
    expect(envelopeHash).toMatch(/^[a-f0-9]{64}$/);
    const scope = { tenantId: 'tenant-a', siteId: 'site-a', registryId: 'cam-1', principalId: admission.principalId,
      eventId: 'alert-1', alertTypeRevision: selection.revision, bindingDigest: 'b'.repeat(64), expiresAtMs: Date.now() + 60_000 };
    const permit = { ...scope, envelopeHash, snapshotMd5Base64: 'kAFQmDzST7DWlj99KOF/cg==' };
    const link = jest.spyOn(f.service as any, 'linkAlertToIncident').mockResolvedValue({
      id: 'incident-1', status: 'active', groupOpened: true, shouldNotify: false,
    });
    const isolation = { principalId: admission.principalId, inputHash: preflight.inputHash,
      cameraIdentityHash: preflight.resolutionIdentityHash, incidentId: 'incident-1', decisionId: 'decision-1', originDigest: 'd'.repeat(64) };
    const capture = jest.fn(async () => {
      Object.assign(f.saved[0], { tenantId: permit.tenantId, incidentId: isolation.incidentId, ticketingNotificationIsolation: isolation });
      return { digest: isolation.originDigest };
    });
    const configured = { captureInSession: jest.fn(), process: jest.fn() };
    Object.assign(f.service, { ticketingNativeOpening: { capture }, notificationSourceCapture: configured });
    const workflow = jest.spyOn(f.service as any, 'ensureAlertWorkflowEvents').mockResolvedValue(undefined);
    const prior = process.env.ALERTS_TICKETING_NOTIFICATION_FIXTURE;
    try {
      process.env.ALERTS_TICKETING_NOTIFICATION_FIXTURE = JSON.stringify(permit);
      const ordinaryEffect = { exists: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }) };
      const alerts = ordinaryEffect as unknown as Parameters<typeof ticketingNotificationHeld>[0];
      expect(ticketingNotificationFixture(permit.eventId, permit.principalId, 'tenant-b')).toBeUndefined();
      await expect(ticketingNotificationHeld(alerts, 'tenant-b', permit.eventId)).resolves.toBe(false);
      expect(ordinaryEffect.exists).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-b', id: permit.eventId }));
      await expect(ticketingNotificationHeld(alerts, 'tenant-a', permit.eventId)).resolves.toBe(true);
      await expect(f.service.create(input, 'tenant-a', undefined, 'external', undefined,
        { ...admission, principalId: 'wrong-principal' })).rejects.toThrow('ticketing_notification_fixture_scope_conflict');
      await expect(f.service.create({ ...input, id: 'different-event' }, 'tenant-a', undefined, 'external', undefined, admission))
        .rejects.toThrow('ticketing_notification_fixture_scope_conflict');
      await expect(f.service.create(input, 'tenant-a', undefined, 'external', undefined, admission,
        { ...body, snapshot: { ...body.snapshot, uploadGrantId: '00000000-0000-4000-8000-000000000002' } }))
        .rejects.toThrow('ticketing_notification_fixture_upload_conflict');
      await expect(f.service.create(input, 'tenant-a', undefined, 'external', undefined, admission, { ...body, severity: 'medium' }))
        .rejects.toThrow('ticketing_notification_fixture_upload_conflict');
      expect(f.saved).toHaveLength(0);
      await expect(f.service.create(input, 'tenant-a', undefined, 'external', undefined, admission, body))
        .resolves.toEqual({ id: 'alert-1', incidentId: 'incident-1' });
      expect(link).toHaveBeenCalledWith(expect.anything(), 'alert-1', expect.anything(),
        expect.objectContaining({ suppressNotifications: true }), session);
      expect(capture).toHaveBeenCalledWith(session, expect.objectContaining({ principalId: admission.principalId }),
        selection, 'incident-1', { ...scope, inputHash: preflight.inputHash });
      delete process.env.ALERTS_TICKETING_NOTIFICATION_FIXTURE;
      retained.push(f.saved[0], f.saved[0]);
      await expect(f.service.create(input, 'tenant-a', undefined, 'external', undefined,
        { ...admission, principalId: 'wrong-principal' })).rejects.toThrow('ticketing_notification_fixture_replay_conflict');
      await expect(f.service.create(input, 'tenant-a', undefined, 'external', undefined, admission))
        .resolves.toEqual({ id: 'alert-1', incidentId: 'incident-1' });
      expect(capture).toHaveBeenCalledTimes(1);
      expect(f.dailyUpdateOne).toHaveBeenCalledTimes(1);
      expect(workflow).not.toHaveBeenCalled();
      expect(f.handleAlert).not.toHaveBeenCalled();
      expect(configured.captureInSession).not.toHaveBeenCalled();
      expect(configured.process).not.toHaveBeenCalled();
    } finally {
      if (prior === undefined) delete process.env.ALERTS_TICKETING_NOTIFICATION_FIXTURE;
      else process.env.ALERTS_TICKETING_NOTIFICATION_FIXTURE = prior;
    }
  });

  it.each([
    {catalogEligible:true,lostInsertRace:false},
    {catalogEligible:false,lostInsertRace:false},
    {catalogEligible:false,lostInsertRace:true},
  ])('rejects a conflicting generic replay (catalog eligible: $catalogEligible, lost insert race: $lostInsertRace)',async({catalogEligible,lostInsertRace})=>{
    const existing=storedAlert({type:'custom',siteId:'site-a'});
    const f=buildService({findOneResults:lostInsertRace?[null,existing]:[existing],camera:{siteId:'site-a'},
      connection:{transaction:async(operation:(session:object)=>Promise<unknown>)=>operation({})},
      saveError:lostInsertRace?Object.assign(new Error('E11000'),{code:11000}):undefined,
    });
    Object.assign(f.alertTypes,{resolveCatalogSelection:jest.fn().mockResolvedValue({
      definition:{id:'custom-id',tenantId:'tenant-a',key:'custom',category:'operational',defaultSeverity:'high'},
      revision:'a'.repeat(64),context:{cameraId:'cam-1',siteId:'site-a'},
    })});
    const capture={classifyReplay:jest.fn().mockResolvedValue({status:'unavailable'}),process:jest.fn()};
    (f.service as any).notificationSourceCapture=capture;
    const media=jest.spyOn(f.service as any,'fillMissingAlertMedia');
    const input={...(dto() as any),...ownerMedia,type:'custom',alertTypeKey:'custom',
      ...(!catalogEligible?{payload:{measurementRuleCounts:{}}}:{})};
    const preflight=await f.service.preflightAlertIngestCamera('tenant-a',input,'a'.repeat(64));
    await expect(f.service.create(input,'tenant-a',undefined,'external',undefined,{...preflight,principalType:'client',principalId:'client-a'}))
      .rejects.toThrow('generic_event_admission_replay_unavailable');
    expect(capture.classifyReplay).toHaveBeenCalledWith('tenant-a','alert-1','cam-1',expect.objectContaining({
      principalId:'client-a',inputHash:preflight.inputHash,
    }));
    expect(media).not.toHaveBeenCalled();expect(f.findOneAndUpdate).not.toHaveBeenCalled();
    expect(capture.process).not.toHaveBeenCalled();expect(f.handleAlert).not.toHaveBeenCalled();
    expect(f.dailyUpdateOne).not.toHaveBeenCalled();expect(f.saved).toHaveLength(0);
  });

  it('persists registry camera names before producer names and never writes floor/zone IDs as names', async () => {
    const f = buildService({ findOneResults: [null], camera: { name: 'Authoritative entrance', floorLabel: 'floor-internal-id', zoneLabel: 'zone-internal-id' } });
    await f.service.create({ ...(dto() as any), cameraName: 'Producer spoof', payload: { floorName: 'producer-floor', zoneName: 'geometry-internal-id' } }, 'tenant-a');
    expect(f.saved[0].cameraName).toBe('Authoritative entrance');
    expect(f.saved[0].floorName).toBeUndefined();
    expect(f.saved[0].zoneName).toBeUndefined();
    expect(f.saved[0].type).toBe('intrusion');
  });

  it.each([undefined, 'external'] as const)('does not let a new %s create body classify itself as a queue incident', async source => {
    const f = buildService({ findOneResults: [null], ...(source === 'external' ? { camera: { siteId: 'site-a' }, connection: { transaction: async (operation: (session: object) => Promise<unknown>) => operation(activeSession()) } } : {}) });
    await f.service.create({ ...(dto() as any), ...(source === 'external' ? ownerMedia : {}), type: 'ai_rule_queue_threshold', payload: {
      aiRule: { thresholdType: 'ai_rule_queue_threshold', metrics: { queueDepth: 6 } },
      queueProvenance: { version: 1, classification: 'verified_queue', evidenceSource: 'legacy_marker' },
    } }, 'tenant-a', undefined, source);
    expect(f.saved[0].queueProvenance).toMatchObject({ classification: 'unknown',
      reason: source === 'external' ? 'external_classification_unverified' : 'source_classification_unverified' });
    expect(f.saved[0]).toMatchObject({ originalEventType: 'ai_rule_queue_threshold', type: 'ai_rule_queue_threshold' });
    expect(f.handleAlert).toHaveBeenCalledTimes(1);
  });

  it('begins the empty owner epoch before saving the source, in the same create transaction', async () => {
    const session = activeSession(), connection = { transaction: async (fn: (session: unknown) => Promise<unknown>) => fn(session) };
    const { service, saved } = buildService({ findOneResults: [null], connection });
    const beginNewHistoryInSession = jest.fn(async (tenantId: string, value: unknown) => {
      expect(tenantId).toBe('tenant-a'); expect(value).toBe(session); expect(saved).toHaveLength(0);
    });
    (service as any).incidentChanges = { beginNewHistoryInSession };
    await service.create(dto(), 'tenant-a');
    expect(beginNewHistoryInSession).toHaveBeenCalledTimes(1); expect(saved).toHaveLength(1);
  });

  it('notifies an alert that was stored but never sent, using the stored row', async () => {
    const { service, handleAlert } = buildService({
      findOneResults: [storedAlert()],
    });
    (service as any).linkAlertToIncident = jest
      .fn()
      .mockResolvedValue({ id: 'incident-1' });

    const result = await service.create(dto(), 'tenant-a');

    expect(result).toEqual({ id: 'alert-1', incidentId: 'incident-1' });
    expect(handleAlert).toHaveBeenCalledTimes(1);
    const event = handleAlert.mock.calls[0][0] as Record<string, any>;
    expect(event.tenantId).toBe('tenant-a');
    expect(event.id).toBe('alert-1');
    // Routing replays what was persisted with the alert, not what the taxonomy
    // says today ('taxonomy-today@example.com').
    expect(event.notifications).toEqual({ email: ['owner@example.com'] });
    expect(event.alertTags).toEqual(['stored-tag']);
    expect(event.severity).toBe('high');
    expect(event.payload.note).toBe('stored payload');
  });

  it('uses the saved Alert Type severity and returns persisted facts for mapped rules', async () => {
    const saved = storedAlert({
      type: 'queue_alert',
      category: 'operational',
      severity: 'critical',
    });
    const { service, alertTypes } = buildService({ findOneResults: [saved] });
    const mappedDto = {
      id: 'alert-1',
      cameraId: 'cam-1',
      ts: TS,
      type: 'queue_alert',
      alertTypeKey: 'queue_alert',
      severity: 'low',
      payload: {
        aiRule: {
          alertTypeKey: 'queue_alert',
        },
      },
    } as never;

    await expect(service.create(mappedDto, 'tenant-a')).resolves.toEqual({
      id: 'alert-1',
      type: 'queue_alert',
      category: 'operational',
      severity: 'critical',
    });
    expect(alertTypes.resolveSeverity).toHaveBeenCalledWith(
      {},
      undefined,
      expect.objectContaining({ aiRule: { alertTypeKey: 'queue_alert' } }),
      'high',
    );
  });

  it('does not move the alerts_daily counter when the alert already exists', async () => {
    const { service, handleAlert, dailyUpdateOne } = buildService({
      findOneResults: [null, storedAlert()],
    });

    await service.create(dto(), 'tenant-a');
    await service.create(dto(), 'tenant-a');

    expect(handleAlert).toHaveBeenCalledTimes(2);
    expect(dailyUpdateOne).toHaveBeenCalledTimes(1);
  });

  it('notifies after losing the duplicate-key insert race without counting twice', async () => {
    const duplicateKeyError = Object.assign(new Error('E11000'), {
      name: 'MongoServerError',
      code: 11000,
    });
    const { service, handleAlert, dailyUpdateOne } = buildService({
      findOneResults: [null, storedAlert()],
      saveError: duplicateKeyError,
    });

    const result = await service.create(dto(), 'tenant-a');

    expect(result).toEqual({ id: 'alert-1' });
    expect(handleAlert).toHaveBeenCalledTimes(1);
    expect(dailyUpdateOne).not.toHaveBeenCalled();
  });

  it('continues through success after retrying E11000 when no duplicate alert exists', async () => {
    const duplicateKeyError = Object.assign(new Error('E11000'), {
      name: 'MongoServerError',
      code: 11000,
    });
    const session = activeSession();
    const connection = {
      transaction: jest.fn(
        async (operation: (value: unknown) => Promise<unknown>) =>
          operation(session),
      ),
    };
    const { service, handleAlert, findOne, saveOperations } = buildService({
      findOneResults: [null, null],
      saveErrors: [duplicateKeyError],
      connection,
    });
    const ensureEvents = jest
      .spyOn(service as any, 'ensureAlertWorkflowEvents')
      .mockResolvedValue(undefined);

    await expect(service.create(dto(), 'tenant-a')).resolves.toEqual({
      id: 'alert-1',
    });

    expect(connection.transaction).toHaveBeenCalledTimes(2);
    expect(findOne).toHaveBeenCalledTimes(2);
    expect(saveOperations).toEqual(['insert']);
    expect(ensureEvents).toHaveBeenCalledTimes(1);
    expect(handleAlert).toHaveBeenCalledTimes(1);
  });

  it('aborts source, daily, incident, link, and journal writes together on a journal failure', async () => {
    const trace: Array<{ operation: string; session?: unknown }> = [];
    let transactionCommitted = false;
    let transactionAborted = false;
    const session = {
      ...activeSession(),
      withTransaction: jest.fn(async (operation: () => Promise<unknown>) => {
        try {
          const result = await operation();
          transactionCommitted = true;
          return result;
        } catch (error) {
          transactionAborted = true;
          throw error;
        }
      }),
      endSession: jest.fn(async () => undefined),
    };
    const query = (value: unknown) => {
      const chain: any = {
        session: jest.fn().mockReturnThis(),
        sort: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn(async () => value),
      };
      return chain;
    };
    const updateOne = jest.fn((_filter, _update, options) => {
      trace.push({ operation: 'alert-link', session: options?.session });
      return query({});
    });
    class IncidentModel {
      id: string;
      save = jest.fn(async (options?: { session?: unknown }) => {
        trace.push({ operation: 'incident-save', session: options?.session });
      });
      constructor(value: { id: string }) {
        this.id = value.id;
      }
      static findOne = jest.fn(() => query(null));
      static updateMany = jest.fn((_filter, _update, options) => {
        trace.push({ operation: 'close-stale', session: options?.session });
        return query({});
      });
    }
    const journalFailure = new Error('simulated journal write failure');
    const incidentJournal = {
      appendInSession: jest.fn(async (...[, transactionSession]) => {
        trace.push({
          operation: 'journal-append',
          session: transactionSession,
        });
        throw journalFailure;
      }),
    };
    const { service, dailyUpdateOne, saveOptions, handleAlert } = buildService({
      findOneResults: [null],
      session,
      incidentModel: IncidentModel,
      incidentJournal,
    });
    (service as any).alertModel.updateOne = updateOne;
    dailyUpdateOne.mockImplementation(async (...args: unknown[]) => {
      const options = args[2] as { session?: unknown } | undefined;
      trace.push({ operation: 'daily-count', session: options?.session });
    });

    await expect(service.create(dto(), 'tenant-a')).rejects.toBe(
      journalFailure,
    );

    expect(transactionAborted).toBe(true);
    expect(transactionCommitted).toBe(false);
    expect(saveOptions[0]).toEqual({ session });
    expect(trace.map(({ operation }) => operation)).toEqual([
      'daily-count',
      'close-stale',
      'incident-save',
      'journal-append',
    ]);
    expect(trace.every((write) => write.session === session)).toBe(true);
    expect(updateOne).not.toHaveBeenCalled();
    expect(handleAlert).not.toHaveBeenCalled();
  });

  it('retries an aborted create as one committed insert with Mongoose transaction state reset', async () => {
    const transientError = Object.assign(new Error('retry transaction'), {
      errorLabels: ['TransientTransactionError'],
      hasErrorLabel(label: string) {
        return this.errorLabels.includes(label);
      },
    });
    const session = {
      ...activeSession(),
      withTransaction: jest.fn(async (operation: () => Promise<unknown>) => {
        try {
          return await operation();
        } catch (error) {
          if (
            (
              error as { hasErrorLabel?: (label: string) => boolean }
            ).hasErrorLabel?.('TransientTransactionError')
          ) {
            return operation();
          }
          throw error;
        }
      }),
      endSession: jest.fn(async () => undefined),
    };
    let saveOperations: string[] = [];
    let saveDocuments: Array<Record<string, any>> = [];
    let committedAlertInserts = 0;
    const connection = {
      startSession: jest.fn(async () => session),
      transaction: jest.fn(
        async (operation: (session: any) => Promise<unknown>) =>
          session.withTransaction(async () => {
            const saveStart = saveOperations.length;
            const documentStart = saveDocuments.length;
            try {
              const result = await operation(session);
              committedAlertInserts += saveOperations
                .slice(saveStart)
                .filter((kind) => kind === 'insert').length;
              return result;
            } catch (error) {
              // Mirrors Mongoose Connection.transaction() restoring the state of
              // documents saved in an aborted callback before driver retry.
              for (const document of saveDocuments.slice(documentStart)) {
                document.isNew = true;
              }
              throw error;
            }
          }),
      ),
    };
    const fixture = buildService({
      findOneResults: [null],
      connection,
    });
    const { service, dailyUpdateOne, handleAlert } = fixture;
    saveOperations = fixture.saveOperations;
    saveDocuments = fixture.saveDocuments;
    let dailyAttempts = 0;
    dailyUpdateOne.mockImplementation(async () => {
      dailyAttempts += 1;
      if (dailyAttempts === 1) throw transientError;
    });
    const result = await service.create(dto(), 'tenant-a');

    expect(result).toEqual({ id: 'alert-1' });
    expect(connection.transaction).toHaveBeenCalledTimes(1);
    expect(session.withTransaction).toHaveBeenCalledTimes(1);
    expect(dailyUpdateOne).toHaveBeenCalledTimes(2);
    expect(saveOperations).toEqual(['insert', 'insert']);
    expect(committedAlertInserts).toBe(1);
    expect(handleAlert).toHaveBeenCalledTimes(1);
  });

  it('keeps one admitted alert, counter and SOURCE after a controlled transaction retry',async()=>{
    const failure=Object.assign(new Error('fixture retry'),{hasErrorLabel:(label:string)=>label==='TransientTransactionError'}),session={...activeSession(),withTransaction:jest.fn(async(operation:()=>Promise<unknown>)=>{try{return await operation();}catch(error){if((error as {hasErrorLabel?:(label:string)=>boolean}).hasErrorLabel?.('TransientTransactionError'))return operation();throw error;}})};
    let saved:Array<Record<string,any>>=[],operations:string[]=[],committed=0;const connection={transaction:jest.fn(async(operation:(session:unknown)=>Promise<unknown>)=>session.withTransaction(async()=>{const first=saved.length,start=operations.length;try{const value=await operation(session);committed+=operations.slice(start).filter(value=>value==='insert').length;return value;}catch(error){for(const doc of saved.slice(first))doc.isNew=true;throw error;}}))};
    const f=buildService({findOneResults:[null],connection,camera:{siteId:'site-a'}});saved=f.saveDocuments;operations=f.saveOperations;let counterAttempts=0;f.dailyUpdateOne.mockImplementation(async()=>{if(++counterAttempts===1)throw failure;});
    const selection={definition:{tenantId:'tenant-a',key:'intrusion',label:'Intrusion',category:'suspicious',defaultSeverity:'high',
      alertTags:[],thresholds:{},notifications:{email:['taxonomy-today@example.com']}},revision:'b'.repeat(64),context:{cameraId:'cam-1',siteId:'site-a'}};
    const resolveCatalogSelection=jest.fn().mockResolvedValue(selection);Object.assign(f.alertTypes,{resolveCatalogSelection});
    const source={captureUnlinkedInSession:jest.fn().mockResolvedValue({status:'captured',trigger:{kind:'fixture'}}),process:jest.fn().mockResolvedValue(undefined)};(f.service as any).notificationSourceCapture=source;
    const input={...(dto() as any),...ownerMedia},preflight=await f.service.preflightAlertIngestCamera('tenant-a',input,'a'.repeat(64)),admission={...preflight,principalType:'client' as const,principalId:'client-a'};
    await expect(f.service.create(input,'tenant-a',undefined,'external',undefined,admission)).resolves.toEqual({id:'alert-1'});expect(counterAttempts).toBe(2);expect(committed).toBe(1);expect(source.captureUnlinkedInSession).toHaveBeenCalledTimes(1);expect(source.process).toHaveBeenCalledTimes(1);expect(f.handleAlert).toHaveBeenCalledTimes(1);
    expect(resolveCatalogSelection).toHaveBeenCalledTimes(1);expect(resolveCatalogSelection).toHaveBeenCalledWith('tenant-a','intrusion',selection.context);
  });

  describe('same-owner late media arrival', () => {
    const key = (file: string) => 'tenants/tenant-a/alerts/alert-1/' + file;
    const mediaDto = () =>
      ({
        ...(dto() as any),
        snapshotBucket: 'owned-alerts',
        snapshotObjectKey: key('snapshot.png'),
        alertRecordingBucket: 'owned-alerts',
        alertRecordingObjectKey: key('clip.mp4'),
      }) as any;
    beforeEach(() => {
      process.env.GCS_ALERTS_BUCKET = 'owned-alerts';
    });
    afterEach(() => {
      delete process.env.GCS_ALERTS_BUCKET;
    });

    it('fills missing references through create without reinserting facts or replacing retained payload/routing', async () => {
      const old = storedAlert();
      const winner = {
        ...old,
        snapshotBucket: 'owned-alerts',
        snapshotObjectKey: key('snapshot.png'),
        alertRecordingBucket: 'owned-alerts',
        alertRecordingObjectKey: key('clip.mp4'),
      };
      const f = buildService({ findOneResults: [old], mediaWinner: winner });
      (f.service as any).linkAlertToIncident = jest
        .fn()
        .mockResolvedValue({ id: 'incident-1' });
      await expect(f.service.create(mediaDto(), 'tenant-a')).resolves.toEqual({
        id: 'alert-1',
        incidentId: 'incident-1',
      });
      expect(f.findOneAndUpdate).toHaveBeenCalledTimes(1);
      expect(f.findOneAndUpdate.mock.calls[0][0]).toEqual({
        _id: old._id,
        tenantId: 'tenant-a',
        id: 'alert-1',
        cameraId: 'cam-1',
        siteId: null,
        ts: TS,
        type: 'intrusion',
      });
      expect(f.saved).toHaveLength(0);
      expect(f.dailyUpdateOne).not.toHaveBeenCalled();
      expect(f.handleAlert).toHaveBeenCalledTimes(1);
      expect(f.handleAlert.mock.calls[0][0]).toMatchObject({
        id: 'alert-1',
        payload: { note: 'stored payload' },
        notifications: old.notifications,
      });
      expect(old).not.toHaveProperty('snapshotObjectKey');
    });

    it('fills only missing media after losing the insert race without another daily count', async () => {
      const winner = storedAlert({
        snapshotBucket: 'owned-alerts',
        snapshotObjectKey: key('snapshot.png'),
        alertRecordingBucket: 'owned-alerts',
        alertRecordingObjectKey: key('clip.mp4'),
      });
      const f = buildService({
        findOneResults: [null, storedAlert()],
        saveError: Object.assign(new Error('duplicate'), { code: 11000 }),
        mediaWinner: winner,
      });
      await f.service.create(mediaDto(), 'tenant-a');
      expect(f.findOneAndUpdate).toHaveBeenCalledTimes(1);
      expect(f.dailyUpdateOne).not.toHaveBeenCalled();
      expect(f.handleAlert).toHaveBeenCalledTimes(1);
      expect(f.handleAlert.mock.calls[0][0]).toMatchObject({
        id: 'alert-1',
        tenantId: 'tenant-a',
        payload: { note: 'stored payload' },
      });
    });

    it.each([
      { id: 'other' },
      { tenantId: 'other' },
      { cameraId: 'other' },
      { siteId: 'other' },
      { ts: TS + 1 },
      { type: 'other' },
    ])(
      'refuses changed immutable identity %j before attaching refs',
      async (changed) => {
        const f = buildService({ findOneResults: [] });
        await expect(
          (f.service as any).fillMissingAlertMedia(
            storedAlert(changed),
            mediaDto(),
            'tenant-a',
            'cam-1',
            undefined,
            'intrusion',
          ),
        ).rejects.toThrow('retained alert identity');
        expect(f.findOneAndUpdate).not.toHaveBeenCalled();
      },
    );

    it.each([
      'tenants/foreign/alerts/alert-1/snapshot.png',
      'tenants/tenant-a/alerts/other/snapshot.png',
    ])('refuses a foreign owner key %s', async (snapshotObjectKey) => {
      const f = buildService({ findOneResults: [] });
      await expect(
        (f.service as any).fillMissingAlertMedia(
          storedAlert(),
          { ...mediaDto(), snapshotObjectKey },
          'tenant-a',
          'cam-1',
          undefined,
          'intrusion',
        ),
      ).rejects.toThrow('owner scope');
      expect(f.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('preserves existing winner refs and ignores URL-only attachments', async () => {
      const f = buildService({ findOneResults: [] });
      const retained = storedAlert({
        snapshotBucket: 'owned-alerts',
        snapshotObjectKey: key('original.png'),
      });
      await expect(
        (f.service as any).fillMissingAlertMedia(
          retained,
          {
            ...(dto() as any),
            snapshotBucket: 'foreign',
            snapshotObjectKey: 'foreign/key',
          },
          'tenant-a',
          'cam-1',
          undefined,
          'intrusion',
        ),
      ).resolves.toBe(retained);
      const unavailable = storedAlert();
      await expect(
        (f.service as any).fillMissingAlertMedia(
          unavailable,
          { ...(dto() as any), snapshotUrl: 'https://arbitrary.invalid/image' },
          'tenant-a',
          'cam-1',
          undefined,
          'intrusion',
        ),
      ).resolves.toBe(unavailable);
      expect(f.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('attaches only missing top-level canonical media while retaining the committed episode hash and payload', async () => {
      const canonical = { ...storedAlert(), ruleEpisodePayloadHash: 'first-commit', ruleEpisodeOperation: 'open' };
      const winner = { ...canonical, snapshotBucket: 'owned-alerts', snapshotObjectKey: key('canonical.png') };
      const f = buildService({ findOneResults: [], mediaWinner: winner });
      await expect((f.service as any).fillMissingAlertMedia(canonical, { ...(dto() as any), snapshotBucket: 'owned-alerts', snapshotObjectKey: key('canonical.png') }, 'tenant-a', 'cam-1', undefined, 'intrusion')).resolves.toBe(winner);
      expect(f.findOneAndUpdate).toHaveBeenCalledTimes(1);
      const pipeline = f.findOneAndUpdate.mock.calls[0][1] as Array<{ $set: Record<string, unknown> }>;
      expect(Object.keys(pipeline[0].$set)).toEqual(['snapshotBucket', 'snapshotObjectKey']);
      expect(winner.ruleEpisodePayloadHash).toBe(canonical.ruleEpisodePayloadHash);
      expect(winner.payload).toBe(canonical.payload);
      expect(f.saved).toHaveLength(0);
      expect(f.dailyUpdateOne).not.toHaveBeenCalled();
      expect(f.handleAlert).not.toHaveBeenCalled();
    });

    it('uses the atomic returned winner when a competing arrival already supplied references', async () => {
      const winner = storedAlert({
        snapshotBucket: 'owned-alerts',
        snapshotObjectKey: key('winner.png'),
      });
      const f = buildService({ findOneResults: [], mediaWinner: winner });
      await expect(
        (f.service as any).fillMissingAlertMedia(
          storedAlert(),
          {
            ...(dto() as any),
            snapshotBucket: 'owned-alerts',
            snapshotObjectKey: key('loser.png'),
          },
          'tenant-a',
          'cam-1',
          undefined,
          'intrusion',
        ),
      ).resolves.toBe(winner);
      expect(f.findOneAndUpdate).toHaveBeenCalledTimes(1);
    });
  });

  it('preserves the exact canonical site on creation and refuses a case-different site assertion', async () => {
    const f = buildService({
      findOneResults: [null],
      camera: { siteId: 'site-O1' },
    });
    await f.service.create(
      { ...(dto() as any), siteId: 'site-O1' } as never,
      'tenant-a',
    );
    expect(f.saved[0].siteId).toBe('site-O1');
    const wrong = buildService({
      findOneResults: [],
      camera: { siteId: 'site-O1' },
    });
    await expect(
      wrong.service.create(
        { ...(dto() as any), siteId: 'site-o1' } as never,
        'tenant-a',
      ),
    ).rejects.toThrow('does not match camera');
    expect(wrong.findOne).not.toHaveBeenCalled();
  });
});
