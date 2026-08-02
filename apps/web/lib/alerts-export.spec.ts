import { exportAlertsCsv, exportAlertsJson } from './alerts-export';

describe('alerts export media URL redaction', () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;
  let lastBlobText = '';

  beforeEach(() => {
    lastBlobText = '';
    URL.createObjectURL = jest.fn((blob: Blob) => {
      void blob.text().then((text) => {
        lastBlobText = text;
      });
      return 'blob:alerts-export';
    });
    URL.revokeObjectURL = jest.fn();
    (global as unknown as { document: Document }).document = {
      body: { appendChild: jest.fn() },
      createElement: jest.fn(() => ({
        href: '',
        download: '',
        click: jest.fn(),
        remove: jest.fn(),
      })),
    } as unknown as Document;
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectUrl;
    URL.revokeObjectURL = originalRevokeObjectUrl;
    delete (global as unknown as { document?: Document }).document;
  });

  it('does not export direct GCS signed alert snapshot URLs to CSV', async () => {
    exportAlertsCsv([
      {
        ts: 1780000000000,
        cameraId: 'cam-1',
        type: 'watchlist_match',
        category: 'suspicious',
        severity: 'high',
        snapshotUrl:
          'https://storage.googleapis.com/alerts-bucket/tenants/tenant-a/alerts/alert-1/snapshot.jpg?X-Goog-Signature=abc',
      },
    ]);

    await new Promise(process.nextTick);
    expect(lastBlobText).not.toContain('storage.googleapis.com');
    expect(lastBlobText).not.toContain('X-Goog-Signature');
  });

  it('does not export direct GCS signed alert snapshot URLs to JSON', async () => {
    exportAlertsJson([
      {
        ts: 1780000000000,
        cameraId: 'cam-1',
        type: 'watchlist_match',
        category: 'suspicious',
        severity: 'high',
        snapshotUrl:
          'https://storage.googleapis.com/alerts-bucket/tenants/tenant-a/alerts/alert-1/snapshot.jpg?GoogleAccessId=signer',
      },
    ]);

    await new Promise(process.nextTick);
    expect(lastBlobText).not.toContain('storage.googleapis.com');
    expect(lastBlobText).not.toContain('GoogleAccessId');
  });

  it('does not export direct GCS signed alert recording URLs to JSON', async () => {
    exportAlertsJson([
      {
        ts: 1780000000000,
        cameraId: 'cam-1',
        type: 'watchlist_match',
        category: 'suspicious',
        severity: 'high',
        alertRecordingUrl:
          'https://storage.googleapis.com/alerts-bucket/tenants/tenant-a/alerts/alert-1/clip.mp4?X-Goog-Credential=signer',
      },
    ]);

    await new Promise(process.nextTick);
    expect(lastBlobText).not.toContain('storage.googleapis.com');
    expect(lastBlobText).not.toContain('X-Goog-Credential');
  });
});
