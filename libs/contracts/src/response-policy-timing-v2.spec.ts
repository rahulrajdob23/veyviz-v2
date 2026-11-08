import {
  parseResponseConditionTimingV2,
  responseConditionDeadlineV2,
  ResponseConditionTimingV2Schema,
} from './response-policy-timing-v2';

describe('response policy timing v2', () => {
  it.each([undefined, null, '', '  ', 0, '0', '0.0'])('preserves %p as explicit unrestricted timing', value => {
    for (const operator of ['within', 'after_at_least', 'active_for'] as const) {
      expect(parseResponseConditionTimingV2({ value, unit: 'minutes', operator })).toEqual({ kind: 'unrestricted' });
    }
  });

  it.each([2, 5, 10, 15, 7, 1.5])('preserves the configured %p minute duration', value => {
    expect(parseResponseConditionTimingV2({ value, unit: 'minutes', operator: 'within' }))
      .toEqual({ kind: 'within', durationMs: value * 60_000 });
  });

  it('keeps within, minimum delay and active duration distinct without a hidden 24 hour maximum', () => {
    for (const operator of ['within', 'after_at_least', 'active_for'] as const) {
      expect(parseResponseConditionTimingV2({ value: 25, unit: 'hours', operator }))
        .toEqual({ kind: operator, durationMs: 90_000_000 });
    }
  });

  it('converts exact decimal seconds without floating point rounding or loss of restrictions', () => {
    for (const value of [1.001, '1.001', 1e-3]) {
      expect(parseResponseConditionTimingV2({ value, unit: 'seconds', operator: 'within' }))
        .toEqual({ kind: 'within', durationMs: value === 1e-3 ? 1 : 1001 });
    }
    for (const value of ['0.' + '0'.repeat(100) + '1', '9007199254740990.1', '9007199254740992', '0'.repeat(129)]) {
      expect(() => parseResponseConditionTimingV2({ value, unit: 'milliseconds', operator: 'within' })).toThrow();
    }
    expect(parseResponseConditionTimingV2({ value: '9007199254740991', unit: 'milliseconds', operator: 'within' }))
      .toEqual({ kind: 'within', durationMs: Number.MAX_SAFE_INTEGER });
  });

  it.each([-1, '-1', NaN, Infinity, 'Infinity', '0x10', '1e5', 'invalid', 0.0001])('rejects invalid or sub-millisecond duration %p', value => {
    expect(() => parseResponseConditionTimingV2({ value, unit: 'milliseconds', operator: 'within' })).toThrow();
  });

  it('rejects fake numeric unrestricted windows and additional properties', () => {
    expect(ResponseConditionTimingV2Schema.safeParse({ kind: 'within', durationMs: 0 }).success).toBe(false);
    expect(ResponseConditionTimingV2Schema.safeParse({ kind: 'unrestricted', durationMs: Number.MAX_SAFE_INTEGER }).success).toBe(false);
  });

  it('does not give blank or zero absence timing an immediate deadline', () => {
    for (const value of ['', 0]) {
      expect(responseConditionDeadlineV2(1000, parseResponseConditionTimingV2({ value, unit: 'minutes', operator: 'within' }))).toBeNull();
    }
    expect(responseConditionDeadlineV2(1000, { kind: 'within', durationMs: 120_000 })).toBe(121_000);
  });

  it('fails explicitly when a finite deadline cannot be represented', () => {
    expect(() => responseConditionDeadlineV2(Number.MAX_SAFE_INTEGER, { kind: 'within', durationMs: 1 })).toThrow('CONDITION_DEADLINE_UNREPRESENTABLE');
  });
});
