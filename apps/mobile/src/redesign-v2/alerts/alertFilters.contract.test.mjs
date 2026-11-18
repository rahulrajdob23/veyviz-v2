import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/alerts/alertFilters.ts');

test('a recent time filter narrows a site day without entering its future hours', () => {
  const hour = 3_600_000;
  const appliedAt = 10 * hour;
  const siteDay = { from: 8 * hour, to: 32 * hour };
  assert.deepEqual({ ...m.alertTimeWindow({ hours: 1, appliedAt }, siteDay) }, {
    from: 9 * hour, to: appliedAt,
  });
  const past = { from: hour, to: 2 * hour };
  assert.deepEqual({ ...m.alertTimeWindow({ hours: 6, appliedAt }, past) }, past);
});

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

// The server keeps every closed alert forever and only drops them from an
// answer when asked (services/alerts/src/app.service.ts:1003-1006 filters
// status only if the query sent one). Without this, a tenant's whole history
// of settled alerts pads the queue and the "N critical now" headline forever.
test('every alert query and facet asks for only new/ack alerts, never the closed ones', () => {
  const state = { category: null, severity: 'all', siteId: null, zoneId: null };
  assert.equal(m.toAlertQuery(state).status, 'new,ack');
  assert.equal(m.toSeverityFacetQuery(state).status, 'new,ack');
  assert.equal(m.toCategoryFacetQuery(state).status, 'new,ack');
});
