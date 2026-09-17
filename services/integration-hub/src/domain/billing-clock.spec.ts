import assert from 'node:assert/strict';
import test from 'node:test';
import { BILLING_CLOCK_MAX_ADVANCE_HOURS, BillingClock } from './billing-clock';

const FIXED = Date.parse('2026-09-01T00:00:00.000Z');

test('the clock reads system time until it is advanced', () => {
  const clock = new BillingClock('staging', () => FIXED);
  assert.equal(clock.now().toISOString(), '2026-09-01T00:00:00.000Z');
  assert.equal(clock.offsetHours, 0);
});

test('advancing moves every later read, which is what makes a 3-day grace testable', () => {
  const clock = new BillingClock('staging', () => FIXED);
  const first = clock.advance(72);
  assert.equal(first.status, 'advanced');
  assert.equal(clock.now().toISOString(), '2026-09-04T00:00:00.000Z');

  // Advances accumulate rather than replacing: a dunning drill walks 24h at a time.
  clock.advance(24);
  assert.equal(clock.now().toISOString(), '2026-09-05T00:00:00.000Z');
  assert.equal(clock.offsetHours, 96);
});

test('the clock refuses to advance outside a sandbox environment, and says why', () => {
  const clock = new BillingClock('prod', () => FIXED);
  assert.equal(clock.advanceable, false);
  const result = clock.advance(24);
  assert.equal(result.status, 'refused');
  if (result.status !== 'refused') return;
  assert.match(result.reason, /cannot be advanced in environment 'prod'/);

  // A REFUSAL, not a silent no-op. A no-op would make a live billing clock indistinguishable from
  // a test one at the call site — and the time genuinely must not have moved either.
  assert.equal(clock.now().getTime(), FIXED);
  assert.equal(clock.offsetHours, 0);
});

test('an unset environment cannot advance the clock', () => {
  assert.equal(new BillingClock(undefined, () => FIXED).advanceable, false);
});

test('a nonsensical or oversized advance is refused and leaves the clock where it was', () => {
  const clock = new BillingClock('staging', () => FIXED);
  for (const hours of [
    0,
    -24,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    BILLING_CLOCK_MAX_ADVANCE_HOURS + 1,
  ]) {
    const result = clock.advance(hours);
    assert.equal(result.status, 'refused', `advance(${hours}) must be refused`);
  }
  assert.equal(clock.now().getTime(), FIXED);
});
