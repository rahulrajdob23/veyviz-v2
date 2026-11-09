import { randomUUID } from 'node:crypto';
import { createConnection } from 'mongoose';
import { RecordingSiteWriteBarrierEntity, RecordingSiteWriteBarrierSchema } from '../models/recording-site-write-barrier.model';
import { RecordingEntity, RecordingSchema } from '../models/recording.model';
import { RecordingSiteWriteBarrierService } from './recording-site-write-barrier.service';
import { RecordingsService } from './recordings.service';

const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(uri ? describe : describe.skip)('Recordings archive with real owner Mongo transactions', () => {
  jest.setTimeout(30_000);
  async function fixture() {
    const connection = await createConnection(uri!, { dbName: `recording_archive_${randomUUID().replaceAll('-', '')}` }).asPromise();
    const barriers = connection.model(RecordingSiteWriteBarrierEntity.name, RecordingSiteWriteBarrierSchema);
    const recordings = connection.model(RecordingEntity.name, RecordingSchema);
    await Promise.all([barriers.init(), recordings.init()]);
    const authorizer = { assertTenantWriteAllowed: jest.fn(async () => undefined), assertPurgeAllowed: jest.fn(async () => undefined) };
    const service = new RecordingSiteWriteBarrierService(barriers, authorizer as never);
    const ingester = new RecordingsService(recordings, {} as never,
      { buildPublicUrl: () => undefined } as never, { assertIngestAllowed: () => undefined, consumeUpload: async () => undefined,
        verifyIngest: async (dto: { recordingId: string; camera: { id: string } }, tenantId: string) => ({
          reference: { tenantId, cameraId: dto.camera.id, bucketName: 'owner-bucket', objectKey: `tenants/${tenantId}/recordings/${dto.camera.id}/${dto.recordingId}/clip.mp4`, version: '7' },
          grant: { id: '00000000-0000-4000-8000-000000000001' }, sizeBytes: 10, md5Base64: '1B2M2Y8AsgTpgAmY7PhCfg==', captureFingerprint: 'fixture' }),
      } as never, service);
    const recording = { tenantId: 'tenant-a', siteId: 'site-a', id: 'recording-a', identityVersion: 1,
      cameraId: 'camera-a', tStart: 100, tEnd: 200, vaultKey: 'tenants/tenant-a/clip.mp4' };
    const input = { recordingId: recording.id, camera: { id: recording.cameraId }, site: { id: recording.siteId },
      floor: { id: 'floor-a' }, zone: { id: 'zone-a' }, time: { start: recording.tStart, end: recording.tEnd },
      media: { uploadGrantId: '00000000-0000-4000-8000-000000000001' } };
    return { connection, barriers, recordings, service, recording, ingester, input, authorizer };
  }

  it('commits an in-flight ingest before close acknowledges and refuses all later writes without erasing history', async () => {
    const f = await fixture();
    try {
      let entered!: () => void, release!: () => void;
      const ready = new Promise<void>((resolve) => { entered = resolve; });
      const held = new Promise<void>((resolve) => { release = resolve; });
      const ingest = f.service.withActiveWrite('tenant-a', 'site-a', async (session) => {
        entered(); await held;
        await f.recordings.create([f.recording], { session });
      });
      await ready;
      const archive = f.service.archive('tenant-a', 'site-a');
      release(); await ingest;
      await expect(archive).resolves.toMatchObject({ state: 'applied', uploadsExpireAt: 0 });
      const write = jest.fn();
      await expect(f.service.withActiveWrite('tenant-a', 'site-a', write)).rejects.toMatchObject({ status: 403 });
      expect(write).not.toHaveBeenCalled();
      expect(await f.recordings.find({ tenantId: 'tenant-a' }).lean().exec()).toHaveLength(1);
      await f.service.withActiveWrite('tenant-b', 'site-a', async (session) => {
        await f.recordings.create([{ ...f.recording, tenantId: 'tenant-b' }], { session });
      });
      expect(await f.recordings.find({ tenantId: 'tenant-b' }).lean().exec()).toHaveLength(1);
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('drains real tenant barriers and cannot recreate owner writes after authoritative lifecycle deletion', async () => {
    const f = await fixture();
    try {
      await f.service.withActiveWrite('tenant-a', 'site-a', async () => undefined);
      await f.service.beginTenantPurge('tenant-a', 'operation-a');
      expect(await f.barriers.countDocuments({ tenantId: 'tenant-a', archived: false }).exec()).toBe(0);
      expect(await f.service.finishTenantPurge('tenant-a', 'operation-a')).toBe(2);
      expect(await f.barriers.countDocuments({ tenantId: 'tenant-a' }).exec()).toBe(0);
      f.authorizer.assertTenantWriteAllowed.mockRejectedValue(new Error('lifecycle is PURGING'));
      const write = jest.fn();
      await expect(f.service.withActiveWrite('tenant-a', 'site-b', write)).rejects.toThrow('PURGING');
      expect(write).not.toHaveBeenCalled();
      expect(await f.barriers.countDocuments({ tenantId: 'tenant-a' }).exec()).toBe(0);
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('rejects a snapshot started before archive when it attempts the active-site fence', async () => {
    const f = await fixture(); const session = await f.connection.startSession();
    try {
      await f.service.withActiveWrite('tenant-a', 'site-a', async () => undefined);
      session.startTransaction();
      expect(await f.barriers.findOne({ tenantId: 'tenant-a', siteId: 'site-a' }).session(session).lean().exec()).toMatchObject({ archived: false });
      await f.service.archive('tenant-a', 'site-a');
      await expect(f.barriers.findOneAndUpdate(
        { tenantId: 'tenant-a', siteId: 'site-a', archived: false }, { $inc: { activityVersion: 1 } }, { session },
      ).exec()).rejects.toMatchObject({ code: 112 });
      expect(await f.recordings.countDocuments().exec()).toBe(0);
    } finally { await session.abortTransaction(); await session.endSession(); await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('rolls back a failed ingest and keeps reserved uploads pending across cold owner retries until exact expiry', async () => {
    const f = await fixture();
    try {
      await expect(f.service.withActiveWrite('tenant-a', 'site-a', async (session) => {
        await f.recordings.create([f.recording], { session }); throw new Error('ingest failure');
      })).rejects.toThrow('ingest failure');
      expect(await f.recordings.countDocuments().exec()).toBe(0);
      const expiresAt = Date.now() + 60_000;
      await f.service.reserveUpload('tenant-a', 'site-a', expiresAt);
      const cold = new RecordingSiteWriteBarrierService(f.barriers, f.authorizer as never);
      await expect(cold.archive('tenant-a', 'site-a')).resolves.toMatchObject({ state: 'pending', uploadsExpireAt: expiresAt });
      await expect(cold.archive('tenant-a', 'site-a')).resolves.toMatchObject({ state: 'pending', uploadsExpireAt: expiresAt });
      await expect(cold.reserveUpload('tenant-a', 'site-a', Date.now() + 60_000)).rejects.toMatchObject({ status: 403 });
      const clock = jest.spyOn(Date, 'now').mockReturnValue(expiresAt);
      try { await expect(cold.archive('tenant-a', 'site-a')).resolves.toMatchObject({ state: 'applied', uploadsExpireAt: expiresAt }); }
      finally { clock.mockRestore(); }
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('keeps same-scope retries singular and refuses camera/site reassignment without mutating the old row', async () => {
    const f = await fixture();
    try {
      await f.ingester.ingest(f.input, 'tenant-a');
      await f.ingester.ingest(f.input, 'tenant-a');
      const before = JSON.stringify(await f.recordings.findOne({ tenantId: 'tenant-a', id: 'recording-a' }).lean().exec());
      for (const input of [ { ...f.input, camera: { id: 'camera-b' } }, { ...f.input, site: { id: 'site-b' } } ]) {
        await expect(f.ingester.ingest(input, 'tenant-a')).rejects.toMatchObject({ status: 409 });
        expect(JSON.stringify(await f.recordings.findOne({ tenantId: 'tenant-a', id: 'recording-a' }).lean().exec())).toBe(before);
      }
      expect(await f.recordings.countDocuments().exec()).toBe(1);
      await f.service.archive('tenant-a', 'site-a');
      await expect(f.ingester.ingest(f.input, 'tenant-a')).rejects.toMatchObject({ status: 403 });
      expect(JSON.stringify(await f.recordings.findOne({ tenantId: 'tenant-a', id: 'recording-a' }).lean().exec())).toBe(before);
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('refuses missing/null historical site even on the same camera and resolves conflicting concurrent identity inserts once', async () => {
    const f = await fixture();
    try {
      for (const siteId of [undefined, null]) {
        await f.recordings.deleteMany({}).exec();
        await f.recordings.create({ ...f.recording, siteId });
        const before = JSON.stringify(await f.recordings.findOne({ id: 'recording-a' }).lean().exec());
        await expect(f.ingester.ingest(f.input, 'tenant-a')).rejects.toMatchObject({ status: 409 });
        expect(JSON.stringify(await f.recordings.findOne({ id: 'recording-a' }).lean().exec())).toBe(before);
      }
      await f.recordings.deleteMany({}).exec();
      const attempts = await Promise.allSettled([
        f.ingester.ingest(f.input, 'tenant-a'),
        f.ingester.ingest({ ...f.input, camera: { id: 'camera-b' }, site: { id: 'site-b' } }, 'tenant-a'),
      ]);
      expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
      const failed = attempts.find((attempt) => attempt.status === 'rejected') as PromiseRejectedResult;
      expect(failed.reason).toMatchObject({ status: 409 });
      expect(await f.recordings.countDocuments().exec()).toBe(1);
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });
});
