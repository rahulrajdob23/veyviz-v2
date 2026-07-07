import { computeOperationsEvidenceHealth } from './operations-ledger-evidence';

describe('computeOperationsEvidenceHealth', () => {
  it('returns strong when event proof is complete and calibration matches', () => {
    expect(
      computeOperationsEvidenceHealth({
        cameraOnline: true,
        streamStable: true,
        clipAvailable: true,
        snapshotAvailable: true,
        calibrationMatched: true,
        aiWorkerCurrent: true,
        frameDark: false,
        frameBlurred: false,
        lensBlocked: false,
        cameraMovedAfterCalibration: false,
        warningPeriod: false,
        timestampDrift: false,
      }),
    ).toEqual({
      status: 'strong',
      reasons: [
        'camera_online',
        'stream_stable',
        'clip_available',
        'snapshot_available',
        'calibration_matched',
        'ai_worker_current',
      ],
      message: 'Strong evidence - clip, snapshot, stream and calibration are usable.',
    });
  });

  it('returns warning with a concrete reason when the camera is online but the lens is blocked', () => {
    expect(
      computeOperationsEvidenceHealth({
        cameraOnline: true,
        streamStable: true,
        clipAvailable: true,
        snapshotAvailable: true,
        calibrationMatched: true,
        aiWorkerCurrent: true,
        frameDark: false,
        frameBlurred: false,
        lensBlocked: true,
        cameraMovedAfterCalibration: false,
        warningPeriod: false,
        timestampDrift: false,
      }),
    ).toMatchObject({
      status: 'warning',
      reasons: expect.arrayContaining(['lens_blocked']),
      message: 'Warning - lens appears blocked during the event.',
    });
  });

  it('returns weak when snapshot or clip proof is missing', () => {
    expect(
      computeOperationsEvidenceHealth({
        cameraOnline: true,
        streamStable: true,
        clipAvailable: false,
        snapshotAvailable: false,
        calibrationMatched: true,
        aiWorkerCurrent: true,
        frameDark: false,
        frameBlurred: false,
        lensBlocked: false,
        cameraMovedAfterCalibration: false,
        warningPeriod: false,
        timestampDrift: false,
      }),
    ).toMatchObject({
      status: 'weak',
      reasons: expect.arrayContaining(['missing_clip', 'missing_snapshot']),
    });
  });
});
