import { RECORDING_EXPORT_INTERNAL_COMMANDS } from '@veyviz/contracts';
import { RecordingExportsController } from './recording-exports.controller';

describe('RecordingExportsController', () => {
  it('publishes additive request/read/status and worker lifecycle commands', () => {
    expect(RECORDING_EXPORT_INTERNAL_COMMANDS).toEqual({
      request: 'recordings.export.request',
      read: 'recordings.export.read',
      status: 'recordings.export.status',
      claim: 'recordings.export.worker.claim',
      renew: 'recordings.export.worker.renew',
      complete: 'recordings.export.worker.complete',
      fail: 'recordings.export.worker.fail',
      expire: 'recordings.export.worker.expire',
    });
  });

  it('delegates worker completion without translating output metadata into a URL', async () => {
    const exports = {
      complete: jest.fn().mockResolvedValue({ id: 'job-1', status: 'completed' }),
    };
    const controller = new RecordingExportsController(exports as never);
    const payload = {
      tenantId: 'tenant-a',
      internalToken: 'token',
      workerId: 'worker-a',
      jobId: 'job-1',
      claimToken: 'claim',
      sizeBytes: 100,
    };

    await expect(controller.complete(payload)).resolves.toEqual({
      id: 'job-1',
      status: 'completed',
    });
    expect(exports.complete).toHaveBeenCalledWith(payload);
  });
});
