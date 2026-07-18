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

export function isDirectGcsReadUrl(url: string) {
  try {
    const parsed = new URL(url);
    if (
      parsed.hostname === 'storage.googleapis.com' ||
      parsed.hostname.endsWith('.storage.googleapis.com')
    ) {
      return true;
    }
    return Array.from(parsed.searchParams.keys()).some((key) =>
      /^(x-goog-|googleaccessid$|signature$|expires$)/i.test(key),
    );
  } catch {
    return false;
  }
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
