import type {
  MobileAlertDetail,
  MobileAlertListItem,
  MobileRecordingDetail,
  MobileRecordingSummary,
} from '../../../../../libs/contracts/src/mobile-v1-p0';

import type { AlertQueueItem } from '../screens/AlertsScreen';
import type { EvidenceViewerModel } from '../screens/EvidenceViewerScreen';
import type { RecordingCamera } from '../screens/RecordingsScreen';
import type { AlertDetailModel } from '../screens/details/AlertDetailScreen';
import type { RecordingDetailModel } from '../screens/details/RecordingDetailScreen';

export type MobilePrivateMediaReference = {
  readonly owner: 'alerts' | 'recordings';
  readonly resourceId: string;
  readonly path: `/api/mobile/v1/${string}`;
};

export type MobileRecordingNavigationIntent = {
  readonly recordingId?: string;
  readonly alertId?: string;
  readonly cameraResourceId: string;
  readonly from: string;
  readonly to: string;
  readonly relationship: 'direct' | 'alert_evidence' | 'camera_time_window' | 'none';
};

export function alertListPresentation(
  alert: MobileAlertListItem,
  thumbnailUri?: string,
): AlertQueueItem {
  return {
    id: alert.alertId,
    title: alert.title,
    location: displayLocation(alert.location),
    timestamp: formatTimestamp(alert.occurredAt),
    severity: displaySeverity(alert.severity),
    statusLabel: displayStatus(alert.status),
    actionLabel: alert.status === 'open' ? 'Acknowledge' : 'Acknowledged',
    ...(thumbnailUri ? { imageUri: thumbnailUri } : {}),
  };
}

export function alertThumbnailReference(
  alert: MobileAlertListItem,
): MobilePrivateMediaReference | undefined {
  return alert.evidence.availability === 'available' &&
    alert.evidence.hasStill &&
    alert.evidence.previewPath
    ? {
        owner: 'alerts',
        resourceId: alert.alertId,
        path: alert.evidence.previewPath as `/api/mobile/v1/${string}`,
      }
    : undefined;
}

export function alertDetailPresentation(
  alert: MobileAlertDetail,
  previewUri?: string,
): AlertDetailModel {
  return {
    id: alert.alertId,
    title: alert.title,
    location: displayLocation(alert.location),
    severity: displaySeverity(alert.severity),
    statusLabel: displayStatus(alert.status),
    completed: alert.status !== 'open',
    cameraId: alert.camera.resourceId,
    cameraLabel: alert.location.cameraName,
    recordingIntent: recordingIntentFromAlert(alert),
    occurredAt: formatTimestamp(alert.occurredAt),
    hasPreview: alert.evidence.availability === 'available' && alert.evidence.hasStill,
    hasClip: alert.evidence.availability === 'available' && alert.evidence.hasClip,
    ...(previewUri ? { previewUri } : {}),
    fields: [
      { label: 'Camera', value: alert.location.cameraName },
      ...(alert.location.siteName
        ? [{ label: 'Site', value: alert.location.siteName }]
        : []),
      ...(alert.location.floorName ? [{ label: 'Floor', value: alert.location.floorName }] : []),
      ...(alert.location.zoneName ? [{ label: 'Zone', value: alert.location.zoneName }] : []),
      { label: 'Category', value: alert.category },
    ],
    timeline: [
      {
        id: `${alert.alertId}-occurred`,
        timestamp: formatTimestamp(alert.occurredAt),
        title: 'Alert occurred',
        description: alert.description,
      },
    ],
  };
}

export function evidenceViewerPresentation(alert: MobileAlertDetail): EvidenceViewerModel {
  return {
    alertId: alert.alertId,
    title: alert.title,
    severity: displaySeverity(alert.severity),
    cameraId: alert.camera.resourceId,
    location: displayLocation(alert.location),
    occurredAt: formatTimestamp(alert.occurredAt),
    hasPreview: alert.evidence.availability === 'available' && alert.evidence.hasStill,
    hasClip: alert.evidence.availability === 'available' && alert.evidence.hasClip,
    timeline: [],
  };
}

export function recordingListPresentation(
  recording: MobileRecordingSummary,
  thumbnailUri?: string,
): RecordingCamera {
  return {
    id: recording.recordingId,
    cameraLabel: recording.location.cameraName,
    locationLabel: displayLocation(recording.location),
    status:
      recording.availability === 'available'
        ? 'available'
        : recording.availability === 'partial' || recording.availability === 'stale'
          ? 'partial'
          : 'unavailable',
    timestampLabel: formatTimestamp(recording.startedAt),
    detailLabel:
      recording.availability === 'available'
        ? recording.endedAt
          ? `${formatTimestamp(recording.startedAt)} to ${formatTimestamp(recording.endedAt)}`
          : 'Recording available'
        : 'Recording unavailable',
    ...(thumbnailUri ? { imageUri: thumbnailUri } : {}),
  };
}

export function recordingThumbnailReference(
  recording: MobileRecordingSummary,
): MobilePrivateMediaReference | undefined {
  return recording.availability === 'available' && recording.thumbnailPath
    ? {
        owner: 'recordings',
        resourceId: recording.recordingId,
        path: recording.thumbnailPath as `/api/mobile/v1/${string}`,
      }
    : undefined;
}

export function recordingDetailPresentation(
  recording: MobileRecordingDetail,
  thumbnailUri?: string,
): RecordingDetailModel {
  const endedAt = recording.endedAt;
  const siteName = recording.location.siteName;
  return {
    id: recording.recordingId,
    title: `${recording.location.cameraName} recording`,
    cameraLabel: recording.location.cameraName,
    location: displayLocation(recording.location),
    status: recording.availability === 'available' ? 'available' : 'unavailable',
    ...(thumbnailUri ? { thumbnailUri } : {}),
    fields: [
      { label: 'Started', value: formatTimestamp(recording.startedAt) },
      ...(endedAt ? [{ label: 'Ended', value: formatTimestamp(endedAt) }] : []),
      ...(siteName ? [{ label: 'Site', value: siteName }] : []),
    ],
  };
}

export function recordingIntentFromAlert(
  alert: MobileAlertDetail,
  windowMs = 5 * 60 * 1000,
): MobileRecordingNavigationIntent | undefined {
  if (!alert.evidence.hasClip && !alert.recordingId) return undefined;
  const occurredAt = Date.parse(alert.occurredAt);
  if (!Number.isFinite(occurredAt)) return undefined;
  return {
    ...(alert.recordingId ? { recordingId: alert.recordingId } : {}),
    cameraResourceId: alert.camera.resourceId,
    from: new Date(occurredAt - windowMs).toISOString(),
    to: new Date(occurredAt + windowMs).toISOString(),
    relationship: alert.recordingId ? 'direct' : 'camera_time_window',
  };
}

export function recordingIntentFromDetail(
  recording: MobileRecordingDetail,
): MobileRecordingNavigationIntent {
  return {
    recordingId: recording.recordingId,
    ...(recording.relationship.alertId ? { alertId: recording.relationship.alertId } : {}),
    cameraResourceId: recording.relationship.cameraResourceId,
    from: recording.startedAt,
    to: recording.endedAt ?? recording.startedAt,
    relationship: recording.relationship.relation,
  };
}

function displayLocation(location: MobileAlertListItem['location']) {
  return [location.siteName, location.floorName, location.zoneName, location.cameraName]
    .filter(Boolean)
    .join(' / ');
}

function displaySeverity(value: MobileAlertListItem['severity']): AlertQueueItem['severity'] {
  if (value === 'critical') return 'critical';
  if (value === 'high') return 'high';
  return 'medium';
}

function displayStatus(value: MobileAlertListItem['status']) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function formatTimestamp(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : value;
}
