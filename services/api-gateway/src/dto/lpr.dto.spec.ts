import {
  LprRecognitionIngestSchema,
  LprVehiclePolicyBodySchema,
  LprVisitDecisionCreateSchema,
  LprVisitSessionsQuerySchema,
  LprVisitSummaryQuerySchema,
} from './lpr.dto';

describe('LPR DTO contracts', () => {
  it('preserves site scope for visits and summary without changing legacy defaults', () => {
    expect(LprVisitSessionsQuerySchema.parse({ siteId: 'site-b', cameraId: 'camera-b' }))
      .toMatchObject({ siteId: 'site-b', cameraId: 'camera-b', page: 1, limit: 50 });
    expect(LprVisitSummaryQuerySchema.parse({ siteId: 'site-b' })).toEqual({ siteId: 'site-b' });
    expect(LprVisitSummaryQuerySchema.parse({})).toEqual({});
    expect(LprVisitSummaryQuerySchema.safeParse({ siteId: '' }).success).toBe(false);
  });
  it('preserves an optional opaque recording owner id without accepting a URL as identity', () => {
    const input = { timestamp: 1_781_222_400_000, camera: { id: 'camera-1' }, agent: { id: 'client-1' }, plate: { text: 'MH12AB1234' }, snapshot: { bucket: 'private-evidence', objectKey: 'tenant-a/frame.jpg' }, recording: { id: 'rec-owner-1', publicUrl: 'https://private.invalid/clip.mp4' } };
    expect(LprRecognitionIngestSchema.parse(input).recording?.id).toBe('rec-owner-1');
    for (const id of ['', '  ', 'https://private.invalid/clip.mp4', 'gs:bucket', 'tenant-a/clip.mp4']) expect(LprRecognitionIngestSchema.safeParse({ ...input, recording: { ...input.recording, id } }).success).toBe(false);
    const { id: _id, ...legacy } = input.recording;
    expect(LprRecognitionIngestSchema.parse({ ...input, recording: legacy }).recording).toEqual(legacy);
  });
  it('accepts every first-class visit decision without treating it as policy', () => {
    for (const decision of [
      'denied_entry',
      'authorized_once',
      'authorized_by_manager',
      'false_read',
      'escalated',
      'resolved',
    ]) {
      expect(
        LprVisitDecisionCreateSchema.parse({
          decision,
          notes: `Decision ${decision}`,
        }),
      ).toMatchObject({ decision });
    }
  });

  it('accepts one-time visit decisions with optional approval context', () => {
    const result = LprVisitDecisionCreateSchema.parse({
      decision: 'authorized_once',
      approvedByName: 'Asha Manager',
      approvedByRole: 'site-manager',
      approvalNote: 'Valid delivery for bay 3',
      approvalExpiresAt: '2026-07-02T13:00:00.000Z',
      notes: 'One vehicle visit only',
    });

    expect(result).toMatchObject({
      decision: 'authorized_once',
      approvedByName: 'Asha Manager',
      approvedByRole: 'site-manager',
      approvalNote: 'Valid delivery for bay 3',
      approvalExpiresAt: '2026-07-02T13:00:00.000Z',
      notes: 'One vehicle visit only',
    });
  });

  it('does not accept one-time decisions as durable vehicle policy modes', () => {
    expect(
      LprVehiclePolicyBodySchema.safeParse({
        plateText: 'MH12AB7777',
        mode: 'authorized_once',
      }).success,
    ).toBe(false);
  });

  it('accepts registered-service LPR snapshots as private bucket and object pointers', () => {
    expect(
      LprRecognitionIngestSchema.parse({
        timestamp: 1_781_222_400_000,
        camera: { id: 'camera-1' },
        agent: { id: 'service-client-1' },
        plate: { text: 'MH 12 AB 1234' },
        snapshot: {
          bucket: 'private-evidence',
          objectKey: 'tenant-a/entry.jpg',
        },
      }).snapshot,
    ).toEqual({ bucket: 'private-evidence', objectKey: 'tenant-a/entry.jpg' });
    expect(
      LprRecognitionIngestSchema.safeParse({
        timestamp: 1_781_222_400_000,
        camera: { id: 'camera-1' },
        agent: { id: 'service-client-1' },
        plate: { text: 'MH 12 AB 1234' },
        snapshot: { bucket: 'private-evidence' },
      }).success,
    ).toBe(false);
  });
});
