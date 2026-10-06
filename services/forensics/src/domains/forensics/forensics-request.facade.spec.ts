import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { prepareForensicsSearchRequest } from './forensics-request.facade';

describe('prepareForensicsSearchRequest', () => {
  const base = {
    featureEnabled: true,
    request: {
      personIds: ['person-1'],
      source: {
        type: 'approvedUrl' as const,
        url: 'https://hub.veyviz.com/media/source.mp4',
        cameraId: 'cam-1',
      },
    },
    requestedBy: { sub: 'user-1' },
    allowedCameraIds: ['CAM-1'],
    watchlistPeople: [
      {
        id: 'person-1',
        name: 'Person 1',
        similarityThreshold: 0.91,
        attachments: [
          {
            id: 'face-1',
            url: 'https://hub.veyviz.com/media/face-1.jpg',
            label: 'Primary',
          },
        ],
      },
    ],
  };

  it('owns feature, watchlist-face, source, and camera policy in forensics-service', () => {
    expect(prepareForensicsSearchRequest(base)).toMatchObject({
      source: {
        type: 'approvedUrl',
        cameraId: 'cam-1',
      },
      people: [
        {
          personId: 'person-1',
          faceUrl: 'https://hub.veyviz.com/media/face-1.jpg',
          faceReferences: [
            {
              attachmentId: 'face-1',
              faceLabel: 'Primary',
            },
          ],
        },
      ],
      requestedBy: { sub: 'user-1' },
    });
  });

  it('commits only recording-owner interval and ignores caller time authority; legacy missing interval stays unverified', () => {
    const recording = { recordingId: 'recording-1', cameraId: 'cam-1', signedUrl: 'https://hub.veyviz.com/media/recording.mp4', tStart: 1000, tEnd: 2000 };
    const input = { ...base, request: { personIds: ['person-1'], source: { type: 'recording' as const, recordingId: 'recording-1',
      recordingInterval: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z', basis: 'recordings_owner' as const } } }, recording };
    expect(prepareForensicsSearchRequest(input).source).toMatchObject({ recordingInterval: { from: '1970-01-01T00:00:01.000Z', to: '1970-01-01T00:00:02.000Z', basis: 'recordings_owner' } });
    expect(prepareForensicsSearchRequest({ ...input, recording: { ...recording, tStart: undefined, tEnd: undefined } }).source.recordingInterval).toBeUndefined();
    expect(() => prepareForensicsSearchRequest({ ...input, recording: { ...recording, tEnd: 1000 } })).toThrow('owner interval is invalid');
  });

  it('rejects searches disabled by the tenant feature policy', () => {
    expect(() => prepareForensicsSearchRequest({ ...base, featureEnabled: false })).toThrow(
      ForbiddenException,
    );
  });

  it('returns a deliberate bad request for insecure owner face references or source URLs', () => {
    const inputs = [
      { ...base, watchlistPeople: [{ ...base.watchlistPeople[0], attachments: [{ url: 'http://127.0.0.1/face.jpg' }] }] },
      { ...base, request: { ...base.request, source: { ...base.request.source, url: 'http://127.0.0.1/source.mp4' } } },
    ];
    for (const input of inputs) {
      try {
        prepareForensicsSearchRequest(input);
        throw new Error('Invalid media must be rejected');
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getStatus()).toBe(400);
        expect((error as BadRequestException).message).toBe('Face search source or face references are invalid');
      }
    }
  });

  it('rejects an approved URL without camera context', () => {
    expect(() =>
      prepareForensicsSearchRequest({
        ...base,
        request: {
          ...base.request,
          source: {
            type: 'approvedUrl',
            url: 'https://hub.veyviz.com/media/source.mp4',
          },
        },
      }),
    ).toThrow('approvedUrl searches require cameraId context');
  });

  it('rejects a source camera outside the authorized camera scope', () => {
    expect(() =>
      prepareForensicsSearchRequest({
        ...base,
        allowedCameraIds: ['cam-2'],
      }),
    ).toThrow(ForbiddenException);
  });

  it('rejects recording context that conflicts with the request', () => {
    expect(() =>
      prepareForensicsSearchRequest({
        ...base,
        request: {
          personIds: ['person-1'],
          source: {
            type: 'recording',
            recordingId: 'recording-1',
            cameraId: 'cam-2',
          },
        },
        recording: {
          recordingId: 'recording-1',
          cameraId: 'cam-1',
          signedUrl: 'https://hub.veyviz.com/media/recording-1.mp4?token=internal',
        },
      }),
    ).toThrow(BadRequestException);
  });
});
