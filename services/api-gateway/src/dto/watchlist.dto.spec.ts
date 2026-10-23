import { WatchlistUpdateSchema } from './watchlist.dto';

describe('watchlist person alert policy schema', () => {
  it.each([
    [{}, {}],
    [{ notes: '' }, { notes: '' }],
    [{ notes: '   ' }, { notes: '' }],
    [{ notes: '  Replacement  ' }, { notes: 'Replacement' }],
  ])('serializes explicit notes updates without losing clearing: %j', (input, expected) => {
    expect(JSON.parse(JSON.stringify(WatchlistUpdateSchema.parse(input)))).toEqual(expected);
  });

  it('retains the notes length boundary and rejects null', () => {
    expect(WatchlistUpdateSchema.parse({ notes: 'x'.repeat(2000) }).notes).toHaveLength(2000);
    expect(() => WatchlistUpdateSchema.parse({ notes: 'x'.repeat(2001) })).toThrow();
    expect(() => WatchlistUpdateSchema.parse({ notes: null })).toThrow();
  });
  it('carries the per-person recipient choice through to the owner instead of stripping it', () => {
    const updated = WatchlistUpdateSchema.parse({
      alertPolicy: {
        enabled: true,
        recipientMode: 'mute',
        notifyOnSeverities: ['high', 'critical'],
        notifications: {},
      },
    });

    expect(updated.alertPolicy?.recipientMode).toBe('mute');
    expect(updated.alertPolicy?.notifyOnSeverities).toEqual([
      'high',
      'critical',
    ]);
  });

  it('rejects more severities than the taxonomy has', () => {
    expect(() =>
      WatchlistUpdateSchema.parse({
        alertPolicy: {
          enabled: true,
          notifyOnSeverities: ['low', 'medium', 'high', 'critical', 'low'],
          notifications: {},
        },
      }),
    ).toThrow();
  });
});
