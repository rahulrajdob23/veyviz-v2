import { GoneException, NotFoundException } from '@nestjs/common';
import { deriveForensicsRecordingUrl, protectForensicsEvidence, readForensicsEvidence } from './forensics-evidence';
import type { ForensicsEvidenceUploadGrant } from '@veyviz/contracts';

describe('Forensics authenticated evidence projection', () => {
  it('resolves a private provider locator only through its completed tenant-scoped owner grant', () => {
    const objectKey = 'tenants/tenant-a/forensics/uploads/search/task/result/frame.jpg';
    const locator = `veyviz-evidence://object/aws/${objectKey}`;
    const storedObject = { provider: 's3' as const, bindingId: 'aws', bindingRevision: 'r1', tenantId: 'tenant-a', cameraId: 'cam-a', owner: 'forensics' as const, objectKey, version: 'version-a' };
    const grant = { tenantId: 'tenant-a', locator, objectKey, completedAt: 1000, storedObject, request: { contentType: 'image/jpeg', byteLength: 42 } } as ForensicsEvidenceUploadGrant;
    expect(readForensicsEvidence({ frameUrl: locator }, ['frameUrl'], 'tenant-a', [grant])).toMatchObject({ storedObject, contentType: 'image/jpeg', sizeBytes: 42 });
    for (const grants of [[], [{ ...grant, completedAt: undefined }], [{ ...grant, tenantId: 'tenant-b' }]]) expect(() => readForensicsEvidence({ frameUrl: locator }, ['frameUrl'], 'tenant-a', grants)).toThrow(GoneException);
    const publicValue = protectForensicsEvidence({ frameUrl: locator }, 'search');
    expect(JSON.stringify(publicValue)).toContain('/web-api/media/forensics/search/evidence');
    expect(JSON.stringify(publicValue)).not.toContain('veyviz-evidence:');
  });
  const originalUrl = 'https://storage.googleapis.com/private-evidence/tenants/tenant-a/original.mp4?Signature=secret';
  const owner = { tenantId: 'tenant-a', source: { type: 'recording' as const, recordingId: 'recording-a', url: originalUrl,
    recordingInterval: { from: '2026-10-02T00:00:00.000Z', to: '2026-10-02T00:00:16.470Z', basis: 'recordings_owner' as const } } };
  const project = (capturedAt: string, recordingUrl = originalUrl, context: Parameters<typeof protectForensicsEvidence>[2] = owner) =>
    protectForensicsEvidence({ items: [{ capturedAt, recordingUrl, frameUrl: originalUrl, snippetUrl: originalUrl }] }, 'search-a', context) as
      { items: Array<{ recordingUrl: string; frameUrl: string; snippetUrl: string }> };

  it.each([['2026-10-02T00:00:05.000Z', 5], ['2026-10-02T00:00:00.000Z', 0]])(
    'preserves the original recording offset at %s using owner interval and object identity', (capturedAt, seconds) => {
      const value = project(capturedAt, 'gs://private-evidence/tenants/tenant-a/original.mp4');
      expect(value.items[0].recordingUrl).toBe('/web-api/media/forensics/search-a/evidence?path=%5B%22items%22%2C%220%22%2C%22recordingUrl%22%5D#t=' + seconds);
      expect(value.items[0].frameUrl).not.toContain('#t=');
      expect(value.items[0].snippetUrl).not.toContain('#t=');
      expect(JSON.stringify(value)).not.toMatch(/storage.googleapis|private-evidence|Signature|secret/);
      expect(owner.source.url).toBe(originalUrl);
    });

  it.each(['gs://private-evidence/tenants/tenant-a/derivative.mp4',
    'gs://different-bucket/tenants/tenant-a/original.mp4', 'gs://private-evidence/tenants/tenant-b/original.mp4',
    'https://external.example/original.mp4#t=99'])('does not infer an original offset for %s', url => {
      expect(project('2026-10-02T00:00:05.000Z', url).items[0].recordingUrl).not.toContain('#t=');
    });

  it.each(['not-a-date', '2026-10-01T23:59:59.999Z', '2026-10-02T00:00:16.470Z'])('omits invalid or out-of-range capturedAt %s', capturedAt => {
    expect(project(capturedAt).items[0].recordingUrl).not.toContain('#t=');
  });

  it('does not infer offsets from missing or unsupported owner interval evidence', () => {
    for (const source of [
      { ...owner.source, recordingInterval: undefined },
      { ...owner.source, recordingInterval: { ...owner.source.recordingInterval, basis: 'worker_assertion' } },
      { ...owner.source, recordingInterval: { ...owner.source.recordingInterval, from: 'invalid' } },
      { ...owner.source, recordingInterval: { ...owner.source.recordingInterval, to: owner.source.recordingInterval.from } },
      { type: 'approvedUrl', url: originalUrl },
    ]) {
      const context = { tenantId: owner.tenantId, source } as Parameters<typeof protectForensicsEvidence>[2];
      expect(project('2026-10-02T00:00:05.000Z', originalUrl, context).items[0].recordingUrl).not.toContain('#t=');
    }
    const legacy = protectForensicsEvidence({ items: [{ capturedAt: '2026-10-02T00:00:05.000Z', recordingUrl: originalUrl }] }, 'legacy');
    expect(JSON.stringify(legacy)).not.toContain('#t=');
  });

  it('keeps public media on the app proxy and resolves only tenant-owned stored references', () => {
    const frameUrl = 'https://storage.googleapis.com/private-evidence/tenants/tenant-a/result.jpg?X-Goog-Signature=private';
    const raw = { items: [{ id: 'result-a', confidence: .93, frameUrl,
      sourceSnapshot: { snippetUrl: 'https://external.example/private.mp4' },
      rawSnapshot: { frameUrl }, storageKey: 'tenants/tenant-a/secret.jpg' }],
      people: [{ faceUrl: 'https://external.example/person.jpg' }] };
    const publicValue = protectForensicsEvidence(raw, 'search-a') as typeof raw;
    expect(publicValue.items[0].confidence).toBe(.93);
    expect(publicValue.items[0].frameUrl).toBe('/web-api/media/forensics/search-a/evidence?path=%5B%22items%22%2C%220%22%2C%22frameUrl%22%5D');
    expect(JSON.stringify(publicValue)).not.toMatch(/storage.googleapis|external.example|Signature|storageKey|rawSnapshot/);
    expect(readForensicsEvidence(raw, ['items', '0', 'frameUrl'], 'tenant-a')).toEqual({tenantId:'tenant-a',bucket:'private-evidence',objectKey:'tenants/tenant-a/result.jpg'});
    expect(() => readForensicsEvidence(raw, ['items', '0', 'frameUrl'], 'tenant-b')).toThrow(GoneException);
    expect(() => readForensicsEvidence(raw, ['items', '0', 'sourceSnapshot', 'snippetUrl'], 'tenant-a')).toThrow(GoneException);
    for (const mediaPath of [['__proto__','frameUrl'],['items','0','rawSnapshot','frameUrl'],['items','0','confidence'],['items','9','frameUrl']]) {
      expect(() => readForensicsEvidence(raw, mediaPath, 'tenant-a')).toThrow(NotFoundException);
    }
    for (const invalid of [
      'https://storage.googleapis.com.evil/private-evidence/tenants/tenant-a/result.jpg',
      'https://storage.googleapis.com:123/private-evidence/tenants/tenant-a/result.jpg',
      'https://user:secret@storage.googleapis.com/private-evidence/tenants/tenant-a/result.jpg',
      'https://storage.googleapis.com/private-evidence/tenants/tenant-a/%2e%2e/tenant-b/result.jpg',
      'https://storage.googleapis.com/private-evidence/tenants/tenant-a/x%2f..%2fy.jpg',
      'gs://private-evidence/tenants/tenant-b/result.jpg',
    ]) expect(() => readForensicsEvidence({frameUrl:invalid}, ['frameUrl'], 'tenant-a')).toThrow(GoneException);
    expect(readForensicsEvidence({frameUrl:'gs://private-evidence/tenant-a/clip.mp4'}, ['frameUrl'], 'tenant-a').objectKey).toBe('tenant-a/clip.mp4');
    expect(raw.items[0].frameUrl).toBe(frameUrl); // Projection does not rewrite persisted worker input.
  });

  it('derives a native match recording handoff from committed owner evidence without signer query or stored mutation', () => {
    const item = { cameraId: 'cam-1', capturedAt: '2026-10-02T00:00:05.000Z',
      sourceSnapshot: { sourceType: 'recording', recordingId: owner.source.recordingId, cameraId: 'cam-1', capturedAt: '2026-10-02T00:00:05.000Z' } };
    const record = { ...owner, source: { ...owner.source, cameraId: 'cam-1' } };
    const recordingUrl = deriveForensicsRecordingUrl(record, item);
    expect(recordingUrl).toBe('gs://private-evidence/tenants/tenant-a/original.mp4');
    const projected = protectForensicsEvidence({ items: [{ ...item, recordingUrl }] }, 'native-search', record);
    expect(JSON.stringify(projected)).toContain('#t=5');
    expect(JSON.stringify(projected)).not.toMatch(/storage.googleapis|private-evidence|Signature|secret/);
    expect(item).not.toHaveProperty('recordingUrl');
    expect(record.source.url).toBe(originalUrl);
    expect(deriveForensicsRecordingUrl(record, { ...item, sourceSnapshot: { ...item.sourceSnapshot, recordingId: 'other-recording' } })).toBeUndefined();
    expect(deriveForensicsRecordingUrl(record, { ...item, cameraId: 'cam-2' })).toBeUndefined();
    expect(deriveForensicsRecordingUrl(record, { ...item, capturedAt: record.source.recordingInterval.to,
      sourceSnapshot: { ...item.sourceSnapshot, capturedAt: record.source.recordingInterval.to } })).toBeUndefined();
    expect(deriveForensicsRecordingUrl({ ...record, tenantId: 'tenant-b' }, item)).toBeUndefined();
    expect(deriveForensicsRecordingUrl({ ...record, source: { ...record.source, url: 'https://external.example/clip.mp4' } }, item)).toBeUndefined();
    expect(deriveForensicsRecordingUrl({ ...record, source: { ...record.source, recordingInterval: undefined } }, item)).toBeUndefined();
  });
});
