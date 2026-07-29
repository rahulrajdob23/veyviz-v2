import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/alerts/alertFilters.ts');

// The real bySeverity aggregate for tenant kgf-studio: 77 high, 1 medium, 0
// critical, 0 low. This is the exact shape that used to render as 77
// identically-red chips under a header that only counts the 0.
const FACETS = {
  bySeverity: [
    { severity: 'high', count: 77 },
    { severity: 'medium', count: 1 },
  ],
  byCategory: null,
};

test('High gets its own tone, distinct from Critical, so the queue is not one flat red', () => {
  const chips = m.buildSeverityChips(FACETS, 'all');
  const critical = chips.find((chip) => chip.key === 'critical');
  const high = chips.find((chip) => chip.key === 'high');
  assert.equal(critical.tone, 'danger');
  assert.equal(high.tone, 'dangerHigh');
  assert.notEqual(critical.tone, high.tone);
});

test('Medium and Low keep their existing tones - only High moved', () => {
  const chips = m.buildSeverityChips(FACETS, 'all');
  const medium = chips.find((chip) => chip.key === 'medium');
  const low = chips.find((chip) => chip.key === 'low');
  assert.equal(medium.tone, 'warning');
  assert.equal(low.tone, 'primary');
});
