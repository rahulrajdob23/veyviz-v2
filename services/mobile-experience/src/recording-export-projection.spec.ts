import { projectExportJob } from './projection';

describe('recording export public metadata projection', () => {
  const base = { id: 'job', tenantId: 'tenant-a', cameraId: 'camera', recordingId: 'recording', status: 'completed',
    selectedInterval: { from: 1000, to: 3000 }, expiresAt: '2026-11-08T20:00:00.000Z',
    output: { contentType: 'video/mp4', sizeBytes: 42, checksumSha256: 'a'.repeat(64),
      actualFrameBounds: { from: 1020, to: 2980 }, durationMs: 1960, bucket: 'private', objectKey: 'private/key',
      storedObject: { objectKey: 'private/key' } } };
  it('retains actual interval, frames, checksum and expiry without exposing provider coordinates', () => {
    const projected = projectExportJob(base, 'tenant-a');
    expect(projected).toMatchObject({ cameraId: 'camera', selectedInterval: base.selectedInterval, expiresAt: base.expiresAt,
      downloadReady: true, output: { actualFrameBounds: base.output.actualFrameBounds, durationMs: 1960, checksumSha256: 'a'.repeat(64), precision: 'decoded_frame_timestamps' } });
    expect(JSON.stringify(projected)).not.toMatch(/private|objectKey|storedObject|bucket/);
  });
  it('does not advertise unknown, cleaning or out-of-range selected output as downloadable', () => {
    for (const row of [{ ...base, output: undefined }, { ...base, status: 'queued' }, { ...base, selectedInterval: { from: 3000, to: 1000 } },
      { ...base, output: { ...base.output, checksumSha256: undefined } }, { ...base, cleanupDisposition: { state: 'pending' } },
      { ...base, output: { ...base.output, actualFrameBounds: { from: 999, to: 2980 } } }]) {
      expect(projectExportJob(row, 'tenant-a').downloadReady).toBe(false);
      expect(projectExportJob(row, 'tenant-a').output).toBeUndefined();
    }
  });
  it('retains compatibility with whole-file metadata and rejects a foreign tenant', () => {
    expect(projectExportJob({ ...base, selectedInterval: undefined }, 'tenant-a')).toMatchObject({ downloadReady: true, output: { sizeBytes: 42 } });
    expect(() => projectExportJob(base, 'tenant-b')).toThrow();
  });
});
