import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';
const { resolveIncidentWindow } = loadServiceModule('../redesign-v2/alerts/incidentWindowIntent.ts');
const { siteIncidentDay, todayIncidentWindow } = loadServiceModule('../redesign-v2/home/incidentDay.ts');
const now = new Date('2026-03-09T03:59:30Z');
const ny = siteIncidentDay(now, 'America/New_York');
const params = { windowIntent: 'today', from: ny.from, to: ny.to - 120000 };
test('Today preserves exact counted bounds on arrival and ordinary retry, not a newer to', () => {
  const initial = resolveIncidentWindow(params, 'ny', 'America/New_York', now);
  assert.equal(initial.from, params.from); assert.equal(initial.to, params.to);
  assert.equal(resolveIncidentWindow(params, 'ny', 'America/New_York', new Date('2026-03-09T03:59:50Z'), initial), initial);
});
test('actual site change atomically replaces both bounds with that site civil day; All sites keeps portfolio device-day policy', () => {
  const initial = resolveIncidentWindow(params, 'ny', 'America/New_York', now);
  const tokyo = resolveIncidentWindow(params, 'tokyo', 'Asia/Tokyo', now, initial);
  assert.equal(tokyo.from, Date.parse('2026-03-08T15:00:00Z')); assert.equal(tokyo.to, ny.to);
  assert.notEqual(tokyo.from, initial.from);
  const portfolio = resolveIncidentWindow(params, undefined, undefined, now, tokyo);
  assert.equal(portfolio.from, todayIncidentWindow(now).from); assert.equal(portfolio.to, todayIncidentWindow(now).to);
});
test('DST civil-day rollover changes Today bounds but never mutates absolute or implicit dated ranges', () => {
  const initial = resolveIncidentWindow(params, 'ny', 'America/New_York', now);
  const tomorrow = new Date('2026-03-09T04:01:30Z');
  const next = resolveIncidentWindow(params, 'ny', 'America/New_York', tomorrow, initial);
  assert.equal(next.from, Date.parse('2026-03-09T04:00:00Z')); assert.equal(next.to, Date.parse('2026-03-09T04:01:00Z'));
  for (const intent of ['absolute', undefined]) {
    const absolute = { ...params, windowIntent: intent };
    const first = resolveIncidentWindow(absolute, 'ny', 'America/New_York', now);
    const moved = resolveIncidentWindow(absolute, 'tokyo', 'Asia/Tokyo', tomorrow, first);
    assert.equal(moved.from, params.from); assert.equal(moved.to, params.to);
  }
});
test('a new explicit Today entry adopts its counted window even after a prior scope change', () => {
  const first = resolveIncidentWindow({ ...params, requestKey: 1 }, 'ny', 'America/New_York', now);
  const moved = resolveIncidentWindow({ ...params, requestKey: 1 }, 'tokyo', 'Asia/Tokyo', now, first);
  const returned = resolveIncidentWindow({ ...params, requestKey: 2 }, 'ny', 'America/New_York', now, moved);
  assert.equal(returned.from, params.from); assert.equal(returned.to, params.to);
});
