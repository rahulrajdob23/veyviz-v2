import { CatalogCursor, catalogScope, compareCatalogKeys, mergeCatalogCandidates } from './catalog-cursor';
import type { CatalogCandidate, CatalogAuthority } from '@veyviz/contracts/dist/recording-catalog';

const authority: CatalogAuthority = { principalId: 'user', recordingCameraIds: ['b', 'a'], alertCameraIds: ['a'], exportCameraIds: [], deleteCameraIds: [] };
function row(at: number, owner: 'alerts' | 'recordings', tie: number): CatalogCandidate {
  return { key: { at, owner, tie: tie.toString(16).padStart(24, '0') }, item: { id: `${owner}:${tie}` } } as CatalogCandidate;
}
describe('catalog keyset traversal and signed current authority', () => {
  it('completely traverses multiple pages with equal times and owner identities', () => {
    const sources = [[row(10, 'alerts', 1), row(10, 'alerts', 2), row(9, 'alerts', 3)],
      [row(11, 'recordings', 1), row(10, 'recordings', 2), row(10, 'recordings', 3), row(8, 'recordings', 4)]];
    const visited: string[] = [];
    let after: CatalogCandidate['key'] | null = null;
    for (let page = 0; page < 10; page++) {
      const candidates = sources.map(source => source.filter(r => !after || compareCatalogKeys(r.key, after) > 0).slice(0, 3));
      const merged = mergeCatalogCandidates(candidates, 2);
      const selected = merged.slice(0, 2);
      visited.push(...selected.map(r => r.item.id));
      if (merged.length <= 2) break;
      after = selected[selected.length - 1].key;
    }
    expect(visited).toEqual(sources.flat().sort((a, b) => compareCatalogKeys(a.key, b.key)).map(r => r.item.id));
    expect(new Set(visited).size).toBe(7);
  });
  it('binds principal, tenant, filters, scope, purpose, signature and expiration', () => {
    let now = 100;
    const cursors = new CatalogCursor(() => 'not-an-operator-secret-test-only', () => now);
    const scope = catalogScope('tenant', authority, { from: 0 });
    const cursor = cursors.encode(row(0, 'recordings', 1).key, scope, 'list');
    expect(cursors.decode(cursor, scope, 'list')).toEqual(row(0, 'recordings', 1).key);
    for (const changed of [catalogScope('other', authority, { from: 0 }), catalogScope('tenant', { ...authority, principalId: 'other' }, { from: 0 }),
      catalogScope('tenant', { ...authority, alertCameraIds: [] }, { from: 0 }), catalogScope('tenant', authority, { from: 1 })]) {
      expect(() => cursors.decode(cursor, changed, 'list')).toThrow();
    }
    expect(() => cursors.decode(cursor, scope, 'events')).toThrow();
    expect(() => cursors.decode(cursor, scope, 'window-events')).toThrow();
    const windowCursor = cursors.encode(row(0, 'alerts', 1).key, scope, 'window-events');
    expect(cursors.decode(windowCursor, scope, 'window-events')).toEqual(row(0, 'alerts', 1).key);
    expect(() => cursors.decode(windowCursor, scope, 'events')).toThrow();
    expect(() => cursors.decode(`${cursor.slice(0, -1)}!`, scope, 'list')).toThrow();
    now += 15 * 60_000;
    expect(() => cursors.decode(cursor, scope, 'list')).toThrow();
  });
  it('normalizes reordered camera scope without broadening authority', () => {
    expect(catalogScope('tenant', authority, {})).toBe(catalogScope('tenant', { ...authority, recordingCameraIds: ['a', 'b', 'a'] }, {}));
  });
});
