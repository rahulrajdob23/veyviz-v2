import { isIncomingEvidenceNewer, pickNewestEvidence } from './incident-evidence';

describe('incident evidence freshness', () => {
  it('tracks image and recording timestamps independently', () => {
    const recordingAt = 20;
    const snapshotAt: number | undefined = undefined;

    expect(isIncomingEvidenceNewer(10, snapshotAt)).toBe(true);
    expect(isIncomingEvidenceNewer(10, recordingAt)).toBe(false);
  });

  it('keeps the newer API image when the retained stream image is older', () => {
    expect(
      pickNewestEvidence(
        { url: 'api-image-b', capturedAt: 20 },
        { url: 'retained-image-a', capturedAt: 10 },
      ),
    ).toEqual({ url: 'api-image-b', capturedAt: 20 });
  });

  it('keeps the newer API clip when the retained stream clip is older', () => {
    expect(
      pickNewestEvidence(
        { url: 'api-clip-b', capturedAt: 20 },
        { url: 'retained-clip-a', capturedAt: 10 },
      ),
    ).toEqual({ url: 'api-clip-b', capturedAt: 20 });
  });
});
