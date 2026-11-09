import { NotFoundException } from '@nestjs/common';
import { RecordingSourceDeletePendingError } from '../../uploads/recording-upload-grant.service';
import { RecordingsDomainService } from './recordings.service';
import { of } from 'rxjs';

describe('RecordingsDomainService', () => {
  it('validates and forwards additive list filters without losing owner authorization or UTC zero', async () => {
    const recordings = { list: jest.fn().mockResolvedValue({ data: [], meta: { total: 0 } }) };
    const service = new RecordingsDomainService(recordings as never, {} as never);
    const query = { page: 2, limit: 200, siteId: 'site-a', floorId: 'floor-a', zoneId: 'zone-a', cameraId: 'resource-a',
      cameraIds: ['resource-a'], from: 0, to: 100, order: 'startedAt_asc' as const };
    await service.list({ internalToken, tenantId: 'tenant-a', query });
    expect(recordings.list).toHaveBeenCalledWith({ ...query, limit: 100 }, 'tenant-a', undefined);
    await expect(service.list({ internalToken: 'wrong', tenantId: 'tenant-a', query })).rejects.toThrow();
    await expect(service.list({ internalToken, tenantId: 'tenant-a', query: { ...query, from: 101 } })).rejects.toThrow();
    await expect(service.list({ internalToken, tenantId: 'tenant-a', query: { ...query, kind: 'AI_EVENT_CLIP' } as never })).rejects.toThrow();
    expect(recordings.list).toHaveBeenCalledTimes(1);
  });

  it('validates optional recording site against canonical topology membership before ingest', async () => {
    const recordings = { ingest: jest.fn().mockResolvedValue({ id: 'recording-a' }) };
    const topology = { send: jest.fn((pattern) => of(pattern.cmd === 'sites.list' ?
      { data: [{ id: 'site-a', tenantId: 'tenant-a' }, { id: 'site-b', tenantId: 'tenant-a' }] } :
      { data: [{ id: 'resource-a', cameraId: 'local-a', siteId: 'site-a', tenantId: 'tenant-a' }], meta: { page: 1, limit: 2 } })) };
    const service = new RecordingsDomainService(recordings as never, topology as never);
    const body = { recordingId: 'recording-a', camera: { id: 'local-a' }, site: { id: 'site-a' },
      floor: { id: 'floor-a' }, zone: { id: 'zone-a' }, time: { start: 100, end: 200 },
      media: { bucket: 'bucket', objectKey: 'tenants/tenant-a/clip.mp4' } };
    await service.ingest({ tenantId: 'tenant-a', internalToken, body });
    expect(recordings.ingest).toHaveBeenCalledWith({ ...body, camera: { id: 'resource-a' } }, 'tenant-a');
    await expect(service.ingest({ tenantId: 'tenant-a', internalToken, body: { ...body, site: { id: 'site-b' } } })).rejects.toThrow('does not belong');
    expect(recordings.ingest).toHaveBeenCalledTimes(1);
    const { site: _site, ...withoutSite } = body;
    await service.ingest({ tenantId: 'tenant-a', internalToken, body: withoutSite });
    expect(recordings.ingest).toHaveBeenLastCalledWith({ ...body, camera: { id: 'resource-a' } }, 'tenant-a');
  });

  it('authenticates internal archive before touching the owner and propagates pending or owner failure', async () => {
    const siteWrites = { archive: jest.fn().mockResolvedValue({ tenantId: 'tenant-a', siteId: 'site-a', state: 'pending', uploadsExpireAt: 100 }) };
    const service = new RecordingsDomainService({} as never, {} as never, siteWrites as never);
    await expect(service.archiveSite({ tenantId: 'tenant-a', siteId: 'site-a', internalToken: 'wrong' })).rejects.toThrow();
    expect(siteWrites.archive).not.toHaveBeenCalled();
    await expect(service.archiveSite({ tenantId: 'tenant-a', siteId: 'site-a', internalToken })).resolves.toMatchObject({ state: 'pending' });
    expect(siteWrites.archive).toHaveBeenCalledWith('tenant-a', 'site-a');
    siteWrites.archive.mockRejectedValueOnce(new Error('owner unavailable'));
    await expect(service.archiveSite({ tenantId: 'tenant-a', siteId: 'site-a', internalToken })).rejects.toThrow('owner unavailable');
  });
  const internalToken = 'test-internal-token';

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = internalToken;
  });

  afterEach(() => {
    delete process.env.INTERNAL_SERVICE_TOKEN;
  });

  it('opts into availability only for an authenticated strict true metadata flag', async () => {
    const recordings = { getMediaMetadata: jest.fn().mockResolvedValue({ id: 'rec-1' }) };
    const service = new RecordingsDomainService(recordings as never);
    const payload = { internalToken, tenantId: 'tenant-a', id: 'rec-1', allowedCameraIds: ['cam-1'] };
    await service.mediaMetadata(payload);
    expect(recordings.getMediaMetadata).toHaveBeenLastCalledWith('rec-1', 'tenant-a', ['cam-1'], false);
    await service.mediaMetadata({ ...payload, includeAvailability: 'true' as never });
    expect(recordings.getMediaMetadata).toHaveBeenLastCalledWith('rec-1', 'tenant-a', ['cam-1'], false);
    await service.mediaMetadata({ ...payload, includeAvailability: true });
    expect(recordings.getMediaMetadata).toHaveBeenLastCalledWith('rec-1', 'tenant-a', ['cam-1'], true);
    await expect(service.mediaMetadata({ ...payload, internalToken: 'wrong', includeAvailability: true })).rejects.toThrow();
    expect(recordings.getMediaMetadata).toHaveBeenCalledTimes(3);
  });

  it('serializes unavailable thumbnails as structured RPC not found errors', async () => {
    const recordings = {
      getThumbnailMetadata: jest
        .fn()
        .mockRejectedValue(new NotFoundException('Recording rec-1 thumbnail unavailable')),
    };
    const service = new RecordingsDomainService(recordings as never);

    await expect(
      service.thumbnailMetadata({
        internalToken,
        tenantId: 'kgf-studio',
        id: 'rec-1',
        allowedCameraIds: ['cam-1'],
      }),
    ).rejects.toMatchObject({
      error: {
        statusCode: 404,
        message: 'Recording rec-1 thumbnail unavailable',
      },
    });
    expect(recordings.getThumbnailMetadata).toHaveBeenCalledWith('rec-1', 'kgf-studio', ['cam-1']);
  });

  describe('purgeTenant (recordings.tenant.purge)', () => {
    const thumbnails = () => ({ prepareTenantPurge: jest.fn(async () => undefined), finishTenantPurge: jest.fn(async () => 0) });
    const makeService = (recordings: unknown) => new RecordingsDomainService(recordings as never, {} as never,
      { beginTenantPurge: jest.fn(async () => undefined), finishTenantPurge: jest.fn(async () => 0) } as never,
      { purgeTenant: jest.fn(async () => ({ sessions: 0, sources: 0 })) } as never,
      { purgeTenant: jest.fn(async () => ({ deleted: 0, complete: true })) } as never,
      { purgeTenant: jest.fn(async () => 0) } as never, thumbnails() as never);
    it('reports known upload disposition pending without erasing the tenant fence or leaking provider details', async () => {
      const recordings = { purgeTenant: jest.fn(async () => ({ deleted: 0, complete: true })) };
      const barriers = { beginTenantPurge: jest.fn(async () => undefined), finishTenantPurge: jest.fn(async () => 0) };
      const historical = { purgeTenant: jest.fn(async () => ({ sessions: 0, sources: 0 })) };
      const exports = { purgeTenant: jest.fn(async () => ({ deleted: 0, complete: true })) };
      const uploads = { purgeTenant: jest.fn(async () => { throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN'); }) };
      const service = new RecordingsDomainService(recordings as never, {} as never, barriers as never, historical as never, exports as never, uploads as never, thumbnails() as never);
      expect(await service.purgeTenant({ internalToken, tenantId: 'tenant-A', purgeId: 'operation-A' })).toEqual({ ok: false, reason: 'recordings_upload_disposition_pending', retryable: true });
      expect(barriers.finishTenantPurge).not.toHaveBeenCalled();
    });

    it('does not touch source rows while upload drain, historical closure or export byte disposal remains pending', async () => {
      const recordings = { purgeTenant: jest.fn() };
      const barriers = { beginTenantPurge: jest.fn().mockRejectedValueOnce(new Error('upload drain')), finishTenantPurge: jest.fn() };
      const historical = { purgeTenant: jest.fn().mockResolvedValue({ sessions: 0, sources: 0 }) };
      const exports = { purgeTenant: jest.fn().mockResolvedValue({ deleted: 0, complete: false }) };
      const service = new RecordingsDomainService(recordings as never, {} as never, barriers as never, historical as never, exports as never, { purgeTenant: jest.fn(async () => 0) } as never, thumbnails() as never);
      expect(await service.purgeTenant({ internalToken, tenantId: 'tenant-A', purgeId: 'operation-A' })).toMatchObject({ ok: false });
      expect(historical.purgeTenant).not.toHaveBeenCalled();
      barriers.beginTenantPurge.mockResolvedValue(undefined);
      expect(await service.purgeTenant({ internalToken, tenantId: 'tenant-A', purgeId: 'operation-A' })).toMatchObject({ ok: false, reason: 'recordings_export_purge_incomplete' });
      expect(recordings.purgeTenant).not.toHaveBeenCalled();
      expect(barriers.finishTenantPurge).not.toHaveBeenCalled();
    });
    it('preserves the tenant fence while uploaded bytes remain pending and reports the actual eighth collection count after retry', async () => {
      const recordings = { purgeTenant: jest.fn().mockResolvedValue({ deleted: 0, complete: true, deletedIntents: 0, deletedPolicies: 0 }) };
      const barriers = { beginTenantPurge: jest.fn(async () => undefined), finishTenantPurge: jest.fn(async () => 2) };
      const historical = { purgeTenant: jest.fn(async () => ({ sessions: 0, sources: 0 })) };
      const exports = { purgeTenant: jest.fn(async () => ({ deleted: 0, complete: true })) };
      const uploads = { purgeTenant: jest.fn().mockRejectedValueOnce(new Error('uploaded version held')).mockResolvedValueOnce(3) };
      const service = new RecordingsDomainService(recordings as never, {} as never, barriers as never, historical as never, exports as never, uploads as never, thumbnails() as never);
      expect(await service.purgeTenant({ internalToken, tenantId: 'tenant-A', purgeId: 'operation-A' })).toMatchObject({ ok: false });
      expect(barriers.finishTenantPurge).not.toHaveBeenCalled();
      expect(await service.purgeTenant({ internalToken, tenantId: 'tenant-A', purgeId: 'operation-A' })).toMatchObject({ ok: true, deleted: { recording_upload_grants: 3, recording_site_write_barriers: 2 } });
      expect(uploads.purgeTenant).toHaveBeenCalledWith('tenant-A', 'operation-A');
    });
    it('refuses a call with no valid internal token, before touching the store', async () => {
      const recordings = { purgeTenant: jest.fn() };
      const service = makeService(recordings);

      await expect(
        service.purgeTenant({ internalToken: 'wrong', tenantId: 'kgf-studio', purgeId: 'op-1' }),
      ).rejects.toThrow();
      expect(recordings.purgeTenant).not.toHaveBeenCalled();
    });

    // COVERAGE PROOF: the reply's `deleted` map covers exactly
    // TENANT_PURGE_OWNED_COLLECTIONS['recordings.tenant.purge'] = ['recordings'] — one key, and it
    // is present even when the count is zero, so `readPurgeResult` in services/tenancy never
    // refuses this reply as vacuous.
    it('reports ok:true with a deleted.recordings count, covering the owned collection', async () => {
      const recordings = {
        purgeTenant: jest.fn().mockResolvedValue({ deleted: 7, complete: true }),
      };
      const service = makeService(recordings);

      const result = await service.purgeTenant({
        internalToken,
        tenantId: 'kgf-studio',
        purgeId: 'op-1',
      });

      expect(recordings.purgeTenant).toHaveBeenCalledWith('kgf-studio', 'op-1', expect.any(Number));
      expect(result).toEqual({ ok: true, deleted: { recordings: 7, recording_deletion_intents: 0, recording_retention_policies: 0, recording_historical_sessions: 0, recording_historical_sources: 0, recording_export_jobs: 0, recording_thumbnail_jobs: 0, recording_site_write_barriers: 0, recording_upload_grants: 0 } });
    });

    // A PARTIAL RUN IS NOT `ok`. This owner pages its work because every row points at a GCS
    // object, and a large tenant does not fit in the driver's 30 s. `ok` means "nothing of this
    // tenant's remains here" and the driver advances the entire fan-out on it, so answering ok
    // mid-way is a customer's video surviving a deletion the console called complete. Retryable is
    // honest and cheap: the rows the run did delete are gone, so the next attempt starts smaller.
    // MUTATION PROOF: ignore `complete` and always answer ok, and this goes red.
    it('answers a retryable refusal, never ok, when the run left rows behind', async () => {
      const recordings = {
        purgeTenant: jest.fn().mockResolvedValue({ deleted: 250, complete: false }),
      };
      const service = makeService(recordings);

      const result = await service.purgeTenant({
        internalToken,
        tenantId: 'kgf-studio',
        purgeId: 'op-1b',
      });

      expect(result).toEqual({
        ok: false,
        reason: 'recordings_purge_incomplete',
        retryable: true,
      });
    });

    // IDEMPOTENCY PROOF: a second call against a tenant with nothing left reports ok with a zero
    // count, never a failure — the same rule `readPurgeResult` documents for every owner.
    it('is idempotent: a re-drive with nothing left still answers ok with a legitimate zero', async () => {
      const recordings = {
        purgeTenant: jest.fn().mockResolvedValue({ deleted: 0, complete: true }),
      };
      const service = makeService(recordings);

      const result = await service.purgeTenant({
        internalToken,
        tenantId: 'kgf-studio',
        purgeId: 'op-2',
      });

      expect(result).toEqual({ ok: true, deleted: { recordings: 0, recording_deletion_intents: 0, recording_retention_policies: 0, recording_historical_sessions: 0, recording_historical_sources: 0, recording_export_jobs: 0, recording_thumbnail_jobs: 0, recording_site_write_barriers: 0, recording_upload_grants: 0 } });
    });

    it('answers a retryable ok:false, never a thrown error, when the store is unavailable', async () => {
      const recordings = {
        purgeTenant: jest.fn().mockRejectedValue(new Error('mongo connection closed')),
      };
      const service = makeService(recordings);

      const result = await service.purgeTenant({
        internalToken,
        tenantId: 'kgf-studio',
        purgeId: 'op-3',
      });

      expect(result).toEqual({
        ok: false,
        reason: 'recordings_purge_store_unavailable',
        retryable: true,
      });
    });

    it('requires tenantId before calling the store', async () => {
      const recordings = { purgeTenant: jest.fn() };
      const service = makeService(recordings);

      await expect(
        service.purgeTenant({ internalToken, tenantId: '', purgeId: 'op-4' }),
      ).rejects.toThrow('tenantId is required');
      expect(recordings.purgeTenant).not.toHaveBeenCalled();
    });
  });
});
