import { alertRowTitle } from '../alerts/alertProjection';
import { isTestReplay } from '../../services/operatorPresentation';
import { liveText } from './copy';
import { readLastFrameAt } from './liveProjection';
// apps/mobile/src/redesign-v2/live/cameraDetailProjection.ts
//
// Pure projection for the C3 Camera detail screen. getCameraDetail shares
// projectedCameraSchema with getCameras (payload ground truth doc, "Camera"
// section): { id?, name?, siteId?, floorId?, zoneId?, status, updatedAt? }.
// There is no agentId here - it only ever arrives from the live endpoint
// (getLiveGroups) - and there is no listFloors port, so floorId can never be
// turned into a floor name. Both gaps are reported by the screen, not hidden.
import type { StatusTone } from '../design-system/components';
import type { RecordingListItem } from '../more/recordingProjection';
import { readString, type CameraHealth, type NameMaps } from '../state/records';
import { readCameraHealth, type CameraStreamingHealth } from './records';

export type CameraAlertTone = string;

export type CameraDetailAlert = {
  id: string;
  title: string;
  rawTitle?: string | null;
  toneKey: string;
  statusKey: string;
  toneLabel: CameraAlertTone;
  tone: StatusTone;
  occurredAt: string | null;
  status: string | null;
  acknowledgedAt: string | null;
  statusLabel: string;
};

export type CameraDetailModel = {
  cameraId: string;
  resourceId?: string;
  name: string;
  unnamed?: boolean;
  business: string | null;
  site: string | null;
  zone: string | null;
  health: CameraHealth | null;
  streamHealth: CameraStreamingHealth | null;
  lastFrameAt: string | null;
  alerts: CameraDetailAlert[];
  alertsCapped: boolean;
  recordings: RecordingListItem[];
  recordingsCapped: boolean;
  // Names of the sources that could not be read, so the screen never presents
  // a page missing alerts or recordings as a page that has none.
  unavailable: string[];
};

const UNNAMED = 'Unnamed camera';

// Recordings are stored against the registry resource, while Live routes carry
// the edge-local source camera id. The detail response is the authoritative
// alias resolution for the selected camera.
export function recordingResourceId(camera: unknown, requestedId: string): string {
  return readString(camera, 'id') ?? requestedId;
}

// A name that equals the row's own identifier is the endpoint's fallback,
// not a name (mirrors liveProjection.ts's readRowName for the same reason).
function cameraName(row: unknown, id: string): string {
  const name = readString(row, 'name');
  if (!name || name === id) return UNNAMED;
  return name;
}

// There is no `category`/`type` on an alert row - severity is the only
// classification that crosses the boundary (payload ground truth doc, "Alert"
// section) - so tone is derived from severity, not fabricated from nothing.
const KNOWN_SEVERITY = new Set(['critical', 'high', 'medium', 'low', 'info']);

// Critical and High were one bucket here, both reading "Urgent" in the same red
// pill, so a camera holding a dozen routine High alerts looked exactly like one
// holding a genuine Critical. The word is what has to separate them: this
// screen draws a single fixed glyph on every alert pill, so if the wording
// collapsed there would be nothing left but hue - and hue is the one signal
// colour blindness, greyscale and sunlight all take away.
function alertTone(severity: string | null): { toneLabel: CameraAlertTone; toneKey: string; tone: StatusTone } {
  if (severity === 'critical') return { toneLabel: liveText('urgent'), toneKey: 'urgent', tone: 'danger' };
  if (severity === 'high') return { toneLabel: liveText('highPriority'), toneKey: 'highPriority', tone: 'dangerHigh' };
  if (severity && KNOWN_SEVERITY.has(severity)) return { toneLabel: liveText('attention'), toneKey: 'attention', tone: 'warning' };
  return { toneLabel: liveText('needsReview'), toneKey: 'needsReview', tone: 'neutral' };
}

export function projectCameraAlert(row: unknown): CameraDetailAlert | null {
  const id = readString(row, 'id');
  // Without an identifier there is nothing to key the row on, so it is
  // dropped rather than shown with a synthetic key.
  if (!id) return null;
  const { toneLabel, toneKey, tone } = alertTone(readString(row, 'severity'));
  const status = readString(row, 'status');
  const acknowledgedAt = readString(row, 'acknowledgedAt');
  const workflow = status?.trim().toLowerCase();
  return {
    id,
    rawTitle: readString(row, 'typeLabel') || isTestReplay(row) ? undefined : readString(row, 'title'),
    title: alertRowTitle(row),
    toneKey,
    statusKey: workflow === 'resolved' || workflow === 'closed' ? 'closed'
      : acknowledgedAt || workflow === 'acknowledged' || workflow === 'ack' ? 'acknowledged'
      : workflow === 'open' || workflow === 'new' ? 'new' : 'statusNotReported',
    toneLabel,
    tone,
    occurredAt: readString(row, 'occurredAt'),
    status,
    acknowledgedAt,
    statusLabel: workflow === 'resolved' || workflow === 'closed' ? liveText('closed')
      : acknowledgedAt || workflow === 'acknowledged' || workflow === 'ack' ? liveText('acknowledged')
      : workflow === 'open' || workflow === 'new' ? liveText('new') : liveText('statusNotReported'),
  };
}

export function projectCameraDetail(input: {
  cameraId: string;
  camera: unknown;
  names: NameMaps;
  business: string | null;
  alerts: readonly unknown[];
  alertsCapped: boolean;
  recordings: RecordingListItem[];
  recordingsCapped: boolean;
  unavailable: string[];
  // The current scoped live response answers both source and stream status.
  // Explicit null means the current answer was unknown or absent; it must not
  // fall back to an older registry value.
  liveHealth?: CameraHealth | null;
  streamHealth?: CameraStreamingHealth | null;
  lastFrameAt?: string | null;
}): CameraDetailModel {
  const {
    cameraId,
    camera,
    names,
    business,
    alertsCapped,
    recordings,
    recordingsCapped,
    unavailable,
    liveHealth,
    streamHealth,
  } = input;
  const siteId = readString(camera, 'siteId');
  const zoneId = readString(camera, 'zoneId');

  return {
    cameraId,
    resourceId: readString(camera, 'id')?.trim() || undefined,
    name: cameraName(camera, cameraId),
    unnamed: !readString(camera, 'name') || readString(camera, 'name') === cameraId,
    business,
    site: siteId ? (names.site.get(siteId) ?? null) : null,
    zone: zoneId ? (names.zone.get(zoneId) ?? null) : null,
    // Live is the current source-health answer. Registry status may be the
    // placeholder "unknown" (or an older reading) for this same camera.
    health: liveHealth === undefined ? readCameraHealth(camera) : liveHealth,
    streamHealth: streamHealth ?? null,
    // Registry metadata and source-health timestamps cannot stand in for a frame receipt.
    lastFrameAt: readLastFrameAt(input.lastFrameAt),
    alerts: input.alerts
      .map(projectCameraAlert)
      .filter((alert): alert is CameraDetailAlert => alert !== null),
    alertsCapped,
    recordings,
    recordingsCapped,
    unavailable,
  };
}

// Health is a three-state string enum plus "unknown", never a boolean and
// never a fabricated fourth state. Wording matches DESIGN_SYSTEM.md's
// language rules and the Home tab's camera-fault copy (attentionRanking.ts).
export function cameraHealthLabel(health: CameraHealth | null): string {
  if (health === 'online') return liveText('online');
  if (health === 'offline') return liveText('offline');
  if (health === 'degraded') return liveText('degraded');
  // The current scoped live response gave no source status.
  return liveText('notReported');
}

export function cameraStreamPresentation(health: CameraStreamingHealth | null): {
  tone: StatusTone;
  icon: string;
  label: string;
} {
  if (health === 'streaming') return { tone: 'healthy', icon: 'videocam', label: liveText('streaming') };
  if (health === 'idle') return { tone: 'neutral', icon: 'videocam', label: liveText('idle') };
  if (health === 'starting') return { tone: 'neutral', icon: 'videocam', label: liveText('starting') };
  if (health === 'stream_fault') return { tone: 'danger', icon: 'videocam-off', label: liveText('streamFault') };
  if (health === 'offline') return { tone: 'danger', icon: 'videocam-off', label: liveText('offline') };
  if (health === 'status_unavailable') return { tone: 'neutral', icon: 'help-outline', label: liveText('unavailable') };
  return { tone: 'neutral', icon: 'help-outline', label: liveText('notReported') };
}

export function cameraHealthPresentation(health: CameraHealth | null): {
  tone: StatusTone;
  icon: string;
  label: string;
} {
  const label = cameraHealthLabel(health);
  if (health === 'online') return { tone: 'healthy', icon: 'videocam', label };
  if (health === 'offline') return { tone: 'danger', icon: 'videocam-off', label };
  if (health === 'degraded') return { tone: 'warning', icon: 'warning', label };
  return { tone: 'neutral', icon: 'help-outline', label };
}

// Both lists on this screen arrive as [] whether the server answered "none" or
// never answered at all: useCameraDetail.ts turns a failed read into an empty
// array and records which source failed in `unavailable`. Nothing read that
// field, so a recordings request that failed printed "No recordings for this
// camera yet." - the app stating, in the one place an owner goes looking for
// footage of an incident, a fact it does not have. The empty-state sentence is
// only allowed once `unavailable` has been consulted.
const SECTION_COPY = {
  alerts: {
    empty: 'alertsEmpty',
    failed: 'alertsFailed',
  },
  recordings: {
    empty: 'recordingsEmpty',
    failed: 'recordingsFailed',
  },
} as const;

export function cameraSectionMessage(
  source: keyof typeof SECTION_COPY,
  unavailable: readonly string[],
): string {
  const copy = SECTION_COPY[source];
  return liveText(unavailable.includes(source) ? copy.failed : copy.empty);
}
