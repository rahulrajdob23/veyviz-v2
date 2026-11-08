import { RECORDING_EXPORT_STATUSES, RecordingExportJobSchema } from './recording-export-job.model';

describe('RecordingExportJobSchema', () => {
  it('allows only optional owner provenance version 1 without defaulting historical jobs', () => {
    const path = RecordingExportJobSchema.path('identityVersion');
    expect(path.options.enum).toEqual([1]);
    expect(path.options.default).toBeUndefined();
    expect(path.options.required).toBeUndefined();
  });
  it('defines the complete durable export lifecycle', () => {
    expect(RECORDING_EXPORT_STATUSES).toEqual([
      'queued',
      'running',
      'completed',
      'failed',
      'expired',
    ]);
  });

  it('scopes idempotency to tenant and principal without a TTL that can erase recovery bindings', () => {
    const indexes = RecordingExportJobSchema.indexes();
    const idempotency = indexes.find(([fields]) => {
      const keys = fields as Record<string, number>;
      return (
        keys.tenantId === 1 && keys.principalBindingHash === 1 && keys.idempotencyKeyHash === 1
      );
    });
    expect(idempotency?.[1]).toEqual(expect.objectContaining({ unique: true }));
    // Ticket/job expiry cannot erase the only recovery pointer to an unsettled native writer.
    expect(indexes.filter(([, options]) => options.expireAfterSeconds !== undefined)).toEqual([]);
    expect(indexes.some(([fields]) => 'expiresAt' in fields && !('purgeAt' in fields))).toBe(true);
  });

  it('indexes the worker scan in the exact sort order nextWorkerTenant asks for', () => {
    const workerScan = RecordingExportJobSchema.indexes().find(
      ([, options]) =>
        (options as { name?: string } | undefined)?.name === 'recording_export_worker_scan',
    );

    // Key order must equal the sort order or the findOne still blocking-sorts.
    expect(workerScan?.[0]).toEqual({ expiresAt: 1, availableAt: 1, createdAt: 1 });
    expect(Object.keys(workerScan?.[0] ?? {})).toEqual(['expiresAt', 'availableAt', 'createdAt']);
  });
});
