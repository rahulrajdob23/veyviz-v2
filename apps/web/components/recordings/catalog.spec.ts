import { catalogMedia, catalogSegment, catalogSource } from './catalog';
import { catalogItem } from './catalog-test-data';
import { readCatalogPage } from './use-recording-workspace-data';

it('keeps composite identity separate from Alert media/actions and preserves unknown capture', () => {
  const segment = catalogSegment(catalogItem({ id: 'alerts:alert-1', sourceOwner: 'alerts', sourceId: 'alert-1', capture: null, kind: 'event_clip', sortAt: 1000 }));
  expect(catalogSource(segment)).toEqual({ owner: 'alerts', id: 'alert-1' });
  expect(catalogMedia(segment)).toEqual({ thumbnail: '/web-api/media/alerts/alert-1/preview', clip: '/web-api/media/alerts/alert-1/clip', download: '/web-api/media/alerts/alert-1/download' });
  expect(segment.catalog?.capture).toBeNull(); expect(segment.catalog?.actions.delete).toBe(false);
});
it('rejects inconsistent owner media and invalid bounds; does not expose provider locators', () => {
  expect(() => catalogSegment(catalogItem({ media: { owner: 'alerts', sourceId: 'x', thumbnail: true, playback: true } }))).toThrow();
  expect(() => catalogSegment(catalogItem({ capture: { from: 50, to: 0 } }))).toThrow();
  expect(() => catalogSegment({ ...catalogItem(), vaultKey: 'secret' })).toThrow();
  expect(catalogMedia(catalogSegment(catalogItem({ media: { owner: 'recordings', sourceId: 'recording-1', thumbnail: false, playback: false } }))).thumbnail).toBeNull();
});
it('retains owner counts without a fabricated unique total and refuses broken cursor continuation', () => {
  const meta = { total: null, ownerTotals: { recordings: 3, alerts: 4 }, countConsistency: 'live_owner_counts_not_unique_objects', hasNextPage: true, nextCursor: 'bound-cursor', occurrenceCount: 2 };
  expect(readCatalogPage({ data: [catalogItem()], meta })).toMatchObject({ total: null, ownerTotals: { recordings: 3, alerts: 4 }, nextCursor: 'bound-cursor' });
  expect(() => readCatalogPage({ data: [], meta: { ...meta, nextCursor: null } })).toThrow();
});
