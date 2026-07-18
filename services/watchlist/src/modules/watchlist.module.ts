import { Module } from '@nestjs/common';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { WatchlistDomainController } from '../domains/watchlist/watchlist.controller';
import { WatchlistDomainService } from '../domains/watchlist/watchlist.service';
import { WatchlistStore } from '../services/watchlist.store';
import { WatchlistService } from '../services/watchlist.service';
import { StorageService } from '../services/storage.service';
import { WatchlistAlertPolicyService } from '../services/watchlist-alert-policy.service';

@Module({
  imports: DOMAIN_BASE_IMPORTS,
  controllers: [WatchlistDomainController],
  providers: [
    StorageService,
    WatchlistStore,
    WatchlistService,
    WatchlistAlertPolicyService,
    WatchlistDomainService,
  ],
})
export class WatchlistModule {}
