import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';
const m = loadServiceModule('../redesign-v2/insights/visitPaging.ts');
test('paging respects server end and partial empty pages', () => {
  assert.equal(m.visitPageHasMore({hasMore:false}, 1, 50), false);
  assert.equal(m.visitPageHasMore({completeness:'partial'}, 1, 0), true);
  assert.equal(m.visitPageHasMore({completeness:'partial', hasMore:false, total:0}, 1, 0), true);
  assert.equal(m.visitPageHasMore({completeness:'unknown'}, 1, 0), true);
  assert.equal(m.visitPageHasMore({total:78}, 2, 28), false);
  assert.equal(m.visitPageHasMore(undefined, 1, 50), true);
});
test('pages retain chronological page order and deduplicate boundary rows', () => {
  const rows = m.mergeVisitPages(new Map([[2,[{id:'b'},{id:'c'}]],[1,[{id:'a'},{id:'b'}]]]));
  assert.equal(rows.map(row => row.id).join(','), 'a,b,c');
});
