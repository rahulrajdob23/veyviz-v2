// Cloud Build isolated replica-set fixture only. Never a staging/customer owner database.
import { randomUUID } from 'node:crypto';
import { createConnection, type Connection, type Model } from 'mongoose';
import { AlertMediaUploadGrantService } from './alert-media-upload-grant.service';
import { AlertMediaUploadGrantEntity, AlertMediaUploadGrantSchema } from './alert-media-upload-grant.model';
import { AlertEntity, AlertSchema } from '../models/alert.model';
import { AlertTriageGenerationEntity, AlertTriageGenerationSchema, AlertTriageReceiptEntity, AlertTriageReceiptSchema } from '../models/alert-triage.model';
import { AlertPreferenceEntity, AlertPreferenceSchema, AlertPreferenceReceiptEntity, AlertPreferenceReceiptSchema } from '../models/alert-preference.model';
import { AlertIncidentEntity, AlertIncidentSchema } from '../models/alert-incident.model';
import { ALERTS_OUTBOX_MODEL, AlertsWorkflowOutboxSchema } from '../workflow/alerts-outbox.store';
import { AlertsWorkspaceStore } from '../services/alerts-workspace.store';
import { AppService } from '../app.service';
import { RecordingStorageError } from '@veyviz/data-authority/dist/storage/object-storage';
import { RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema } from '../response-policy/response-policy.store';
import { PreparedPolicyOperation } from '../notification-decisions/prepared-policy-operation';
import { touchActiveAlertsTenant } from '../notification-decisions/alerts-tenant-fence';
import { TriggerSchema, decisionKey, occurrenceId, occurrencePolicyId } from '../notification-decisions/notification-decisions.contract';
import { RuleActionableOperationV1Schema, ruleActionableOperationHash } from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import { ruleEpisodeHash } from '../dto/rule-episode.dto';
import { of } from 'rxjs';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri ? describe : describe.skip)('Alerts actual owner grant/native facts/transaction chain', () => {
  const dbName = `alerts_media_${randomUUID().replaceAll('-', '')}`;
  let connection: Connection, grants: Model<AlertMediaUploadGrantEntity>, alerts: Model<AlertEntity>, workspace: AlertsWorkspaceStore;
  let service: AlertMediaUploadGrantService;
  let storage: Record<string, jest.Mock>;
  const oldBucket = process.env.GCS_ALERTS_BUCKET, oldBinding = process.env.ALERT_MEDIA_UPLOAD_BINDING_ID, oldRevision = process.env.ALERT_MEDIA_UPLOAD_BINDING_REVISION;
  const md5 = 'kAFQmDzST7DWlj99KOF/cg==';
  const capture = { id: 'alert-a', dedupeKey: 'unique-a', tenantId: 'tenant-a', cameraId: 'camera-a', siteId: 'site-a', ts: 123, type: 'intrusion', severity: 'high' };

  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName }).asPromise();
    const hello = await connection.db!.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('Alerts media checks require a transactional isolated fixture');
    grants = connection.model(AlertMediaUploadGrantEntity.name, AlertMediaUploadGrantSchema);
    connection.model(RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema);
    alerts = connection.model(AlertEntity.name, AlertSchema);
    const generations = connection.model(AlertTriageGenerationEntity.name, AlertTriageGenerationSchema);
    const incidents = connection.model(AlertIncidentEntity.name, AlertIncidentSchema);
    const receipts = connection.model(AlertTriageReceiptEntity.name, AlertTriageReceiptSchema);
    const preferences = connection.model(AlertPreferenceEntity.name, AlertPreferenceSchema);
    const preferenceReceipts = connection.model(AlertPreferenceReceiptEntity.name, AlertPreferenceReceiptSchema);
    const outbox = connection.model(ALERTS_OUTBOX_MODEL, AlertsWorkflowOutboxSchema);
    await Promise.all(Object.values(connection.models).map(model => model.init()));
    workspace = new AlertsWorkspaceStore(generations, incidents, receipts, preferences, preferenceReceipts, outbox);
  }, 30000);

  beforeEach(async () => {
    jest.restoreAllMocks();
    await Promise.all(Object.values(connection.models).map(model => model.deleteMany({})));
    process.env.GCS_ALERTS_BUCKET = 'original-alert-bucket';
    delete process.env.ALERT_MEDIA_UPLOAD_BINDING_ID; delete process.env.ALERT_MEDIA_UPLOAD_BINDING_REVISION;
    storage = {
      resolveUploadObjectReference: jest.fn(input => ({ ...input, owner: 'alerts', bucketName: 'original-alert-bucket' })),
      createLegacyStoredObjectUpload: jest.fn(async (reference, input) => {
        // This SDK boundary is reached only after the real Mongo reservation committed.
        expect(await grants.findOne({ 'object.objectKey': reference.objectKey }).lean()).toMatchObject({ status: 'reserved', createOnly: true });
        return { url: 'https://synthetic-signer.invalid/put', method: 'PUT', headers: { 'Content-Type': input.expectedContentType }, exp: input.expiresAt };
      }),
      createNativeUploadSession: jest.fn(async (reference, input) => {
        const row = await grants.findOne({ 'object.objectKey': reference.objectKey }).lean();
        expect(row).toMatchObject({ nativeUploadState: 'initializing', nativeBindingHash: input.bindingHash, status: 'reserved' });
        return { url: 'https://synthetic-signer.invalid/one-native-session', method: 'PUT', headers: {}, exp: input.expiresAt,
          session: { version: 1, protocol: reference.provider === 's3' ? 's3-multipart-single-v1' : 'gcs-resumable-v1', bindingHash: input.bindingHash, sessionHash: 'sha256:' + 'a'.repeat(64), targetHash: 'sha256:' + 'b'.repeat(64), nonce: randomUUID() } };
      }),
      completeNativeUploadSession: jest.fn(async (reference, session, input) => ({ nativeWriteSettled: true, protocol: session.protocol,
        bindingHash: input.bindingHash, sessionHash: session.sessionHash, version: 'native-generation-7', sizeBytes: 3, md5Base64: md5, contentType: 'image/jpeg',
        timeCreated: (await grants.findOne({ 'object.objectKey': reference.objectKey }).lean())!.createdAt.toISOString() })),
      reconcileNativeUploadSession: jest.fn(async (reference, session, input) => ({ nativeWriteSettled: true, protocol: session.protocol,
        bindingHash: input.bindingHash, sessionHash: session.sessionHash, version: 'native-generation-7', sizeBytes: 3, md5Base64: md5, contentType: 'image/jpeg',
        timeCreated: (await grants.findOne({ 'object.objectKey': reference.objectKey }).lean())!.createdAt.toISOString() })),
      abortNativeUploadSession: jest.fn(async (_reference, session, input) => ({ nativeWriteSettled: true, protocol: session.protocol,
        bindingHash: input.bindingHash, sessionHash: session.sessionHash, outcome: 'aborted' })),
      inspectStoredObjectUpload: jest.fn(async () => ({ version: 'native-generation-7', sizeBytes: 3, md5Base64: md5, contentType: 'image/jpeg', timeCreated: new Date().toISOString() })),
      readStoredObjectMetadata: jest.fn(async () => ({ sizeBytes: 3, contentType: 'image/jpeg', version: 'native-generation-7', immutableVersion: true })),
      inspectStoredObjectRetention: jest.fn(async () => ({ state: 'clear' })),
      deleteStoredObject: jest.fn(),
    };
    service = new AlertMediaUploadGrantService(grants, alerts, storage as never, workspace);
    jest.spyOn(service, 'currentScope').mockImplementation(async (tenant, camera, site) => {
      if (tenant !== 'tenant-a' || camera !== 'camera-a' || site && site !== 'site-a') throw new Error('current owner scope denied');
      return { cameraId: 'camera-a', siteId: 'site-a' };
    });
    Reflect.set(service, 'authorizePurge', jest.fn(async () => undefined));
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries({ GCS_ALERTS_BUCKET: oldBucket, ALERT_MEDIA_UPLOAD_BINDING_ID: oldBinding, ALERT_MEDIA_UPLOAD_BINDING_REVISION: oldRevision })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    if (connection) {
      if (connection.name !== dbName || !/^alerts_media_[a-f0-9]{32}$/.test(dbName)) throw new Error('Refusing foreign fixture cleanup');
      await connection.dropDatabase(); await connection.close();
    }
  });

  const issue = (modern = false) => service.issue('tenant-a', { alertId: 'alert-a', kind: 'snapshot', camera: { id: 'camera-a' }, contentType: 'image/jpeg', ...(modern ? { sizeBytes: 3, md5Base64: md5 } : {}) });
  async function attach(modern = false) {
    const decision = await issue(modern);
    const upload = await service.verify('tenant-a', 'alert-a', 'camera-a', 'site-a', 'snapshot', { uploadGrantId: decision.uploadGrantId }, [123, 'intrusion']);
    await workspace.transaction('tenant-a', async session => {
      await service.consume(upload, session);
      await alerts.create([{ ...capture, snapshotStoredObject: upload.reference, snapshotUploadGrantId: upload.grant.id,
        snapshotContentType: upload.contentType, snapshotSizeBytes: upload.sizeBytes }], { session });
    });
    return { decision, upload };
  }

  it('commits owner reservation before signing and preserves the old GCS consumer tuple', async () => {
    const decision = await issue();
    expect(decision).toMatchObject({ bucket: 'original-alert-bucket', objectKey: expect.stringContaining('/alerts/alert-a/'), uploadGrantId: expect.any(String) });
    expect(storage.createLegacyStoredObjectUpload).toHaveBeenCalledTimes(1);
    expect(await grants.countDocuments({ tenantId: 'tenant-a', status: 'reserved' })).toBe(1);
  });

  it('consumes exact native facts and persists the version in the same alert transaction', async () => {
    const { decision, upload } = await attach();
    expect(await grants.findOne({ id: decision.uploadGrantId }).lean()).toMatchObject({ status: 'consumed', objectVersion: 'native-generation-7', captureFingerprint: upload.fingerprint });
    const app = Object.assign(Object.create(AppService.prototype), { findAlert: async (id: string, tenantId: string) => alerts.findOne({ id, tenantId }).lean().exec() }) as AppService;
    await expect(app.getMediaMetadata('alert-a', 'tenant-a', 'snapshot', ['camera-a'])).resolves.toMatchObject({
      storedObject: { owner: 'alerts', provider: 'gcs', bucketName: 'original-alert-bucket', version: 'native-generation-7' }, contentType: 'image/jpeg', sizeBytes: 3,
    });
  });

  it('rolls back native grant consumption when alert persistence fails', async () => {
    const decision = await issue();
    const upload = await service.verify('tenant-a', 'alert-a', 'camera-a', 'site-a', 'snapshot', { uploadGrantId: decision.uploadGrantId }, [123]);
    await expect(workspace.transaction('tenant-a', async session => {
      await service.consume(upload, session);
      await alerts.create([{ ...capture, severity: undefined }], { session });
    })).rejects.toThrow();
    expect(await grants.findOne({ id: decision.uploadGrantId }).lean()).toMatchObject({ status: 'reserved' });
    expect(await alerts.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
  });

  it('correlates the exact legacy tuple to the original grant rather than a changed bucket default', async () => {
    const decision = await issue();
    process.env.GCS_ALERTS_BUCKET = 'new-default-bucket';
    const uploaded = await service.verify('tenant-a', 'alert-a', 'camera-a', 'site-a', 'snapshot', { bucket: decision.bucket, objectKey: decision.objectKey }, [123]);
    expect(uploaded.reference.bucketName).toBe('original-alert-bucket');
    await expect(service.verify('tenant-a', 'alert-a', 'camera-a', 'site-a', 'snapshot', { bucket: 'new-default-bucket', objectKey: decision.objectKey }, [123])).rejects.toThrow('grant unavailable');
  });

  it('does not create or consume uploads after the retained workspace purge fence', async () => {
    const decision = await issue();
    const uploaded = await service.verify('tenant-a', 'alert-a', 'camera-a', 'site-a', 'snapshot', { uploadGrantId: decision.uploadGrantId }, [123]);
    await workspace.purgeTenant('tenant-a');
    await expect(issue()).rejects.toThrow('workspace has been purged');
    await expect(workspace.transaction('tenant-a', session => service.consume(uploaded, session))).rejects.toThrow('workspace has been purged');
    expect(storage.createLegacyStoredObjectUpload).toHaveBeenCalledTimes(1);
  });

  it('finds uncovered legacy media in the actual aggregation and retains all recovery metadata', async () => {
    await alerts.create({ ...capture, snapshotBucket: 'old-bucket', snapshotObjectKey: 'retained-old-object' });
    await expect(service.prepareTenantPurge('tenant-a', 'purge-a')).rejects.toThrow('disposition requires recovery');
    expect(await alerts.countDocuments({ tenantId: 'tenant-a' })).toBe(1);
    expect(storage.deleteStoredObject).not.toHaveBeenCalled();
  });

  it('recognizes exact grant coverage but holds consumed legacy PUT writers of unknown disposition', async () => {
    await attach();
    await grants.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1) } });
    await expect(service.prepareTenantPurge('tenant-a', 'purge-a')).rejects.toThrow('completion disposition unknown');
    expect(await grants.countDocuments({ status: 'cleanup_pending' })).toBe(1);
    expect(await alerts.countDocuments({ tenantId: 'tenant-a' })).toBe(1);
    expect(storage.deleteStoredObject).not.toHaveBeenCalled();
  });

  it('allows an empty media owner to acknowledge zero inside the existing purge transaction', async () => {
    await alerts.create(capture);
    await service.prepareTenantPurge('tenant-a', 'purge-a');
    await expect(workspace.transaction('tenant-a', session => service.purgeConfirmedInSession('tenant-a', session, 'purge-a'))).resolves.toBe(0);
  });

  it('persists one native descriptor before disclosure and records a genuine completion receipt before consume', async () => {
    const { decision } = await attach(true);
    expect(storage.createLegacyStoredObjectUpload).not.toHaveBeenCalled();
    expect(storage.createNativeUploadSession).toHaveBeenCalledTimes(1);
    expect(await grants.findOne({ id: decision.uploadGrantId }).lean()).toMatchObject({ nativeUploadState: 'settled', status: 'consumed',
      nativeReceipt: { nativeWriteSettled: true, sessionHash: 'sha256:' + 'a'.repeat(64), version: 'native-generation-7' }, nativeWriteSettledAt: expect.any(Date) });
  });

  it('retains ambiguous native initialization without exposing a signed session or erasing recovery state', async () => {
    storage.createNativeUploadSession.mockRejectedValueOnce(new Error('ambiguous SDK initiation'));
    await expect(issue(true)).rejects.toThrow('ambiguous SDK initiation');
    expect(await grants.findOne({ tenantId: 'tenant-a' }).lean()).toMatchObject({ nativeUploadState: 'initializing', status: 'reserved' });
    expect(storage.createNativeUploadSession).toHaveBeenCalledTimes(1);
    await expect(service.prepareTenantPurge('tenant-a', 'purge-a')).rejects.toThrow('initiation unresolved');
    expect(await grants.countDocuments({ tenantId: 'tenant-a' })).toBe(1);
  });

  it('replays consumed native sessions through the native receipt path rather than the legacy single-PUT checksum reader', async () => {
    const { decision, upload } = await attach(true);
    const replay = await service.verify('tenant-a', 'alert-a', 'camera-a', 'site-a', 'snapshot', { uploadGrantId: decision.uploadGrantId }, [123, 'intrusion']);
    expect(replay.fingerprint).toBe(upload.fingerprint);
    expect(storage.completeNativeUploadSession).toHaveBeenCalledTimes(1);
    expect(storage.reconcileNativeUploadSession).toHaveBeenCalledTimes(1);
    expect(storage.reconcileNativeUploadSession.mock.calls[0][0]).toMatchObject({ version: 'native-generation-7' });
    expect(storage.inspectStoredObjectUpload).not.toHaveBeenCalled();
  });

  it('deletes settled modern bytes by exact native version before atomic owner metadata cleanup', async () => {
    const { decision } = await attach(true);
    storage.readStoredObjectMetadata.mockResolvedValueOnce({ sizeBytes: 3 }).mockRejectedValueOnce(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
    await service.prepareTenantPurge('tenant-a', 'purge-a');
    expect(storage.deleteStoredObject).toHaveBeenCalledWith(expect.objectContaining({ version: 'native-generation-7', bucketName: 'original-alert-bucket', owner: 'alerts' }));
    expect(await grants.findOne({ id: decision.uploadGrantId }).lean()).toMatchObject({ cleanupConfirmedAt: expect.any(Date) });
    expect(await alerts.countDocuments({ tenantId: 'tenant-a' })).toBe(1);
    const removed = await workspace.transaction('tenant-a', async session => {
      const count = await service.purgeConfirmedInSession('tenant-a', session, 'purge-a');
      await alerts.deleteMany({ tenantId: 'tenant-a' }, { session });
      return count;
    });
    expect(removed).toBe(1);
    expect(await grants.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
    expect(await alerts.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
  });

  it('retains the terminal receipt and alert locator when provider retention denies physical deletion', async () => {
    await attach(true);
    storage.inspectStoredObjectRetention.mockResolvedValueOnce({ state: 'held' });
    await expect(service.prepareTenantPurge('tenant-a', 'purge-a')).rejects.toThrow('retention blocks purge');
    expect(storage.deleteStoredObject).not.toHaveBeenCalled();
    expect(await grants.countDocuments({ nativeWriteSettledAt: { $exists: true }, cleanupConfirmedAt: { $exists: false } })).toBe(1);
    expect(await alerts.countDocuments({ tenantId: 'tenant-a' })).toBe(1);
  });

  it('clears an unconsumed S3 session only after a true abort receipt and separate native absence proof', async () => {
    storage.resolveUploadObjectReference.mockImplementation(input => ({ ...input, owner: 'alerts', provider: 's3', bindingId: 'archive', bindingRevision: 'r1' }));
    await issue(true);
    storage.completeNativeUploadSession.mockRejectedValueOnce(new Error('upload part absent'));
    storage.readStoredObjectMetadata.mockRejectedValueOnce(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
    await service.prepareTenantPurge('tenant-a', 'purge-a');
    expect(storage.abortNativeUploadSession).toHaveBeenCalledTimes(1);
    expect(storage.deleteStoredObject).not.toHaveBeenCalled();
    expect(await grants.findOne({ tenantId: 'tenant-a' }).lean()).toMatchObject({ nativeAbort: { outcome: 'aborted', nativeWriteSettled: true }, cleanupConfirmedAt: expect.any(Date) });
    await expect(workspace.transaction('tenant-a', session => service.purgeConfirmedInSession('tenant-a', session, 'purge-a'))).resolves.toBe(1);
  });

  it('does not turn an aborted multipart session into an unsupported object-absence claim', async () => {
    storage.resolveUploadObjectReference.mockImplementation(input => ({ ...input, owner: 'alerts', provider: 's3', bindingId: 'archive', bindingRevision: 'r1' }));
    await issue(true);
    storage.completeNativeUploadSession.mockRejectedValueOnce(new Error('upload completion ambiguous'));
    await expect(service.prepareTenantPurge('tenant-a', 'purge-a')).rejects.toThrow('unresolved object');
    expect(await grants.countDocuments({ cleanupConfirmedAt: { $exists: true } })).toBe(0);
    expect(await grants.countDocuments({ tenantId: 'tenant-a' })).toBe(1);
  });

  it('retains all metadata if native delete has not been independently confirmed', async () => {
    await attach(true);
    await expect(service.prepareTenantPurge('tenant-a', 'purge-a')).rejects.toThrow('delete not confirmed');
    expect(await grants.countDocuments({ cleanupConfirmedAt: { $exists: true } })).toBe(0);
    expect(await alerts.countDocuments({ tenantId: 'tenant-a' })).toBe(1);
  });

  it('requires fresh purge authority again before deleting grant and Alert metadata', async () => {
    await attach(true);
    storage.readStoredObjectMetadata.mockResolvedValueOnce({ sizeBytes: 3 }).mockRejectedValueOnce(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
    await service.prepareTenantPurge('tenant-a', 'purge-a');
    Reflect.set(service, 'authorizePurge', jest.fn(async () => { throw new Error('purge authority revoked'); }));
    await expect(workspace.transaction('tenant-a', async session => {
      await service.purgeConfirmedInSession('tenant-a', session, 'purge-a');
      await alerts.deleteMany({ tenantId: 'tenant-a' }, { session });
    })).rejects.toThrow('authority revoked');
    expect(await grants.countDocuments({ tenantId: 'tenant-a' })).toBe(1);
    expect(await alerts.countDocuments({ tenantId: 'tenant-a' })).toBe(1);
  });

  it('serializes an unknown native completion and never races it with abort or retries a mutating Complete', async () => {
    storage.resolveUploadObjectReference.mockImplementation(input => ({ ...input, owner: 'alerts', provider: 's3', bindingId: 'archive', bindingRevision: 'r1' }));
    const decision = await issue(true);
    storage.completeNativeUploadSession.mockRejectedValueOnce(new Error('accepted Complete timed out'));
    storage.reconcileNativeUploadSession.mockRejectedValue(new Error('native disposition still unknown'));
    const ingest = () => service.verify('tenant-a', 'alert-a', 'camera-a', 'site-a', 'snapshot', { uploadGrantId: decision.uploadGrantId }, [123]);
    await expect(ingest()).rejects.toThrow('Complete timed out');
    expect(await grants.findOne({ id: decision.uploadGrantId }).lean()).toMatchObject({ nativeUploadState: 'completing', status: 'reserved' });
    await expect(service.prepareTenantPurge('tenant-a', 'purge-a')).rejects.toThrow('disposition still unknown');
    await expect(ingest()).rejects.toThrow('disposition still unknown');
    expect(storage.completeNativeUploadSession).toHaveBeenCalledTimes(1);
    expect(storage.abortNativeUploadSession).not.toHaveBeenCalled();
    expect(await grants.countDocuments({ tenantId: 'tenant-a', cleanupConfirmedAt: { $exists: false } })).toBe(1);
  });

  it('does not infer a successful abort or retry Abort after the native abort request times out', async () => {
    storage.resolveUploadObjectReference.mockImplementation(input => ({ ...input, owner: 'alerts', provider: 's3', bindingId: 'archive', bindingRevision: 'r1' }));
    await issue(true);
    storage.abortNativeUploadSession.mockRejectedValueOnce(new Error('accepted Abort timed out'));
    storage.reconcileNativeUploadSession.mockRejectedValue(new Error('native disposition still unknown'));
    await expect(service.prepareTenantPurge('tenant-a', 'purge-a')).rejects.toThrow('Abort timed out');
    expect(await grants.findOne({ tenantId: 'tenant-a' }).lean()).toMatchObject({ nativeUploadState: 'aborting', status: 'cleanup_pending' });
    await expect(service.prepareTenantPurge('tenant-a', 'purge-a')).rejects.toThrow('disposition still unknown');
    expect(storage.abortNativeUploadSession).toHaveBeenCalledTimes(1);
    expect(storage.completeNativeUploadSession).not.toHaveBeenCalled();
    expect(await grants.countDocuments({ tenantId: 'tenant-a', cleanupConfirmedAt: { $exists: false } })).toBe(1);
  });

  it('commits the same owner quiesce fence, prevents new captures and preserves it across failed drain rollback', async () => {
    await issue();
    const generations = connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name);
    await workspace.beginPurge('tenant-a');
    const quiesced = await generations.findOne({ tenantId: 'tenant-a' }).lean();
    expect(quiesced).toMatchObject({ purgeStartedAt: expect.any(Date), generation: 1 });
    expect(quiesced).not.toHaveProperty('purgedAt');
    await expect(issue()).rejects.toThrow('quiescing');
    await expect(workspace.assertPurgeDrained('tenant-a', async () => { throw new Error('actual drain pending'); })).rejects.toThrow('drain pending');
    expect((await generations.findOne({ tenantId: 'tenant-a' }).lean())?.concurrencyVersion).toBe(quiesced?.concurrencyVersion);
    expect(await grants.countDocuments({ tenantId: 'tenant-a' })).toBe(1);
    await workspace.beginPurge('tenant-a');
    expect((await generations.findOne({ tenantId: 'tenant-a' }).lean())?.generation).toBe(1);
    await expect(workspace.assertPurgeDrained('tenant-b', async () => undefined)).rejects.toThrow('quiesce fence required');
  });

  it('blocks new enrollment while allowing actual admitted abort/release cleanup before the final tombstone', async () => {
    const tenantId = 'tenant-a', trigger = TriggerSchema.parse({ version: 1, tenantId, causalActionId: 'source-action', kind: 'source_event', triggerEventId: 'alert-a', registryIds: ['camera-a'] });
    const occurrence = occurrenceId(trigger), key = decisionKey(tenantId, occurrence, 'recipient-a', 'email'), rows = connection.model(RESPONSE_POLICY_MODEL);
    await rows.create([{ tenantId, policyId: occurrencePolicyId(occurrence), kind: 'i4.intent', key: 'head', data: { trigger, decisionKeys: [key] } },
      { tenantId, policyId: occurrencePolicyId(occurrence), kind: 'i4.decision', key, data: { tenantId, occurrenceId: occurrence, key, recipientKey: 'recipient-a', channel: 'email', payloadHash: 'b'.repeat(64), status: 'pending' } }]);
    const raw = { version: 1 as const, tenantId, operationId: 'pin-operation', inputHash: '0'.repeat(64), sourceCausalActionId: trigger.causalActionId,
      policyId: 'policy-a', caseId: 'case-a', notificationAttemptHash: ruleEpisodeHash(['i4-current-actionable', tenantId, trigger.causalActionId, key]),
      heads: [{ tenantId, registryId: 'camera-a', ruleId: 'rule-a', episodeId: 'episode-a', streamGeneration: 1, decisionThrough: 1, checkpointId: 'checkpoint-a', checkpointHash: 'a'.repeat(64) }] };
    const operation = RuleActionableOperationV1Schema.parse({ ...raw, inputHash: ruleActionableOperationHash(raw) }), owner = new PreparedPolicyOperation(connection);
    await owner.enroll(operation, key);
    await workspace.beginPurge(tenantId);
    await expect(owner.enroll(operation, key)).rejects.toThrow('quiescing');
    await expect(workspace.assertPurgeDrained(tenantId, session => owner.requireDrained(session, tenantId))).rejects.toThrow('drain_required');
    await owner.abort(operation);
    const oldToken = process.env.INTERNAL_SERVICE_TOKEN, oldFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN = 'synthetic-alert-media-drain'; delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const send = jest.fn(() => of({ data: { version: 1, tenantId, operationId: operation.operationId, inputHash: operation.inputHash, terminal: 'aborted' } }));
    Reflect.set(owner, 'client', { send, close: () => undefined });
    try { await owner.release(operation); } finally { if (oldToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = oldToken; if (oldFile !== undefined) process.env.INTERNAL_SERVICE_TOKEN_FILE = oldFile; }
    await workspace.assertPurgeDrained(tenantId, session => owner.requireDrained(session, tenantId));
    await workspace.purgeTenant(tenantId, session => owner.requireDrained(session, tenantId));
    await expect(owner.abort(operation)).rejects.toThrow('has been purged');
    await expect(owner.release(operation)).rejects.toThrow('has been purged');
    expect(send).toHaveBeenCalledTimes(1);
    await expect(workspace.beginPurge(tenantId)).resolves.toEqual({ alreadyPurged: true });
    await expect(workspace.assertPurgeDrained(tenantId, session => owner.requireDrained(session, tenantId))).rejects.toThrow('has been purged');
    const session = await connection.startSession(); session.startTransaction();
    try { await expect(touchActiveAlertsTenant(connection, session, tenantId, { allowQuiescing: true })).rejects.toThrow('has been purged'); }
    finally { await session.abortTransaction(); await session.endSession(); }
  });
});
