import { createTicketingPublicationOwner, tenantRoutingEnabled, TicketingRoutingConfigureController } from '../response-policy/ticketing-routing-configure.controller';
import { TicketingOpeningReservationOwner } from '../response-policy/ticketing-opening-reservation.owner';
import { createTicketingOpeningReservationOwner } from '../response-policy/ticketing-opening-reservation.composition';
import { TicketingOpeningOutbox } from '../response-policy/ticketing-opening-outbox';
import { TicketingNativeOpeningProducer } from '../response-policy/ticketing-native-opening.producer';
import {GenericObservationReceiver} from '../response-policy/generic-observation-receiver';
import {GenericObservationSignatureOwner} from '../response-policy/generic-observation-signature.owner';
import {GenericObservationIngestController} from '../response-policy/generic-observation-ingest.controller';
import {GenericObservationGrantController} from '../response-policy/generic-observation-grant.controller';
import {GenericObservationGrantProjection} from '../response-policy/response-policy-v2-generic-grant-projection';
import { AlertMediaUploadGrantService } from '../uploads/alert-media-upload-grant.service';
import { AlertsRecordingCatalogController } from '../domains/recording-catalog/recording-catalog.controller';
import { AlertsRecordingCatalogService } from '../domains/recording-catalog/recording-catalog.service';
import {AlertsMeasurementProjectionController} from '../notification-decisions/alerts-measurement-projection.controller';
import {GenericCameraAuthorityController} from '../response-policy/generic-camera-authority.controller';
import {GenericCameraScopeProjection} from '../response-policy/response-policy-v2-generic-camera-authority';
import {GenericProducerTimeOwner} from '../response-policy/response-policy-v2-producer-time.owner';
import {GenericProducerTimeAccess} from '../response-policy/response-policy-v2-producer-time-access';
import {isV2GenericOrdered} from '../response-policy/response-policy-v2-generic-capability';
import {GenericLedgerOpeningController,GenericLedgerFactController} from '../response-policy/generic-ledger-opening.controller';
import {ResponsePolicyV2GenericLedgerOpening} from '../response-policy/response-policy-v2-generic-ledger-opening';
import {ResponsePolicyGenericLedgerFactOwner} from '../response-policy/response-policy-generic-ledger-fact.owner';
import {ResponsePolicyGenericTaskClosureOwner} from '../response-policy/response-policy-generic-task-closure.owner';
import {MongoModule} from '../config/mongo.module';
import {ConfiguredCountReaderReleaseAuthority} from '../response-policy/count-reader-release.authority';
import {CountReaderReleaseController,D4_COUNT_READER_OWNER} from '../response-policy/count-reader-release.controller';
import {MeasurementRuleCountsService} from '../measurement-rule-counts/measurement-rule-counts.service';
import {createMountedCountOwners,hasMountedPredicateOwner,MountedCountRecovery,type MountedCountOwners} from '../measurement-rule-counts/measurement-rule-counts-mounted';
import {CountReaderCompatibilityOwner} from '../response-policy/count-reader-compatibility.owner';
import {ResponsePolicyTaskClosureOwner} from '../response-policy/response-policy-task-closure.owner';
import {ResponsePolicyTaskClosureDispatcher} from '../response-policy/response-policy-task-closure.dispatcher';
import {LedgerDeadlineRegistrationDispatcher} from '../notification-decisions/ledger-deadline-registration-dispatcher';
import {LedgerDeadlineEvaluationDispatcher} from '../notification-decisions/ledger-deadline-evaluation-dispatcher';
import {SourceCutoverReleaseController} from '../notification-decisions/source-owner/source-cutover-release.controller';
import {HealthCoverageCreateController} from '../notification-decisions/health-coverage-create.controller';
import {HealthCoverageCreateOwner} from '../notification-decisions/health-coverage-create.owner';
import {HealthCoverageEvidenceController} from '../notification-decisions/health-coverage-evidence.controller';
import {HealthCoverageEvidenceOwner} from '../notification-decisions/health-coverage-evidence.owner';
import {HealthCoverageLifecycleController} from '../notification-decisions/health-coverage-lifecycle.controller';
import {HealthCoverageLifecycleOwner} from '../notification-decisions/health-coverage-lifecycle.owner';
import {HealthCoverageEvaluationDispatcher} from '../notification-decisions/health-coverage-evaluation-dispatcher';
import {ResponsePolicyStaffOutboxDispatcher} from '../response-policy/response-policy-staff-outbox-dispatcher';
import {configuredRuntimeQualified} from '../notification-decisions/configured-runtime-gate';
import {ResponsePolicyResultProjection} from '../response-policy/response-policy-result-projection';
import {ResponsePolicyChangeDispatcher} from '../services/response-policy-change-dispatcher';
import {ResponsePolicySourceOwner} from '../response-policy/response-policy-source.owner';
import {ResponsePolicySourceOwnerController} from '../response-policy/response-policy-source.owner.controller';
import {ResponsePolicyRuntimeAdmission} from '../response-policy/response-policy-runtime-admission';
import {PolicyNotificationTypes} from '../notification-decisions/policy-notification-types';
import {ConfiguredActionIntake} from '../notification-decisions/configured-action-intake';
import {PreparedPolicyOperation} from '../notification-decisions/prepared-policy-operation';
import {PreparedPolicyTimerAdmission} from '../notification-decisions/prepared-policy-timer-admission';
import {NotificationRuntime} from '../notification-decisions/notification-runtime';
import {NATIVE_POLICY_TIMER_EVIDENCE} from '../notification-decisions/native-policy-evidence';
import {PreparedPolicyTimer} from '../notification-decisions/prepared-policy-timer';
import { AlertsLedgerFactsService } from '../services/alerts-ledger-facts.service';
import { Module } from '@nestjs/common';
import {ModuleRef} from '@nestjs/core';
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
    TicketingRoutingConfigureController,
    GenericLedgerOpeningController,
    GenericLedgerFactController,
    GenericCameraAuthorityController,
    GenericObservationGrantController,
    GenericObservationIngestController,
    AlertsRecordingCatalogController,
    AlertsMeasurementProjectionController,
    CountReaderReleaseController,
    SourceCutoverReleaseController,
    HealthCoverageCreateController,
    HealthCoverageEvidenceController,
    HealthCoverageLifecycleController,
    MetaDeliveryCallbackController,
    AlertsDomainController,
    AlertsHealthController,
    AlertsDeliveryMetricsController,
    AlertsMediaOwnerController,
    ResponsePolicyOwnerController,
    ResponsePolicySourceOwnerController,
    ResponsePolicyRouteOwnerController,
  ],
  providers: [
    {provide: TicketingNativeOpeningProducer, inject: [getConnectionToken(), GenericCameraScopeProjection],
      useFactory: (connection: Connection, camera: GenericCameraScopeProjection) => {
        const store = new MongoResponsePolicyStore(connection);
        return new TicketingNativeOpeningProducer(connection, store,
          createTicketingPublicationOwner(connection, store, camera), tenantRoutingEnabled);
      }},
    {provide: TicketingOpeningReservationOwner, inject: [getConnectionToken(), ResponsePolicyV2GenericLedgerOpening, GenericCameraScopeProjection],
      useFactory: (connection: Connection, opening: ResponsePolicyV2GenericLedgerOpening, camera: GenericCameraScopeProjection) => {
        const store = new MongoResponsePolicyStore(connection);
        return createTicketingOpeningReservationOwner(connection, store, opening, createTicketingPublicationOwner(connection, store, camera));
      }},
    {provide: TicketingOpeningOutbox, inject: [TicketingOpeningReservationOwner],
      useFactory: (owner: TicketingOpeningReservationOwner) => new TicketingOpeningOutbox(owner)},
    {provide:GenericObservationReceiver,inject:[NotificationRuntime],useFactory:(runtime:NotificationRuntime)=>runtime.genericObservationReceiver()??null},
    {provide:GenericObservationSignatureOwner,inject:[NotificationRuntime],useFactory:(runtime:NotificationRuntime)=>runtime.genericObservationSignature()??null},
    {provide:GenericObservationGrantProjection,inject:[getConnectionToken()],useFactory:(connection:Connection)=>new GenericObservationGrantProjection(connection)},
    {provide:ResponsePolicyGenericTaskClosureOwner,inject:[getConnectionToken()],
      useFactory:(connection:Connection)=>new ResponsePolicyGenericTaskClosureOwner(connection)},
    {provide:ResponsePolicyGenericLedgerFactOwner,inject:[getConnectionToken(),AlertsWorkspaceStore,AlertsIncidentJournalService,ResponsePolicyV2GenericLedgerOpening],
      useFactory:(connection:Connection,workspace:AlertsWorkspaceStore,journal:AlertsIncidentJournalService,opening:ResponsePolicyV2GenericLedgerOpening)=>
        new ResponsePolicyGenericLedgerFactOwner(connection,workspace,journal,opening)},
    {provide:ResponsePolicyV2GenericLedgerOpening,inject:[getConnectionToken(),AlertsWorkspaceStore,NotificationRuntime,GenericCameraScopeProjection,AlertsMediaOwnerService],
      useFactory:(connection:Connection,workspace:AlertsWorkspaceStore,runtime:NotificationRuntime,camera:GenericCameraScopeProjection,media:AlertsMediaOwnerService)=>
        new ResponsePolicyV2GenericLedgerOpening(connection,workspace,runtime.healthSourceOwner(),camera,media)},
    {provide:GenericCameraScopeProjection,inject:[getConnectionToken()],useFactory:(connection:Connection)=>new GenericCameraScopeProjection(connection)},
    {provide:GenericProducerTimeOwner,inject:[getConnectionToken()],useFactory:(connection:Connection)=>new GenericProducerTimeOwner(connection)},
    {provide:GenericProducerTimeAccess,useFactory:()=>new GenericProducerTimeAccess()},
    AlertMediaUploadGrantService,
    AlertsRecordingCatalogService,
    {provide:ConfiguredCountReaderReleaseAuthority,inject:[getConnectionToken()],useFactory:(connection:Connection)=>new ConfiguredCountReaderReleaseAuthority(connection)},
    {provide:D4_COUNT_READER_OWNER,inject:[getConnectionToken(),ConfiguredCountReaderReleaseAuthority],useFactory:(connection:Connection,authority:ConfiguredCountReaderReleaseAuthority)=>new CountReaderCompatibilityOwner(connection,authority)},
    {provide:'D4_COUNT_PATH_QUALIFIED',useFactory:()=>configuredRuntimeQualified(process.env.D4_COUNT_PATH_QUALIFIED??'false')},
    {provide:'D4_COUNT_OWNERS',inject:[getConnectionToken(),AppService,NotificationRuntime,{token:'D4_COUNT_READER_OWNER',optional:true},'D4_COUNT_PATH_QUALIFIED'],
      useFactory:(connection:Connection,app:AppService,runtime:NotificationRuntime,readiness:CountReaderCompatibilityOwner|undefined,qualified:boolean)=>
        createMountedCountOwners(connection,app,runtime,readiness,qualified,runtime.predicateEvaluationOwner())},
    {provide:MeasurementRuleCountsService,inject:[{token:'D4_COUNT_OWNERS',optional:true}],
      useFactory:(owners:MountedCountOwners|undefined)=>owners?.counts},
    {provide:MountedCountRecovery,inject:[{token:'D4_COUNT_OWNERS',optional:true}],
      useFactory:(owners:MountedCountOwners|undefined)=>new MountedCountRecovery(owners)},
    {provide:'I4_CONFIGURED_PATH_QUALIFIED',useFactory:()=>configuredRuntimeQualified(process.env.I4_CONFIGURED_PATH_QUALIFIED)},
    {provide:'I3_HEALTH_PATH_QUALIFIED',useFactory:()=>configuredRuntimeQualified(process.env.I3_HEALTH_PATH_QUALIFIED)},
    {provide:'I3_LEDGER_PATH_QUALIFIED',useFactory:()=>configuredRuntimeQualified(process.env.I3_LEDGER_PATH_QUALIFIED)},
    {provide:'I3_PREDICATE_PATH_QUALIFIED',useFactory:()=>configuredRuntimeQualified(process.env.I3_PREDICATE_PATH_QUALIFIED??'false')},
    {provide:'I3_GENERIC_POINT_PATH_QUALIFIED',useFactory:()=>configuredRuntimeQualified(process.env.I3_GENERIC_POINT_PATH_QUALIFIED??'false')},
    {provide:'I3_GENERIC_ORDERED_PATH_QUALIFIED',useFactory:()=>configuredRuntimeQualified(process.env.I3_GENERIC_ORDERED_PATH_QUALIFIED??'false')},
    {provide:'I3_GENERIC_INITIAL_EFFECT_PATH_QUALIFIED',useFactory:()=>configuredRuntimeQualified(process.env.I3_GENERIC_INITIAL_EFFECT_PATH_QUALIFIED??'false')},
    ResponsePolicyStaffOutboxDispatcher,
    {provide:'I3_GENERIC_INITIAL_EFFECT_BINDING',inject:[NotificationRuntime,ResponsePolicyStaffOutboxDispatcher,
      ResponsePolicyV2GenericLedgerOpening,ResponsePolicyGenericLedgerFactOwner,ResponsePolicyGenericTaskClosureOwner,'I3_GENERIC_INITIAL_EFFECT_PATH_QUALIFIED'],
      useFactory:(runtime:NotificationRuntime,staff:ResponsePolicyStaffOutboxDispatcher,opening:ResponsePolicyV2GenericLedgerOpening,
        fact:ResponsePolicyGenericLedgerFactOwner,closure:ResponsePolicyGenericTaskClosureOwner,qualified:boolean)=>({
          // The initialized poller and actual owner identities are checked after module initialization.
          onApplicationBootstrap(){
            if(qualified!==true)return;
            if(!(runtime instanceof NotificationRuntime)||!(staff instanceof ResponsePolicyStaffOutboxDispatcher)||
              !(opening instanceof ResponsePolicyV2GenericLedgerOpening)||!(fact instanceof ResponsePolicyGenericLedgerFactOwner)||
              !(closure instanceof ResponsePolicyGenericTaskClosureOwner))throw new Error('generic_effect_receivers_unavailable');
            runtime.installGenericInitialEffects(staff,opening,fact,closure);
          },
        })},
    {provide:'I4_TASK_CLOSURE_OWNER',inject:[getConnectionToken(),NotificationRuntime],
      useFactory:(connection:Connection,runtime:NotificationRuntime)=>{const capability=runtime.resolutionExecutionCapability();return capability?new ResponsePolicyTaskClosureOwner(connection,capability):undefined;}},
    {provide:ResponsePolicyTaskClosureDispatcher,inject:[AlertsOutboxStore,{token:'I4_TASK_CLOSURE_OWNER',optional:true}],
      useFactory:(outbox:AlertsOutboxStore,owner:ResponsePolicyTaskClosureOwner|undefined)=>new ResponsePolicyTaskClosureDispatcher(outbox,owner)},
    AlertsLedgerFactsService,
    ResponsePolicyChangeDispatcher,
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
        const native=runtime.nativeTimerEvidenceOwner();return native?new PreparedPolicyTimer(connection,runtime,operations,native,runtime.resolutionExecutionCapability()):undefined;
      }},
    AlertsMediaOwnerService,
    AlertsWatchlistProjectionDispatcher,
    WatchlistMatchReconciliationService,
    AlertsIncidentJournalService,
    AlertsIncidentChangesService,
    {provide:ResponsePolicyTopologyScope,useFactory:()=>new ResponsePolicyTopologyScope()},
    {provide:PolicyNotificationTypes,inject:[getConnectionToken(),ResponsePolicyTopologyScope],
      useFactory:(connection:Connection,topology:ResponsePolicyTopologyScope)=>new PolicyNotificationTypes(connection,topology)},
    {provide:ResponsePolicySourceOwner,inject:[getConnectionToken(),ResponsePolicyTopologyScope,'I4_CONFIGURED_PATH_QUALIFIED','I3_HEALTH_PATH_QUALIFIED',ModuleRef],
      useFactory:(connection:Connection,topology:ResponsePolicyTopologyScope,configured:boolean,health:boolean,modules:ModuleRef)=>
        new ResponsePolicySourceOwner(connection,topology,{supports:kind=>configured===true&&health===true&&kind==='coverage_observation'},
          {supportsAlertType:()=>!!modules.get(NotificationRuntime,{strict:false}).v2GenericPointCapability()})},
    {provide:HealthCoverageCreateOwner,inject:[getConnectionToken(),AppService,ResponsePolicySourceOwner,NotificationRuntime],
      useFactory:(connection:Connection,app:AppService,approvals:ResponsePolicySourceOwner,runtime:NotificationRuntime)=>new HealthCoverageCreateOwner(connection,app,approvals,runtime.healthSourceOwner())},
    {provide:HealthCoverageEvidenceOwner,inject:[getConnectionToken(),ResponsePolicySourceOwner,NotificationRuntime],
      useFactory:(connection:Connection,approvals:ResponsePolicySourceOwner,runtime:NotificationRuntime)=>new HealthCoverageEvidenceOwner(connection,approvals,runtime.healthSourceOwner())},
    {provide:HealthCoverageLifecycleOwner,inject:[getConnectionToken(),ResponsePolicySourceOwner,NotificationRuntime,AlertsIncidentJournalService,AppService],
      useFactory:(connection:Connection,approvals:ResponsePolicySourceOwner,runtime:NotificationRuntime,journal:AlertsIncidentJournalService,app:AppService)=>new HealthCoverageLifecycleOwner(connection,approvals,runtime.healthSourceOwner(),journal,app)},
    {provide:HealthCoverageEvaluationDispatcher,inject:[AlertsOutboxStore,NotificationRuntime],
      useFactory:(outbox:AlertsOutboxStore,runtime:NotificationRuntime)=>new HealthCoverageEvaluationDispatcher(outbox,runtime.healthEvaluationOwner())},
    {provide:LedgerDeadlineRegistrationDispatcher,inject:[getConnectionToken(),NotificationRuntime],
      useFactory:(connection:Connection,runtime:NotificationRuntime)=>{const owners=runtime.ledgerSourceOwners();return new LedgerDeadlineRegistrationDispatcher(connection,owners.reader,owners.registrar);}},
    {provide:LedgerDeadlineEvaluationDispatcher,inject:[AlertsOutboxStore,NotificationRuntime],
      useFactory:(outbox:AlertsOutboxStore,runtime:NotificationRuntime)=>new LedgerDeadlineEvaluationDispatcher(outbox,runtime.ledgerSourceOwners().evaluation)},
    {provide:ResponsePolicyRuntimeAdmission,inject:[getConnectionToken(),{token:'I4_CONFIGURED_PATH_QUALIFIED',optional:true},ResponsePolicySourceOwner,ResponsePolicyTopologyScope,NotificationRuntime],
      useFactory:(connection:Connection,qualified:boolean|undefined,sources:ResponsePolicySourceOwner,topology:ResponsePolicyTopologyScope,runtime:NotificationRuntime)=>{
        const ledger=runtime.ledgerPolicyCapability();topology.bindLedgerSources(ledger);
        return new ResponsePolicyRuntimeAdmission(connection,qualified===true,sources,configuredRuntimeQualified(process.env.RESPONSE_POLICY_STAFF_DISPATCH_ENABLED),ledger,runtime.resolutionExecutionCapability(),()=>hasMountedPredicateOwner(runtime),()=>runtime.v2NativeOccurrenceCapability(),()=>runtime.v2GenericPointCapability(),()=>runtime.v2GenericInitialEffectsCapability(),()=>runtime.v2GenericOrderedCapability(),runtime.genericProducerTimeOwner());
      }},
    {provide:PolicyNotificationRoutes,inject:[getConnectionToken(),NotificationRoutingService,NotificationRecipientAuthority,NotificationRuntime,PolicyNotificationTypes,ResponsePolicyTopologyScope],
      useFactory:(connection:Connection,routing:NotificationRoutingService,iam:NotificationRecipientAuthority,runtime:NotificationRuntime,types:PolicyNotificationTypes,topology:ResponsePolicyTopologyScope)=>{
        const routes=new PolicyNotificationRoutes(connection,routing,iam,runtime.timerOwners().source,undefined,types);topology.bindNotificationRoutes(routes);return routes;
      }},
    {provide:ResponsePolicyRouteOwner,inject:[PolicyNotificationRoutes,ResponsePolicyTopologyScope,PolicyNotificationTypes],
      useFactory:(routes:PolicyNotificationRoutes,topology:ResponsePolicyTopologyScope,types:PolicyNotificationTypes)=>new ResponsePolicyRouteOwner(routes,topology,types)},
    {
      provide: ResponsePolicyOwner,
      inject: [getConnectionToken(), ResponsePolicyTopologyScope,ResponsePolicyRuntimeAdmission,ResponsePolicySourceOwner,NotificationRuntime,GenericProducerTimeOwner,GenericCameraScopeProjection,GenericProducerTimeAccess],
      useFactory: (connection: Connection, topology: ResponsePolicyTopologyScope,runtime:ResponsePolicyRuntimeAdmission,sources:ResponsePolicySourceOwner,notificationRuntime:NotificationRuntime,producer:GenericProducerTimeOwner,camera:GenericCameraScopeProjection,access:GenericProducerTimeAccess) =>
        new ResponsePolicyOwner(new MongoResponsePolicyStore(connection), new MongoResponsePolicyCatalog(connection), topology,runtime,sources,
          (tx,policy,state,actionables)=>new ResponsePolicyResultProjection(connection,notificationRuntime.healthSourceOwner()).record(tx,policy,state,actionables),notificationRuntime.resolutionExecutionCapability(),producer,camera,access,()=>isV2GenericOrdered(notificationRuntime.v2GenericOrderedCapability(),connection)),
    },
    {provide:'I3_GENERIC_ORDERED_BINDING',inject:[NotificationRuntime,ResponsePolicyOwner,GenericProducerTimeAccess,GenericCameraScopeProjection,'I3_GENERIC_ORDERED_PATH_QUALIFIED'],
      useFactory:(runtime:NotificationRuntime,writer:ResponsePolicyOwner,access:GenericProducerTimeAccess,camera:GenericCameraScopeProjection,qualified:boolean)=>({
        onApplicationBootstrap(){if(qualified!==true)return;if(!(runtime instanceof NotificationRuntime)||!(writer instanceof ResponsePolicyOwner)||
          !(access instanceof GenericProducerTimeAccess)||!(camera instanceof GenericCameraScopeProjection))throw new Error('generic_ordered_receivers_unavailable');
          runtime.installGenericOrdered(writer,access,camera);},
      })},
  ],
  exports:[MongoModule,AppService,ResponsePolicySourceOwner,AlertsOutboxStore,NotificationRuntime,PreparedPolicyOperation],
})
export class AlertsCoreModule {}
