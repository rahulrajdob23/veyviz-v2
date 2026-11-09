import type { RecordingCatalogItem } from '@veyviz/contracts/dist/recording-catalog';

/** Shared metadata fixture for the focused UI contract tests. */
export function catalogItem(input: Partial<RecordingCatalogItem> = {}): RecordingCatalogItem {
  const sourceId = input.sourceId ?? input.id ?? 'recording-1';
  const sourceOwner = input.sourceOwner ?? 'recordings';
  return {
    id: input.id ?? sourceId, sourceId, sourceOwner, cameraId: 'camera-1', cameraName: null,
    siteId: 'site-1', floorId: null, zoneId: null, sortAt: 0, capture: { from: 0, to: 60000 },
    kind: 'unknown', availability: 'unknown', objectIdentity: 'unknown',
    media: { owner: sourceOwner, sourceId, thumbnail: true, playback: true },
    actions: { export: true, delete: sourceOwner === 'recordings' }, occurrence: null,
    events: { authorized: false, count: null, deferred: true }, ...input,
  };
}
export const catalogMeta = { total: null, ownerTotals: { recordings: 51, alerts: 2 }, countConsistency: 'live_owner_counts_not_unique_objects', hasNextPage: true, nextCursor: 'cursor-2', occurrenceCount: 0 };
