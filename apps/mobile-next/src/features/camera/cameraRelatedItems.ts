export type CameraRecentAlert = {
  alertId: string;
  title: string;
  severity: string;
  occurredAt: string;
};

export type CameraRecentRecording = {
  recordingId: string;
  startedAt: string;
  availability: string;
};

export function recentAlertFromOwner(value: unknown): CameraRecentAlert | undefined {
  const p0 = record(record(value)?.mobileP0);
  const alertId = boundedText(p0?.alertId);
  const title = boundedText(p0?.title);
  const severity = boundedText(p0?.severity);
  const occurredAt = boundedText(p0?.occurredAt);
  return alertId && title && severity && occurredAt
    ? { alertId, title, severity, occurredAt }
    : undefined;
}

export function recentRecordingFromOwner(value: unknown): CameraRecentRecording | undefined {
  const p0 = record(record(value)?.mobileP0);
  const recordingId = boundedText(p0?.recordingId);
  const startedAt = boundedText(p0?.startedAt);
  const availability = boundedText(p0?.availability);
  return recordingId && startedAt && availability
    ? { recordingId, startedAt, availability }
    : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function boundedText(value: unknown): string | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && text.length <= 256 ? text : undefined;
}
