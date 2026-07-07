import { Module } from '@nestjs/common';
import { AppService } from '../app.service';
import { NotificationService } from '../notification.service';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { AlertsDomainController } from '../domains/alerts/alerts.controller';
import { AlertsDomainService } from '../domains/alerts/alerts.service';
import { StorageService } from '../services/storage.service';
import { AlertTypesService } from '../services/alert-types.service';
import { AlertTaxonomyMaintenanceService } from '../services/alert-taxonomy-maintenance.service';
import { WatchlistEventsService } from '../services/watchlist-events.service';
import { AlertsHealthController } from '../health/alerts-health.controller';
import { AlertsOutboxStore } from '../workflow/alerts-outbox.store';
import { TenantIndexMaintenanceService } from '../services/tenant-index-maintenance.service';
import { NotificationRoutingService } from '../services/notification-routing.service';
import { DeliveryOutboxService } from '../services/delivery-outbox.service';

@Module({
  imports: DOMAIN_BASE_IMPORTS,
  controllers: [AlertsDomainController, AlertsHealthController],
  providers: [
    AppService,
    NotificationService,
    StorageService,
    AlertTypesService,
    AlertTaxonomyMaintenanceService,
    WatchlistEventsService,
    AlertsOutboxStore,
    AlertsDomainService,
    TenantIndexMaintenanceService,
    NotificationRoutingService,
    DeliveryOutboxService,
  ],
})
export class AlertsCoreModule {}
