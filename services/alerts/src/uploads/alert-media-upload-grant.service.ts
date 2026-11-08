import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientProxy } from '@nestjs/microservices';
import type { ClientSession, Model } from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { firstValueFrom, timeout } from 'rxjs';
import { alertMediaUploadRequestSchema, type AlertMediaUploadRequest } from '@veyviz/contracts';
import { RecordingStorageError, type StoredRecordingObject } from '@veyviz/data-authority/dist/storage/object-storage';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { AlertEntity } from '../models/alert.model';
import { StorageService } from '../services/storage.service';
import { AlertsWorkspaceStore } from '../services/alerts-workspace.store';
import { touchActiveAlertsTenant } from '../notification-decisions/alerts-tenant-fence';
import { AlertMediaUploadGrantEntity } from './alert-media-upload-grant.model';

type Kind = 'snapshot' | 'alertRecording';
export type AlertUploadPointer = { uploadGrantId?: string; bucket?: string; objectKey?: string; sizeBytes?: number; durationSeconds?: number };
export type VerifiedAlertUpload = { grant: AlertMediaUploadGrantEntity; reference: StoredRecordingObject; fingerprint: string; sizeBytes: number; md5Base64: string; contentType: string };
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ServiceUnavailableException('alert media authority reply invalid');
  return value as Record<string, unknown>;
};

@Injectable()
export class AlertMediaUploadGrantService {
  private topology?: ClientProxy;
  private tenancy?: ClientProxy;
  constructor(@InjectModel(AlertMediaUploadGrantEntity.name) private readonly grants: Model<AlertMediaUploadGrantEntity>,
    @InjectModel(AlertEntity.name) private readonly alerts: Model<AlertEntity>,
    private readonly storage: StorageService, private readonly workspace: AlertsWorkspaceStore) {}

  async currentScope(tenantId: string, cameraId: string, expectedSiteId?: string) {
    const cameras = record(await this.rpc('topology', 'cameras.list', { tenantId, query: { cameraRef: cameraId, page: 1, limit: 2 } }));
    if (!Array.isArray(cameras.data) || cameras.data.length !== 1) throw new BadRequestException('alert media canonical camera required');
    const camera = record(cameras.data[0]);
    if (camera.id !== cameraId || camera.tenantId !== tenantId || typeof camera.siteId !== 'string' || !camera.siteId.trim() ||
        camera.permitted === false || camera.siteArchived === true || expectedSiteId !== undefined && expectedSiteId !== camera.siteId)
      throw new BadRequestException('alert media camera/site binding denied');
    const sites = record(await this.rpc('topology', 'sites.list', { tenantId }));
    if (!Array.isArray(sites.data) || sites.data.length > 10000) throw new ServiceUnavailableException('alert media site authority unavailable');
    const found = sites.data.filter(value => value && typeof value === 'object' && record(value).id === camera.siteId);
    if (found.length !== 1 || record(found[0]).tenantId !== tenantId || ![undefined, 'active'].includes(record(found[0]).status as string | undefined))
      throw new ConflictException('alert media site is not active');
    const lifecycle = record(await this.rpc('tenancy', 'tenancy.tenant.recording_write_authorize', { tenantId: 'platform', targetTenantId: tenantId }));
    if (lifecycle.allowed !== true || lifecycle.state !== 'ACTIVE' || !Number.isSafeInteger(lifecycle.authorizedUntil) ||
        Number(lifecycle.authorizedUntil) <= Date.now() || Number(lifecycle.authorizedUntil) > Date.now() + 30000)
      throw new ConflictException('alert media tenant is not active');
    return { cameraId, siteId: camera.siteId };
  }

  async issue(tenantId: string, input: AlertMediaUploadRequest) {
    const request = alertMediaUploadRequestSchema.parse(input);
    if (!this.workspace.sharesConnection(this.grants.db) || this.alerts.db !== this.grants.db) throw new ServiceUnavailableException('alert media transactional owner unavailable');
    const existing = request.camera?.id ? undefined : await this.alerts.findOne({ tenantId, id: request.alertId }).lean().exec();
    const cameraId = request.camera?.id ?? existing?.cameraId;
    if (!cameraId) throw new BadRequestException('camera is required for a new alert media upload');
    const scope = await this.currentScope(tenantId, cameraId), id = randomUUID(), now = Date.now();
    const configured = Number(process.env.ALERT_MEDIA_UPLOAD_URL_TTL_SECONDS ?? '300');
    const ttlSeconds = request.ttlSeconds ?? (Number.isFinite(configured) ? Math.min(900, Math.max(60, Math.trunc(configured))) : 300), expiresAt = now + ttlSeconds * 1000;
    const bindingId = process.env.ALERT_MEDIA_UPLOAD_BINDING_ID?.trim(), bindingRevision = process.env.ALERT_MEDIA_UPLOAD_BINDING_REVISION?.trim();
    if (Boolean(bindingId) !== Boolean(bindingRevision)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const extension = request.contentType === 'image/png' ? 'png' : request.contentType === 'image/webp' ? 'webp' : request.contentType === 'image/jpeg' ? 'jpg' : 'mp4';
    const objectKey = `tenants/${tenantId}/alerts/${request.alertId}/${id}/${request.kind}.${extension}`;
    const selected = this.storage.resolveUploadObjectReference({ tenantId, cameraId, objectKey, ...(bindingId ? { bindingId, bindingRevision } : {}) });
    const object: StoredRecordingObject = { ...selected, provider: selected.provider ?? 'gcs' };
    if (object.provider && !['gcs', 's3'].includes(object.provider)) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const legacy = request.sizeBytes === undefined;
    if (legacy && (object.bindingId || object.provider && object.provider !== 'gcs' || !object.bucketName)) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const nativeBindingHash = legacy ? undefined : 'sha256:' + createHash('sha256').update(JSON.stringify([
      'alerts-upload-v1', id, tenantId, cameraId, scope.siteId, request.alertId, request.kind, `alert-${request.kind}`,
      object.owner, object.provider, object.bindingId ?? null, object.bindingRevision ?? null, object.bucketName ?? null, object.objectKey,
      request.contentType, request.sizeBytes, request.md5Base64, now, expiresAt,
    ])).digest('hex');
    await this.workspace.transaction(tenantId, async session => {
      await this.currentScope(tenantId, scope.cameraId, scope.siteId);
      const pending = await this.grants.countDocuments({ tenantId, status: 'reserved', expiresAt: { $gt: new Date() } }).session(session).exec();
      if (pending >= 32) throw new ServiceUnavailableException('alert media upload admission limit reached');
      await this.grants.create([{ id, tenantId, cameraId, siteId: scope.siteId, alertId: request.alertId, kind: request.kind,
        purpose: `alert-${request.kind}`, object, createOnly: true, mode: legacy ? 'legacy-gcs' : 'native',
        ...(nativeBindingHash ? { nativeBindingHash, nativeUploadState: 'initializing' } : {}),
        sizeBytes: request.sizeBytes, md5Base64: request.md5Base64, contentType: request.contentType,
        createdAt: new Date(now), expiresAt: new Date(expiresAt), status: 'reserved' }], { session });
    });
    const signed = legacy ? await this.storage.createLegacyStoredObjectUpload(object, { expectedContentType: request.contentType, expiresAt })
      : await this.storage.createNativeUploadSession(object, { expectedContentType: request.contentType, expectedSizeBytes: request.sizeBytes!, md5Base64: request.md5Base64!, expiresAt, bindingHash: nativeBindingHash! });
    if (signed.exp !== expiresAt) throw new ConflictException('alert media signer expiry mismatch');
    if (!legacy) {
      const session = 'session' in signed ? signed.session : undefined;
      if (!session || session.bindingHash !== nativeBindingHash || !/^sha256:[a-f0-9]{64}$/.test(session.sessionHash)) throw new ConflictException('alert native session binding mismatch');
      const issued = await this.grants.updateOne({ tenantId, id, nativeUploadState: 'initializing', status: 'reserved' },
        { $set: { nativeUploadState: 'issued', nativeSession: session } }).exec();
      if (issued.modifiedCount !== 1) throw new ConflictException('alert native session issuance unconfirmed');
    }
    return { uploadGrantId: id, uploadUrl: signed.url, method: signed.method, headers: signed.headers, expiresAt, expiresInSeconds: ttlSeconds,
      alertMedia: { uploadGrantId: id, ...(object.bucketName ? { bucket: object.bucketName, objectKey } : {}) },
      ...(object.bucketName ? { bucket: object.bucketName, objectKey } : {}) };
  }

  async verify(tenantId: string, alertId: string, cameraId: string, siteId: string | undefined, kind: Kind, media: AlertUploadPointer, event: unknown): Promise<VerifiedAlertUpload> {
    const scope = await this.currentScope(tenantId, cameraId, siteId);
    const grant = await this.grants.findOne(media.uploadGrantId ? { tenantId, id: media.uploadGrantId }
      : { tenantId, alertId, cameraId, siteId: scope.siteId, kind, 'object.bucketName': media.bucket, 'object.objectKey': media.objectKey }).lean().exec();
    if (!grant || grant.tenantId !== tenantId || grant.alertId !== alertId || grant.cameraId !== cameraId || grant.siteId !== scope.siteId ||
        grant.kind !== kind || grant.purpose !== `alert-${kind}` || grant.object.owner !== 'alerts' || grant.createOnly !== true || grant.status === 'cleanup_pending')
      throw new NotFoundException('alert media owner grant unavailable');
    if (media.bucket !== undefined && (media.bucket !== grant.object.bucketName || media.objectKey !== grant.object.objectKey)) throw new NotFoundException('alert media tuple does not match its owner grant');
    if (grant.status !== 'consumed' && grant.expiresAt.getTime() <= Date.now()) throw new ConflictException('alert media upload grant expired');
    const reference = { ...grant.object, ...(grant.objectVersion ? { version: grant.objectVersion } : {}) };
    const nativeActual = grant.mode === 'native' ? await this.completeOrReconcile(grant, reference) : undefined;
    const actual = nativeActual ?? await this.storage.inspectStoredObjectUpload(reference);
    const createdAt = Date.parse(actual.timeCreated);
    if (!actual.version || !Number.isSafeInteger(actual.sizeBytes) || actual.sizeBytes <= 0 || actual.sizeBytes > 536870912 ||
        grant.sizeBytes !== undefined && grant.sizeBytes !== actual.sizeBytes || media.sizeBytes !== undefined && media.sizeBytes !== actual.sizeBytes ||
        actual.contentType !== grant.contentType || grant.md5Base64 !== undefined && actual.md5Base64 !== grant.md5Base64 ||
        !/^[A-Za-z0-9+/]{21}[AQgw]==$/.test(actual.md5Base64) || !Number.isFinite(createdAt) ||
        createdAt < grant.createdAt.getTime() - 5000 || createdAt > grant.expiresAt.getTime() || grant.objectVersion && grant.objectVersion !== actual.version)
      throw new ConflictException('alert native upload differs from owner grant');
    if (grant.mode === 'native') {
      if (!nativeActual || nativeActual.nativeWriteSettled !== true || nativeActual.bindingHash !== grant.nativeBindingHash ||
          nativeActual.sessionHash !== grant.nativeSession?.sessionHash || nativeActual.protocol !== grant.nativeSession?.protocol)
        throw new ConflictException('alert native write settlement unconfirmed');
      if (grant.nativeWriteSettledAt && !isDeepStrictEqual(grant.nativeReceipt, actual)) throw new ConflictException('alert native completion receipt changed');
      if (!grant.nativeWriteSettledAt) {
        const settled = await this.grants.updateOne({ tenantId, id: grant.id, nativeUploadState: 'completing', 'nativeSession.sessionHash': nativeActual.sessionHash,
          status: { $in: ['reserved', 'consumed'] } }, { $set: { nativeReceipt: actual, nativeWriteSettledAt: new Date(), nativeUploadState: 'settled' } }).exec();
        if (settled.modifiedCount !== 1) {
          const winner = await this.grants.findOne({ tenantId, id: grant.id, nativeUploadState: 'settled' }).lean().exec();
          if (!isDeepStrictEqual(winner?.nativeReceipt, actual)) throw new ConflictException('alert native settlement persistence unconfirmed');
        }
      }
    }
    const fingerprint = createHash('sha256').update(JSON.stringify([tenantId, alertId, cameraId, scope.siteId, kind, event, grant.id])).digest('hex');
    if (grant.status === 'consumed' && grant.captureFingerprint !== fingerprint) throw new ConflictException('alert media upload grant already consumed');
    return { grant, reference: { ...reference, version: actual.version }, fingerprint, sizeBytes: actual.sizeBytes, md5Base64: actual.md5Base64, contentType: actual.contentType };
  }

  private nativeSession(grant: AlertMediaUploadGrantEntity) {
    if (!grant.nativeSession || grant.nativeSession.bindingHash !== grant.nativeBindingHash ||
        !['issued', 'completing', 'aborting', 'settled'].includes(grant.nativeUploadState ?? '')) throw new ConflictException('alert native upload initiation unresolved');
    return grant.nativeSession;
  }
  private async completeOrReconcile(grant: AlertMediaUploadGrantEntity, reference: StoredRecordingObject) {
    const session = this.nativeSession(grant), input = this.nativeInput(grant);
    const claimed = grant.nativeUploadState === 'issued' ? await this.workspace.transaction(grant.tenantId, async ownerSession => {
      await this.currentScope(grant.tenantId, grant.cameraId, grant.siteId);
      return this.grants.updateOne({ tenantId: grant.tenantId, id: grant.id, status: 'reserved', nativeUploadState: 'issued',
        'nativeSession.sessionHash': session.sessionHash }, { $set: { nativeUploadState: 'completing' } }, { session: ownerSession }).exec();
    }) : undefined;
    // A request already accepted by the provider cannot be cancelled by expiring a local lease.
    // Unknown completion is reconciled read-only; it is never retried or raced by Abort.
    return this.nativeResult(() => claimed?.modifiedCount === 1 ? this.storage.completeNativeUploadSession(reference, session, input)
      : this.storage.reconcileNativeUploadSession(reference, session, input));
  }
  private async nativeResult<T>(operation: () => Promise<T>): Promise<T> {
    try { return await operation(); }
    catch (error) {
      if (error instanceof RecordingStorageError && error.code === 'STORAGE_NATIVE_UPLOAD_PENDING') throw new ConflictException('alert native upload disposition pending');
      throw error;
    }
  }
  private nativeInput(grant: AlertMediaUploadGrantEntity) {
    if (!grant.nativeBindingHash || !grant.sizeBytes || !grant.md5Base64) throw new ConflictException('alert native reservation incomplete');
    return { expectedContentType: grant.contentType, expectedSizeBytes: grant.sizeBytes, md5Base64: grant.md5Base64,
      expiresAt: grant.expiresAt.getTime(), bindingHash: grant.nativeBindingHash };
  }

  async consume(upload: VerifiedAlertUpload, session: ClientSession) {
    if (!session?.inTransaction() || this.grants.db !== this.alerts.db) throw new ServiceUnavailableException('alert media owner transaction required');
    await touchActiveAlertsTenant(this.grants.db, session, upload.grant.tenantId);
    await this.currentScope(upload.grant.tenantId, upload.grant.cameraId, upload.grant.siteId);
    const row = await this.grants.findOne({ tenantId: upload.grant.tenantId, id: upload.grant.id }).session(session).lean().exec();
    if (row?.mode === 'native' && (!row.nativeWriteSettledAt || row.nativeReceipt?.nativeWriteSettled !== true ||
        row.nativeReceipt.version !== upload.reference.version || row.nativeReceipt.sessionHash !== row.nativeSession?.sessionHash ||
        row.nativeReceipt.bindingHash !== row.nativeBindingHash)) throw new ConflictException('alert native settlement required before consume');
    if (row?.status === 'consumed' && row.captureFingerprint === upload.fingerprint && row.objectVersion === upload.reference.version) return;
    if (!row || row.status !== 'reserved' || row.expiresAt.getTime() <= Date.now()) throw new ConflictException('alert media upload grant unavailable');
    const saved = await this.grants.updateOne({ tenantId: row.tenantId, id: row.id, status: 'reserved', expiresAt: { $gt: new Date() } },
      { $set: { status: 'consumed', captureFingerprint: upload.fingerprint, objectVersion: upload.reference.version, sizeBytes: upload.sizeBytes,
        md5Base64: upload.md5Base64, consumedAt: new Date() } }, { session }).exec();
    if (saved.modifiedCount !== 1) throw new ConflictException('alert media upload grant changed');
  }

  /** Private adapter-time read. The queue carries identity only, never provider coordinates. */
  async readNotificationMedia(input: { tenantId: string; alertId: string; cameraId: string; kind: Kind; maxBytes: number; jpegOnly?: boolean }) {
    if (!Number.isSafeInteger(input.maxBytes) || input.maxBytes <= 0 || input.maxBytes > 25 * 1024 * 1024) throw new BadRequestException('alert notification media bound invalid');
    const alert = await this.alerts.findOne({ tenantId: input.tenantId, id: input.alertId, cameraId: input.cameraId }).lean().exec();
    if (!alert) throw new NotFoundException('alert notification owner unavailable');
    const reference = input.kind === 'snapshot' ? alert.snapshotStoredObject : alert.alertRecordingStoredObject;
    if (!reference) return null;
    const grantId = input.kind === 'snapshot' ? alert.snapshotUploadGrantId : alert.alertRecordingUploadGrantId;
    const contentType = input.kind === 'snapshot' ? alert.snapshotContentType : alert.alertRecordingContentType;
    const sizeBytes = input.kind === 'snapshot' ? alert.snapshotSizeBytes : alert.alertRecordingSizeBytes;
    const permittedTypes = input.kind === 'snapshot' ? ['image/jpeg', 'image/png', 'image/webp'] : ['video/mp4'];
    if (!permittedTypes.includes(contentType ?? '') || !Number.isSafeInteger(sizeBytes) || !sizeBytes || sizeBytes > input.maxBytes || input.jpegOnly && contentType !== 'image/jpeg') return undefined;
    if (!grantId) throw new ConflictException('alert notification media binding unavailable');
    const grant = await this.grants.findOne({ tenantId: input.tenantId, id: grantId, alertId: input.alertId, cameraId: input.cameraId, kind: input.kind, status: 'consumed' }).lean().exec();
    if (!grant || grant.purpose !== `alert-${input.kind}` || grant.siteId !== alert.siteId || !grant.consumedAt || !grant.objectVersion || grant.sizeBytes !== sizeBytes || grant.contentType !== contentType ||
        reference.owner !== 'alerts' || !['gcs', 's3'].includes(reference.provider ?? '') || !isDeepStrictEqual({ ...grant.object, version: grant.objectVersion }, reference))
      throw new ConflictException('alert notification media binding unavailable');
    await this.workspace.generation(input.tenantId);
    await this.currentScope(input.tenantId, input.cameraId, alert.siteId);
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 5000);
    let stream: Awaited<ReturnType<StorageService['openStoredObjectRead']>>['stream'] | undefined;
    try {
      const opened = await this.storage.openStoredObjectRead(reference, { expectedContentType: contentType, expectedSizeBytes: sizeBytes, signal: controller.signal });
      stream = opened.stream;
      if (opened.contentType !== contentType || opened.contentLength !== sizeBytes || opened.statusCode !== 200) throw new ConflictException('alert notification native media differs');
      const chunks: Buffer[] = []; let length = 0;
      for await (const part of stream) {
        if (controller.signal.aborted) throw new ConflictException('alert notification media read timed out');
        const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
        length += chunk.length;
        if (length > input.maxBytes || length > sizeBytes) throw new ConflictException('alert notification media exceeds bound');
        chunks.push(chunk);
      }
      if (length !== sizeBytes || controller.signal.aborted) throw new ConflictException('alert notification native media differs');
      const content = Buffer.concat(chunks, length);
      if (!grant.md5Base64 || createHash('md5').update(content).digest('base64') !== grant.md5Base64) throw new ConflictException('alert notification native checksum differs');
      const valid = contentType === 'image/jpeg' ? content.length >= 3 && content.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
        : contentType === 'image/png' ? content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          : contentType === 'image/webp' ? content.toString('ascii', 0, 4) === 'RIFF' && content.toString('ascii', 8, 12) === 'WEBP'
            : content.toString('ascii', 4, 8) === 'ftyp';
      if (!valid) throw new ConflictException('alert notification media format invalid');
      const extension = contentType === 'image/jpeg' ? 'jpg' : contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'mp4';
      return { filename: `alert-${input.kind === 'snapshot' ? 'snapshot' : 'recording'}.${extension}`, content, contentType: contentType! };
    } catch (error) {
      if (error instanceof RecordingStorageError && error.code === 'STORAGE_OBJECT_MISSING') return undefined;
      throw error;
    } finally { clearTimeout(timer); stream?.destroy(); }
  }

  async authorizePurge(tenantId: string, purgeId: string) {
    const proof = record(await this.rpc('tenancy', 'tenancy.tenant.purge_authorize_owner', { tenantId: 'platform', targetTenantId: tenantId, purgeId, owner: 'alerts' }));
    if (proof.allowed !== true || !Number.isSafeInteger(proof.authorizedUntil) || Number(proof.authorizedUntil) <= Date.now() || Number(proof.authorizedUntil) > Date.now() + 30000)
      throw new ConflictException('alert media purge not authorized');
  }
  private async assertCoveredAlertReferences(tenantId: string, session?: ClientSession) {
    const present = (kind: string) => ({ $anyElementTrue: [[kind + 'StoredObject', kind + 'Bucket', kind + 'ObjectKey', kind + 'Url', 'payload.' + kind + 'Bucket', 'payload.' + kind + 'ObjectKey', 'payload.' + kind + 'Url']
      .map(field => ({ $ne: [{ $ifNull: ['$' + field, null] }, null] }))] });
    const comparisons = ['owner', 'provider', 'bindingId', 'bindingRevision', 'tenantId', 'cameraId', 'objectKey', 'bucketName'].map(field => ({
      $eq: [{ $ifNull: ['$object.' + field, null] }, { $ifNull: ['$$pointer.' + field, null] }],
    }));
    const query = this.alerts.aggregate([
      { $match: { tenantId } },
      { $project: { tenantId: 1, id: 1, cameraId: 1, media: ['snapshot', 'alertRecording'].map(kind => ({
        kind, present: present(kind), pointer: { $ifNull: ['$' + kind + 'StoredObject', null] }, grantId: { $ifNull: ['$' + kind + 'UploadGrantId', null] },
      })) } },
      { $unwind: '$media' }, { $match: { 'media.present': true } },
      { $lookup: { from: 'alert_media_upload_grants', let: { tenant: '$tenantId', camera: '$cameraId', alert: '$id', kind: '$media.kind', pointer: '$media.pointer', grant: '$media.grantId' },
        pipeline: [{ $match: { $expr: { $and: [
          { $eq: ['$tenantId', '$$tenant'] }, { $eq: ['$cameraId', '$$camera'] }, { $eq: ['$alertId', '$$alert'] },
          { $eq: ['$kind', '$$kind'] }, { $eq: ['$id', '$$grant'] }, { $eq: ['$objectVersion', '$$pointer.version'] },
          { $ne: [{ $ifNull: ['$consumedAt', null] }, null] }, ...comparisons,
        ] } } }], as: 'coverage' } },
      { $match: { 'coverage.0': { $exists: false } } }, { $limit: 1 },
    ]).option({ maxTimeMS: 3000 });
    if (session) query.session(session);
    if ((await query.exec()).length) throw new ConflictException('alert media legacy or unmatched disposition requires recovery');
  }
  async prepareTenantPurge(tenantId: string, purgeId: string) {
    await this.authorizePurge(tenantId, purgeId);
    await this.assertCoveredAlertReferences(tenantId);
    const rows = await this.grants.find({ tenantId, cleanupConfirmedAt: { $exists: false } }).sort({ id: 1 }).limit(100).lean().exec();
    for (const row of rows) {
      if (row.mode !== 'native') {
        if (row.expiresAt.getTime() > Date.now()) throw new ConflictException('alert upload capability drain pending');
        await this.grants.updateOne({ tenantId, id: row.id }, { $set: { status: 'cleanup_pending' } }).exec();
        throw new ConflictException('alert upload completion disposition unknown');
      }
      await this.authorizePurge(tenantId, purgeId);
      // A native terminal receipt closes the unique upload session; expiry alone never does.
      let actual = row.nativeReceipt, aborted = row.nativeAbort;
      if (!actual && !aborted) {
        const session = this.nativeSession(row), input = this.nativeInput(row);
        const claimed = session.protocol === 's3-multipart-single-v1' && row.nativeUploadState === 'issued'
          ? await this.grants.updateOne({ tenantId, id: row.id, status: 'reserved', nativeUploadState: 'issued', 'nativeSession.sessionHash': session.sessionHash },
            { $set: { nativeUploadState: 'aborting', status: 'cleanup_pending' } }).exec() : undefined;
        if (claimed?.modifiedCount === 1) {
          await this.authorizePurge(tenantId, purgeId);
          const terminal = await this.nativeResult(() => this.storage.abortNativeUploadSession(row.object, session, input));
          if (terminal.nativeWriteSettled !== true || terminal.bindingHash !== row.nativeBindingHash ||
              terminal.sessionHash !== session.sessionHash || terminal.protocol !== session.protocol) throw new ConflictException('alert native abort unconfirmed');
          if (terminal.outcome === 'aborted') {
            const saved = await this.grants.updateOne({ tenantId, id: row.id, nativeUploadState: 'aborting', 'nativeSession.sessionHash': terminal.sessionHash },
              { $set: { nativeAbort: terminal, nativeWriteSettledAt: new Date(), nativeUploadState: 'settled' } }).exec();
            if (saved.modifiedCount !== 1) throw new ConflictException('alert native abort persistence unconfirmed');
            aborted = terminal;
          } else if (terminal.outcome === 'completed' && terminal.completion) actual = terminal.completion;
          else throw new ConflictException('alert native abort outcome unresolved');
        } else {
          // Completing/aborting uncertainty is not permission to issue another mutating request.
          actual = await this.nativeResult(() => this.storage.reconcileNativeUploadSession(row.object, session, input));
        }
      }
      if (aborted?.outcome === 'aborted') {
        if (aborted.nativeWriteSettled !== true || aborted.bindingHash !== row.nativeBindingHash || aborted.sessionHash !== row.nativeSession?.sessionHash ||
            aborted.protocol !== row.nativeSession?.protocol) throw new ConflictException('alert native abort receipt unavailable');
        await this.authorizePurge(tenantId, purgeId);
        try { await this.storage.readStoredObjectMetadata(row.object); throw new ConflictException('alert aborted upload has unresolved object'); }
        catch (readError) { if (!(readError instanceof RecordingStorageError) || readError.code !== 'STORAGE_OBJECT_MISSING') throw readError; }
        await this.grants.updateOne({ tenantId, id: row.id, 'nativeAbort.sessionHash': aborted.sessionHash }, { $set: { cleanupConfirmedAt: new Date(), status: 'cleanup_pending' } }).exec();
        continue;
      }
      if (!actual) throw new ConflictException('alert native terminal receipt unavailable');
      if (!row.nativeReceipt) {
        if (actual.nativeWriteSettled !== true || actual.bindingHash !== row.nativeBindingHash || actual.sessionHash !== row.nativeSession?.sessionHash ||
            actual.protocol !== row.nativeSession?.protocol || actual.sizeBytes !== row.sizeBytes || actual.contentType !== row.contentType ||
            actual.md5Base64 !== row.md5Base64 || !actual.version) throw new ConflictException('alert native settlement unconfirmed');
        const settled = await this.grants.updateOne({ tenantId, id: row.id, 'nativeSession.sessionHash': actual.sessionHash },
          { $set: { nativeReceipt: actual, nativeWriteSettledAt: new Date(), nativeUploadState: 'settled', status: 'cleanup_pending' } }).exec();
        if (settled.matchedCount !== 1) throw new ConflictException('alert native settlement persistence unconfirmed');
      }
      if (!row.nativeSession || actual.nativeWriteSettled !== true || actual.bindingHash !== row.nativeBindingHash ||
          actual.sessionHash !== row.nativeSession.sessionHash || actual.protocol !== row.nativeSession.protocol || !actual.version)
        throw new ConflictException('alert native cleanup receipt unavailable');
      const reference = { ...row.object, version: actual.version };
      let missing = false;
      try { await this.storage.readStoredObjectMetadata(reference); }
      catch (error) { if (error instanceof RecordingStorageError && error.code === 'STORAGE_OBJECT_MISSING') missing = true; else throw error; }
      if (!missing) {
        if ((await this.storage.inspectStoredObjectRetention(reference)).state !== 'clear') throw new ConflictException('alert media provider retention blocks purge');
        await this.authorizePurge(tenantId, purgeId);
        await this.storage.deleteStoredObject(reference);
        try { await this.storage.readStoredObjectMetadata(reference); throw new ConflictException('alert native delete not confirmed'); }
        catch (error) { if (!(error instanceof RecordingStorageError) || error.code !== 'STORAGE_OBJECT_MISSING') throw error; }
      }
      await this.grants.updateOne({ tenantId, id: row.id, 'nativeReceipt.version': actual.version }, { $set: { cleanupConfirmedAt: new Date(), status: 'cleanup_pending' } }).exec();
    }
    if (await this.grants.exists({ tenantId, cleanupConfirmedAt: { $exists: false } }).exec()) throw new ConflictException('alert media cleanup batch pending');
  }
  async purgeConfirmedInSession(tenantId: string, session: ClientSession, purgeId: string) {
    if (!session?.inTransaction()) throw new ServiceUnavailableException('alert media purge transaction required');
    await this.authorizePurge(tenantId, purgeId);
    await this.assertCoveredAlertReferences(tenantId, session);
    if (await this.grants.exists({ tenantId, cleanupConfirmedAt: { $exists: false } }).session(session).exec()) throw new ConflictException('alert media upload disposition pending');
    const removed = await this.grants.deleteMany({ tenantId, cleanupConfirmedAt: { $exists: true } }, { session }).exec();
    return removed.deletedCount;
  }

  private async rpc(owner: 'topology' | 'tenancy', command: string, payload: Record<string, unknown>): Promise<unknown> {
    const file = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken = file ? readFileSync(file, 'utf8').trim() : process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) throw new ServiceUnavailableException('alert media owner authority unavailable');
    if (!this[owner]) this[owner] = createInternalTcpClient({ hostEnvKeys: [`${owner.toUpperCase()}_SERVICE_HOST`], portEnvKeys: [`${owner.toUpperCase()}_SERVICE_PORT`],
      defaultHost: `${owner}-service`, defaultPort: owner === 'tenancy' ? 7015 : 7001, tlsEnabledEnvKeys: [`${owner.toUpperCase()}_SERVICE_TLS_ENABLED`, 'INTERNAL_SERVICE_TLS_ENABLED'] });
    return firstValueFrom(this[owner]!.send({ cmd: command }, { ...payload, internalToken }).pipe(timeout(2000)));
  }
  onModuleDestroy() { this.topology?.close(); this.tenancy?.close(); }
}
