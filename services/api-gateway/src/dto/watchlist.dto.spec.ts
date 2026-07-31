import { WatchlistUpdateSchema } from './watchlist.dto';

describe('watchlist person alert policy schema', () => {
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
