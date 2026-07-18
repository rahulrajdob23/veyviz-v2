import { buildInternalServiceTlsOptions } from './watchlist-events.service';

describe('WatchlistEventsService TLS config', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('lets the watchlist service-specific TLS flag override global internal TLS', () => {
    process.env.INTERNAL_SERVICE_TLS_ENABLED = 'true';
    process.env.WATCHLIST_SERVICE_TLS_ENABLED = 'false';

    expect(buildInternalServiceTlsOptions('watchlist-service')).toBeUndefined();
  });

  it('falls back to global internal TLS when no watchlist-specific flag exists', () => {
    process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
    delete process.env.WATCHLIST_SERVICE_TLS_ENABLED;
    delete process.env.WATCHLIST_TLS_ENABLED;

    expect(buildInternalServiceTlsOptions('watchlist-service')).toBeUndefined();
  });
});
