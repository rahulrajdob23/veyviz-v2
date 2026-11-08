import test from 'node:test';
import assert from 'node:assert/strict';
import { parseResponseConditionTimingV2, responseConditionDeadlineV2, ResponseConditionTimingV2Schema } from '../dist/response-policy-timing-v2.js';

for (const value of [undefined, null, '', '  ', 0, '0', '0.0']) {
  test(`preserves ${JSON.stringify(value)} as explicit unrestricted timing`, () => {
    for (const operator of ['within', 'after_at_least', 'active_for']) {
      assert.deepEqual(parseResponseConditionTimingV2({ value, unit: 'minutes', operator }), { kind: 'unrestricted' });
    }
  });
}
for (const value of [2, 5, 10, 15, 7, 1.5]) {
  test(`preserves the configured ${value} minute duration`, () => {
    assert.deepEqual(parseResponseConditionTimingV2({ value, unit: 'minutes', operator: 'within' }), { kind: 'within', durationMs: value * 60_000 });
  });
}
test('keeps within, minimum delay and active duration distinct without a hidden 24 hour maximum', () => {
  for (const operator of ['within', 'after_at_least', 'active_for']) {
    assert.deepEqual(parseResponseConditionTimingV2({ value: 25, unit: 'hours', operator }), { kind: operator, durationMs: 90_000_000 });
  }
});
test('converts exact decimal seconds without floating point rounding or loss of restrictions', () => {
  for (const value of [1.001, '1.001', 1e-3]) {
    assert.deepEqual(parseResponseConditionTimingV2({ value, unit: 'seconds', operator: 'within' }), { kind: 'within', durationMs: value === 1e-3 ? 1 : 1001 });
  }
  for (const value of ['0.' + '0'.repeat(100) + '1', '9007199254740990.1', '9007199254740992', '0'.repeat(129)]) {
    assert.throws(() => parseResponseConditionTimingV2({ value, unit: 'milliseconds', operator: 'within' }));
  }
  assert.deepEqual(parseResponseConditionTimingV2({ value: '9007199254740991', unit: 'milliseconds', operator: 'within' }), { kind: 'within', durationMs: Number.MAX_SAFE_INTEGER });
});
for (const value of [-1, '-1', NaN, Infinity, 'Infinity', '0x10', '1e5', 'invalid', 0.0001]) {
  test(`rejects invalid or sub-millisecond duration ${typeof value}:${String(value)}`, () => {
    assert.throws(() => parseResponseConditionTimingV2({ value, unit: 'milliseconds', operator: 'within' }));
  });
}
test('rejects fake numeric unrestricted windows and additional properties', () => {
  assert.equal(ResponseConditionTimingV2Schema.safeParse({ kind: 'within', durationMs: 0 }).success, false);
  assert.equal(ResponseConditionTimingV2Schema.safeParse({ kind: 'unrestricted', durationMs: Number.MAX_SAFE_INTEGER }).success, false);
});
test('does not give blank or zero absence timing an immediate deadline', () => {
  for (const value of ['', 0]) {
    assert.equal(responseConditionDeadlineV2(1000, parseResponseConditionTimingV2({ value, unit: 'minutes', operator: 'within' })), null);
  }
  assert.equal(responseConditionDeadlineV2(1000, { kind: 'within', durationMs: 120_000 }), 121_000);
});
test('fails explicitly when a finite deadline cannot be represented', () => {
  assert.throws(() => responseConditionDeadlineV2(Number.MAX_SAFE_INTEGER, { kind: 'within', durationMs: 1 }), /CONDITION_DEADLINE_UNREPRESENTABLE/);
});
