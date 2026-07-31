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

  it('rejects searches disabled by the tenant feature policy', () => {
    expect(() => prepareForensicsSearchRequest({ ...base, featureEnabled: false })).toThrow(
      ForbiddenException,
    );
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
