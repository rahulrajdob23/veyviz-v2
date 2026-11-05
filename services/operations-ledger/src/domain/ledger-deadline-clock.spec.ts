import { businessTransitionClockBound } from '@veyviz/shared/dist/domain/kernel-clock-sample';
const bootId = '11111111-2222-4333-8444-555555555555';
const origin = 1793808000000000000n;
const sample = (delta: bigint) => ({ version: 1, state: 'synchronized', bootId, realtimeNs: String(origin + delta),
  monotonicBeforeNs: String(1000000000n + delta), monotonicAfterNs: String(1000001000n + delta), maxErrorUs: 500, precisionUs: 1, resolutionNs: 1000 });
it('preserves the business transition time with a bounded same-boot kernel bracket', () => {
  const at = Number(origin / 1000000n) + 20;
  expect(businessTransitionClockBound(sample(0n), sample(50000000n), at)).toMatchObject({ capturedAt: at, errorMs: 31 });
});
it('holds missing, unsynchronized, restarted or moved clocks', () => {
  const at = Number(origin / 1000000n) + 20;
  expect(businessTransitionClockBound(null, sample(50000000n), at)).toBeNull();
  expect(businessTransitionClockBound({ ...sample(0n), state: 'unavailable' }, sample(50000000n), at)).toBeNull();
  expect(businessTransitionClockBound(sample(0n), { ...sample(50000000n), bootId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' }, at)).toBeNull();
  expect(businessTransitionClockBound(sample(0n), { ...sample(50000000n), realtimeNs: String(origin + 2000000000n) }, at)).toBeNull();
});
