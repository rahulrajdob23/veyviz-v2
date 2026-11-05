import {ConfiguredActionIntake} from '../notification-decisions/configured-action-intake';
import {PreparedPolicyOperation} from '../notification-decisions/prepared-policy-operation';
import {PreparedPolicyTimerAdmission} from '../notification-decisions/prepared-policy-timer-admission';
import {NotificationRuntime} from '../notification-decisions/notification-runtime';
import {NATIVE_POLICY_TIMER_EVIDENCE} from '../notification-decisions/native-policy-evidence';
import {PreparedPolicyTimer} from '../notification-decisions/prepared-policy-timer';
import { AlertsLedgerFactsService } from '../services/alerts-ledger-facts.service';
import { Module } from '@nestjs/common';
import { TaxonomyOperationService } from '../services/taxonomy-operation.service';
import { MetaDeliveryCallbackController } from '../domains/meta-delivery-callback.controller';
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
import { NotificationRecipientAuthority } from '../notification-decisions/notification-recipient-authority';
import {AlertsWorkCurrentProjection} from '../notification-decisions/alerts-work-current-projection';
import { AlertsDeliveryMetricsController } from '../observability/delivery-metrics.controller';
import { AlertsMediaOwnerController } from '../domains/media-owner.controller';
import { AlertsMediaOwnerService } from '../services/media-owner.service';
import { AlertsWatchlistProjectionDispatcher } from '../services/alerts-watchlist-projection-dispatcher';
import { WatchlistMatchReconciliationService } from '../services/watchlist-match-reconciliation.service';
import { AlertsIncidentJournalService } from '../services/alerts-incident-journal.service';
import { AlertsIncidentChangesService } from '../services/alerts-incident-changes.service';
import { AlertsTriageService } from '../services/alerts-triage.service';
import { AlertsPreferencesService } from '../services/alerts-preferences.service';
import { AlertsTriageProjectionDispatcher } from '../services/alerts-triage-projection-dispatcher';
import { AlertsWorkspaceStore } from '../services/alerts-workspace.store';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { ResponsePolicyOwnerController } from '../response-policy/response-policy.owner.controller';
import { ResponsePolicyOwner } from '../response-policy/response-policy.owner';
import { MongoResponsePolicyCatalog, MongoResponsePolicyStore } from '../response-policy/response-policy.store';
import { ResponsePolicyTopologyScope } from '../response-policy/response-policy.topology-scope';
import {PolicyNotificationRoutes} from '../notification-decisions/policy-notification-routes';
import {ResponsePolicyRouteOwner} from '../response-policy/response-policy-route.owner';
import {ResponsePolicyRouteOwnerController} from '../response-policy/response-policy-route.owner.controller';

@Module({
  imports: DOMAIN_BASE_IMPORTS,
  controllers: [
    MetaDeliveryCallbackController,
    AlertsDomainController,
    AlertsHealthController,
    AlertsDeliveryMetricsController,
    AlertsMediaOwnerController,
    ResponsePolicyOwnerController,
    ResponsePolicyRouteOwnerController,
  ],
  providers: [
    AlertsLedgerFactsService,
    AlertsWorkspaceStore,
    AlertsTriageService,
    AlertsPreferencesService,
    AlertsTriageProjectionDispatcher,
    TaxonomyOperationService,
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
    NotificationRecipientAuthority,
    AlertsWorkCurrentProjection,
    NotificationRuntime,
    {provide:'NOTIFICATION_SOURCE_CAPTURE',useExisting:NotificationRuntime},
    ConfiguredActionIntake,
    PreparedPolicyOperation,
    PreparedPolicyTimerAdmission,
    {provide:NATIVE_POLICY_TIMER_EVIDENCE,inject:[NotificationRuntime],useFactory:(runtime:NotificationRuntime)=>runtime.nativeTimerEvidenceOwner()},
    {provide:PreparedPolicyTimer,inject:[getConnectionToken(),NotificationRuntime,PreparedPolicyOperation],
      useFactory:(connection:Connection,runtime:NotificationRuntime,operations:PreparedPolicyOperation)=>{
        const native=runtime.nativeTimerEvidenceOwner();return native?new PreparedPolicyTimer(connection,runtime,operations,native):undefined;
      }},
    AlertsMediaOwnerService,
    AlertsWatchlistProjectionDispatcher,
    WatchlistMatchReconciliationService,
    AlertsIncidentJournalService,
    AlertsIncidentChangesService,
    {provide:PolicyNotificationRoutes,inject:[getConnectionToken(),NotificationRoutingService,NotificationRecipientAuthority,NotificationRuntime],
      useFactory:(connection:Connection,routing:NotificationRoutingService,iam:NotificationRecipientAuthority,runtime:NotificationRuntime)=>
        new PolicyNotificationRoutes(connection,routing,iam,runtime.timerOwners().source)},
    {provide:ResponsePolicyTopologyScope,inject:[PolicyNotificationRoutes],useFactory:(routes:PolicyNotificationRoutes)=>new ResponsePolicyTopologyScope(routes)},
    {provide:ResponsePolicyRouteOwner,inject:[PolicyNotificationRoutes,ResponsePolicyTopologyScope],
      useFactory:(routes:PolicyNotificationRoutes,topology:ResponsePolicyTopologyScope)=>new ResponsePolicyRouteOwner(routes,topology)},
    {
      provide: ResponsePolicyOwner,
      inject: [getConnectionToken(), ResponsePolicyTopologyScope],
      useFactory: (connection: Connection, topology: ResponsePolicyTopologyScope) =>
        new ResponsePolicyOwner(new MongoResponsePolicyStore(connection), new MongoResponsePolicyCatalog(connection), topology),
    },
  ],
})
export class AlertsCoreModule {}
