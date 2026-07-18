import {
  alertMediaClipUrl,
  alertMediaDownloadUrl,
  alertMediaPreviewUrl,
  recordingClipUrl,
  sanitizeAlertMediaUrl,
  sanitizeRecordingClipUrl,
  selectAlertEvidenceMedia,
  stripDirectSignedReadUrl,
} from './media-proxy-url';

describe('media proxy URL helpers', () => {
  it('builds app-owned media URLs for alert preview/download and recording clips', () => {
    expect(alertMediaPreviewUrl('alert 1')).toBe('/web-api/media/alerts/alert%201/preview');
    expect(alertMediaClipUrl('alert 1')).toBe('/web-api/media/alerts/alert%201/clip');
    expect(alertMediaDownloadUrl('alert/1')).toBe('/web-api/media/alerts/alert%2F1/download');
    expect(recordingClipUrl('rec-1')).toBe('/web-api/media/recordings/rec-1/clip');
  });

  it('replaces direct GCS alert read URLs with app media URLs', () => {
    const signedUrl =
      'https://storage.googleapis.com/alerts-bucket/tenants/tenant-a/alerts/alert-1/snapshot.jpg?X-Goog-Signature=abc';

    expect(sanitizeAlertMediaUrl(signedUrl, 'alert-1', 'preview')).toBe(
      '/web-api/media/alerts/alert-1/preview',
    );
    expect(stripDirectSignedReadUrl(signedUrl)).toBeUndefined();
  });

  it('keeps upload-only signed URLs out of recording playback surfaces', () => {
    const signedUrl =
      'https://storage.googleapis.com/recordings-bucket/tenants/tenant-a/recordings/cam/rec.mp4?GoogleAccessId=signer';

    expect(sanitizeRecordingClipUrl(signedUrl, 'recording-1')).toBe(
      '/web-api/media/recordings/recording-1/clip',
    );
  });

  it('selects private alert clip evidence when a snapshot is absent', () => {
    expect(
      selectAlertEvidenceMedia({
        alertId: 'alert-1',
        alertRecordingUrl:
          'https://storage.googleapis.com/alerts-bucket/tenants/tenant-a/alerts/alert-1/clip.mp4?X-Goog-Signature=abc',
      }),
    ).toEqual({
      videoUrl: '/web-api/media/alerts/alert-1/clip',
    });
  });

  it('keeps alert evidence on app-owned proxy routes', () => {
    const media = selectAlertEvidenceMedia({
      alertId: 'alert-1',
      snapshotUrl:
        'https://storage.googleapis.com/alerts-bucket/tenants/tenant-a/alerts/alert-1/snapshot.jpg?X-Goog-Signature=abc',
      alertRecordingUrl:
        'https://storage.googleapis.com/alerts-bucket/tenants/tenant-a/alerts/alert-1/clip.mp4?GoogleAccessId=signer',
    });

    expect(media).toEqual({
      imageUrl: '/web-api/media/alerts/alert-1/preview',
      videoUrl: '/web-api/media/alerts/alert-1/clip',
    });
    expect(JSON.stringify(media)).not.toContain('storage.googleapis.com');
    expect(JSON.stringify(media)).not.toContain('X-Goog-Signature');
  });

  it('uses app-owned alert evidence routes when only bucket/object metadata is present', () => {
    expect(
      selectAlertEvidenceMedia({
        alertId: 'alert-1',
        snapshotBucket: 'alerts-bucket',
        snapshotObjectKey: 'tenants/tenant-a/alerts/alert-1/snapshot.jpg',
        alertRecordingBucket: 'alerts-bucket',
        alertRecordingObjectKey: 'tenants/tenant-a/alerts/alert-1/clip.mp4',
      }),
    ).toEqual({
      imageUrl: '/web-api/media/alerts/alert-1/preview',
      videoUrl: '/web-api/media/alerts/alert-1/clip',
    });
  });

  it('preserves existing app-owned alert media routes instead of rewriting them with a fallback row id', () => {
    expect(
      selectAlertEvidenceMedia({
        alertId: 'camera-5-1780000000000',
        alertRecordingUrl: '/web-api/media/alerts/alert-1/clip',
      }),
    ).toEqual({
      videoUrl: '/web-api/media/alerts/alert-1/clip',
    });
  });

  it('drops query strings from existing app-owned media routes before rendering them', () => {
    expect(
      selectAlertEvidenceMedia({
        alertId: 'camera-5-1780000000000',
        alertRecordingUrl: '/web-api/media/alerts/alert-1/clip?X-Goog-Signature=abc#fragment',
      }),
    ).toEqual({
      videoUrl: '/web-api/media/alerts/alert-1/clip',
    });
  });

  it('preserves existing app-owned recording media routes instead of rewriting them with a fallback recording id', () => {
    expect(sanitizeRecordingClipUrl('/web-api/media/recordings/recording-1/clip', 'row-1')).toBe(
      '/web-api/media/recordings/recording-1/clip',
    );
  });
});
