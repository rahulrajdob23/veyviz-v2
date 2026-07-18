import type { OperationsEvidenceHealth, OperationsEvidenceHealthReason } from '@veyviz/shared';

/**
 * Evidence Health source ownership:
 * - stream_unstable: media/stream monitor
 * - missing_snapshot: evidence capture service
 * - missing_clip: recording/media service
 * - calibration_mismatch: operations + topology + AI worker version
 * - ai_worker_current: analytics worker heartbeat/calibration ack
 * - camera_moved_after_calibration: calibration/view-change detector or manual admin flag
 * - frame_dark/frame_blurred/lens_blocked: video quality worker or camera-health analysis
 * - timestamp_drift: camera/NVR time-sync check
 */
export type EvidenceHealthInput = {
  cameraOnline: boolean;
  streamStable: boolean;
  clipAvailable: boolean;
  snapshotAvailable: boolean;
  calibrationMatched: boolean;
  aiWorkerCurrent: boolean;
  frameDark: boolean;
  frameBlurred: boolean;
  lensBlocked: boolean;
  cameraMovedAfterCalibration: boolean;
  warningPeriod: boolean;
  timestampDrift: boolean;
};

export function computeOperationsEvidenceHealth(
  input: EvidenceHealthInput,
): OperationsEvidenceHealth {
  const positive: OperationsEvidenceHealthReason[] = [];
  if (input.cameraOnline) positive.push('camera_online');
  if (input.streamStable) positive.push('stream_stable');
  if (input.clipAvailable) positive.push('clip_available');
  if (input.snapshotAvailable) positive.push('snapshot_available');
  if (input.calibrationMatched) positive.push('calibration_matched');
  if (input.aiWorkerCurrent) positive.push('ai_worker_current');

  const failures: OperationsEvidenceHealthReason[] = [];
  if (!input.streamStable) failures.push('stream_unstable');
  if (!input.clipAvailable) failures.push('missing_clip');
  if (!input.snapshotAvailable) failures.push('missing_snapshot');
  if (!input.calibrationMatched) failures.push('calibration_mismatch');
  if (input.timestampDrift) failures.push('timestamp_drift');
  if (input.frameDark) failures.push('frame_dark');
  if (input.frameBlurred) failures.push('frame_blurred');
  if (input.lensBlocked) failures.push('lens_blocked');
  if (input.cameraMovedAfterCalibration) failures.push('camera_moved_after_calibration');
  if (input.warningPeriod) failures.push('warning_period');

  if (!input.clipAvailable || !input.snapshotAvailable || !input.cameraOnline) {
    return {
      status: 'weak',
      reasons: [...positive, ...failures],
      message: 'Weak evidence - required visual proof is missing or camera was unavailable.',
    };
  }

  if (failures.length > 0) {
    const primary = failures[0];
    const messageByReason: Record<OperationsEvidenceHealthReason, string> = {
      camera_online: 'Warning - camera online status is not the issue.',
      stream_stable: 'Warning - stream stability is not the issue.',
      clip_available: 'Warning - clip availability is not the issue.',
      snapshot_available: 'Warning - snapshot availability is not the issue.',
      calibration_matched: 'Warning - calibration match is not the issue.',
      ai_worker_current: 'Warning - AI worker currency is not the issue.',
      stream_unstable: 'Warning - stream was unstable during the event.',
      timestamp_drift: 'Warning - camera or NVR timestamp drift detected.',
      frame_dark: 'Warning - frame is too dark during the event.',
      frame_blurred: 'Warning - frame is blurred during the event.',
      lens_blocked: 'Warning - lens appears blocked during the event.',
      camera_moved_after_calibration: 'Warning - camera moved after calibration.',
      warning_period: 'Warning - event occurred during a camera warning period.',
      missing_snapshot: 'Weak evidence - snapshot is missing.',
      missing_clip: 'Weak evidence - clip is missing.',
      calibration_mismatch: 'Warning - calibration version does not match the published version.',
    };
    return {
      status: 'warning',
      reasons: [...positive, ...failures],
      message: messageByReason[primary],
    };
  }

  return {
    status: 'strong',
    reasons: positive,
    message: 'Strong evidence - clip, snapshot, stream and calibration are usable.',
  };
}
