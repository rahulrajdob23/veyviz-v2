import { GoneException, NotFoundException } from '@nestjs/common';
import { protectForensicsEvidence, readForensicsEvidence } from './forensics-evidence';

describe('Forensics authenticated evidence projection', () => {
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
});
