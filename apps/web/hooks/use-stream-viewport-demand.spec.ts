import { resolveStreamDemandNumber } from './use-stream-viewport-demand';

describe('resolveStreamDemandNumber', () => {
  it('keeps the fallback when production env values are blank', () => {
    expect(resolveStreamDemandNumber('', 3000)).toBe(3000);
    expect(resolveStreamDemandNumber('   ', 120000)).toBe(120000);
  });

  it('keeps the fallback when env values are absent or invalid', () => {
    expect(resolveStreamDemandNumber(undefined, 1000)).toBe(1000);
    expect(resolveStreamDemandNumber('not-a-number', 0.25)).toBe(0.25);
  });

  it('honors explicit numeric env values including zero', () => {
    expect(resolveStreamDemandNumber('0', 3000)).toBe(0);
    expect(resolveStreamDemandNumber('2500', 3000)).toBe(2500);
  });
});
