export function alertMediaPreviewUrl(alertId: string) {
  return `/web-api/media/alerts/${encodeURIComponent(alertId)}/preview`;
}

export function alertMediaDownloadUrl(alertId: string) {
  return `/web-api/media/alerts/${encodeURIComponent(alertId)}/download`;
}

export function alertMediaClipUrl(alertId: string) {
  return `/web-api/media/alerts/${encodeURIComponent(alertId)}/clip`;
}

export function recordingClipUrl(recordingId: string) {
  return `/web-api/media/recordings/${encodeURIComponent(recordingId)}/clip`;
}

export function recordingThumbnailUrl(recordingId: string) {
  return `/web-api/media/recordings/${encodeURIComponent(recordingId)}/thumbnail`;
}

export type AlertEvidenceMedia = {
  imageUrl?: string;
  videoUrl?: string;
};

export function selectAlertEvidenceMedia(input: {
  alertId: string | undefined | null;
  snapshotUrl?: string | null;
  snapshotBucket?: string | null;
  snapshotObjectKey?: string | null;
  alertRecordingUrl?: string | null;
  alertRecordingBucket?: string | null;
  alertRecordingObjectKey?: string | null;
}): AlertEvidenceMedia {
  const imageUrl = sanitizeAlertMediaUrl(
    input.snapshotUrl,
    input.alertId,
    'preview',
    hasMediaObjectRef(input.snapshotBucket, input.snapshotObjectKey),
  );
  const videoUrl = sanitizeAlertMediaUrl(
    input.alertRecordingUrl,
    input.alertId,
    'clip',
    hasMediaObjectRef(input.alertRecordingBucket, input.alertRecordingObjectKey),
  );
  return {
    ...(imageUrl ? { imageUrl } : {}),
    ...(videoUrl ? { videoUrl } : {}),
  };
}

/**
 * The same selection for callers that already hold the whole alert row. Every screen that showed
 * evidence was re-listing the seven fields by hand, and a call site that forgets `snapshotBucket`
 * silently loses the picture, so the list lives here once.
 */
export function selectAlertEvidenceMediaForAlert(alert: {
  id?: string | null;
  snapshotUrl?: string | null;
  snapshotBucket?: string | null;
  snapshotObjectKey?: string | null;
  alertRecordingUrl?: string | null;
  alertRecordingBucket?: string | null;
  alertRecordingObjectKey?: string | null;
}): AlertEvidenceMedia {
  return selectAlertEvidenceMedia({
    alertId: alert.id,
    snapshotUrl: alert.snapshotUrl,
    snapshotBucket: alert.snapshotBucket,
    snapshotObjectKey: alert.snapshotObjectKey,
    alertRecordingUrl: alert.alertRecordingUrl,
    alertRecordingBucket: alert.alertRecordingBucket,
    alertRecordingObjectKey: alert.alertRecordingObjectKey,
  });
}

export function sanitizeAlertMediaUrl(
  url: string | undefined | null,
  alertId: string | undefined | null,
  kind: 'preview' | 'clip' | 'download',
  hasObjectRef = false,
) {
  const appOwnedMediaProxyPath = normalizeAppOwnedMediaProxyPath(url);
  if (appOwnedMediaProxyPath) {
    return appOwnedMediaProxyPath;
  }
  const normalizedId = alertId?.trim();
  if (normalizedId && (url || hasObjectRef)) {
    if (kind === 'download') {
      return alertMediaDownloadUrl(normalizedId);
    }
    if (kind === 'clip') {
      return alertMediaClipUrl(normalizedId);
    }
    return alertMediaPreviewUrl(normalizedId);
  }
  return stripDirectSignedReadUrl(url);
}

function hasMediaObjectRef(
  bucket: string | undefined | null,
  objectKey: string | undefined | null,
) {
  return Boolean(bucket?.trim() && objectKey?.trim());
}

export function sanitizeRecordingClipUrl(
  url: string | undefined | null,
  recordingId: string | undefined | null,
) {
  const appOwnedMediaProxyPath = normalizeAppOwnedMediaProxyPath(url);
  if (appOwnedMediaProxyPath) {
    return appOwnedMediaProxyPath;
  }
  const normalizedId = recordingId?.trim();
  if (normalizedId && url) {
    return recordingClipUrl(normalizedId);
  }
  return stripDirectSignedReadUrl(url);
}

export function stripDirectSignedReadUrl(url: string | undefined | null) {
  if (!url) {
    return undefined;
  }
  return normalizeAppOwnedMediaProxyPath(url);
}

function normalizeAppOwnedMediaProxyPath(url: string | undefined | null) {
  if (!url || !url.startsWith('/web-api/media/')) {
    return undefined;
  }
  try {
    const parsed = new URL(url, 'https://app.veyviz.local');
    return parsed.pathname.startsWith('/web-api/media/') ? parsed.pathname : undefined;
  } catch {
    return undefined;
  }
}
