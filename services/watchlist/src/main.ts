import { bootstrapMicroservice } from './bootstrap-microservice';
import { WatchlistModule } from './modules/watchlist.module';

bootstrapMicroservice(WatchlistModule, {
  serviceLabel: 'watchlist service',
  hostEnvKeys: ['WATCHLIST_HOST'],
  portEnvKeys: ['WATCHLIST_PORT'],
  tlsCertName: 'watchlist-service',
  tlsEnabledEnvKeys: ['WATCHLIST_SERVICE_TLS_ENABLED', 'WATCHLIST_TLS_ENABLED'],
});
