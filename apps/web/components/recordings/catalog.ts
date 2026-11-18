import type { RecordingSegment } from '@veyviz/shared';
import { RecordingCatalogItemSchema, RecordingCatalogReadResponseSchema, type RecordingCatalogItem } from '@veyviz/contracts/dist/recording-catalog';
import { alertMediaClipUrl, alertMediaDownloadUrl, alertMediaPreviewUrl, recordingClipUrl, recordingThumbnailUrl } from '@/lib/media-proxy-url';

/** The catalog identity is never an owner API identity. Keep both explicitly. */
export type CatalogSegment = RecordingSegment & { siteId?: string; catalog?: RecordingCatalogItem; continuousContext?: ReturnType<typeof RecordingCatalogReadResponseSchema.parse>['continuousContext'] };

export function readCatalogSelection(value: unknown): CatalogSegment {
  const { item, continuousContext } = RecordingCatalogReadResponseSchema.parse(value);
  const segment = catalogSegment(item);
  return continuousContext ? { ...segment, continuousContext } : segment;
}

export function catalogSegment(value: unknown): CatalogSegment {
  const item = RecordingCatalogItemSchema.parse(value);
  const from = item.capture?.from ?? item.sortAt;
  const to = item.capture?.to ?? item.sortAt;
  if (to < from || to > 8.64e15 || item.sortAt > 8.64e15 || (item.occurrence && (item.occurrence.occurredAt > 8.64e15 || item.occurrence.cameraId !== item.cameraId)) || item.media.owner !== item.sourceOwner || item.media.sourceId !== item.sourceId) throw new Error('Invalid catalog metadata');
  return {
    id: item.id, cameraId: item.cameraId, cameraName: item.cameraName ?? undefined,
    siteId: item.siteId ?? undefined, floorId: item.floorId ?? undefined, zoneId: item.zoneId ?? undefined,
    start: new Date(from).toISOString(), end: new Date(to).toISOString(),
    label: item.occurrence?.typeLabel ?? undefined, hasMedia: item.media.playback, meta: {}, catalog: item,
  };
}

export function catalogMedia(segment: CatalogSegment) {
  const item = segment.catalog;
  const id = item?.sourceId ?? segment.id;
  const alert = item?.sourceOwner === 'alerts';
  return {
    thumbnail: item && !item.media.thumbnail ? null : alert ? alertMediaPreviewUrl(id) : recordingThumbnailUrl(id),
    clip: alert ? alertMediaClipUrl(id) : recordingClipUrl(id),
    download: alert ? alertMediaDownloadUrl(id) : recordingClipUrl(id),
  };
}

export function catalogSource(segment: CatalogSegment) {
  return { owner: segment.catalog?.sourceOwner ?? 'recordings', id: segment.catalog?.sourceId ?? segment.id } as const;
}
