import {firstScheduleEnd} from '../../../analytics/src/services/measurement-v2-episode';
import {ResponsePolicyResultV1Schema} from '@veyviz/contracts/dist/response-policy-result-v1';
import {registerVisitNativeCases} from './visit-follow-up.native.cases';
import {CaptureClockChallengeSchema,CaptureClockReceiptSchema} from '@veyviz/contracts/dist/measurement-capture-clock-v1';
import {VisitFollowUpBindingOwner} from './visit-follow-up-binding.owner';
import {VisitFollowUpReceiptReader} from './visit-follow-up-receipt.reader';
import {VisitHistoricalAuthority} from './visit-historical-authority';
import {bindVisitRuntime,type VisitRuntimeCapability} from './visit-runtime-capability';
import {createMountedCountOwners,hasMountedPredicateOwner,type MountedCountOwners} from '../measurement-rule-counts/measurement-rule-counts-mounted';
import {CountReaderAdmissionSchema,CountReaderCompatibilityOwner,type CountReaderReleaseAuthority} from '../response-policy/count-reader-compatibility.owner';
import {PredicateSourceEvaluation} from './predicate-source-evaluation';
import {MeasurementRuleCountsPolicyChild} from '../measurement-rule-counts/measurement-rule-counts-policy-child';
import {MeasurementRuleCountsService} from '../measurement-rule-counts/measurement-rule-counts.service';
import {countScope,scopeKey} from '../measurement-rule-counts/measurement-rule-counts.contract';
import {MeasurementRuleCountsAnalyticsOwner} from '../measurement-rule-counts/measurement-rule-counts-analytics.owner';
import {MeasurementRuleReadbackController} from '../../../analytics/src/services/measurement-rule-readback.controller';
import {MeasurementV2OutboxService} from '../../../analytics/src/services/measurement-v2-outbox.service';
import {AnalyticsCoreController} from '../../../analytics/src/domains/analytics-core/analytics-core.controller';
import {ConfiguredPolicyRecovery} from './configured-policy-recovery';
import {ResponsePolicyTaskClosureOwner} from '../response-policy/response-policy-task-closure.owner';
import {ResponsePolicyStaffOutboxDispatcher,readCurrentStaffDecision,beginStaffDecision} from '../response-policy/response-policy-staff-outbox-dispatcher';
import {staffSourceAnchor} from './staff-source-anchor';
import {ResponsePolicyFollowUpAuthorizer} from '../response-policy/response-policy-follow-up-authorizer';
import {AlertTriageEventSchema} from '@veyviz/contracts/dist/alerts-workspace';
import {bindResolutionExecution,type ResolutionExecutionCapability} from './policy-resolution-capability';
import {PolicyResolutionCapture} from './policy-resolution-capture';
import {ResponsePolicyConfigAuthority} from '../response-policy/response-policy.config-authority';
import {ResponsePolicyResultProjection} from '../response-policy/response-policy-result-projection';
// Cloud-only owner composition. No local execution and no network/provider sends.
// Real: native writer/readback/capture, SOURCE, join, decision retention, progress, native current lease,
// publication/store, timer, cut, routing consent, native pin, outbox admission and physical execution owner.
// Boundaries: configured issuer/kernel, human/IAM/Topology transport, current work authority and fake provider.
import {createHash,randomUUID} from 'node:crypto';
import {ruleActionableOperationHash,ruleActionablePinHash,RULE_ACTIONABLE_PIN_COMMANDS} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {createConnection,mongo,type ClientSession,type Connection} from 'mongoose';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema,AlertTriageReceiptEntity,AlertTriageReceiptSchema} from '../models/alert-triage.model';
import {AlertPreferenceEntity,AlertPreferenceSchema,AlertPreferenceReceiptEntity,AlertPreferenceReceiptSchema} from '../models/alert-preference.model';
import {AlertsWorkspaceStore} from '../services/alerts-workspace.store';
import {AlertEntity,AlertSchema} from '../models/alert.model';
import {DeliveryJobEntity,DeliveryJobSchema} from '../models/delivery-job.model';
import {AlertIncidentEntity,AlertIncidentSchema} from '../models/alert-incident.model';
import {AlertTypeEntity,AlertTypeSchema} from '../models/alert-type.model';
import {NotificationRoutingEntity,NotificationRoutingSchema} from '../models/notification-routing.model';
import {AlertsIncidentJournalEntity,AlertsIncidentJournalSchema,AlertsIncidentJournalCursorEntity,AlertsIncidentJournalCursorSchema} from '../models/alerts-incident-journal.model';
import {AlertsIncidentJournalService} from '../services/alerts-incident-journal.service';
import {NotificationRoutingService} from '../services/notification-routing.service';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,MongoResponsePolicyStore,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicyService} from '../response-policy/response-policy.service';
import {fixture,policy,milestone,milestoneFacts,T0} from '../response-policy/response-policy.test-fixtures';
import {policyHash,locationKey,policyWithdrawalCutoff,ResponsePolicyV1Schema,type Head,type PolicyStore} from '../response-policy/response-policy.contract';
import {evaluateResponsePolicy} from '../response-policy/response-policy-evaluator';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {MongoNotificationDecisionStore} from './notification-decisions.store';
import {NotificationDecisionsService} from './notification-decisions.service';
import {NotificationActionableAuthority} from './notification-actionable-authority';
import {occurrenceId,occurrencePolicyId} from './notification-decisions.contract';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {ConfiguredPolicyProgress,type PolicyProgressIdentity} from './configured-policy-progress';
import {PolicyCandidateSnapshotSchema} from './source-owner/notification-policy-manifest';
import {ConfiguredActionIntake} from './configured-action-intake';
import {ConfiguredActionJoin} from './configured-action-join';
import {configuredDetectionPolicyId} from './configured-action-intake';
import {PolicyActionableCapture} from './policy-actionable-capture';
import {PreparedPolicyOperation} from './prepared-policy-operation';
import {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import {SOURCE_CONTROL_KIND,SOURCE_COMPLETION_KIND,SOURCE_DRAIN_KIND,SourceDrainReceiptSchema,sourceControlPolicyId} from './source-owner/notification-source-owner.contract';
import {AppService} from '../app.service';
import {CameraEntity,CameraSchema} from '../models/camera.model';
import {ZoneEntity,ZoneSchema} from '../models/zone.model';
import {AgentEntity,AgentSchema} from '../models/agent.model';
import {AlertsIncidentChangesService} from '../services/alerts-incident-changes.service';
import {AlertsIncidentChangeEntity,AlertsIncidentChangeSchema,AlertsIncidentChangeCursorEntity,AlertsIncidentChangeCursorSchema} from '../models/alerts-incident-change.model';
import {AlertsOutboxStore,ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema,type AlertsWorkflowOutboxEntity} from '../workflow/alerts-outbox.store';
import {AlertTypesService} from '../services/alert-types.service';
import {ruleEpisodeEventId,RuleEpisodeOpenSchema} from '../dto/rule-episode.dto';
import {from,of} from 'rxjs';
import {RuleMilestoneV1Schema,type RuleMilestoneV1} from '@veyviz/contracts/dist/rule-milestone-v1';
import {ConfiguredPolicyCut} from './configured-policy-cut';
import {nativeEvidenceHash} from './native-policy-evidence';
import type {PreparedNativePolicyEvidenceSet} from './native-policy-evidence';
import {MeasurementConfigProjectionV2Schema} from '@veyviz/shared/dist/domain/measurement-v2';
import {RuleCheckpointV1Schema} from '@veyviz/contracts/dist/rule-milestone-v1';
import {HistoricalConfiguredExecution} from './historical-configured-execution';
import {PreparedPolicyMilestone} from './prepared-policy-milestone';
import {openPolicyFacts,prepareOpenClock} from './open-policy-clock';
import {policyCatalogFenceScope} from '../response-policy/response-policy.store';
import type {ConfiguredActionReceipt} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {PolicyNotificationRoutes,policyRouteRef,type PolicyNotificationRoute} from './policy-notification-routes';
import {PolicyNotificationTypes} from './policy-notification-types';
import {NotificationRecipientAuthority} from './notification-recipient-authority';
import {RuntimeSourceRecipients} from './notification-runtime-recipient';
import {ConfiguredCurrentAuthority} from './configured-current-authority';
import {RuntimeConfiguredOutbox} from './notification-configured-outbox';
import {NotificationService} from '../notification.service';
import {DeliveryOutboxService} from '../services/delivery-outbox.service';
import {DeliveryAttemptEntity,DeliveryAttemptSchema} from '../models/delivery-attempt.model';
import {NotificationActionableAuthority as SourceAuthority} from './notification-actionable-authority';
import {MongoSourceOnlyCut} from './source-owner/notification-source-only-cut';
import {ResponsePolicyTopologyScope} from '../response-policy/response-policy.topology-scope';
import {ResponsePolicyRuntimeAdmission} from '../response-policy/response-policy-runtime-admission';
import {bindV2NativeOccurrence} from '../response-policy/response-policy-v2-native-capability';
import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
import {ResponsePolicySourceOwner} from '../response-policy/response-policy-source.owner';
import {HealthHistoricalAuthority} from './health-historical-authority';
import {HealthCoverageCreateOwner} from './health-coverage-create.owner';
import {HealthCoverageEvidenceOwner} from './health-coverage-evidence.owner';
import {HealthCoverageLifecycleOwner} from './health-coverage-lifecycle.owner';
import {HealthSourceEvaluation} from './health-source-evaluation';
import {HealthCoverageEvaluationDispatcher} from './health-coverage-evaluation-dispatcher';
import {NotificationRuntime} from './notification-runtime';
import {LedgerDeadlineRegistrationDispatcher} from './ledger-deadline-registration-dispatcher';
import {LedgerDeadlineEvaluationDispatcher} from './ledger-deadline-evaluation-dispatcher';
import {AlertsLedgerFactsService,LedgerFactSchema} from '../services/alerts-ledger-facts.service';
import {AlertsTriageService} from '../services/alerts-triage.service';
import {OperationsLedgerDomainService} from '../../../operations-ledger/src/domain/operations-ledger-domain.service';
import * as ledgerTcp from '../../../operations-ledger/src/common/internal-tcp-client';
import {OperationsIngestionCheckpointEntity,OperationsIngestionCheckpointSchema} from '../../../operations-ledger/src/models/operations-ingestion-checkpoint.model';
import {OperationsDeadLetterEntity,OperationsDeadLetterSchema} from '../../../operations-ledger/src/models/operations-dead-letter.model';
import {OperationsObservationEntity,OperationsObservationSchema} from '../../../operations-ledger/src/models/operations-observation.model';
import {OperationsAreaEntity,OperationsAreaSchema} from '../../../operations-ledger/src/models/operations-area.model';
import {OperationsRuleEntity,OperationsRuleSchema} from '../../../operations-ledger/src/models/operations-rule.model';
import {OperationsContextEntity,OperationsContextSchema} from '../../../operations-ledger/src/models/operations-context.model';
import {LedgerFactDispatcher} from '../../../operations-ledger/src/services/ledger-fact-dispatcher';
import {AlertsTriageProjectionService} from '../../../operations-ledger/src/alerts-triage-projection.service';
import {OperationsLedgerService} from '../../../operations-ledger/src/operations-ledger.service';
import {OperationsLedgerEventEntity,OperationsLedgerEventSchema} from '../../../operations-ledger/src/models/operations-ledger-event.model';
import {OperationsLedgerOutboxEventEntity,OperationsLedgerOutboxEventSchema} from '../../../operations-ledger/src/models/operations-ledger-outbox-event.model';
import {OperationsLedgerSettingsEntity,OperationsLedgerSettingsSchema} from '../../../operations-ledger/src/models/operations-ledger-settings.model';
import {OperationsAuditLogEntity,OperationsAuditLogSchema} from '../../../operations-ledger/src/models/operations-audit-log.model';
import {OperationsEscalationEntity,OperationsEscalationSchema} from '../../../operations-ledger/src/models/operations-escalation.model';
import {OperationsTaskWorkflowEntity,OperationsTaskWorkflowSchema} from '../../../operations-ledger/src/models/operations-task-workflow.model';
import {OperationsAlertTriageTenantFenceEntity,OperationsAlertTriageTenantFenceSchema} from '../../../operations-ledger/src/models/operations-alert-triage-tenant-fence.model';
import {OperationsAlertTriageTransitionEntity,OperationsAlertTriageTransitionSchema} from '../../../operations-ledger/src/models/operations-alert-triage-transition.model';
import {I4_PENDING_INDEX,I4_PENDING_INDEX_KEYS,I4_PENDING_INDEX_PARTIAL} from './notification-pending-owner';
import * as kernelClock from '@veyviz/shared/dist/domain/kernel-clock-sample';
import {mkdtempSync,writeFileSync,unlinkSync,rmdirSync,lstatSync,readFileSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {PolicyCoverageObserver} from '../../../analytics/src/services/policy-coverage-observer';
import {PolicyCoverageImmutableReader} from '../../../analytics/src/services/policy-coverage-immutable-reader';
import {PolicyCoverageDelivery} from '../../../analytics/src/services/policy-coverage-delivery';
import {POLICY_COVERAGE_DELIVERY_MODEL,PolicyCoverageDeliverySchema} from '../../../analytics/src/models/policy-coverage-delivery.model';
import {ConfiguredProviderExecution} from './configured-provider-execution';
import {DeliveryProviderError} from '@veyviz/shared/dist/domain/delivery-outbox';
import {ActionableFactSchema} from './notification-decisions.contract';


import {NativePolicyRuntimeWriterFixture} from './__fixtures__/native-policy-runtime.fixture';
import {NativePolicyRuntimeEvidence} from './native-policy-runtime-evidence';
import {PreparedPolicyTimer} from './prepared-policy-timer';
import {ConfiguredPolicyDecision} from './configured-policy-decision';
import {workHeadKey} from './alerts-work-current-projection';
import {ResponsePolicyOwner} from '../response-policy/response-policy.owner';
import {MongoResponsePolicyCatalog} from '../response-policy/response-policy.store';
import {PolicyLocationV1Schema,POLICY_LOCATION_COMMANDS,type PolicyLocationV1} from '@veyviz/contracts/dist/policy-location-v1';
import {readKernelClockSample} from '../../../analytics/src/services/capture-clock-sample';
import type {CaseState} from '../response-policy/response-policy.contract';

jest.mock('../../../analytics/src/services/capture-clock-sample',()=>({...jest.requireActual('../../../analytics/src/services/capture-clock-sample'),readKernelClockSample:jest.fn()}));
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI,analyticsUri=process.env.ANALYTICS_V2_MONGO_URI;
(uri&&analyticsUri?describe:describe.skip)('native current runtime evidence ï¿½ coupled owner transactions, Cloud only',()=>{
  const dbName=`i4_runtime_alerts_${randomUUID().replaceAll('-','')}`,tenantId='tenant-a',registryId='resource-a',previous={...process.env};
  let connection:Connection,native:NativePolicyRuntimeWriterFixture,wall:jest.SpyInstance,start:number,now:number;
  const driverSessionSpies=new Map<Connection,jest.SpyInstance>();
  async function useOwnedDriverSessions(connection:Connection,name:string,pattern:RegExp){
    if(connection.name!==name||!pattern.test(name))throw new Error('fixture_session_scope');
    const client=connection.getClient();const ping=await client.db(name).command({ping:1,maxTimeMS:2000});
    if(ping.ok!==1)throw new Error('fixture_native_ping_failed');
    driverSessionSpies.set(connection,jest.spyOn(connection,'startSession').mockImplementation(async options=>client.startSession(options)));
  }
  function capturePrivateFixtureDiagnostic(name:'dispatch'|'health'|'provider'|'visit-resolve'|'timer-case'|'timer-slot'|'ledger-evaluation'|'resolution-horizon'|'duration'|'ledger-resolve'|'duration-timer'|'resolution-resolve'|'staff-resolution-resolve'|'direct-resolution-resolve'|'staff-two-closure'|'staff-two-resolution-resolve'|'staff-pin-single'|'staff-pin-two',value:unknown){
    if(process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC!=='true')return;
    const id=process.env.BUILD_ID,root='/run/veyviz-private/capture-predicate-owner',marker=root+'/owner';
    if(!id||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))throw new Error('fixture_private_capture_unavailable');
    const directory=lstatSync(root),owner=lstatSync(marker);
    if(!directory.isDirectory()||directory.isSymbolicLink()||realpathSync(root)!==root||!owner.isFile()||owner.isSymbolicLink()||readFileSync(marker,'utf8')!==id)throw new Error('fixture_private_capture_unavailable');
    const raw=JSON.stringify(value)+'\n';if(Buffer.byteLength(raw)>1024*1024)throw new Error('fixture_private_capture_unavailable');
    writeFileSync(root+'/'+name+'.json',raw,{flag:'wx',mode:0o600});
  }
  // The recovery loop intentionally swallows failures; public diagnostics contain only fixed codes and paths.
  async function diagnosePredicateOwner(child:MeasurementRuleCountsPolicyChild,scope:Parameters<MeasurementRuleCountsPolicyChild['reconcileOwned']>[0],which:'any'|'retry'){
    const enabled=process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true';
    const manifest=ConfiguredPolicyProgress.prototype.assertManifest,refresh=NativePolicyRuntimeEvidence.prototype.refreshForPredicateInSession;
    type ManifestArgs=Parameters<ConfiguredPolicyProgress['assertManifest']>;
    const seen:Array<{owner:ConfiguredPolicyProgress;args:ManifestArgs}>=[],observations:Array<{phase:'before'|'after';outcome:string;reason:string}>=[];
    const reason=(error:unknown)=>{const value=error&&typeof error==='object'?Reflect.get(error,'progressDiagnosticReason'):undefined;
      return typeof value==='string'&&['head_schema','chain_identity','original_snapshot','current_snapshot'].includes(value)?value:'other';};
    const manifestSpy=enabled?jest.spyOn(ConfiguredPolicyProgress.prototype,'assertManifest').mockImplementation(async function(this:ConfiguredPolicyProgress,...args:ManifestArgs){
      if(seen.length===64)seen.shift();seen.push({owner:this,args});return manifest.apply(this,args);
    }):undefined;
    const refreshSpy=enabled?jest.spyOn(NativePolicyRuntimeEvidence.prototype,'refreshForPredicateInSession').mockImplementation(async function(this:NativePolicyRuntimeEvidence,tx,evidence){
      const owner=Reflect.get(this,'progress');const candidate=seen.filter(item=>item.owner===owner&&item.args[0].session===tx.session).at(-1);
      const probe=async(phase:'before'|'after')=>{if(!candidate){observations.push({phase,outcome:'missing_context',reason:'other'});return;}
        try{await manifest.apply(candidate.owner,candidate.args);observations.push({phase,outcome:'accepted',reason:'none'});}
        catch(error){observations.push({phase,outcome:'refused',reason:reason(error)});}};
      await probe('before');try{return await refresh.call(this,tx,evidence);}finally{await probe('after');}
    }):undefined;
    try{await child.reconcileOwned(scope);}catch(error){
      const names=['Error','MissingSchemaError','ZodError','ServiceUnavailableException','ConflictException','ForbiddenException','GoneException','TypeError','MongoServerError','MongooseError'];
      const codes=['native_policy_runtime_evidence_unavailable','predicate_source_evaluation_unavailable','predicate_count_trigger_unavailable','count_policy_child_unavailable','prepared_policy_operation_unavailable','response_policy_denied','response_result_projection_unavailable','response_policy_follow_up_source_unavailable','alerts_workspace_unavailable','ALERTS_WORKSPACE_PURGED','ALERTS_WORKSPACE_RETRY_EXHAUSTED','measurement_rule_actionable_source_unavailable','configured_action_receipt_unavailable','measurement_immutable_occurrence_unavailable','prepared_policy_progress_unavailable'];
      const owned=['response-policy/response-policy-result-projection.ts','response-policy/response-policy.service.ts','services/alerts-workspace.store.ts','notification-decisions/predicate-source-evaluation.ts','notification-decisions/configured-policy-progress.ts','notification-decisions/prepared-policy-operation.ts','notification-decisions/native-policy-runtime-evidence.ts','measurement-rule-counts/predicate-count-trigger.ts','measurement-rule-counts/measurement-rule-counts-policy-child.ts'];
      const methods=['verifyOpening','preparePredicateCandidates','discover','execute','registerPredicateInSession','enrollPredicate','acquire','consumePredicateInSession','assertPredicateDiscoveryInSession','reconcileOpening'];
      const name=error instanceof Error?error.name:'',message=error instanceof Error?error.message:'',stack=error instanceof Error?error.stack??'':'';
      if(process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true'){
        try{
          const id=process.env.BUILD_ID,root='/run/veyviz-private/capture-predicate-owner',marker=root+'/owner';
          if(!id||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))throw new Error('invalid_owner');
          const directory=lstatSync(root),owner=lstatSync(marker);
          if(!directory.isDirectory()||directory.isSymbolicLink()||realpathSync(root)!==root||!owner.isFile()||owner.isSymbolicLink()||readFileSync(marker,'utf8')!==id)throw new Error('invalid_scope');
          const raw=JSON.stringify({name,message,stack,progressReason:reason(error),manifestObservations:observations})+'\n';if(Buffer.byteLength(raw)>1024*1024)throw new Error('oversize');
          writeFileSync(root+'/'+which+'.json',raw,{flag:'wx',mode:0o600});
        }catch{throw new Error('fixture_predicate_private_capture_unavailable');}
      }
      const response=error&&typeof error==='object'?Reflect.get(error,'response'):undefined,embedded=response&&typeof response==='object'?Reflect.get(response,'code'):undefined;
      const code=codes.find(value=>message===value||embedded===value)??'other',safeName=names.includes(name)?name:'other';
      let frame='none';for(const line of stack.split('\n')){for(const path of owned){const i=line.indexOf(path);if(i<0)continue;const match=/^:(\d{1,6}):\d{1,6}(?:\)|$)/.exec(line.slice(i+path.length));if(match){frame=path+':'+match[1];break;}}if(frame!=='none')break;}
      const frames=methods.filter(value=>stack.includes(value));throw new Error(`fixture_predicate_owned_failure:${code}:${safeName}:${frame}:${frames.join(',')||'none'}`);
    }finally{refreshSpy?.mockRestore();manifestSpy?.mockRestore();}
  }
  async function closeNative(){
    if(!native?.connection)return;const conn=native.connection,name=native.name;
    if(conn.name!==name||!/^i4_runtime_native_[a-f0-9]{32}$/.test(name))throw new Error('fixture_cleanup_scope');
    try{try{await native.writer?.onModuleDestroy();await native.handoff?.close();}finally{await conn.getClient().db(name).dropDatabase();}}
    finally{driverSessionSpies.get(conn)?.mockRestore();driverSessionSpies.delete(conn);await conn.close();}
  }

  let source:MongoNotificationSourceOwner,store:MongoResponsePolicyStore,routing:NotificationRoutingService,routes:PolicyNotificationRoutes;
  let iam:NotificationRecipientAuthority,prepared:PreparedPolicyMilestone,operations:PreparedPolicyOperation,owner:ConfiguredPolicyCut;
  let current:ConfiguredCurrentAuthority,notifications:NotificationDecisionsService,nativeOutbox:DeliveryOutboxService,nativeEvidence:NativePolicyRuntimeEvidence;
  let historical:HistoricalConfiguredExecution,materializer:AppService,providerOwner:ConfiguredProviderExecution;
  let restoreResolutionProbe:(()=>void)|undefined;
  let enqueueTimeSpy:jest.SpyInstance|undefined,fixtureEnqueueAt:number|undefined;
  let topology:ResponsePolicyTopologyScope,decision:ConfiguredPolicyDecision,selected:ReturnType<typeof policy>,opening:Awaited<ReturnType<NativePolicyRuntimeWriterFixture['opening']>>;
  let healthSources:ResponsePolicySourceOwner,healthAuthority:HealthHistoricalAuthority,healthCreate:HealthCoverageCreateOwner,healthEvidence:HealthCoverageEvidenceOwner,healthLifecycle:HealthCoverageLifecycleOwner,healthExecutor:HealthSourceEvaluation;
  let sourceOrigin:{policyId:string;key:string;causalActionId:string},allowed:string[],location:PolicyLocationV1,locationEnabled:boolean;
  let healthTimerEnabled=false,ledgerTimerEnabled=false,threeEnabled=false;
  let resolutionCapability:ResolutionExecutionCapability|undefined,staffResolutionMode=false;
  let visitSources:ResponsePolicySourceOwner|undefined,visitBindings:VisitFollowUpBindingOwner|undefined,visitReader:VisitFollowUpReceiptReader|undefined,visitAuthority:VisitHistoricalAuthority|undefined,visitCapability:VisitRuntimeCapability|undefined;
  let visitVariant:'both_selected'|'only_visit_selected'|'unrelated_native'|'case_cas'='both_selected',visitNativeRegistry='resource-a';
  let predicateLater:unknown;let predicateMilestones:RuleMilestoneV1[]=[];
  let fixturePredicateRuntime:NotificationRuntime|undefined,fixtureMountedCounts:MountedCountOwners|undefined;
  let workFixture:any,ledgerRuntime:NotificationRuntime|undefined,ledgerConnection:Connection|undefined,ledgerDbName:string|undefined,kernelSpy:jest.SpyInstance|undefined,tokenDir:string|undefined,ledgerPolicyOwner:ResponsePolicyOwner|undefined;
  const rows=()=>connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL),jobs=()=>connection.model<DeliveryJobEntity>(DeliveryJobEntity.name);
  const sourceScope=()=>({tenantId,policyId:sourceControlPolicyId(tenantId)});
  const actor=(configure=false)=>({tenantId,internalToken:'fixture-token',actorId:'fixture-admin',actorType:'user',permissionId:configure?'alerts.response_policies.configure':'alerts.response_policies.read',allowedCameraIds:[...allowed]});
  async function transaction<T>(work:(session:ClientSession)=>Promise<T>){const session=await connection.startSession();try{
    const result=await session.withTransaction(async()=>({value:await work(session)}),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
    if(!result)throw new Error('fixture_transaction_unconfirmed');return result.value;
  }finally{await session.endSession();}}
  beforeAll(async()=>{
    if(!uri||!analyticsUri||!process.env.BUILD_ID)throw new Error('owned_cloud_mongo_required');
    connection=await createConnection(uri,{dbName}).asPromise();await useOwnedDriverSessions(connection,dbName,/^i4_runtime_alerts_[a-f0-9]{32}$/);
    await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();
    await connection.model(AlertTriageReceiptEntity.name,AlertTriageReceiptSchema).init();
    await connection.model(AlertPreferenceEntity.name,AlertPreferenceSchema).init();await connection.model(AlertPreferenceReceiptEntity.name,AlertPreferenceReceiptSchema).init();
    await connection.model(DeliveryJobEntity.name,DeliveryJobSchema).init();
    await connection.model(DeliveryAttemptEntity.name,DeliveryAttemptSchema).init();
    await connection.model(AlertEntity.name,AlertSchema).init();await connection.model(AlertIncidentEntity.name,AlertIncidentSchema).init();
    await connection.model(AlertTypeEntity.name,AlertTypeSchema).init();await connection.model(NotificationRoutingEntity.name,NotificationRoutingSchema).init();
    await connection.model(AlertsIncidentJournalEntity.name,AlertsIncidentJournalSchema).init();
    await connection.model(AlertsIncidentJournalCursorEntity.name,AlertsIncidentJournalCursorSchema).init();
    await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    // Recovery requires the separately provisioned owner index before any CLOSED case can drain.
    await rows().collection.createIndex(I4_PENDING_INDEX_KEYS,{name:I4_PENDING_INDEX,partialFilterExpression:I4_PENDING_INDEX_PARTIAL});
    const pendingIndexes=await rows().collection.indexes();
    if(!pendingIndexes.some(index=>index.name===I4_PENDING_INDEX&&JSON.stringify(index.key)===JSON.stringify(I4_PENDING_INDEX_KEYS)&&
      JSON.stringify(index.partialFilterExpression)===JSON.stringify(I4_PENDING_INDEX_PARTIAL)&&index.unique!==true&&index.sparse!==true&&
      index.expireAfterSeconds===undefined&&index.collation===undefined))throw new Error('fixture_i4_pending_index_unavailable');
    await connection.model(CameraEntity.name,CameraSchema).init();await connection.model(ZoneEntity.name,ZoneSchema).init();await connection.model(AgentEntity.name,AgentSchema).init();
    await connection.model(AlertsIncidentChangeEntity.name,AlertsIncidentChangeSchema).init();await connection.model(AlertsIncidentChangeCursorEntity.name,AlertsIncidentChangeCursorSchema).init();
    await connection.model(ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema).init();

  });
  beforeEach(async()=>{
    healthTimerEnabled=false;ledgerTimerEnabled=false;threeEnabled=false;resolutionCapability=undefined;staffResolutionMode=false;
    for(const model of Object.values(connection.models))await model.deleteMany({});
    start=Date.now()-1000;now=start+50;wall=jest.spyOn(Date,'now').mockImplementation(()=>now);jest.mocked(readKernelClockSample).mockReset();
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.MEASUREMENT_V2_INGEST_ENABLED='true';process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='active';process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED='true';
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST=tenantId;delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
    native=new NativePolicyRuntimeWriterFixture(start,value=>{now=value;});await native.initialize(analyticsUri!);await useOwnedDriverSessions(native.connection,native.name,/^i4_runtime_native_[a-f0-9]{32}$/);allowed=[registryId];locationEnabled=true;
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';
    store=new MongoResponsePolicyStore(connection);
    routing=new NotificationRoutingService(connection.model(NotificationRoutingEntity.name) as never,connection.model(AlertTypeEntity.name) as never);
    const captureAuthority=new NotificationActionableAuthority(undefined,undefined,{assertTriggerInSession:(tx,fact,trigger)=>source.assertTriggerInSession(tx,fact,trigger),assertCutInSession:async()=>false});
    source=new MongoNotificationSourceOwner(connection,routing,new NotificationDecisionsService(new MongoNotificationDecisionStore(connection),captureAuthority));
    const drain={version:1,tenantId,prepareId:'fixture-prepare',writerGeneration:7,throughJournalRevision:0,quiescedAt:start-1000};
    await transaction(async session=>{await touchActiveAlertsTenant(connection,session,tenantId);
      await connection.model(AlertTriageGenerationEntity.name).updateOne({tenantId},{$set:{i4EverAdmitted:true}},{session});
      await rows().create([{...sourceScope(),kind:SOURCE_CONTROL_KIND,key:'head',data:{version:2,writerGeneration:7,throughJournalRevision:0,
        prepareId:'fixture-prepare',drainReceiptHash:ruleEpisodeHash(drain),status:'active'}},{...sourceScope(),kind:'i4.cutover-drain',key:'fixture-prepare',data:drain}],{session,ordered:true});});
    await routing.setSettings(tenantId,{recipients:[{id:'recipient',channel:'email',contact:'qa-only@example.invalid',label:'Fixture recipient'}]});
    // SOURCE subscriptions are deliberately absent. Only explicit I4 route consent authorizes policy delivery.
    await routing.setI4Binding(tenantId,{recipientId:'recipient',principalId:'principal',consent:'opted_in',subscriptions:{groupOpen:false,eventTypes:[]},expectedRevision:1,commandId:'fixture-binding'},'fixture-admin');
    await connection.model(AlertTypeEntity.name).create({tenantId,key:'person_down',label:'Fixture',category:'suspicious',defaultSeverity:'low',enabled:true});
    iam=new NotificationRecipientAuthority(routing);Reflect.set(iam,'client',{send:()=>of({data:allowed}),close:()=>undefined});
    routes=new PolicyNotificationRoutes(connection,routing,iam,source,new RuntimeSourceRecipients(routing,iam,source));
    operations=new PreparedPolicyOperation(connection);
    Reflect.set(native.writer,'rulePinAlerts',{send:(_pattern:unknown,input:Parameters<PreparedPolicyOperation['status']>[0])=>from(operations.status(input)),close:()=>undefined});
    Reflect.set(operations,'client',{send:({cmd}:{cmd:string},input:any)=>from(Promise.resolve(cmd===RULE_ACTIONABLE_PIN_COMMANDS.acquire?
      new AnalyticsCoreController(undefined as never,undefined,native.writer).acquireRuleActionablePin(input):new AnalyticsCoreController(undefined as never,undefined,native.writer).releaseRuleActionablePin(input))),close:()=>undefined});
    const configScope=policyCatalogFenceScope(tenantId);
    // The work assignment is real at Analytics; DID current/commercial projection is the explicit fixture boundary.
    // Its exact local fence is durable and repeated in the caller session, including retries and revocation.
    const work={prepare:async(fence:unknown)=>{
      const expected=native.fences.get((fence as {registryId:string}).registryId);
      if(!expected||ruleEpisodeHash(fence)!==ruleEpisodeHash(expected))throw new Error('fixture_work_foreign');return {fence:structuredClone(expected)};
    },assertWorkInSession:async(session:ClientSession,proof:unknown)=>localWork(session,proof),
    withPreparedWork:async<T>(proof:unknown,_operation:unknown,callback:(check:(session:ClientSession)=>Promise<boolean>)=>Promise<T>)=>{
      let bound:ClientSession|undefined,active=true;try{return await callback(async session=>{
        if(!active||!session.inTransaction()||(bound&&bound!==session))throw new Error('fixture_work_lease_scope');bound??=session;return localWork(session,proof);
      });}finally{active=false;}}};
    workFixture=work;
    async function localWork(session:ClientSession,proof:unknown){
      const fence=(proof as {fence:{registryId:string}}).fence,expected=native.fences.get(fence.registryId);
      if(!session.inTransaction()||!expected||ruleEpisodeHash(fence)!==ruleEpisodeHash(expected))return false;
      const config=await rows().findOne({tenantId,policyId:configScope.policyId,kind:'i4.config-head',key:fence.registryId}).session(session).lean().exec();
      const currentWork=await rows().findOne({tenantId,policyId:configScope.policyId,kind:'i4.work-head',key:workHeadKey(fence.registryId,'crowd')}).session(session).lean().exec();
      if(config?.data?.phase!=='final'||config.data.state!=='enabled'||config.data.projectionSeq!==1||currentWork?.data?.fence.state!=='active'||
        ruleEpisodeHash(currentWork.data.fence)!==ruleEpisodeHash(expected))return false;
      for(const row of [config,currentWork])if((await rows().updateOne({_id:row._id,data:row.data},{$inc:{fence:1}},{session})).matchedCount!==1)return false;return true;
    }
    prepared=new PreparedPolicyMilestone(connection,work as never,source);decision=new ConfiguredPolicyDecision(connection,work as never,source);
    const analytics={send:({cmd}:{cmd:string},input:unknown)=>from(native.read(cmd,input)),close:()=>undefined};
    const projection={send:({cmd}:{cmd:string},input:any)=>from(topologyRead(cmd,input)),close:()=>undefined};
    Reflect.set(prepared,'client',analytics);Reflect.set(prepared,'topology',projection);Reflect.set(decision,'client',analytics);
    nativeEvidence=new NativePolicyRuntimeEvidence(connection,prepared,source,work as never,operations);
    Reflect.set(nativeEvidence,'analytics',analytics);
    Reflect.set(nativeEvidence,'topology',{send:({cmd}:{cmd:string},input:any)=>from(topologyRead(cmd,input)),close:()=>undefined});
    operations.registerNativeTimerEvidenceOwner(nativeEvidence);operations.registerNativeSourceEvidenceOwner(nativeEvidence);prepared.installNativeOpeningOwner(nativeEvidence);
    owner=new ConfiguredPolicyCut(connection,source,prepared,operations,routes,nativeEvidence);
    historical=new HistoricalConfiguredExecution(owner,operations);
    const decisionStore=new MongoNotificationDecisionStore(connection),sourceCut=new MongoSourceOnlyCut(connection,decisionStore,source);
    current=new ConfiguredCurrentAuthority(owner,operations,new SourceAuthority(undefined,sourceCut,sourceCut,source),actual=>decisionStore.transaction(actual.tenantId,occurrenceId(actual),async tx=>(await tx.get<any>('i4.intent','head'))?.cut??null),historical);
    nativeOutbox=new DeliveryOutboxService(connection.model(DeliveryJobEntity.name) as never,connection.model(DeliveryAttemptEntity.name) as never);
    // The fixture controls Date.now; new Date() alone would use the unrelated real wall clock.
    fixtureEnqueueAt=undefined;const enqueue=nativeOutbox.enqueueI4IntentInSession.bind(nativeOutbox);
    enqueueTimeSpy=jest.spyOn(nativeOutbox,'enqueueI4IntentInSession').mockImplementation((input,reference,session,provided)=>{
      const chosen=provided??new Date(Date.now());fixtureEnqueueAt=chosen.getTime();return enqueue(input,reference,session,chosen);
    });
    Reflect.set(nativeOutbox,'requestDrain',()=>undefined);
    const renderer=Object.assign(Object.create(NotificationService.prototype),{mailer:{},emailConfig:{from:'fixture@example.invalid'},waConfig:{enabled:false}}) as NotificationService;
    const delivery=new RuntimeConfiguredOutbox(connection.model(DeliveryJobEntity.name),nativeOutbox,routing,source,renderer,current,routes);
    notifications=new NotificationDecisionsService(decisionStore,current,routes,delivery,owner);
    topology=new ResponsePolicyTopologyScope(routes);Reflect.set(topology,'client',{send:({cmd}:{cmd:string},input:any)=>from(topologyRead(cmd,input)),close:()=>undefined});
  });
  async function topologyRead(cmd:string,input:any):Promise<unknown>{
    if(cmd==='cameras.list'){
      const projection=native.projections.get(input.query?.cameraRef);return {data:projection?[{id:projection.registryId,tenantId,cameraId:projection.cameraId,agentId:'floor-a',siteId:projection.siteId,name:projection.registryId,permitted:true}]:[]};
    }
    if(cmd==='measurement-config-projection.read'){
      if(input.tenantId!==tenantId||!native.projections.has(input.registryId))throw new Error('fixture_projection_scope');
      // Actual persisted projection, not a replacement complete native page.
      const row=await native.model('MeasurementConfigProjectionEntity').findOne({tenantId,registryId:input.registryId}).lean().exec();
      if(!row)throw new Error('fixture_projection_missing');return {data:row.projection};
    }
    if(cmd===POLICY_LOCATION_COMMANDS.current){
      if(!locationEnabled||input.actorId!=='fixture-admin'||input.tenantId!==tenantId||input.locationId!==location.locationId||
        input.revisionId!==location.revisionId)throw new Error('fixture_location_unavailable');
      return {data:{location,quality:'current_at_owner_snapshot'}};
    }
    if(cmd===POLICY_LOCATION_COMMANDS.verify){
      if(!locationEnabled||input.tenantId!==tenantId||input.locationId!==location.locationId||input.revisionId!==location.revisionId||
        input.policyId!==selected.policyId||input.policyRevision!==selected.revision||input.policyHash!==policyHash(selected)||
        ruleEpisodeHash(input.members)!==ruleEpisodeHash(location.members))throw new Error('fixture_membership_unavailable');
      const members=[...location.members].sort((a,b)=>a.registryId.localeCompare(b.registryId)||a.geometryId.localeCompare(b.geometryId));
      const body={version:1 as const,tenantId,locationId:location.locationId,revisionId:location.revisionId,policyId:selected.policyId,policyRevision:selected.revision,
        policyHash:policyHash(selected),membersDigest:ruleEpisodeHash(members),quality:'current_at_owner_snapshot' as const};
      return {data:{...body,proofHash:ruleEpisodeHash(body)}};
    }
    throw new Error(`fixture_unknown_topology_command:${cmd}`);
  }
  function mountLedgerRuntime(healthApprovals?:ResponsePolicySourceOwner){
      process.env.I3_LEDGER_PATH_QUALIFIED='true';
      const renderer=Object.assign(Object.create(NotificationService.prototype),{mailer:{},emailConfig:{from:'fixture@example.invalid'},waConfig:{enabled:false}}) as NotificationService;
      operations=new PreparedPolicyOperation(connection);
      const types=new PolicyNotificationTypes(connection,topology);
      ledgerRuntime=new NotificationRuntime(connection,routing,iam,nativeOutbox,renderer,jobs() as never,true,operations,types,healthApprovals,!!healthApprovals,true);
      Reflect.set(operations,'client',{send:({cmd}:{cmd:string},input:any)=>from(Promise.resolve(cmd===RULE_ACTIONABLE_PIN_COMMANDS.acquire?
        new AnalyticsCoreController(undefined as never,undefined,native.writer).acquireRuleActionablePin(input):new AnalyticsCoreController(undefined as never,undefined,native.writer).releaseRuleActionablePin(input))),close:()=>undefined});
      source=Reflect.get(ledgerRuntime,'source');prepared=Reflect.get(ledgerRuntime,'preparedPolicy');decision=Reflect.get(ledgerRuntime,'policyDecision');nativeEvidence=ledgerRuntime.nativeTimerEvidenceOwner()!;
      const work=Reflect.get(ledgerRuntime,'policyWork');for(const name of ['prepare','assertWorkInSession','withPreparedWork'])Reflect.set(work,name,Reflect.get(workFixture,name));
      const analytics={send:({cmd}:{cmd:string},input:unknown)=>from(native.read(cmd,input)),close:()=>undefined};
      const projection={send:({cmd}:{cmd:string},input:any)=>from(topologyRead(cmd,input)),close:()=>undefined};
      Reflect.set(prepared,'client',analytics);Reflect.set(prepared,'topology',projection);Reflect.set(decision,'client',analytics);
      Reflect.set(nativeEvidence,'analytics',analytics);Reflect.set(nativeEvidence,'topology',projection);
      Reflect.set(native.writer,'rulePinAlerts',{send:(_pattern:unknown,input:any)=>from(operations.status(input)),close:()=>undefined});
      providerOwner=Reflect.get(ledgerRuntime,'providerExecution');current=Reflect.get(providerOwner,'current');owner=Reflect.get(current,'owner');
      historical=Reflect.get(providerOwner,'historical');routes=Reflect.get(providerOwner,'recipients');notifications=Reflect.get(ledgerRuntime,'decisions');
      topology=new ResponsePolicyTopologyScope(routes);topology.bindLedgerSources((ledgerRuntime as any).ledgerPolicyCapability());if(healthApprovals)topology.bindExternalSources(healthApprovals);
      Reflect.set(topology,'client',{send:({cmd}:{cmd:string},input:any)=>from(topologyRead(cmd,input)),close:()=>undefined});
  }
  async function setup(kind:'drawing'|'named_location'='drawing',mode:'duration'|'occurrence'='duration',scenario?:'cross_camera'|'recurrences'|'health'|'ledger'|'resolution'|'predicate'|'predicate_unknown'|'visit',countFirstHold=false,twoSourceResolution=false,v2Fixture=false,v2Held=false,v2Only=false,closeBeforeV2=false){
    if(scenario&&scenario!=='ledger'&&scenario!=='resolution'&&scenario!=='predicate'&&scenario!=='predicate_unknown'){await native.addRegistry('resource-b');allowed=[registryId,'resource-b'];}
    if(scenario==='visit'&&visitVariant==='unrelated_native'){await native.addRegistry('resource-c');allowed=[registryId,'resource-b','resource-c'];}
    visitNativeRegistry=scenario==='visit'&&visitVariant==='unrelated_native'?'resource-c':registryId;
    selected=policy();selected.tenantId=tenantId;selected.effectiveFrom=start-1000;selected.freshnessMs=10000;const legacyPolicyId=selected.policyId;
    selected.location={kind:'drawing',id:'geometry-a',siteId:'site-a',revision:'geometry-rev1'};
    selected.selectors=[{id:'crowd',kind:'rule',sourceId:'native-rule',domainClass:'operational',registryIds:[registryId],ruleRevisions:['native-rule-revision'],predicateIndex:0}];
    selected.stages[0].condition=mode==='duration'?{kind:'duration',selectorId:'crowd',minimumMs:2000}:{kind:'occurrence',selectorId:'crowd'};selected.stages[0].reminderMs=1000;
    if(scenario&&scenario!=='health'&&scenario!=='ledger'&&scenario!=='resolution'&&scenario!=='predicate'&&scenario!=='predicate_unknown'&&scenario!=='visit'){selected.maxSources=4;selected.windowMs=120000;selected.freshnessMs=120000;
      selected.selectors[0].registryIds=scenario==='recurrences'?[registryId,'resource-b']:[registryId];
      if(scenario==='recurrences')selected.stages[0].condition={kind:'recurrences',selectorId:'crowd',minimum:4};
      else{selected.stages[0].id='high';selected.stages[0].severity='high';selected.selectors.push({...selected.selectors[0],id:'other',registryIds:['resource-b']});
        selected.stages[0].condition={kind:'corroboration',selectorIds:['crowd','other'],ordered:true,independent:true,withinMs:120000};}}
    if((scenario==='predicate'||scenario==='predicate_unknown')){
      selected.maxSources=4;selected.windowMs=300000;selected.freshnessMs=120000;selected.allowedLatenessMs=120000;
      selected.selectors.push({...selected.selectors[0],id:'queue',predicateIndex:1});
      selected.stages[0].condition={kind:'expression',version:1,root:{kind:'sequence',withinMs:300000,children:[
        {kind:'occurrence',selectorId:'queue'},{kind:'occurrence',selectorId:'crowd'}]}};
    }
    if(scenario==='resolution'){mountLedgerRuntime();resolutionCapability=bindResolutionExecution(new PolicyResolutionCapture(connection,source),owner,providerOwner);
      selected.notifications={mode:'override',responseTypeKey:'person_down',occasions:['initial','resolution']};if(staffResolutionMode)selected.followUp={workflow:'operations_ledger',workflowId:'north',taskPolicyRevision:'r1',ownerId:'fixture-staff',verificationRequired:true};selected.clear=staffResolutionMode?'manual':'all_closed_after_window';selected.windowMs=5000;selected.freshnessMs=120000;selected.allowedLatenessMs=120000;}
    if(scenario==='ledger'){
      mountLedgerRuntime();
      selected.selectors.push({id:'miss',kind:'ledger_overdue',sourceId:'ledger-deadline:acceptance',domainClass:'operational',registryIds:[registryId]});
      selected.windowMs=120000;selected.freshnessMs=120000;selected.allowedLatenessMs=120000;selected.maxClockErrorMs=5000;if(ledgerTimerEnabled)selected.stages[0].reminderMs=1000;else delete selected.stages[0].reminderMs;
      selected.stages[0].condition={kind:'expression',version:1,root:{kind:'all',children:[{kind:'occurrence',selectorId:'crowd'},{kind:'occurrence',selectorId:'miss'}]}};
    }
    if(twoSourceResolution){
      if(scenario!=='cross_camera')throw new Error('fixture_two_source_resolution_scope');
      mountLedgerRuntime();resolutionCapability=bindResolutionExecution(new PolicyResolutionCapture(connection,source),owner,providerOwner);
      selected.notifications={mode:'override',responseTypeKey:'person_down',occasions:['initial','resolution']};selected.clear='manual';
      if(staffResolutionMode)selected.followUp={workflow:'operations_ledger',workflowId:'north',taskPolicyRevision:'r1',ownerId:'fixture-staff',verificationRequired:true};
    }
    selected.stages[0].routeRefs=[policyRouteRef(tenantId,selected.policyId,selected.stages[0].id,'recipient')];
    if(kind==='named_location'){
      const body={version:1 as const,tenantId,locationId:'east-exit',siteId:'site-a',name:'East Exit',enabled:true,revision:1,
        createdBy:'fixture-admin',createdAt:new Date(start).toISOString(),members:[...native.projections].map(([registryId,projection])=>{const geometry=projection.geometries[0];
          return {registryId,geometryId:geometry.geometryId,geometryRevisionId:geometry.geometryRevisionId,geometryHash:geometry.geometryHash,calibrationVersion:geometry.calibrationVersion};})};
      const hash=ruleEpisodeHash(body);location=PolicyLocationV1Schema.parse({...body,payloadHash:hash,revisionId:`policy-location-revision:${hash}`});
      selected.location={kind,id:location.locationId,siteId:location.siteId,revision:location.revisionId};
    }
    if(scenario==='health'){
      if(kind!=='named_location')throw new Error('fixture_health_named_location_required');
      await connection.model(AlertTypeEntity.name).create({tenantId,key:'camera_health',label:'Camera health',category:'suspicious',defaultSeverity:'low',enabled:true});
      healthSources=new ResponsePolicySourceOwner(connection,topology,{supports:kind=>kind==='coverage_observation'});
      const approved=await healthSources.save({tenantId,internalToken:'fixture-token',actorId:'fixture-admin',actorType:'user',permissionId:'alerts.types.configure',allowedCameraIds:[...allowed],
        body:{approvalId:'health-source',expectedRevision:0,commandId:'health-source-create',definition:{name:'Observed camera coverage',enabled:true,siteId:'site-a',registryIds:['resource-b'],location:selected.location,
          kind:'coverage_observation',typeKey:'camera_health',domainClass:'health',maintenance:'none'}}});
      selected.selectors.push({id:'health',kind:'external_alert',sourceId:approved.data.sourceId,domainClass:'health',registryIds:['resource-b']});
      selected.windowMs=120000;selected.freshnessMs=120000;selected.allowedLatenessMs=120000;selected.maxGapMs=30000;selected.maxClockErrorMs=5000;
      selected.crossClassReasons=[{classes:['operational','health'],reason:'authorized_corroboration'}];
      if(healthTimerEnabled)selected.stages[0].reminderMs=1000;else delete selected.stages[0].reminderMs;
      selected.stages[0].condition={kind:'expression',version:1,root:{kind:'event_delay',firstSelectorId:'crowd',secondSelectorId:'health',minDelayMs:1,maxDelayMs:30000,secondMinimumDurationMs:60000}};
      if(threeEnabled){
        mountLedgerRuntime(healthSources);healthAuthority=Reflect.get(ledgerRuntime!,'healthEvidence');
        selected.selectors.push({id:'miss',kind:'ledger_overdue',sourceId:'ledger-deadline:acceptance',domainClass:'operational',registryIds:[registryId]});
        selected.stages[0].condition={kind:'expression',version:1,root:{kind:'all',children:[{kind:'event_delay',firstSelectorId:'crowd',secondSelectorId:'health',minDelayMs:1,maxDelayMs:30000,secondMinimumDurationMs:60000},{kind:'occurrence',selectorId:'miss'}]}};
      }else{healthAuthority=new HealthHistoricalAuthority(connection,healthSources,source,()=>now);Reflect.set(nativeEvidence,'health',healthAuthority);operations.registerNativeHealthEvidenceOwner(nativeEvidence);}
    }
    const journal=new AlertsIncidentJournalService(connection.model(AlertsIncidentJournalEntity.name) as never,connection.model(AlertsIncidentJournalCursorEntity.name) as never);
    const model=(name:string)=>connection.model<Record<string,any>>(name),notify=jest.fn();
    const app=Object.assign(Object.create(AppService.prototype),{alertModel:model(AlertEntity.name),incidentModel:model(AlertIncidentEntity.name),
      triageGenerationModel:model(AlertTriageGenerationEntity.name),cameraModel:model(CameraEntity.name),zoneModel:model(ZoneEntity.name),agentModel:model(AgentEntity.name),
      alertTypes:new AlertTypesService(model(AlertTypeEntity.name) as never),incidentJournal:journal,
      incidentChanges:new AlertsIncidentChangesService(model(AlertsIncidentChangeEntity.name) as never,model(AlertsIncidentChangeCursorEntity.name) as never,model(AlertEntity.name) as never),
      alertsOutbox:new AlertsOutboxStore(model(ALERTS_OUTBOX_MODEL) as never),notificationSourceCapture:source,
      topologyClient:{send:(pattern:{cmd:string})=>of({tenantId,items:pattern.cmd==='cameras.registry'?[...native.projections].map(([id,projection])=>({id,tenantId,cameraId:projection.cameraId,agentId:'floor-a',siteId:projection.siteId,name:`Camera ${id}`,permitted:true})):pattern.cmd==='sites.list'?[{id:native.projection.siteId,tenantId,name:'Site'}]:pattern.cmd==='agents.list'?[{id:'floor-a',tenantId,siteId:native.projection.siteId,name:'Floor'}]:[]})},notifier:{notify},storage:{isEnabled:()=>false},watchlistEvents:{},redis:null,
      signedUrlCache:new Map(),logger:{log:jest.fn(),warn:jest.fn(),verbose:jest.fn()}}) as AppService;

    materializer=app;
    // Module-composition fixture boundary: the real Count owners and scanner use the same native singleton.
    const fixturePredicate=new PredicateSourceEvaluation(connection,nativeEvidence,operations);
    operations.registerNativePredicateEvidenceOwner(nativeEvidence);
    const recovery=new ConfiguredPolicyRecovery(connection,decision,prepared);
    fixturePredicateRuntime={countOwnerPorts:()=>({work:workFixture,recovery}),predicateEvaluationOwner:()=>fixturePredicate} as unknown as NotificationRuntime;
    const issued=new WeakSet<object>();
    // Only the release permit/provider proof is a fixture boundary. The compatibility owner and its Mongo writes are real.
    const release:CountReaderReleaseAuthority={prepare:async()=>{const value={};issued.add(value);return value;},
      withPrepared:async(proof,work)=>{if(!proof||typeof proof!=='object'||!issued.has(proof))throw new Error('fixture_count_release_capability');return work();},
      assertInSession:async(session,proof)=>session.inTransaction()&&!!proof&&typeof proof==='object'&&issued.has(proof),
      currentCohortInSession:async(session,_tenant,actual)=>session.inTransaction()&&ruleEpisodeHash(actual)===ruleEpisodeHash(cohort)};
    const readiness=new CountReaderCompatibilityOwner(connection,release),digest=`sha256:${'a'.repeat(64)}`,hash='b'.repeat(64);
    const cohortBody={sourceRevision:'1'.repeat(40),helmRevision:1,images:{'alerts-service':digest,'analytics-service':digest,'topology-service':digest,'api-gateway':digest,
      web:digest,'redis-publisher-lifecycle-service':digest,'device-identity-service':digest,signaling:digest,'tenancy-service':digest,'iam-service':digest},chartDigest:digest,valuesHash:hash};
    const cohort={cohortId:ruleEpisodeHash(cohortBody),...cohortBody};
    const drainRow=await rows().findOne({...sourceScope(),kind:SOURCE_DRAIN_KIND,key:'fixture-prepare'}).lean().exec();
    const drain=SourceDrainReceiptSchema.parse(drainRow?.data);
    const body={version:1,tenantId,admissionId:'fixture-count-reader',generation:1,mode:'canonical_detection_rows_v1',cohort,
      qualification:{ref:'fixture-read-qualification',hash},installedSmoke:{ref:'fixture-installed-smoke',hash},
      source:{prepareId:drain.prepareId,writerGeneration:drain.writerGeneration,throughJournalRevision:drain.throughJournalRevision,drainReceiptHash:ruleEpisodeHash(drain)},issuedAt:start};
    await readiness.admit(CountReaderAdmissionSchema.parse({...body,bodyHash:ruleEpisodeHash(body)}),{});
    fixtureMountedCounts=await createMountedCountOwners(connection,app,fixturePredicateRuntime,readiness,true,fixturePredicate);
    if(!fixtureMountedCounts||!hasMountedPredicateOwner(fixturePredicateRuntime))throw new Error('fixture_predicate_mount_unavailable');
    const countReadback=new MeasurementRuleReadbackController(native.connection);
    Reflect.set(fixtureMountedCounts.analytics,'client',{send:({cmd}:{cmd:string},input:unknown)=>from(cmd==='analytics.rule-readback.effects.v1'?countReadback.effects(input):native.read(cmd,input)),close:()=>undefined});
    if(scenario==='visit'){
      process.env.I3_VISIT_PATH_QUALIFIED='true';
      if(kind!=='named_location')throw new Error('fixture_visit_named_location_required');
      await connection.model(AlertTypeEntity.name).create({tenantId,key:'visit-missed',label:'Missed visit',category:'operational',defaultSeverity:'low',enabled:true});
      visitSources=new ResponsePolicySourceOwner(connection,topology);
      visitBindings=new VisitFollowUpBindingOwner(connection,visitSources,()=>visitCapability);
      visitReader=new VisitFollowUpReceiptReader(connection,source);visitAuthority=new VisitHistoricalAuthority(connection,visitReader,visitBindings,()=>now);
      nativeEvidence.installVisitAuthority(visitAuthority);operations.registerNativeVisitEvidenceOwner(nativeEvidence);
      visitCapability=bindVisitRuntime(nativeEvidence,operations,visitAuthority);
      visitSources.bindVisitRuntime({visitSourceCapability:()=>visitCapability} as unknown as NotificationRuntime);
      const approved=await visitSources.save({tenantId,internalToken:'fixture-token',actorId:'fixture-admin',actorType:'user',permissionId:'alerts.types.configure',allowedCameraIds:[...allowed],
        body:{approvalId:'visit-source',expectedRevision:0,commandId:'visit-source-create',definition:{name:'Missed visit',enabled:true,siteId:'site-a',registryIds:['resource-b'],location:selected.location,
          kind:'visit_state',typeKey:'visit-missed',domainClass:'operational',maintenance:'none'}}});
      selected.maxSources=4;selected.windowMs=120000;selected.freshnessMs=120000;selected.allowedLatenessMs=120000;selected.maxClockErrorMs=5000;
      selected.selectors.push({id:'visit',kind:'external_alert',sourceId:approved.data.sourceId,domainClass:'operational',registryIds:['resource-b']});
      if(visitVariant==='unrelated_native')selected.selectors.push({...selected.selectors[0],id:'unrelated',registryIds:['resource-c']});
      selected.stages[0].condition=visitVariant!=='only_visit_selected'?{kind:'expression',version:1,root:{kind:'all',children:[{kind:'occurrence',selectorId:'crowd'},{kind:'occurrence',selectorId:'visit'}]}}:{kind:'occurrence',selectorId:'visit'};
    }
    await routes.save(actor(true),{version:1,tenantId,policyId:selected.policyId,stageId:selected.stages[0].id,routeRef:selected.stages[0].routeRefs[0],recipientId:'recipient',principalId:'principal',
      revision:1,consent:'opted_in',enabled:true,registryIds:[...allowed],typeKeys:scenario==='health'?['person_down','camera_health']:scenario==='visit'?['person_down','visit-missed']:['person_down'],severities:['low','medium','high','critical'],purposes:scenario==='health'?['operational','health']:['operational'],quietHours:{timezone:'UTC',blocked:[]}},0);
    // Actual config authority/publication pins the complete owner-read named membership, before SOURCE enrollment.
    const publication=new ResponsePolicyOwner(store,new MongoResponsePolicyCatalog(connection),topology,new ResponsePolicyRuntimeAdmission(connection,true,scenario==='health'?healthSources:scenario==='visit'?visitSources:undefined,staffResolutionMode,(scenario==='ledger'||threeEnabled)?(ledgerRuntime as any).ledgerPolicyCapability():undefined,resolutionCapability,()=>!!fixturePredicateRuntime&&hasMountedPredicateOwner(fixturePredicateRuntime)),scenario==='health'?healthSources:scenario==='visit'?visitSources:undefined,undefined,resolutionCapability);
    if(scenario==='ledger'||threeEnabled||scenario==='resolution')ledgerPolicyOwner=publication;
    if(!v2Only)await publication.save({...actor(true),policy:selected,expectedRevision:0,commandId:`publish-${kind}`});
    if(v2Fixture){
      const routingVersion=await routing.readVersioned(tenantId);if(!routingVersion)throw new Error('fixture_routing_version_missing');
      await routing.setI4Binding(tenantId,{recipientId:'recipient',principalId:'principal',consent:'opted_in',subscriptions:{groupOpen:true,eventTypes:['person_down']},
        expectedRevision:routingVersion.routingRevision,commandId:'v2-source-recipient'},'fixture-admin');
      const {windowMs:unused,notifications:_notifications,followUp:_followUp,...base}=selected;void unused;void _notifications;void _followUp;
      const {reminderMs:_reminder,...stage}=base.stages[0];void _reminder;
      selected.policyId='native-v2-fixture';
      const v2={...base,policyId:selected.policyId,schemaVersion:'responsePolicyV2',clear:'manual',stages:[{...stage,routeRefs:[],condition:{kind:'expression',version:2,
        root:{kind:'occurrence',selectorId:'crowd'}}}]};
      const capability=bindV2NativeOccurrence(prepared,nativeEvidence),runtime=new ResponsePolicyRuntimeAdmission(connection,true,undefined,false,undefined,undefined,()=>false,()=>capability);
      const v2Owner=new ResponsePolicyOwner(store,new MongoResponsePolicyCatalog(connection),topology,runtime);
      const parsedV2=ResponsePolicyV2Schema.parse(v2),allowedSet=new Set(allowed);
      expect(await new ResponsePolicyRuntimeAdmission(connection,true).currentV2(tenantId,parsedV2,undefined,allowedSet)).toBe(false);
      expect(await runtime.currentV2(tenantId,parsedV2,undefined,new Set(['foreign-camera']))).toBe(false);
      expect(await runtime.currentV2('foreign',parsedV2,undefined,allowedSet)).toBe(false);
      expect(await runtime.currentV2(tenantId,ResponsePolicyV2Schema.parse({...v2,stages:[{...v2.stages[0],
        condition:{kind:'expression',version:2,root:{kind:'duration',selectorId:'crowd',timing:{kind:'active_for',durationMs:2000}}}}]}),undefined,allowedSet)).toBe(false);
      await expect(v2Owner.save({...actor(true),tenantId:'foreign',policy:v2,expectedRevision:0,commandId:'foreign-v2'})).rejects.toThrow();
      await expect(v2Owner.save({...actor(false),policy:v2,expectedRevision:0,commandId:'denied-v2'})).rejects.toThrow();
      const saved=await v2Owner.save({...actor(true),policy:v2,expectedRevision:0,commandId:'publish-native-v2'});
      expect(saved.runtimeAvailable).toBe(true);
      if(v2Held){
        // Held-only test uses a seeded unsupported duration; the published vertical above remains occurrence-only.
        const held={...v2,stages:[{...v2.stages[0],condition:{kind:'expression',version:2,root:{kind:'duration',selectorId:'crowd',timing:{kind:'active_for',durationMs:2000}}}}]};
        await rows().updateOne({tenantId,policyId:selected.policyId,kind:'revision',key:'1'},{$set:{data:held}});
      }
    }
    if((scenario==='predicate'||scenario==='predicate_unknown')){await native.freshBinding('crowd',20,0);await native.freshBinding('queue',1020,6);}
    else await native.fresh(20,12,visitNativeRegistry);opening=await native.opening(undefined,visitNativeRegistry);
    const openingAuthorities=[...new Set(RuleMilestoneV1Schema.parse(opening.milestone).checkpoint.sources.map(source=>source.workAuthorityEventId))];
    if(openingAuthorities.length!==1||!openingAuthorities[0])throw new Error('fixture_opening_work_authority_missing');
    const configScope=policyCatalogFenceScope(tenantId),grant={version:2,authorityEventId:openingAuthorities[0],expectedGeneration:0,fence:native.fences.get(visitNativeRegistry)!,
      commercialAuthority:{version:1,planGeneration:1,authorityEventId:'fixture-commercial',payloadHash:'c'.repeat(64)}};
    await rows().create([{tenantId,policyId:configScope.policyId,kind:'i4.config-head',key:visitNativeRegistry,
      data:{tenantId,registryId:visitNativeRegistry,phase:'final',state:'enabled',projectionSeq:1,calibrationVersion:1,payloadHash:opening.receipt.projectionHash}},
      {tenantId,policyId:configScope.policyId,kind:'i4.work-head',key:workHeadKey(visitNativeRegistry,'crowd'),data:{...grant,payloadHash:ruleEpisodeHash(grant)}},
      ...((scenario==='predicate'||scenario==='predicate_unknown')?[{tenantId,policyId:configScope.policyId,kind:'i4.work-head',key:workHeadKey(registryId,'queue'),data:{...grant,payloadHash:ruleEpisodeHash(grant)}}]:[])]);

    if((scenario==='predicate'||scenario==='predicate_unknown')){
      if(scenario==='predicate_unknown'){
        await native.freshBinding('queue',4050,6);await native.freshBinding('crowd',4550,12);
        await native.freshBinding('crowd',5050,0);await native.freshBinding('crowd',5550,12);
      }else{await native.freshBinding('crowd',1500,0);await native.freshBinding('crowd',2020,12);}
      const laterRows=await native.model('AnalyticsBusinessOutbox').find({protocol:'rule_milestone_v1',registryId,
        'payload.episodeId':opening.milestone.episodeId,'payload.operationSequence':{$gt:1}}).sort({'payload.operationSequence':1}).lean().exec();
      predicateMilestones=laterRows.map((row:any)=>RuleMilestoneV1Schema.parse(row.payload));
      if(!predicateMilestones.length)throw new Error('fixture_predicate_milestone_missing');predicateLater=predicateMilestones.at(-1);
    }
    if(countFirstHold){
      if(scenario!=='predicate')throw new Error('fixture_count_first_scope');
      const counts=fixtureMountedCounts!.counts,scope=countScope(opening.milestone);
      await counts.accept(opening.milestone,{});for(let attempt=0;attempt<4;attempt++)await counts.reconcile(scope);
      const eventId=ruleEpisodeEventId(opening.open,'open'),historical=await connection.model<AlertEntity>(AlertEntity.name).findOne({tenantId,id:eventId}).lean<AlertEntity>().exec();
      expect(historical?.i4SourceCapture).toBeUndefined();expect(historical?.payload).toHaveProperty('measurementRuleCounts');
      await expect(app.openRuleEpisode(opening.open)).rejects.toThrow('notification_source_replay_unavailable');
      expect(await rows().countDocuments({tenantId,kind:SOURCE_COMPLETION_KIND})).toBe(0);
      expect(await rows().countDocuments({tenantId,kind:'actionable'})).toBe(0);expect(await jobs().countDocuments()).toBe(0);return;
    }
    let opened:Awaited<ReturnType<AppService['openRuleEpisode']>>|undefined;
    if(scenario==='predicate'||scenario==='predicate_unknown'){
      const counts=fixtureMountedCounts!.counts,scope=countScope(opening.milestone),outbox=new MeasurementV2OutboxService(native.connection);
      const actionIntake=new ConfiguredActionIntake(connection),sent:string[]=[];
      Reflect.set(actionIntake,'client',{send:({cmd}:{cmd:string},input:unknown)=>from(native.read(cmd,input)),close:()=>undefined});
      const sender=async(command:string,payload:Record<string,unknown>):Promise<unknown>=>{
        sent.push(command);
        if(command==='alerts.rule-episode.open'){opened=await app.openRuleEpisode(payload as unknown as Parameters<AppService['openRuleEpisode']>[0]);return opened;}
        if(command==='alerts.rule-episode.observe')return app.observeRuleEpisode(payload as unknown as Parameters<AppService['observeRuleEpisode']>[0]);
        if(command==='alerts.measurement.configured-action.accept.v1')return actionIntake.accept(payload.body);
        if(command==='alerts.rule-milestone.accept.v1'){
          expect(opened?.data.incidentId).toBeTruthy();expect(await rows().countDocuments({tenantId,kind:SOURCE_COMPLETION_KIND})).toBeGreaterThan(0);
          return counts.accept(payload,{});
        }
        throw new Error('fixture_unexpected_analytics_outbox_command');
      };
      try{
        // The actual Analytics outbox must not deliver a sibling while its original opening is unacknowledged.
        const firstCommands:string[]=[];expect(await outbox.drainOnce(async command=>{firstCommands.push(command);throw new Error('fixture_opening_transport_unavailable');},Date.now())).toBe(false);expect(firstCommands).toEqual(['alerts.rule-episode.open']);
        for(let attempt=0;attempt<12;attempt++)await outbox.drainOnce(sender,Date.now());
        expect(sent).not.toContain('alerts.rule-milestone.accept.v1');expect(opened).toBeUndefined();
        expect(await rows().countDocuments({tenantId,kind:SOURCE_COMPLETION_KIND})).toBe(0);
        for(let attempt=0;attempt<128;attempt++){
          const remaining=await native.model('AnalyticsBusinessOutbox').countDocuments({protocol:'rule_milestone_v1',registryId,'payload.episodeId':opening.milestone.episodeId,status:{$ne:'delivered'}});
          if(!remaining)break;await outbox.drainOnce(sender,Date.now()+120000);
        }
        expect(sent.indexOf('alerts.rule-episode.open')).toBeGreaterThanOrEqual(0);expect(sent.indexOf('alerts.rule-milestone.accept.v1')).toBeGreaterThan(sent.indexOf('alerts.rule-episode.open'));
        expect(await native.model('AnalyticsBusinessOutbox').countDocuments({protocol:'rule_milestone_v1',registryId,'payload.episodeId':opening.milestone.episodeId,status:{$ne:'delivered'}})).toBe(0);
        for(let attempt=0;attempt<predicateMilestones.length+1;attempt++)await counts.reconcile(scope);
        expect(await store.transaction(tenantId,scopeKey(scope),tx=>tx.get('policy_child','head'))).toMatchObject({through:predicateMilestones.length+1,pending:true});
      }finally{actionIntake.onModuleDestroy();await outbox.onModuleDestroy();}
    }else opened=await app.openRuleEpisode(opening.open);
    if(!opened)throw new Error('fixture_opening_delivery_missing');const eventId=ruleEpisodeEventId(opening.open,'open');
    if(scenario==='health'){
      const reader=new PolicyCoverageImmutableReader(native.connection),client={send:({cmd}:{cmd:string},payload:any)=>{const {internalToken:_token,...body}=payload;
        return from((cmd==='analytics.policy-coverage.immutable-interval.read.v1'?reader.read(body):reader.transition(body)).then(data=>({data})));},close:()=>undefined};
      healthCreate=new HealthCoverageCreateOwner(connection,app,healthSources,source);healthEvidence=new HealthCoverageEvidenceOwner(connection,healthSources,source);
      healthLifecycle=new HealthCoverageLifecycleOwner(connection,healthSources,source,journal,app);healthExecutor=threeEnabled?ledgerRuntime!.healthEvaluationOwner()!:new HealthSourceEvaluation(connection,nativeEvidence,operations,healthAuthority);
      for(const healthOwner of [healthCreate,healthEvidence,healthLifecycle])Reflect.set(healthOwner,'analytics',client);
    }
    expect(opened.data.incidentId).toBeTruthy();expect(notify).not.toHaveBeenCalled();
    expect(await connection.model(AlertEntity.name).countDocuments({tenantId,id:eventId,ruleEpisodeSourceEventId:opening.open.sourceEventId})).toBe(1);
    const transport={send:({cmd}:{cmd:string},input:unknown)=>from(native.read(cmd,input)),close:()=>undefined};
    const intake=new ConfiguredActionIntake(connection),join=new ConfiguredActionJoin(connection,source);
    Reflect.set(intake,'client',transport);Reflect.set(join,'client',transport);
    try{await intake.accept(opening.receipt);
      const candidate=await rows().findOne({tenantId,policyId:configuredDetectionPolicyId(tenantId,visitNativeRegistry,eventId),kind:'i4.configured-effect-pending'}).lean().exec();
      if(!candidate)throw new Error('fixture_candidate_missing');expect(await join.reconcile(tenantId,candidate.policyId,candidate.key)).toBe('joined');
      const joined=await rows().findById(candidate._id).lean().exec();sourceOrigin={policyId:candidate.policyId,key:candidate.key,causalActionId:joined!.data.join.sourceCausalActionId};
    }finally{intake.onModuleDestroy();join.onModuleDestroy();}
    await decision.retain(opening.receipt,opening.milestone.checkpoint.checkpointId,sourceOrigin);
    if(v2Fixture&&!v2Only)expect((await prepared.run(opening.receipt,opening.milestone.checkpoint.checkpointId,sourceOrigin,legacyPolicyId)).data.status).toBe('accepted');
    if(closeBeforeV2){if(!v2Fixture||!v2Only)throw new Error('fixture_close_before_v2_scope');await native.closeEpisode(2020);}
    expect((await prepared.run(opening.receipt,opening.milestone.checkpoint.checkpointId,sourceOrigin,selected.policyId)).data.status).toBe(v2Held?'held':'accepted');
    expect(await rows().countDocuments({tenantId,kind:'actionable'})).toBe((mode==='occurrence'&&!scenario&&!v2Held?1:0)+(v2Fixture&&!v2Only?1:0)); // duration/corroboration/recurrence cannot fire on the opening alone
    expect(await jobs().countDocuments()).toBe(0);
  }
  async function nextOriginal(offset:number,registry:string,value=12,closeBeforeEvaluation=false){
    const event=await native.fresh(offset,value,registry),opened=await native.opening(event,registry),fence=native.fences.get(registry)!;
    const configScope=policyCatalogFenceScope(tenantId),grant={version:2,authorityEventId:`work-grant-${registry}`,expectedGeneration:0,fence,
      commercialAuthority:{version:1,planGeneration:1,authorityEventId:'fixture-commercial',payloadHash:'c'.repeat(64)}};
    for(const record of [{tenantId,policyId:configScope.policyId,kind:'i4.config-head',key:registry,
      data:{tenantId,registryId:registry,phase:'final',state:'enabled',projectionSeq:1,calibrationVersion:1,payloadHash:opened.receipt.projectionHash}},
      {tenantId,policyId:configScope.policyId,kind:'i4.work-head',key:workHeadKey(registry,'crowd'),data:{...grant,payloadHash:ruleEpisodeHash(grant)}}]){
      const {data,...scope}=record;await rows().updateOne(scope,{$setOnInsert:{data}},{upsert:true});
    }
    const result=await materializer.openRuleEpisode(opened.open),eventId=ruleEpisodeEventId(opened.open,'open');
    const transport={send:({cmd}:{cmd:string},input:unknown)=>from(native.read(cmd,input)),close:()=>undefined};
    const intake=new ConfiguredActionIntake(connection),join=new ConfiguredActionJoin(connection,source);
    Reflect.set(intake,'client',transport);Reflect.set(join,'client',transport);
    let origin:typeof sourceOrigin;
    try{await intake.accept(opened.receipt);
      const candidate=await rows().findOne({tenantId,policyId:configuredDetectionPolicyId(tenantId,registry,eventId),kind:'i4.configured-effect-pending'}).lean().exec();
      if(!candidate)throw new Error('fixture_continuation_candidate_missing');expect(await join.reconcile(tenantId,candidate.policyId,candidate.key)).toBe('joined');
      const joined=await rows().findById(candidate._id).lean().exec();origin={policyId:candidate.policyId,key:candidate.key,causalActionId:joined!.data.join.sourceCausalActionId};
    }finally{intake.onModuleDestroy();join.onModuleDestroy();}
    await decision.retain(opened.receipt,opened.milestone.checkpoint.checkpointId,origin!);
    if(closeBeforeEvaluation)await native.closeEpisode(offset+1000,registry,opened.milestone.ruleId);
    expect((await prepared.run(opened.receipt,opened.milestone.checkpoint.checkpointId,origin!,selected.policyId)).data.status).toBe('accepted');
    return {opening:opened,origin:origin!,eventId,incidentId:result.data.incidentId};
  }
  async function state(){const row=await rows().findOne({tenantId,policyId:selected.policyId,kind:'case'}).lean().exec();if(!row)throw new Error('fixture_case_missing');return row.data as CaseState;}
  async function timer(){const value=await state(),due=await rows().findOne({tenantId,policyId:selected.policyId,kind:'i3.timer-due',key:value.id}).lean().exec();
    if(!due)throw new Error('fixture_timer_due_missing');
    if(!Number.isSafeInteger(value.dueAt)||due.data.dueAt!==value.dueAt||due.data.caseVersion!==value.version||due.data.timerGeneration!==value.timerGeneration)
      throw new Error('fixture_timer_obligation_mismatch');
    // The real scheduler waits for its persisted due time; frame ingestion does not run that scheduler.
    now=Math.max(now,value.dueAt!);
    await new PreparedPolicyTimer(connection,{timerOwners:()=>({prepared,source})} as unknown as NotificationRuntime,operations,nativeEvidence,resolutionCapability).process(tenantId,selected.policyId,value.id,
      {caseVersion:value.version,timerGeneration:value.timerGeneration,dueAt:value.dueAt!,attemptGeneration:due.data.attemptGeneration});
  }
  async function timerWithWitness(diagnose:boolean){
    const prototype=ResponsePolicyService.prototype,method=Reflect.get(prototype,'runNativePreparedTimer'),descriptor=Object.getOwnPropertyDescriptor(prototype,'runNativePreparedTimer');
    const install=(owner:object,key:string,value:unknown)=>{try{return Reflect.set(owner,key,value);}catch{return false;}};
    const restore=(owner:object,key:string,old:PropertyDescriptor|undefined)=>{try{if(old)Object.defineProperty(owner,key,old);else Reflect.deleteProperty(owner,key);}catch{/* Do not replace the timer result. */}};
    let timerProbeInstalled=false;
    if(diagnose&&typeof method==='function')timerProbeInstalled=install(prototype,'runNativePreparedTimer',async function(this:unknown,...args:unknown[]){
      const tx=args[0] as import('../response-policy/response-policy.contract').PolicyTransaction,operation=args[1] as any,inputs=args[2] as Array<any>,requestedAt=args[3] as number;
      const receiver=this as object,clock=Reflect.get(receiver,'clock'),clockDescriptor=Object.getOwnPropertyDescriptor(receiver,'clock');let observedClock:unknown;
      const clockInstalled=typeof clock==='function'&&install(receiver,'clock',function(this:unknown,...inner:unknown[]){const result=Reflect.apply(clock,this,inner);observedClock=result;return result;});
      const authority=Reflect.get(receiver,'authority'),original=authority&&Reflect.get(authority,'assertCurrent'),originalDescriptor=authority&&Object.getOwnPropertyDescriptor(authority,'assertCurrent');let authorityResult:unknown='not_called';
      const authorityInstalled=!!authority&&typeof original==='function'&&install(authority,'assertCurrent',async function(this:unknown,...inner:unknown[]){try{const value=await Reflect.apply(original,this,inner);authorityResult=value===true;return value;}catch(error){authorityResult='threw';throw error;}});
      try{return await Reflect.apply(method,this,args);}catch(error){
        let witness:unknown={probeUnavailable:true};
        if(clockInstalled&&typeof observedClock==='number')try{
          const effectiveAt=Math.max(requestedAt,observedClock);
        const state=await tx.get<any>('case',operation.caseId),policy=state&&await tx.get<any>('revision',String(state.revision)),fact=inputs[0]?.fact;
        const factKey=Reflect.get(this as object,'factKey'),identity=Reflect.get(this as object,'occurrenceIdentity');
        const previous=state?.facts?.find((value:any)=>Reflect.apply(factKey,this,[value])===Reflect.apply(factKey,this,[fact]));
        const cut=fact?.checkpoint,prior=previous?.checkpoint,selector=policy?.selectors?.some((value:any)=>value.kind===fact?.kind&&value.sourceId===fact?.sourceId&&value.registryIds.includes(fact?.registryId)&&value.domainClass===fact?.domainClass&&(!value.ruleRevisions||value.ruleRevisions.includes(fact?.ruleRevisionId))&&(value.predicateIndex===undefined||value.predicateIndex===fact?.predicateIndex));
        witness={previousPresent:!!previous,cutPresent:!!cut,priorPresent:!!prior,rule:fact?.kind==='rule',tenant:fact?.tenantId===operation.tenantId,
          live:!fact?.simulation&&fact?.clockVerified===true,clock:fact?.clockErrorMs<=policy?.maxClockErrorMs,lease:inputs[0]?.validUntil>effectiveAt,
          time:fact?.occurredAt<=effectiveAt,window:effectiveAt-fact?.occurredAt<=policy?.windowMs,monotonic:fact?.occurredAt>=previous?.occurredAt,
          identity:!!previous&&Reflect.apply(identity,this,[fact])===Reflect.apply(identity,this,[previous]),severity:fact?.originalSeverity===previous?.originalSeverity,
          qualified:fact?.qualifiedAtOpen===previous?.qualifiedAtOpen,predecessor:fact?.predecessorEpisodeId===previous?.predecessorEpisodeId,
          generation:cut?.streamGeneration===prior?.streamGeneration,sequence:cut?.decisionThrough>=prior?.decisionThrough,
          equalCheckpoint:cut?.decisionThrough!==prior?.decisionThrough||policyHash(fact)===policyHash(previous),closed:previous?.status!=='closed'||policyHash(fact)===policyHash(previous),
          selector:!!selector,head:fact?.status==='closed'||operation.heads.some((value:any)=>value.tenantId===fact?.tenantId&&value.registryId===fact?.registryId&&value.ruleId===fact?.sourceId&&value.episodeId===fact?.episodeId&&value.streamGeneration===cut?.streamGeneration&&value.decisionThrough===cut?.decisionThrough&&value.checkpointId===cut?.id&&value.checkpointHash===cut?.hash)};
        }catch{/* Preserve the real timer error. */}
        try{capturePrivateFixtureDiagnostic('duration-timer',{kind:'duration-timer-guard-v1',witness,clockObserved:clockInstalled&&typeof observedClock==='number',authorityResult:authorityInstalled?authorityResult:'probe_unavailable'});}catch{/* Preserve the real timer error. */}throw error;
      }finally{if(authorityInstalled)restore(authority,'assertCurrent',originalDescriptor);if(clockInstalled)restore(receiver,'clock',clockDescriptor);}
    });
    try{await timer();}catch(error){if(diagnose&&!timerProbeInstalled)try{capturePrivateFixtureDiagnostic('duration-timer',{kind:'duration-timer-guard-v1',probeUnavailable:true});}catch{}throw error;}
    finally{if(timerProbeInstalled)restore(prototype,'runNativePreparedTimer',descriptor);}
  }
  /** Real Mongo owners and SOURCE capture; camera observations and provider are explicitly synthetic fixtures. */
  async function healthStage(timerEnabled=false,pendingLedger=false,fault?:'revoked_approval'|'wrong_input'|'wrong_operation'|'throw_once'){
    threeEnabled=pendingLedger;healthTimerEnabled=timerEnabled;ledgerTimerEnabled=timerEnabled;process.env.I3_HEALTH_PATH_QUALIFIED='true';
    await setup('named_location','duration','health');
    let faultCount=0,foreignChecked=false,staleEvidence:object|undefined,staleCheck:((session:ClientSession)=>Promise<boolean>)|undefined;
    const realWithOperation=Reflect.get(nativeEvidence,'withOperation');
    if(fault==='throw_once')Reflect.set(nativeEvidence,'withOperation',async(evidence:unknown,operation:unknown,work:(check:(session:ClientSession)=>Promise<boolean>)=>Promise<unknown>,aggregate?:unknown)=>{
      if(!operation||typeof operation!=='object'||Reflect.get(operation,'purpose')!=='health_source_evaluation')return Reflect.apply(realWithOperation,nativeEvidence,[evidence,operation,work,aggregate]);
      return Reflect.apply(realWithOperation,nativeEvidence,[evidence,operation,async(check:(session:ClientSession)=>Promise<boolean>)=>work(async session=>{
        const current=await check(session);
        if(current&&!staleCheck){if(!evidence||typeof evidence!=='object')throw new Error('fixture_health_evidence_missing');staleEvidence=evidence;staleCheck=check;const foreign=await connection.startSession();try{foreign.startTransaction();
          await expect(check(foreign)).rejects.toThrow('native_policy_runtime_evidence_unavailable');foreignChecked=true;
        }finally{if(foreign.inTransaction())await foreign.abortTransaction();await foreign.endSession();}}
        return current;
      }),aggregate]);
    });
    const realRefresh=nativeEvidence.refreshForHealthInSession.bind(nativeEvidence);
    const faultSpy=fault?jest.spyOn(nativeEvidence,'refreshForHealthInSession').mockImplementation(async(tx,evidence)=>{
      await realRefresh(tx,evidence);
      if(fault==='throw_once'){if(faultCount===0){faultCount++;throw new Error('fixture_health_after_refresh');}return;}
      if(fault==='revoked_approval'){
        const changed=await rows().updateOne({tenantId,policyId:`i3-source-approval:${policyHash(tenantId)}`,kind:'source-head',key:'health-source'},
          {$set:{'data.definition.enabled':false}},{session:tx.session});
        if(changed.modifiedCount!==1)throw new Error('fixture_health_approval_fault_missing');
      }else if(fault==='wrong_input'){
        const issued=Reflect.get(nativeEvidence,'issued') as WeakMap<object,{incomingHealth?:{fact:{id:string}}}>;
        const lease=issued.get(evidence);if(!lease?.incomingHealth)throw new Error('fixture_health_lease_fault_missing');
        lease.incomingHealth={...lease.incomingHealth,fact:{...lease.incomingHealth.fact,id:'foreign-health-fact'}};
      }else{
        const issued=Reflect.get(nativeEvidence,'issued') as WeakMap<object,{healthOperation?:{healthFactHash:string}}>;
        const lease=issued.get(evidence);if(!lease?.healthOperation)throw new Error('fixture_health_operation_fault_missing');
        lease.healthOperation={...lease.healthOperation,healthFactHash:'0'.repeat(64)};
      }
      faultCount++;
    }):undefined;
    await (native.connection.models[POLICY_COVERAGE_DELIVERY_MODEL]??native.connection.model(POLICY_COVERAGE_DELIVERY_MODEL,PolicyCoverageDeliverySchema)).createIndexes();
    const monitors=await healthSources.monitors({tenantId,internalToken:'fixture-token'}),monitor=monitors.data.find(value=>value.registryId==='resource-b');
    if(!monitor)throw new Error('fixture_health_monitor_missing');
    const epoch={sourceId:monitor.sourceId,sourceRevision:monitor.sourceRevision,monitorRevision:monitor.monitorRevision};
    const scope={tenantId,registryId:'resource-b',siteId:'site-a',agentId:'floor-a',cameraId:native.projections.get('resource-b')!.cameraId,
      streamPolicyVersion:1,streamPolicyHash:'b'.repeat(64),variant:'sd' as const,expectedPublishing:'continuous' as const};
    let observed:'ready'|'not_ready'|'unknown'='ready';
    let clockSequence=0;const kernel=async()=>{const monotonic=BigInt(now-start+1000)*1000000n+BigInt(clockSequence++*2000);return {version:1 as const,state:'synchronized' as const,bootId:'11111111-2222-4333-8444-555555555555',realtimeNs:String(BigInt(now)*1000000n),
      monotonicBeforeNs:String(monotonic),monotonicAfterNs:String(monotonic+1000n),maxErrorUs:500,precisionUs:1,resolutionNs:1000 as const};};
    const observer=new PolicyCoverageObserver(native.connection,{observe:async()=>observed==='unknown'?({version:1 as const,tenantId,registryId:'resource-b',state:'unknown' as const,reason:'control_unavailable' as const}):({version:1 as const,tenantId,registryId:'resource-b',state:observed,scope})},kernel);
    const delivery=new PolicyCoverageDelivery(native.connection),outbox=new AlertsOutboxStore(connection.model(ALERTS_OUTBOX_MODEL) as never),evaluation=new HealthCoverageEvaluationDispatcher(outbox,healthExecutor);
    const diagnostics:Array<{phase:string;outcome:string;name?:string;message?:string;stack?:string}>=[],diagnose=process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true';
    const captureError=(phase:string,error:unknown)=>{if(diagnostics.length>=32)return;diagnostics.push(error instanceof Error?
      {phase,outcome:'threw',name:error.name,message:error.message,stack:error.stack}:{phase,outcome:'threw',name:'non_error'});};
    const rawDeliver=Reflect.get(delivery,'deliver');if(diagnose&&typeof rawDeliver!=='function')throw new Error('fixture_health_diagnostic_unavailable');
    if(diagnose)Reflect.set(delivery,'deliver',async(row:unknown)=>{try{return await Reflect.apply(rawDeliver,delivery,[row]);}catch(error){captureError('delivery',error);throw error;}});
    const rawExecute=healthExecutor.execute.bind(healthExecutor),executeSpy=diagnose?jest.spyOn(healthExecutor,'execute').mockImplementation(async(...args)=>{
      try{const result=await rawExecute(...args);if(diagnostics.length<32)diagnostics.push({phase:'evaluation',outcome:result.status});return result;}
      catch(error){captureError('evaluation',error);throw error;}}):undefined;
    const transitions:Array<{policyId:string;source:{tenantId:string;registryId:string;eventId:string};transition:unknown}>=[];
    Reflect.set(delivery,'alerts',{send:({cmd}:{cmd:string},payload:any)=>{const {internalToken:_token,...body}=payload;
      if(cmd==='alerts.response-policy.source-monitor.current.v1')return from(healthSources.monitors(payload));
      if(cmd==='alerts.health.coverage.create.v1')return from(healthCreate.create(body));
      if(cmd==='alerts.health.coverage.evidence.accept.v1')return from(healthEvidence.accept(body).then(data=>({data})));
      if(cmd==='alerts.health.coverage.transition.accept.v1'){transitions.push(structuredClone(body) as typeof transitions[number]);return from(healthLifecycle.accept(body).then(data=>({data})));}
      throw new Error('fixture_health_delivery_command');},close:()=>undefined});
    const drainDelivery=async()=>{
      const pending=await native.connection.model<{nextAttemptAt:Date}>(POLICY_COVERAGE_DELIVERY_MODEL).find({tenantId,'data.status':{$in:['opening_pending','evidence_pending','watching']}}).sort({nextAttemptAt:1}).limit(1).lean().exec();
      if(pending.length)now=Math.max(now,pending[0].nextAttemptAt.getTime());
      for(let n=0;n<4;n++)await delivery.tick();await evaluation.tick(new Date(now));
    };
    const sample=async(offset:number)=>{await native.fresh(offset-50);await observer.sample({version:1,tenantId,registryId:'resource-b',expectedStreamPolicyVersion:1},[epoch],[monitor]);
      for(let n=0;n<4;n++)await delivery.tick();await evaluation.tick(new Date(now));
      if(observed==='ready')await drainDelivery();};
    try{await sample(1000);observed='not_ready';await sample(3000);
      for(const offset of [13000,23000,33000,43000,53000,63000,73000])await sample(offset);
    }finally{faultSpy?.mockRestore();executeSpy?.mockRestore();if(diagnose)Reflect.set(delivery,'deliver',rawDeliver);if(fault==='throw_once')Reflect.deleteProperty(nativeEvidence,'withOperation');}
    const stageRow=await rows().findOne({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'stage'}).lean().exec();
    if(!stageRow&&!pendingLedger&&(!fault||fault==='throw_once')){if(diagnose){
      const deliveries=await native.connection.model<{data:{status?:string};sequence:number;nextAttemptAt:Date}>(POLICY_COVERAGE_DELIVERY_MODEL).find({tenantId,registryId:'resource-b'}).limit(32).lean().exec();
      const pending=await connection.model<{eventType:string;status:string;attemptCount:number;lastError?:string}>(ALERTS_OUTBOX_MODEL).find({tenantId,eventType:'alerts.health.coverage.evaluate.v1'}).limit(32).lean().exec();
      const evidence=await rows().find({tenantId,policyId:selected.policyId,kind:{$in:['health-evidence','external-receipt','health-evaluation-slot']}}).limit(64).lean().exec();
      capturePrivateFixtureDiagnostic('health',{diagnostics,deliveries:deliveries.map(row=>({status:row.data?.status,sequence:row.sequence,nextAttemptAt:row.nextAttemptAt})),
        outbox:pending.map(row=>({status:row.status,attemptCount:row.attemptCount,lastError:row.lastError})),evidence:evidence.map(row=>({kind:row.kind,status:row.data?.status}))});
    }throw new Error('fixture_health_stage_missing');}
    const stage=stageRow?ActionableFactSchema.parse(stageRow.data):undefined;
    if(stage){expect(stage.registryIds.sort()).toEqual(['resource-a','resource-b']);expect(stage.incidentIds).toHaveLength(2);}else expect(pendingLedger||!!fault&&fault!=='throw_once').toBe(true);
    const sourceAlert=await connection.model<AlertEntity>(AlertEntity.name).findOne({tenantId,cameraId:'resource-b',type:'camera_health'}).lean().exec();
    expect(sourceAlert?.severity).toBe('low');expect(sourceAlert?.cameraId).toBe('resource-b');expect(await rows().countDocuments({tenantId,kind:'health-create-admission'})).toBe(1);
    return {stage:stage!,monitor,delivery,evaluation,sample,transitions,faultCount,foreignChecked,staleEvidence,staleCheck,setObserved:(value:'ready'|'not_ready'|'unknown')=>{observed=value;}};
  }
  /** Real SOURCE, Ledger task/overdue writer, authenticated receipt and native pin; IAM/kernel/work are explicit synthetic fixture boundaries. */
  async function ledgerStage(timerEnabled=false,preopened=false,fault?:'wrong_input'|'wrong_operation'|'withdrawn_policy'|'changed_parent'){
    if(!preopened){ledgerTimerEnabled=timerEnabled;await setup('named_location','duration','ledger');}
    if(!ledgerRuntime)throw new Error('fixture_ledger_runtime_missing');
    const ports=(ledgerRuntime as any).ledgerSourceOwners();if(!ports.reader||!ports.registrar||!ports.evaluation)throw new Error('fixture_ledger_owner_missing');
    ledgerDbName=`i3_ledger_join_${randomUUID().replaceAll('-','')}`;ledgerConnection=await createConnection(uri!,{dbName:ledgerDbName}).asPromise();await useOwnedDriverSessions(ledgerConnection,ledgerDbName,/^i3_ledger_join_[a-f0-9]{32}$/);
    const l=ledgerConnection;
    await l.model(OperationsLedgerEventEntity.name,OperationsLedgerEventSchema).createIndexes();
    await l.model(OperationsLedgerOutboxEventEntity.name,OperationsLedgerOutboxEventSchema).createIndexes();
    await l.model(OperationsLedgerSettingsEntity.name,OperationsLedgerSettingsSchema).createIndexes();
    await l.model(OperationsAuditLogEntity.name,OperationsAuditLogSchema).createIndexes();
    await l.model(OperationsEscalationEntity.name,OperationsEscalationSchema).createIndexes();
    await l.model(OperationsTaskWorkflowEntity.name,OperationsTaskWorkflowSchema).createIndexes();
    await l.model(OperationsAlertTriageTenantFenceEntity.name,OperationsAlertTriageTenantFenceSchema).createIndexes();
    await l.model(OperationsAlertTriageTransitionEntity.name,OperationsAlertTriageTransitionSchema).createIndexes();
    const events=l.model<any>(OperationsLedgerEventEntity.name),outbox=l.model<OperationsLedgerOutboxEventEntity>(OperationsLedgerOutboxEventEntity.name),settings=l.model<any>(OperationsLedgerSettingsEntity.name),
      audits=l.model<any>(OperationsAuditLogEntity.name),escalations=l.model<any>(OperationsEscalationEntity.name),workflows=l.model<any>(OperationsTaskWorkflowEntity.name),
      fences=l.model<any>(OperationsAlertTriageTenantFenceEntity.name),projections=l.model<any>(OperationsAlertTriageTransitionEntity.name);
    const workspace=new AlertsWorkspaceStore(connection.model(AlertTriageGenerationEntity.name) as never,connection.model(AlertIncidentEntity.name) as never,
      connection.model(AlertTriageReceiptEntity.name) as never,connection.model(AlertPreferenceEntity.name) as never,connection.model(AlertPreferenceReceiptEntity.name) as never,
      connection.model(ALERTS_OUTBOX_MODEL) as never);
    const incident=(await state()).facts.find(f=>f.kind==='rule')?.incidentId;if(!incident)throw new Error('fixture_native_parent_missing');
    const triage=new AlertsTriageService(connection.model(AlertIncidentEntity.name) as never,connection.model(AlertTriageReceiptEntity.name) as never,
      connection.model(AlertTriageGenerationEntity.name) as never,connection.model(ALERTS_OUTBOX_MODEL) as never,workspace,materializer);
    await triage.transition({tenantId,incidentId:incident,actorId:'fixture-operator',allowedCameraIds:[registryId],targetStatus:'acknowledged',expectedVersion:0,idempotencyKey:'ledger-triage'});
    const triageReceipt=await connection.model<AlertTriageReceiptEntity>(AlertTriageReceiptEntity.name).findOne({tenantId,idempotencyKey:'ledger-triage'}).lean().exec();
    const triageEvent=AlertTriageEventSchema.parse(triageReceipt?.event);if(!triageEvent.opening)throw new Error('fixture_real_triage_missing');
    expect(triageEvent.opening.openingAlertId).toBe(ruleEpisodeEventId(opening.open,'open'));
    expect(triageEvent.opening.sourceEventId).toBe(opening.open.sourceEventId);
    expect(triageEvent.opening.openingAlertId).not.toBe(triageEvent.opening.sourceEventId);
    const projection=new AlertsTriageProjectionService(projections as never,fences as never,new OperationsLedgerService({} as never));
    await projection.project({tenantId,internalToken:'fixture-token',body:triageEvent});
    const actions=['assign','accept','attend','resolve','verify','reopen'];
    const taskPolicy={revision:'r1',attendanceDueMs:60000,acceptanceDueMs:1,escalationRoleId:'role-supervisor',
      transitionRoles:Object.fromEntries(actions.map(action=>[action,['supervisor']])),evidenceKinds:Object.fromEntries(actions.map(action=>[action,['recordingId']]))};
    await settings.create({tenantId,enabled:true,enabledSiteIds:[],rulePacks:[],updatedBy:'fixture'});
    const domain=Object.assign(Object.create(OperationsLedgerDomainService.prototype),{eventModel:events,auditModel:audits,outboxModel:outbox,settingsModel:settings,
      escalationModel:escalations,workflows,escalationRoleActive:jest.fn().mockResolvedValue(true),staffAssigneesEligible:jest.fn().mockResolvedValue(true)}) as OperationsLedgerDomainService;
    await domain.writeTaskPolicy({tenantId,actorId:'fixture-admin',actorRole:'supervisor',commandId:'ledger-policy',expectedRevision:null,workflowId:'north',name:'North',cameraIds:[registryId],allowedCameraIds:[registryId],policy:taskPolicy});
    const frameId=opening.open.sourceEventId;
    const originalSnapshot=PolicyCandidateSnapshotSchema.parse((await rows().findOne({...sourceScope(),kind:'i4.policy-candidates',key:sourceOrigin.causalActionId}).lean().exec())?.data);
    expect(originalSnapshot.candidates).toEqual(expect.arrayContaining([expect.objectContaining({policyId:selected.policyId,revision:selected.revision,policyHash:policyHash(selected)})]));
    await events.collection.insertOne({id:'ledger-event',idempotencyKey:'seed-ledger-event',tenantId,siteId:'site-a',areaId:'area',registryId,cameraId:registryId,
      sourceEventIds:[frameId],ruleId:'native-rule',rulePackId:'pack',title:'Synthetic upstream event',plainLanguageIssue:'fixture',limitation:'fixture',status:'open',
      occurredAt:new Date(),evidenceHealth:{},evidenceRefs:{},financialBasisStatus:'unknown',priority:'medium',version:1,incidentLocked:false} as any);
    const assignment=await domain.assignStaffTask(tenantId,{decisionId:'fixture-decision',registryId,sourceEventId:frameId,workflowId:'north',revision:'r1',ownerId:'fixture-staff'}) as {taskCycleId:string};
    await new Promise(resolve=>setTimeout(resolve,5));
    kernelSpy=jest.spyOn(kernelClock,'readKernelClockSample').mockImplementation(async()=>{const ms=new Date().getTime(),ns=BigInt(ms)*1000000n;return {version:1,state:'synchronized',bootId:'11111111-2222-4333-8444-555555555555',realtimeNs:String(ns),monotonicBeforeNs:String(ns),monotonicAfterNs:String(ns+1000n),maxErrorUs:500,precisionUs:1,resolutionNs:1000};});
    expect((await domain.runAcceptanceDueTasks({tenantId,limit:10})).emitted).toBe(1);
    const overdue=await outbox.findOne({tenantId,eventType:'operations.ledger.task.acceptance-overdue.v1'}).lean().exec();
    expect(overdue?.envelope).toMatchObject({taskCycleId:assignment.taskCycleId,taskPolicyRevision:'r1',clockProof:expect.any(Object)});
    tokenDir=mkdtempSync(join(tmpdir(),'i3-ledger-token-'));writeFileSync(join(tokenDir,'token'),'fixture-ledger-token');process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE=join(tokenDir,'token');process.env.LEDGER_FACT_RESERVATIONS_ENABLED='true';
    const receiver=new AlertsLedgerFactsService(materializer,new AlertsIncidentJournalService(connection.model(AlertsIncidentJournalEntity.name) as never,connection.model(AlertsIncidentJournalCursorEntity.name) as never),workspace);
    const sender=new LedgerFactDispatcher(outbox as never,projections as never);
    Reflect.set(sender,'client',{send:(_pattern:unknown,request:any)=>from((async()=>{receiver.authorizeLedgerFact(request.internalToken);return receiver.accept(request.body);})()),close:()=>undefined});
    for(let i=0;i<4;i++)await sender.dispatchOne(new Date(new Date().getTime()+1000));await sender.onModuleDestroy();
    expect(await rows().countDocuments({tenantId,kind:'i3.ledger-deadline-receipt'})).toBe(1);
    await rows().collection.createIndex(I4_PENDING_INDEX_KEYS,{name:I4_PENDING_INDEX,partialFilterExpression:I4_PENDING_INDEX_PARTIAL});
    const registration=new LedgerDeadlineRegistrationDispatcher(connection,ports.reader,ports.registrar);
    expect(await registration.tick(new Date(new Date().getTime()+1000))).toBe(true);
    const stored=await rows().findOne({tenantId,policyId:selected.policyId,kind:'i3.ledger-historical-evidence'}).lean().exec();if(!stored)throw new Error('fixture_ledger_registration_missing');
    const originalPoint=stored.data.fact,originalParentHash=stored.data.parentFactHash;
    const n1=await native.fresh(preopened?74000:1020);now=Math.max(now,new Date().getTime()+1000);const evaluation=new LedgerDeadlineEvaluationDispatcher(new AlertsOutboxStore(connection.model(ALERTS_OUTBOX_MODEL) as never),ports.evaluation);
    let faultApplied=false;const realRefresh=nativeEvidence.refreshForLedgerInSession.bind(nativeEvidence);
    const faultSpy=fault?jest.spyOn(nativeEvidence,'refreshForLedgerInSession').mockImplementation(async(tx,evidence)=>{
      await realRefresh(tx,evidence);faultApplied=true;
      if(fault==='changed_parent'){
        const changed=await rows().updateOne({tenantId,policyId:selected.policyId,kind:'verified-fact',key:stored.data.parentFactId},{$set:{'data.originalSeverity':'critical'}},{session:tx.session});
        if(changed.modifiedCount!==1)throw new Error('fixture_ledger_parent_fault_missing');return;
      }
      if(fault==='withdrawn_policy'){
        const changed=await rows().updateOne({tenantId,policyId:selected.policyId,kind:'head',key:'head'},{$set:{'data.enabled':false}},{session:tx.session});
        if(changed.modifiedCount!==1)throw new Error('fixture_ledger_withdrawal_missing');return;
      }
      const lease=(Reflect.get(nativeEvidence,'issued') as WeakMap<object,any>).get(evidence);
      if(!lease?.incomingLedger||!lease.ledgerOperation)throw new Error('fixture_ledger_lease_missing');
      if(fault==='wrong_input')lease.incomingLedger={...lease.incomingLedger,fact:{...lease.incomingLedger.fact,id:'foreign-ledger-fact'}};
      if(fault==='wrong_operation')lease.ledgerOperation={...lease.ledgerOperation,ledgerFactId:'foreign-ledger-fact'};
    }):undefined;
    const actualExecute=ports.evaluation.execute.bind(ports.evaluation);let ledgerFailure:'operation_unavailable'|'native_unavailable'|'evaluation_unavailable'|'other'|'held'|undefined,ledgerFrame:'evaluation'|'native'|'operation'|'none'='none',ledgerPhase:'snapshot'|'duplicate'|'prepare'|'slot'|'pin'|'consume'|'other'='other',ledgerDetail:unknown;
    const ledgerProbe=jest.spyOn(ports.evaluation,'execute').mockImplementation(async(...args)=>{try{const result=await actualExecute(...args);if(result.status!=='accepted'&&result.status!=='duplicate')ledgerFailure='held';return result;}
      catch(error){const message=error instanceof Error?error.message:'';ledgerFailure=message.includes('prepared_policy_operation_unavailable')?'operation_unavailable':message.includes('native_policy_runtime_evidence_unavailable')?'native_unavailable':message.includes('ledger_source_evaluation_unavailable')?'evaluation_unavailable':'other';const stack=error instanceof Error?error.stack??'':'';ledgerFrame=stack.includes('ledger-source-evaluation.ts')?'evaluation':stack.includes('native-policy-runtime-evidence.ts')?'native':stack.includes('prepared-policy-operation.ts')?'operation':'none';const found=stack.match(/ledger-source-evaluation\.ts:(\d+):/);const line=found?Number(found[1]):0;ledgerPhase=line>=19&&line<=25?'snapshot':line>=26&&line<=29?'duplicate':line>=30&&line<=32?'prepare':line>=33&&line<=48?'slot':line>=49&&line<=53?'pin':line>=54&&line<=75?'consume':'other';
        const name=error instanceof Error&&['Error','TypeError','ZodError','ServiceUnavailableException','MongoServerError'].includes(error.name)?error.name:'other';
        const code=error&&typeof error==='object'?Reflect.get(error,'code'):undefined,issues=error&&typeof error==='object'?Reflect.get(error,'issues'):undefined;
        const paths=Array.isArray(issues)?issues.slice(0,16).map(issue=>Array.isArray(issue?.path)?issue.path.slice(0,12).map((part:unknown)=>typeof part==='string'&&/^[A-Za-z0-9_]{1,64}$/.test(part)?part:typeof part==='number'&&Number.isSafeInteger(part)?part:'other'):[]):[];
        const frames=(stack.match(/(?:ledger-source-evaluation|native-policy-runtime-evidence|prepared-policy-operation|response-policy-evaluator|response-policy\.service|configured-policy-progress)\.ts:\d+:\d+/g)??[]).slice(0,8);
        ledgerDetail={name,...(typeof code==='number'&&Number.isSafeInteger(code)?{mongoCode:code}:{}),paths,frames};throw error;}});
    try{expect(await evaluation.tick(new Date(new Date().getTime()+1000))).toBe(true);}finally{ledgerProbe.mockRestore();faultSpy?.mockRestore();}
    if(fault){expect(faultApplied).toBe(true);expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'external-receipt',key:originalPoint.id,'data.status':'accepted'})).toBe(0);
      expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'stage'})).toBe(0);expect(await jobs().countDocuments({tenantId})).toBe(0);throw new Error('fixture_ledger_fault_held');}
    const stageRecord=await rows().findOne({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'stage'}).lean().exec();
    if(!stageRecord)try{capturePrivateFixtureDiagnostic('ledger-evaluation',{kind:'ledger-evaluation-refusal-v1',code:ledgerFailure??'no_result',frame:ledgerFrame,phase:ledgerPhase,detail:ledgerDetail});}catch{/* Preserve the actual missing-stage assertion. */}
    const stage=ActionableFactSchema.parse(stageRecord?.data);
    const ledgerOperation=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.operation.purpose':'ledger_source_evaluation'}).lean().exec();
    expect(ledgerOperation?.data.operation.nativeParentFactHash).toBe(originalParentHash);
    expect(ledgerOperation?.data.operation.nativeCurrentParentFactHash).not.toBe(originalParentHash);
    const retained=await state(),evidence=await nativeEvidence.prepare({policy:selected,state:retained,now}),proofs=nativeEvidence.ledgerLineageProofsFor(evidence),proof=proofs.get(originalPoint.id);
    expect(proof?.roots).toContain(frameId);expect(proof?.roots).toContain(n1);expect(proof?.currentParentHash).toBe(ledgerOperation?.data.operation.nativeCurrentParentFactHash);
    const independent={...selected,stages:[{...selected.stages[0],condition:{kind:'corroboration' as const,selectorIds:['crowd','miss'],ordered:false,independent:true,withinMs:120000}}]};
    expect(evaluateResponsePolicy(independent,{...retained,stages:{}},now,new Map(),proofs).decisions).toEqual([]);
    // Set the fixture clock boundary before the real capture so the current pin does not age during setup.
    const n2Offset=Math.max(preopened?75000:2020,new Date().getTime()+1500-start);
    const n2=await native.fresh(n2Offset);
    const advanced=await nativeEvidence.prepare({policy:selected,state:await state(),now});
    expect(nativeEvidence.ledgerLineageProofsFor(advanced).get(originalPoint.id)?.roots).toContain(n2);
    const realAuthority=Reflect.get(ledgerRuntime,'ledgerEvidence') as import('./ledger-historical-authority').LedgerHistoricalAuthority;
    const pointInput=await realAuthority.prepareKey(selected,stored.key);if(!pointInput||advanced.inputs.length!==1)throw new Error('fixture_ledger_lineage_missing');
    expect(realAuthority.lineageProof(pointInput,[{...advanced.inputs[0],fact:{...advanced.inputs[0].fact,episodeId:'foreign-episode'}}])).toBeNull();
    expect(await ports.evaluation.execute(tenantId,selected.policyId,stored.key)).toMatchObject({status:'duplicate'});
    expect((await registration.tick(new Date(new Date().getTime()+31000)))).toBe(false);
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'i3.ledger-historical-evidence'})).toBe(1);
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'verified-fact','data.kind':'ledger_overdue'})).toBe(1);
    return {stage,evaluation,n2};
  }
  /** The real scheduler acts only once the persisted due slot is due. */
  async function advanceToPersistedTimerDue(value:CaseState){
    const due=await rows().findOne({tenantId,policyId:selected.policyId,kind:'i3.timer-due',key:value.id}).lean().exec();
    if(!due||!Number.isSafeInteger(due.data?.dueAt))throw new Error('fixture_timer_due_missing');
    expect(due.data).toMatchObject({status:'pending',tenantId,policyId:selected.policyId,caseId:value.id,caseVersion:value.version,
      timerGeneration:value.timerGeneration,dueAt:value.dueAt,attemptGeneration:0});
    now=Math.max(now,due.data.dueAt);
  }
  async function duration(scheduleBeforeFinal=false){await native.fresh(1020);await native.fresh(2020);
    const diagnose=scheduleBeforeFinal&&process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true';
    let prior:any,dueAt:number|undefined,finalOffset=3020;
    if(diagnose){prior=await native.model('MeasurementRuleCheckpoint').findOne({tenantId,registryId,ruleId:'native-rule'}).lean().exec();dueAt=(await state()).dueAt;}
    if(scheduleBeforeFinal){
      const due=(await state()).dueAt;if(typeof due!=='number'||!Number.isSafeInteger(due)||due-start>300000)throw new Error('fixture_timer_due_missing');
      // Keep genuine observations within the configured 2-second continuity gap while the persisted timer matures.
      for(let offset=3020;offset<due-start;offset+=1000)await native.fresh(offset);
      await advanceToPersistedTimerDue(await state());
    }
    finalOffset=scheduleBeforeFinal?Math.max(3020,now-start):3020;await native.fresh(finalOffset);
    await timerWithWitness(diagnose);
    const row=await rows().findOne({tenantId,kind:'actionable','data.kind':'stage'}).lean().exec();
    if(!row&&diagnose)try{
      const current=await state(),after=await native.model('MeasurementRuleCheckpoint').findOne({tenantId,registryId,ruleId:'native-rule'}).lean().exec() as any;
      const oldRun=prior?.checkpoint?.predicates?.[0]?.run,newRun=after?.checkpoint?.predicates?.[0]?.run;
      const oldThrough=Date.parse(oldRun?.confirmedThrough),newSince=Date.parse(newRun?.positiveSince),newThrough=Date.parse(newRun?.confirmedThrough);
      const due=await rows().findOne({tenantId,policyId:selected.policyId,kind:'i3.timer-due',key:current.id}).lean().exec();
      capturePrivateFixtureDiagnostic('duration',{kind:'duration-stage-witness-v1',dueExisted:Number.isSafeInteger(dueAt),dueReached:Number.isSafeInteger(dueAt)&&now>=dueAt!,
        policyMaxGapMs:selected.maxGapMs,finalOffsetMs:finalOffset,priorToFinalGapMs:Number.isFinite(oldThrough)?start+finalOffset-oldThrough:null,
        priorRunGeneration:Number.isSafeInteger(oldRun?.generation)?oldRun.generation:null,finalRunGeneration:Number.isSafeInteger(newRun?.generation)?newRun.generation:null,
        finalRunState:['sampled_true','broken'].includes(newRun?.state)?newRun.state:'other',finalContinuityMs:Number.isFinite(newSince)&&Number.isFinite(newThrough)?newThrough-newSince:null,
        caseActive:current.status==='active',caseFacts:current.facts.length,duePending:due?.data?.status==='pending',stageMissing:true});
    }catch{try{capturePrivateFixtureDiagnostic('duration',{kind:'duration-stage-witness-v1',probeUnavailable:true});}catch{/* Preserve the original assertion. */}}
    if(!row)throw new Error('fixture_stage_missing');return ActionableFactSchema.parse(row.data);}
  function trigger(fact:{id:string;kind:string;registryIds:string[]}){const transitionId=`policy-${fact.kind==='reminder'?'reminder':'stage'}:${ruleEpisodeHash([tenantId,fact.id])}`;
    return {version:1 as const,tenantId,causalActionId:transitionId,kind:fact.kind==='reminder'?'reminder' as const:'scheduled_transition' as const,transitionId,registryIds:fact.registryIds};}
  async function resolveWithWitness(actual:Parameters<NotificationDecisionsService['resolve']>[0],name:'resolution-resolve'|'staff-resolution-resolve'|'direct-resolution-resolve'|'staff-two-resolution-resolve'){
    const probing=process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true',configured=probing?Reflect.get(notifications,'configured'):undefined;
    const phaseErrors:Array<{phase:string;error:unknown}>=[],restores:Array<()=>void>=[];
    const safeError=(value:unknown,depth=0):unknown=>{
      if(value===null)return {type:'null'};const type=typeof value;
      if(type==='string')return {type,value:(value as string).slice(0,8192)};
      if(type==='number'||type==='boolean'||type==='undefined')return {type,...(type==='undefined'?{}:{value})};
      if(type!=='object'&&type!=='function')return {type};if(depth>=2)return {type:'depth_limit'};
      const result:Record<string,unknown>={type};
      for(const key of ['name','code','status','statusCode','message','stack','cause','response']){
        let field:PropertyDescriptor|undefined;try{field=Object.getOwnPropertyDescriptor(value as object,key);}catch{result[key]={descriptorUnavailable:true};continue;}
        if(!field)continue;if(!('value' in field)){result[key]={accessor:true};continue;}const v:unknown=field.value;
        if(key==='cause'||key==='response')result[key]=safeError(v,depth+1);
        else if(typeof v==='string')result[key]=v.slice(0,key==='stack'?8192:1024);
        else if(typeof v==='number'&&Number.isFinite(v)||typeof v==='boolean'||v===null)result[key]=v;
      }return result;
    };
    let serializerSelfCheck=true;
    if(probing){let calls=0;const hostile:Record<string,unknown>={code:'fixture-code'};
      Object.defineProperty(hostile,'message',{get(){calls++;throw new Error('fixture_getter_invoked');}});
      hostile.toString=()=>{calls++;throw new Error('fixture_stringify_invoked');};hostile.cause=hostile;
      const sample=safeError(hostile) as {type?:unknown;code?:unknown;message?:{accessor?:unknown};cause?:{cause?:{type?:unknown}}};
      const primitive=safeError('fixture-primitive') as {type?:unknown;value?:unknown};
      serializerSelfCheck=calls===0&&sample.type==='object'&&sample.code==='fixture-code'&&sample.message?.accessor===true&&sample.cause?.cause?.type==='depth_limit'&&
        primitive.type==='string'&&primitive.value==='fixture-primitive';
    }
    let configuredInvoked=false,probeUnavailable=probing&&!configured;
    if(configured){const recipients=Reflect.get(configured,'recipients');
      for(const [owner,method,phase] of [[configured,'resolve','resolve'],[configured,'prepare','prepare'],[recipients,'resolve','recipient'],[configured,'consume','consume']] as const){
        if(!owner){probeUnavailable=true;continue;}const original=Reflect.get(owner,method);if(typeof original!=='function'){probeUnavailable=true;continue;}
        const descriptor=Object.getOwnPropertyDescriptor(owner,method);let installed=false;
        try{installed=Reflect.set(owner,method,async function(this:unknown,...args:unknown[]){
          if(phase==='resolve')configuredInvoked=true;try{return await Reflect.apply(original,this,args);}catch(error){
            if(phaseErrors.length<4)phaseErrors.push({phase,error:safeError(error)});throw error;}});}catch{/* Leave the real owner unmodified. */}
        if(!installed){probeUnavailable=true;continue;}
        restores.push(()=>{try{if(descriptor)Object.defineProperty(owner,method,descriptor);else Reflect.deleteProperty(owner,method);}catch{/* Do not replace the real result. */}});
      }
    }
    let resolved:Awaited<ReturnType<NotificationDecisionsService['resolve']>>;
    try{resolved=await notifications.resolve(actual);}finally{for(const restore of restores.reverse())restore();}
    if(resolved.status!=='resolved'&&probing)try{capturePrivateFixtureDiagnostic(name,{kind:`${name}-rejection-v1`,configuredInvoked,probeUnavailable,serializerSelfCheck,resolution:resolved,phaseErrors});}catch{/* Preserve original assertion. */}
    if(probing)expect(serializerSelfCheck).toBe(true);
    return resolved;
  }
  async function queue(fact:Parameters<typeof trigger>[0],diagnostic?:'dispatch'|'health-resolve'|'ledger-resolve'){const actual=trigger(fact);
    const probing=(diagnostic==='health-resolve'||diagnostic==='ledger-resolve')&&process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true';
    const configured=probing?Reflect.get(notifications,'configured'):undefined;
    let originalDescriptor:PropertyDescriptor|undefined,reason:unknown,configuredResolveInvoked=false;
    if(configured){const original=Reflect.get(configured,'resolve');if(typeof original!=='function')throw new Error('fixture_health_resolve_probe_unavailable');
      originalDescriptor=Object.getOwnPropertyDescriptor(configured,'resolve');Reflect.set(configured,'resolve',async(...args:unknown[])=>{configuredResolveInvoked=true;try{return await Reflect.apply(original,configured,args);}catch(error){reason=error;throw error;}});}
    else if(probing)throw new Error('fixture_health_resolve_probe_unavailable');
    let ledgerHorizon:unknown,restoreLedgerHorizon:(()=>void)|undefined;
    if(probing&&diagnostic==='ledger-resolve'){
      const writer=native.writer,method=Reflect.get(writer,'authorizeRuleActionablePin'),descriptor=Object.getOwnPropertyDescriptor(writer,'authorizeRuleActionablePin');
      if(typeof method!=='function')throw new Error('fixture_ledger_horizon_probe_unavailable');
      Reflect.set(writer,'authorizeRuleActionablePin',async(...args:unknown[])=>{
        const horizon=await Reflect.apply(method,writer,args),at=Date.now();
        if(typeof horizon==='number'&&horizon<=at){try{
          const session=args[0] as ClientSession,operation=args[1] as {tenantId:string},heads=args[2] as Array<any>,history=args[3] as unknown[];
          const bounds:Array<{assignmentExpired:boolean;configuredExpired:boolean;captureExpired:boolean;unknown:boolean}>=[];
          for(const checkpoint of heads){const row=await native.model('MeasurementConfigProjectionEntity').findOne({tenantId:operation.tenantId,registryId:checkpoint.registryId}).session(session).lean().exec() as any;
            const rule=row?.projection?.rules?.find((value:any)=>value.ruleId===checkpoint.ruleId&&value.ruleRevisionId===checkpoint.ruleRevisionId);
            for(const source of checkpoint.sources){const clock=await native.model('MeasurementCaptureClock').findOne({tenantId:operation.tenantId,eventId:source.eventId}).session(session).lean().exec() as any;
              const inbox=await native.model('MeasurementInbox').findOne({tenantId:operation.tenantId,eventId:source.eventId,publisherId:source.publisherId,payloadHash:source.payloadHash}).session(session).lean().exec() as any;
              const challenge=CaptureClockChallengeSchema.safeParse(clock?.challenge),receipt=CaptureClockReceiptSchema.safeParse(inbox?.captureClockReceipt);
              const binding=row?.projection?.bindings?.find((value:any)=>value.measurementBindingId===source.measurementBindingId),assignment=challenge.success?Date.parse(challenge.data.fence.expiresAt):NaN,configured=Date.parse(source.configuredEvaluationExpiresAt),capture=receipt.success?receipt.data.capturedAt:NaN,age=rule?.evaluationPolicy?.maxAgeMs,freshness=binding?.freshnessThresholdSeconds;
              bounds.push({assignmentExpired:Number.isFinite(assignment)&&assignment<=at,configuredExpired:Number.isFinite(configured)&&configured<=at,
                captureExpired:Number.isFinite(capture)&&Number.isFinite(age)&&Number.isFinite(freshness)&&capture+Math.min(age,freshness*1000)<=at,
                unknown:![assignment,configured,capture,age,freshness].every(Number.isFinite)});
            }}
          ledgerHorizon={horizon,issuedAt:at,activeHeads:heads.length,historicalCuts:history?.length??0,bounds};
        }catch(error){ledgerHorizon={probeUnavailable:true,probeError:error instanceof Error&&error.name==='MissingSchemaError'?'missing_schema':error instanceof TypeError?'type_error':'other'};}}return horizon;
      });
      restoreLedgerHorizon=()=>{if(descriptor)Object.defineProperty(writer,'authorizeRuleActionablePin',descriptor);else Reflect.deleteProperty(writer,'authorizeRuleActionablePin');};
    }
    const phaseErrors:Array<{phase:string;name:string;message:string;stack?:string}>=[],phaseRestores:Array<()=>void>=[];
    if(configured&&diagnostic==='ledger-resolve'){
      const recipients=Reflect.get(configured,'recipients');
      for(const [owner,method,phase] of [[configured,'prepare','prepare'],[recipients,'resolve','recipient'],[configured,'consume','consume']] as const){
        if(!owner)continue;const original=Reflect.get(owner,method);if(typeof original!=='function')continue;
        const descriptor=Object.getOwnPropertyDescriptor(owner,method);Reflect.set(owner,method,async(...args:unknown[])=>{try{return await Reflect.apply(original,owner,args);}catch(error){
          if(phaseErrors.length<3)phaseErrors.push(error instanceof Error?{phase,name:error.name,message:error.message,stack:error.stack}:{phase,name:'non_error',message:''});throw error;}});
        phaseRestores.push(()=>{if(descriptor)Object.defineProperty(owner,method,descriptor);else Reflect.deleteProperty(owner,method);});
      }
    }
    let resolution:Awaited<ReturnType<NotificationDecisionsService['resolve']>>;
    try{resolution=await notifications.resolve(actual);}finally{restoreLedgerHorizon?.();for(const restore of phaseRestores.reverse())restore();if(configured){if(originalDescriptor)Object.defineProperty(configured,'resolve',originalDescriptor);else Reflect.deleteProperty(configured,'resolve');}}
    if(resolution.status!=='resolved'&&diagnostic==='health-resolve')capturePrivateFixtureDiagnostic('health',{kind:'health-resolve-rejection-v1',resolution,
      exceptionClass:reason instanceof Error?reason.name:'non_error',message:reason instanceof Error?reason.message:String(reason),stack:reason instanceof Error?reason.stack:undefined});
    if(resolution.status!=='resolved'&&diagnostic==='ledger-resolve'&&probing)capturePrivateFixtureDiagnostic('ledger-resolve',{kind:'ledger-resolve-rejection-v1',configuredResolveInvoked,resolution,phaseErrors,ledgerHorizon,
      exceptionClass:reason instanceof Error?reason.name:'non_error',message:reason instanceof Error?reason.message:String(reason),stack:reason instanceof Error?reason.stack:undefined});
    expect(resolution.status).toBe('resolved');
    const delivery=diagnostic==='dispatch'&&process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true'?Reflect.get(notifications,'delivery'):undefined;
    const methods=['lookupIntent','withPreparedAdmission','enqueueIntentInSession'] as const,originals=new Map<string,PropertyDescriptor|undefined>();
    const errors:Array<{method:string;name:string;message:string;stack?:string}>=[];
    if(diagnostic==='dispatch'&&process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true'&&!delivery)throw new Error('fixture_dispatch_probe_unavailable');
    if(delivery){for(const method of methods){const original=Reflect.get(delivery,method);if(typeof original!=='function')throw new Error('fixture_dispatch_probe_unavailable');
      originals.set(method,Object.getOwnPropertyDescriptor(delivery,method));Reflect.set(delivery,method,async(...args:unknown[])=>{try{return await Reflect.apply(original,delivery,args);}catch(error){
        if(errors.length<16)errors.push(error instanceof Error?{method,name:error.name,message:error.message,stack:error.stack}:{method,name:'non_error',message:''});throw error;}});}}
    let dispatched:Awaited<ReturnType<NotificationDecisionsService['dispatch']>>;
    try{dispatched=await notifications.dispatch(actual);}finally{if(delivery)for(const [method,descriptor] of originals){if(descriptor)Object.defineProperty(delivery,method,descriptor);else Reflect.deleteProperty(delivery,method);}}
    const job=await jobs().findOne({tenantId,status:'queued'}).sort({_id:-1}).lean().exec();if(!job){if(diagnostic==='dispatch'){const scope={tenantId,policyId:occurrencePolicyId(occurrenceId(actual))};
      const decisions=await rows().find({...scope,kind:'i4.decision'}).lean().exec(),routes=await rows().find({...scope,kind:'i4.route'}).lean().exec();
      capturePrivateFixtureDiagnostic(diagnostic,{dispatch:dispatched,errors,decisions:decisions.map(row=>({status:row.data?.status,reason:row.data?.reason})),routes:routes.map(row=>({status:row.data?.status}))});}
      throw new Error('fixture_queued_job_missing');}return job;}
  function provider(send=jest.fn(async()=>({providerMessageId:'fixture-only-provider-id'}))){
    const execution=new ConfiguredProviderExecution(connection,current,routes,routing,operations,historical);providerOwner=execution;
    nativeOutbox.registerI4ProviderExecutionOwner(execution);nativeOutbox.registerI4AttemptGuard(job=>execution.assess(job));
    nativeOutbox.registerAdapter({channel:'email',provider:'smtp',send},{supportsProviderIdempotency:false});return send;
  }
  afterEach(async()=>{
    wall?.mockRestore();
    visitReader?.onModuleDestroy();visitReader=undefined;visitSources=undefined;visitBindings=undefined;visitAuthority=undefined;visitCapability=undefined;delete process.env.I3_VISIT_PATH_QUALIFIED;fixtureMountedCounts?.analytics.onModuleDestroy();fixtureMountedCounts=undefined;fixturePredicateRuntime=undefined;kernelSpy?.mockRestore();kernelSpy=undefined;if(ledgerConnection){if(ledgerConnection.name!==ledgerDbName||!/^i3_ledger_join_[a-f0-9]{32}$/.test(ledgerConnection.name))throw new Error('foreign ledger cleanup refused');try{await ledgerConnection.getClient().db(ledgerDbName!).dropDatabase();}finally{driverSessionSpies.get(ledgerConnection)?.mockRestore();driverSessionSpies.delete(ledgerConnection);await ledgerConnection.close();ledgerConnection=undefined;}}if(tokenDir){if(!tokenDir.startsWith(join(tmpdir(),'i3-ledger-token-')))throw new Error('foreign token cleanup refused');unlinkSync(join(tokenDir,'token'));rmdirSync(tokenDir);tokenDir=undefined;}ledgerRuntime?.onModuleDestroy();ledgerRuntime=undefined;
    restoreResolutionProbe?.();restoreResolutionProbe=undefined;enqueueTimeSpy?.mockRestore();enqueueTimeSpy=undefined;nativeOutbox?.onModuleDestroy();operations?.onModuleDestroy();prepared?.onModuleDestroy();decision?.onModuleDestroy();iam?.onModuleDestroy();nativeEvidence?.onModuleDestroy();await topology?.onModuleDestroy();
    try{await closeNative();}finally{wall?.mockRestore();}
  });
  afterAll(async()=>{process.env=previous;jest.mocked(readKernelClockSample).mockReset();
    try{if(connection){try{if(connection.name!==dbName||!/^i4_runtime_alerts_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');await connection.getClient().db(dbName).dropDatabase();}finally{driverSessionSpies.get(connection)?.mockRestore();driverSessionSpies.delete(connection);await connection.close();}}}finally{for(const spy of driverSessionSpies.values())spy.mockRestore();driverSessionSpies.clear();}});

  it.each(['drawing','named_location'] as const)('takes a normally published %s through genuine native duration, scheduled cut and reminder into the guarded fake adapter',async kind=>{
    await setup(kind);const originalHash=opening.milestone.checkpoint.payloadHash,first=await duration(),latest=await native.model('MeasurementRuleCheckpoint').findOne({ruleId:'native-rule'}).lean().exec();
    expect(latest?.checkpoint.payloadHash).not.toBe(originalHash);const job=await queue(first),send=provider();await nativeOutbox.processDueJobs(new Date());
    expect(send).toHaveBeenCalledTimes(1);expect(await jobs().findById(job._id).lean().exec()).toMatchObject({status:'sent',providerAcceptanceState:'accepted'});
    const origin=await rows().findOne({tenantId,kind:'i4.policy-actionable-origin',key:first.id}).lean().exec();expect(origin?.data.source).toEqual(sourceOrigin);
    const sourceBefore=await rows().countDocuments({tenantId,kind:SOURCE_COMPLETION_KIND});
    await native.fresh(4020);await native.fresh(5020);await timer();
    const reminder=ActionableFactSchema.parse((await rows().findOne({tenantId,kind:'actionable','data.kind':'reminder'}).lean().exec())?.data);
    expect(trigger(reminder).causalActionId).not.toBe(sourceOrigin.causalActionId);await queue(reminder);await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(2);
    expect(await rows().countDocuments({tenantId,kind:SOURCE_COMPLETION_KIND})).toBe(sourceBefore);
    const cuts=await rows().find({tenantId,kind:'i4.configured-cut'}).lean().exec();expect(cuts).toHaveLength(2);
    expect(JSON.stringify(cuts)).not.toMatch(/qa-only@example|fixture@example|https?:|snapshotUrl/);
    const physical=await rows().find({tenantId,kind:'i4.actionable-operation','data.providerExecution':{$exists:true}}).lean().exec();
    expect(physical).toHaveLength(2);expect(physical.every(row=>row.data.state==='committed'&&!row.data.releasePending)).toBe(true);
    expect(await native.model('MeasurementRuleCheckpoint').countDocuments({currentActionablePin:{$exists:true}})).toBe(0);
  },180000);
  it('publishes a supported V2 native occurrence and runs SOURCE, progress, intent and result owners once',async()=>{
    await setup('drawing','occurrence',undefined,false,false,true);
    const action=await rows().findOne({tenantId,policyId:selected.policyId,kind:'actionable'}).lean().exec();
    const result=await rows().findOne({tenantId,policyId:selected.policyId,kind:'response-result-decision'}).lean().exec();
    const origin=await rows().findOne({tenantId,policyId:selected.policyId,kind:'i4.policy-actionable-origin'}).lean().exec();
    expect(action?.data.caseId).toBeTruthy();expect(action?.data.incidentIds).toEqual([expect.any(String)]);
    expect(result?.data.decisionId).toBe(action?.data.id);expect(origin?.data.parentId).toBe(action?.data.id);
    const admission=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.operation.purpose':'native_source_evaluation'}).lean().exec();
    expect(admission?.data.state).toBe('committed');expect(admission?.data.terminal.evaluationHash).toMatch(/^[a-f0-9]{64}$/);
    expect(await rows().countDocuments({tenantId,kind:'i4.intent'})).toBeGreaterThan(0);
    expect((await prepared.run(opening.receipt,opening.milestone.checkpoint.checkpointId,sourceOrigin,selected.policyId)).data.status).toBe('duplicate');
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'actionable'})).toBe(1);
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'response-result-decision'})).toBe(1);
    const actual={version:1 as const,tenantId,causalActionId:sourceOrigin.causalActionId,kind:'source_event' as const,
      triggerEventId:ruleEpisodeEventId(opening.open,'open'),registryIds:[registryId]};
    expect((await notifications.resolve(actual)).status).toBe('resolved');await notifications.dispatch(actual);
    const sealed=await new MongoNotificationDecisionStore(connection).transaction(tenantId,occurrenceId(actual),tx=>tx.get<any>('i4.intent','head'));
    const sourceReasons=sealed.cut.reasons.filter((reason:any)=>reason.sourceActionable).map((reason:any)=>reason.id);
    expect(sourceReasons.length).toBeGreaterThan(0);expect(sealed.cut.reasons.some((reason:any)=>reason.actionable?.id===action?.data.id)).toBe(true);
    expect(sealed.recipientCut.recipients).toHaveLength(1);expect(sealed.recipientCut.recipients[0].eligibleReasonIds).not.toContain(action?.data.id);
    expect(sealed.recipientCut.recipients[0].eligibleReasonIds.some((id:string)=>sourceReasons.includes(id))).toBe(true);
    const send=provider();await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    await notifications.resolve(actual);await notifications.dispatch(actual);await nativeOutbox.processDueJobs(new Date());
    expect(send).toHaveBeenCalledTimes(1);expect(await jobs().countDocuments()).toBe(1);
  });
  it('retains a V2 opening as held without acknowledging or multiplying progress on replay',async()=>{
    await setup('drawing','occurrence',undefined,false,false,true,true);
    const state=await rows().findOne({tenantId,policyId:selected.policyId,kind:'case'}).lean().exec();
    expect(state?.data.v2?.acceptedFacts).toHaveLength(1);
    const before=await rows().countDocuments({tenantId,kind:'i4.policy-progress-entry'});
    expect((await prepared.run(opening.receipt,opening.milestone.checkpoint.checkpointId,sourceOrigin,selected.policyId)).data.status).toBe('held');
    expect(await rows().countDocuments({tenantId,kind:'i4.policy-progress-entry'})).toBe(before);
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'actionable'})).toBe(0);
  });
  it('rejects replay when the candidate-created case progress is altered',async()=>{
    await setup('drawing','occurrence',undefined,false,false,true,false,true);
    const saved=await rows().findOne({tenantId,kind:'i4.policy-progress-result','data.identity.causalActionId':sourceOrigin.causalActionId,'data.identity.policyId':selected.policyId}).lean().exec();
    if(!saved)throw new Error('fixture_progress_missing');
    await rows().updateOne({_id:saved._id},{$set:{'data.caseId':'foreign-case'}});
    await expect(prepared.run(opening.receipt,opening.milestone.checkpoint.checkpointId,sourceOrigin,selected.policyId)).rejects.toThrow();
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'actionable'})).toBe(1);
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'response-result-decision'})).toBe(1);
  });
  it('keeps the mounted V2 capability unavailable before configured SOURCE cut qualification',async()=>{
    mountLedgerRuntime();expect(ledgerRuntime?.v2NativeOccurrenceCapability()).toBeUndefined();
  });
  it('holds the original SOURCE delivery when its V2 publication authority changes before the cut',async()=>{
    await setup('drawing','occurrence',undefined,false,false,true);
    await rows().updateOne({tenantId,policyId:selected.policyId,kind:'head',key:'head'},{$set:{'data.enabled':false}});
    const actual={version:1 as const,tenantId,causalActionId:sourceOrigin.causalActionId,kind:'source_event' as const,
      triggerEventId:ruleEpisodeEventId(opening.open,'open'),registryIds:[registryId]};
    expect((await notifications.resolve(actual)).status).toBe('held');expect(await jobs().countDocuments()).toBe(0);
  });
  it('delivers an original SOURCE with V2 only after the genuine native head advances',async()=>{
    await setup('drawing','occurrence',undefined,false,false,true,false,true);
    const initial=opening.milestone.checkpoint;await native.fresh(1020,12);
    const head=await native.model('MeasurementRuleCheckpoint').findOne({ruleId:'native-rule'}).lean().exec();
    expect(head?.checkpoint.decisionThrough).toBeGreaterThan(initial.decisionThrough);
    const actual={version:1 as const,tenantId,causalActionId:sourceOrigin.causalActionId,kind:'source_event' as const,
      triggerEventId:ruleEpisodeEventId(opening.open,'open'),registryIds:[registryId]};
    expect((await notifications.resolve(actual)).status).toBe('resolved');await notifications.dispatch(actual);
    const cut=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.operation.purpose':'configured_cut'}).lean().exec();
    expect(cut?.data.operation.heads[0].checkpointHash).toBe(head?.checkpoint.payloadHash);
    const send=provider();await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    await notifications.resolve(actual);await notifications.dispatch(actual);await nativeOutbox.processDueJobs(new Date());
    expect(send).toHaveBeenCalledTimes(1);expect(await jobs().countDocuments()).toBe(1);
  });
  it('delivers the original V2 SOURCE once after its native episode closes',async()=>{
    await setup('drawing','occurrence',undefined,false,false,true,false,true);
    const fact=await rows().findOne({tenantId,policyId:selected.policyId,kind:'verified-fact'}).lean().exec();if(!fact)throw new Error('fixture_opening_fact_missing');
    const factHash=policyHash(fact.data);await native.closeEpisode(2020);
    const actual={version:1 as const,tenantId,causalActionId:sourceOrigin.causalActionId,kind:'source_event' as const,
      triggerEventId:ruleEpisodeEventId(opening.open,'open'),registryIds:[registryId]};
    expect((await notifications.resolve(actual)).status).toBe('resolved');await notifications.dispatch(actual);
    const operation=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.operation.purpose':'configured_cut'}).lean().exec();
    expect(operation?.data.operation.heads).toEqual([]);expect(operation?.data.operation.immutableCuts).toHaveLength(1);
    const send=provider();await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    await notifications.resolve(actual);await notifications.dispatch(actual);await nativeOutbox.processDueJobs(new Date());
    expect(send).toHaveBeenCalledTimes(1);expect(await jobs().countDocuments()).toBe(1);
    expect(policyHash((await rows().findOne({tenantId,policyId:selected.policyId,kind:'verified-fact',key:fact.key}).lean().exec())?.data)).toBe(factHash);
  });
  it('admits a native SOURCE that closed before its first V2 progress and dispatches once',async()=>{
    await setup('drawing','occurrence',undefined,false,false,true,false,true,true);
    const admission=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.operation.purpose':'native_source_evaluation'}).lean().exec();
    expect(admission?.data.state).toBe('committed');expect(admission?.data.operation.heads).toEqual([]);expect(admission?.data.operation.immutableCuts).toHaveLength(1);
    const actual={version:1 as const,tenantId,causalActionId:sourceOrigin.causalActionId,kind:'source_event' as const,
      triggerEventId:ruleEpisodeEventId(opening.open,'open'),registryIds:[registryId]};
    expect((await notifications.resolve(actual)).status).toBe('resolved');await notifications.dispatch(actual);
    const send=provider();await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    await notifications.resolve(actual);await notifications.dispatch(actual);await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
  });
  it('does not commit V2 SOURCE progress when policy authority changes after its native pin',async()=>{
    const acquire=operations.acquire.bind(operations),spy=jest.spyOn(operations,'acquire').mockImplementation(async operation=>{
      const pin=await acquire(operation);
      if(operation&&typeof operation==='object'&&'purpose' in operation&&operation.purpose==='native_source_evaluation'&&'policyId' in operation&&typeof operation.policyId==='string')
        await rows().updateOne({tenantId,policyId:operation.policyId,kind:'head',key:'head'},{$set:{'data.enabled':false}});
      return pin;
    });
    try{await expect(setup('drawing','occurrence',undefined,false,false,true,false,true)).rejects.toThrow();
      expect(await rows().countDocuments({tenantId,kind:'response-result-decision'})).toBe(0);
      expect(await rows().countDocuments({tenantId,kind:'actionable'})).toBe(0);expect(await jobs().countDocuments()).toBe(0);
    }finally{spy.mockRestore();}
  });
  it('recovers a failed native SOURCE acquisition before accepting one retry',async()=>{
    const acquire=operations.acquire.bind(operations);let denied=false;
    const spy=jest.spyOn(operations,'acquire').mockImplementation(async operation=>{
      if(!denied&&operation&&typeof operation==='object'&&'purpose' in operation&&operation.purpose==='native_source_evaluation'){
        denied=true;throw new Error('fixture_native_pin_unavailable');
      }
      return acquire(operation);
    });
    try{await expect(setup('drawing','occurrence',undefined,false,false,true,false,true)).rejects.toThrow();}finally{spy.mockRestore();}
    expect(denied).toBe(true);expect(await rows().countDocuments({tenantId,kind:'response-result-decision'})).toBe(0);
    expect((await prepared.run(opening.receipt,opening.milestone.checkpoint.checkpointId,sourceOrigin,selected.policyId)).data.status).toBe('accepted');
    expect((await prepared.run(opening.receipt,opening.milestone.checkpoint.checkpointId,sourceOrigin,selected.policyId)).data.status).toBe('duplicate');
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'response-result-decision'})).toBe(1);
  });
  it('recovers a committed native SOURCE release after restart before an unchanged duplicate',async()=>{
    const release=operations.release.bind(operations);let failed=false;
    const spy=jest.spyOn(operations,'release').mockImplementation(async operation=>{
      if(!failed&&operation&&typeof operation==='object'&&'purpose' in operation&&operation.purpose==='native_source_evaluation'){
        failed=true;throw new Error('fixture_release_unavailable');
      }
      return release(operation);
    });
    try{await setup('drawing','occurrence',undefined,false,false,true,false,true);}finally{spy.mockRestore();}
    expect(failed).toBe(true);
    const pending=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.operation.purpose':'native_source_evaluation'}).lean().exec();
    expect(pending?.data).toMatchObject({state:'committed',releasePending:true});if(!pending)throw new Error('fixture_operation_missing');
    const prior=await rows().countDocuments({tenantId,kind:'i4.policy-progress-entry'}),results=await rows().countDocuments({tenantId,kind:'response-result-decision'});
    const restarted=new PreparedPolicyOperation(connection);Reflect.set(restarted,'client',Reflect.get(operations,'client'));
    Reflect.set(native.writer,'rulePinAlerts',{send:(_pattern:unknown,input:Parameters<PreparedPolicyOperation['status']>[0])=>from(restarted.status(input)),close:()=>undefined});
    try{await restarted.recover(pending.data.operation);const settled=await rows().findById(pending._id).lean().exec();
      expect(settled?.data).toMatchObject({state:'committed',releasePending:false,status:'complete'});
      expect((await prepared.run(opening.receipt,opening.milestone.checkpoint.checkpointId,sourceOrigin,selected.policyId)).data.status).toBe('duplicate');
      expect(await rows().countDocuments({tenantId,kind:'i4.policy-progress-entry'})).toBe(prior);
      expect(await rows().countDocuments({tenantId,kind:'response-result-decision'})).toBe(results);
      const actual={version:1 as const,tenantId,causalActionId:sourceOrigin.causalActionId,kind:'source_event' as const,
        triggerEventId:ruleEpisodeEventId(opening.open,'open'),registryIds:[registryId]};
      expect((await notifications.resolve(actual)).status).toBe('resolved');await notifications.dispatch(actual);
      const send=provider();await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
      await notifications.resolve(actual);await notifications.dispatch(actual);await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    }finally{Reflect.set(native.writer,'rulePinAlerts',{send:(_pattern:unknown,input:Parameters<PreparedPolicyOperation['status']>[0])=>from(operations.status(input)),close:()=>undefined});}
  });
  it('holds a closed V2 SOURCE when its immutable owner cut is changed or policy is withdrawn after pin',async()=>{
    await setup('drawing','occurrence',undefined,false,false,true,false,true);await native.closeEpisode(2020);
    const actual={version:1 as const,tenantId,causalActionId:sourceOrigin.causalActionId,kind:'source_event' as const,
      triggerEventId:ruleEpisodeEventId(opening.open,'open'),registryIds:[registryId]};
    const read=native.read.bind(native),readSpy=jest.spyOn(native,'read').mockImplementation(async(cmd,input)=>{
      const value=await read(cmd,input);if(cmd!=='analytics.measurements.rule-immutable-occurrence.read.v1')return value;
      const altered=structuredClone(value) as {data:{cut:{checkpointHash:string}}};altered.data.cut.checkpointHash='0'.repeat(64);return altered;
    });
    try{expect((await notifications.resolve(actual)).status).toBe('held');expect(await jobs().countDocuments()).toBe(0);}finally{readSpy.mockRestore();}
    const acquire=operations.acquire.bind(operations),spy=jest.spyOn(operations,'acquire').mockImplementation(async operation=>{
      const pin=await acquire(operation);await rows().updateOne({tenantId,policyId:selected.policyId,kind:'head',key:'head'},{$set:{'data.enabled':false}});return pin;
    });
    try{expect((await notifications.resolve(actual)).status).toBe('held');expect(await jobs().countDocuments()).toBe(0);}finally{spy.mockRestore();}
  });
  it('retains an expired opening grant while requiring fresh current work for SOURCE delivery',async()=>{
    await closeNative();native=new NativePolicyRuntimeWriterFixture(start,value=>{now=value;});await native.initialize(analyticsUri!,false,false,5000);
    expect(process.env.INTERNAL_SERVICE_TOKEN).toBe('fixture-token');expect(process.env.INTERNAL_SERVICE_TOKEN_FILE).toBeUndefined();
    await useOwnedDriverSessions(native.connection,native.name,/^i4_runtime_native_[a-f0-9]{32}$/);
    Reflect.set(native.writer,'rulePinAlerts',{send:(_pattern:unknown,input:Parameters<PreparedPolicyOperation['status']>[0])=>from(operations.status(input)),close:()=>undefined});
    await setup('drawing','occurrence',undefined,false,false,true,false,true);
    const fact=await rows().findOne({tenantId,policyId:selected.policyId,kind:'verified-fact'}).lean().exec();if(!fact)throw new Error('fixture_opening_fact_missing');
    const initialHash=policyHash(fact.data),oldExpiry=Date.parse(native.fence.expiresAt),grant=await native.rotateWork(start+1800000);
    const install={version:2,...grant,commercialAuthority:{version:1,planGeneration:1,authorityEventId:'fixture-commercial',payloadHash:'c'.repeat(64)}};
    await rows().updateOne({tenantId,policyId:policyCatalogFenceScope(tenantId).policyId,kind:'i4.work-head',key:workHeadKey(registryId,'crowd')},{$set:{data:{...install,payloadHash:ruleEpisodeHash(install)}}});
    await native.fresh(6020,12);expect(Date.now()).toBeGreaterThan(oldExpiry);expect(Date.now()).toBeLessThan(Date.parse(native.fence.expiresAt));
    const actual={version:1 as const,tenantId,causalActionId:sourceOrigin.causalActionId,kind:'source_event' as const,
      triggerEventId:ruleEpisodeEventId(opening.open,'open'),registryIds:[registryId]};
    const cutPhases:{phase:string;outcome:string}[]=[],phaseRestores:Array<()=>void>=[];
    for(const [target,method] of [[owner,'original'],[owner,'nativeSets'],[owner,'v2Descriptors'],[owner,'reconstruct'],[prepared,'prepareRetainedNativeEvidence'],[operations,'enrollCut']] as const){
      const original=Reflect.get(target,method),descriptor=Object.getOwnPropertyDescriptor(target,method);
      if(typeof original!=='function'){cutPhases.push({phase:method,outcome:'probe_unavailable'});continue;}
      Reflect.set(target,method,async(...args:unknown[])=>{try{const value=await Reflect.apply(original,target,args);cutPhases.push({phase:method,outcome:'returned'});return value;}
        catch(error){const allowed=['configured_policy_cut_unavailable','native_policy_runtime_evidence_unavailable','native_policy_evidence_unavailable'];
          cutPhases.push({phase:method,outcome:error instanceof Error&&allowed.includes(error.message)?error.message:'other_error'});throw error;}});
      phaseRestores.push(()=>{if(descriptor)Object.defineProperty(target,method,descriptor);else Reflect.deleteProperty(target,method);});
    }
    const originalPrepare=owner.prepare,originalConsume=owner.consume;
    Reflect.set(owner,'prepare',async(...args:unknown[])=>{try{const value=await Reflect.apply(originalPrepare,owner,args);cutPhases.push({phase:'prepare',outcome:'returned'});return value;}
      catch(error){cutPhases.push({phase:'prepare',outcome:error instanceof Error?'error':'non_error'});throw error;}});
    Reflect.set(owner,'consume',async(...args:unknown[])=>{try{const value=await Reflect.apply(originalConsume,owner,args);cutPhases.push({phase:'consume',outcome:'returned'});return value;}
      catch(error){cutPhases.push({phase:'consume',outcome:error instanceof Error?'error':'non_error'});throw error;}});
    let resolved:Awaited<ReturnType<typeof notifications.resolve>>;
    try{resolved=await notifications.resolve(actual);}finally{Reflect.set(owner,'prepare',originalPrepare);Reflect.set(owner,'consume',originalConsume);for(const restore of phaseRestores.reverse())restore();}
    if(resolved.status==='held'){const reason='reason' in resolved&&typeof resolved.reason==='string'&&/^notification_[a-z_]+$/.test(resolved.reason)?resolved.reason:'other';
      console.error('NATIVE_HELD_DIAGNOSTIC',JSON.stringify({reason,cutPhases}));}
    expect(resolved.status).toBe('resolved');
    const workScope={tenantId,policyId:policyCatalogFenceScope(tenantId).policyId,kind:'i4.work-head',key:workHeadKey(registryId,'crowd')};
    await rows().updateOne(workScope,{$set:{'data.fence.state':'revoked'}});await notifications.dispatch(actual);expect(await jobs().countDocuments()).toBe(0);
    await rows().updateOne(workScope,{$set:{data:{...install,payloadHash:ruleEpisodeHash(install)}}});await notifications.dispatch(actual);
    const send=provider();await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    expect(policyHash((await rows().findOne({tenantId,policyId:selected.policyId,kind:'verified-fact',key:fact.key}).lean().exec())?.data)).toBe(initialHash);
  });
  it('delivers a genuinely different rule SOURCE without changing an existing V2 case',async()=>{
    await closeNative();native=new NativePolicyRuntimeWriterFixture(start,value=>{now=value;});await native.initialize(analyticsUri!,false,true);
    await useOwnedDriverSessions(native.connection,native.name,/^i4_runtime_native_[a-f0-9]{32}$/);
    Reflect.set(native.writer,'rulePinAlerts',{send:(_pattern:unknown,input:Parameters<PreparedPolicyOperation['status']>[0])=>from(operations.status(input)),close:()=>undefined});
    await setup('drawing','occurrence',undefined,false,false,true,false,true);
    const before=await rows().findOne({tenantId,policyId:selected.policyId,kind:'case'}).lean().exec();if(!before)throw new Error('fixture_case_missing');
    const other=await nextOriginal(1020,registryId,25);expect(other.opening.milestone.ruleId).toBe('other-rule');
    const after=await rows().findOne({tenantId,policyId:selected.policyId,kind:'case',key:before.key}).lean().exec();expect(after?.data).toEqual(before.data);
    const progress=await rows().findOne({...sourceScope(),kind:'i4.policy-progress-result','data.identity.causalActionId':other.origin.causalActionId,'data.identity.policyId':selected.policyId}).lean().exec();
    expect(progress?.data).toMatchObject({caseId:null,disposition:'not_applicable',receipt:{data:{status:'accepted',ruleId:'other-rule'}}});
    const actual={version:1 as const,tenantId,causalActionId:other.origin.causalActionId,kind:'source_event' as const,triggerEventId:other.eventId,registryIds:[registryId]};
    expect((await notifications.resolve(actual)).status).toBe('resolved');await notifications.dispatch(actual);
    const sealed=await new MongoNotificationDecisionStore(connection).transaction(tenantId,occurrenceId(actual),tx=>tx.get<any>('i4.intent','head'));
    expect(sealed.cut.reasons.every((reason:any)=>reason.sourceActionable)).toBe(true);expect(sealed.recipientCut.recipients).toHaveLength(1);
    const send=provider();await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    expect((await prepared.run(other.opening.receipt,other.opening.milestone.checkpoint.checkpointId,other.origin,selected.policyId)).data.status).toBe('duplicate');
    await notifications.resolve(actual);await notifications.dispatch(actual);await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    expect((await rows().findOne({tenantId,policyId:selected.policyId,kind:'case',key:before.key}).lean().exec())?.data).toEqual(before.data);
  });
  it('delivers a closed unrelated rule SOURCE without changing the V2 case',async()=>{
    await closeNative();native=new NativePolicyRuntimeWriterFixture(start,value=>{now=value;});await native.initialize(analyticsUri!,false,true);
    await useOwnedDriverSessions(native.connection,native.name,/^i4_runtime_native_[a-f0-9]{32}$/);
    Reflect.set(native.writer,'rulePinAlerts',{send:(_pattern:unknown,input:Parameters<PreparedPolicyOperation['status']>[0])=>from(operations.status(input)),close:()=>undefined});
    await setup('drawing','occurrence',undefined,false,false,true,false,true);
    const before=await rows().findOne({tenantId,policyId:selected.policyId,kind:'case'}).lean().exec();if(!before)throw new Error('fixture_case_missing');
    const other=await nextOriginal(1020,registryId,25);expect(other.opening.milestone.ruleId).toBe('other-rule');
    await native.closeEpisode(2020,registryId,'other-rule');
    const actual={version:1 as const,tenantId,causalActionId:other.origin.causalActionId,kind:'source_event' as const,triggerEventId:other.eventId,registryIds:[registryId]};
    expect((await notifications.resolve(actual)).status).toBe('resolved');await notifications.dispatch(actual);
    const operation=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.operation.purpose':'configured_cut','data.operation.sourceCausalActionId':other.origin.causalActionId}).lean().exec();
    expect(operation?.data.operation.heads).toEqual([]);expect(operation?.data.operation.immutableCuts).toHaveLength(1);
    const send=provider();await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    await notifications.resolve(actual);await notifications.dispatch(actual);await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    expect((await rows().findOne({tenantId,policyId:selected.policyId,kind:'case',key:before.key}).lean().exec())?.data).toEqual(before.data);
  });
  it('holds a closed unrelated SOURCE when its own immutable cut has foreign scope',async()=>{
    await closeNative();native=new NativePolicyRuntimeWriterFixture(start,value=>{now=value;});await native.initialize(analyticsUri!,false,true);
    await useOwnedDriverSessions(native.connection,native.name,/^i4_runtime_native_[a-f0-9]{32}$/);
    Reflect.set(native.writer,'rulePinAlerts',{send:(_pattern:unknown,input:Parameters<PreparedPolicyOperation['status']>[0])=>from(operations.status(input)),close:()=>undefined});
    await setup('drawing','occurrence',undefined,false,false,true,false,true);
    const before=await rows().findOne({tenantId,policyId:selected.policyId,kind:'case'}).lean().exec();if(!before)throw new Error('fixture_case_missing');
    const other=await nextOriginal(1020,registryId,25);await native.closeEpisode(2020,registryId,'other-rule');
    const read=native.read.bind(native),spy=jest.spyOn(native,'read').mockImplementation(async(cmd,input)=>{
      const value=await read(cmd,input);if(cmd!=='analytics.measurements.rule-immutable-occurrence.read.v1')return value;
      const altered=structuredClone(value) as {data:{cut:{tenantId:string}}};altered.data.cut.tenantId='foreign';return altered;
    });
    try{const actual={version:1 as const,tenantId,causalActionId:other.origin.causalActionId,kind:'source_event' as const,triggerEventId:other.eventId,registryIds:[registryId]};
      expect((await notifications.resolve(actual)).status).toBe('held');expect(await jobs().countDocuments()).toBe(0);
      expect((await rows().findOne({tenantId,policyId:selected.policyId,kind:'case',key:before.key}).lean().exec())?.data).toEqual(before.data);
    }finally{spy.mockRestore();}
  });
  it('admits an unrelated native SOURCE closed before its first progress without changing the V2 case',async()=>{
    await closeNative();native=new NativePolicyRuntimeWriterFixture(start,value=>{now=value;});await native.initialize(analyticsUri!,false,true);
    await useOwnedDriverSessions(native.connection,native.name,/^i4_runtime_native_[a-f0-9]{32}$/);
    Reflect.set(native.writer,'rulePinAlerts',{send:(_pattern:unknown,input:Parameters<PreparedPolicyOperation['status']>[0])=>from(operations.status(input)),close:()=>undefined});
    await setup('drawing','occurrence',undefined,false,false,true,false,true);
    const before=await rows().findOne({tenantId,policyId:selected.policyId,kind:'case'}).lean().exec();if(!before)throw new Error('fixture_case_missing');
    const other=await nextOriginal(1020,registryId,25,true);expect(other.opening.milestone.ruleId).toBe('other-rule');
    const admission=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.operation.purpose':'native_source_evaluation',
      'data.operation.sourceCausalActionId':other.origin.causalActionId}).lean().exec();
    expect(admission?.data.state).toBe('committed');expect(admission?.data.operation.immutableCuts).toHaveLength(1);
    const actual={version:1 as const,tenantId,causalActionId:other.origin.causalActionId,kind:'source_event' as const,triggerEventId:other.eventId,registryIds:[registryId]};
    expect((await notifications.resolve(actual)).status).toBe('resolved');await notifications.dispatch(actual);
    const send=provider();await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    expect((await rows().findOne({tenantId,policyId:selected.policyId,kind:'case',key:before.key}).lean().exec())?.data).toEqual(before.data);
  });
  it('holds the mixed SOURCE cut when V2 authority changes after pin acquisition',async()=>{
    await setup('drawing','occurrence',undefined,false,false,true);
    const acquire=operations.acquire.bind(operations),spy=jest.spyOn(operations,'acquire').mockImplementation(async operation=>{
      const pin=await acquire(operation);
      await rows().updateOne({tenantId,policyId:selected.policyId,kind:'head',key:'head'},{$set:{'data.enabled':false}});return pin;
    });
    try{const actual={version:1 as const,tenantId,causalActionId:sourceOrigin.causalActionId,kind:'source_event' as const,
      triggerEventId:ruleEpisodeEventId(opening.open,'open'),registryIds:[registryId]};
      expect((await notifications.resolve(actual)).status).toBe('held');expect(await jobs().countDocuments()).toBe(0);
    }finally{spy.mockRestore();}
  });
  it('joins a genuine later member SOURCE to one native case and seals every original cause before one actual outbox invocation',async()=>{
    // Configure consent before either SOURCE capture; changing it later invalidates the retained SOURCE revision.
    const routingVersion=await routing.readVersioned(tenantId);if(!routingVersion)throw new Error('fixture_routing_version_missing');
    await routing.setI4Binding(tenantId,{recipientId:'recipient',principalId:'principal',consent:'opted_in',subscriptions:{groupOpen:true,eventTypes:['person_down']},
      expectedRevision:routingVersion.routingRevision,commandId:'same-occurrence-source-and-policy'},'fixture-admin');
    await setup('named_location','occurrence','cross_camera');const first=await state(),firstOpening=opening,firstOrigin={...sourceOrigin};
    const second=await nextOriginal(1020,'resource-b'),joined=await state();
    expect(joined.id).toBe(first.id);expect(joined.facts).toHaveLength(2);expect(new Set(joined.facts.map(fact=>fact.incidentId)).size).toBe(2);
    expect(joined.facts.map(fact=>fact.originalSeverity)).toEqual(['low','low']);expect(joined.registryIds.sort()).toEqual([registryId,'resource-b']);
    expect(await rows().countDocuments({tenantId,kind:'case'})).toBe(1);
    const stage=(await rows().findOne({tenantId,kind:'actionable','data.kind':'stage'}).lean().exec())?.data;
    if(!stage)throw new Error('fixture_multi_original_stage_missing');expect(stage.severity).toBe('high');expect(stage.factIds).toHaveLength(2);expect(stage.incidentIds.sort()).toEqual(joined.facts.map(fact=>fact.incidentId).sort());
    const actual={version:1 as const,tenantId,causalActionId:second.origin.causalActionId,kind:'source_event' as const,triggerEventId:second.eventId,registryIds:['resource-b']};
    expect((await notifications.resolve(actual)).status).toBe('resolved');await notifications.dispatch(actual);const send=provider();
    const sealed=await new MongoNotificationDecisionStore(connection).transaction(tenantId,occurrenceId(actual),tx=>tx.get<any>('i4.intent','head'));
    expect(sealed.cut.reasons.some((reason:any)=>reason.sourceActionable)).toBe(true);expect(sealed.cut.reasons.some((reason:any)=>reason.actionable?.id===stage.id)).toBe(true);
    expect(sealed.decisionKeys).toHaveLength(1);
    await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);expect(await jobs().countDocuments()).toBe(1);
    // Replayed native transport and owner receipt do not create another occurrence,
    // case, stage, decision or queued physical job.
    await materializer.openRuleEpisode(second.opening.open);
    expect((await prepared.run(second.opening.receipt,second.opening.milestone.checkpoint.checkpointId,second.origin,selected.policyId)).data.status).toBe('duplicate');
    await notifications.resolve(actual);await notifications.dispatch(actual);await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    expect(await rows().countDocuments({tenantId,kind:'actionable','data.kind':'stage'})).toBe(1);expect(await rows().countDocuments({tenantId,kind:'i4.decision'})).toBe(1);
    const operation=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.operation.purpose':'configured_cut'}).lean().exec();
    expect(operation?.data.operation.heads.map((head:any)=>head.registryId).sort()).toEqual([registryId,'resource-b']);
    const progress=await rows().find({tenantId,kind:'i4.policy-progress-result'}).lean().exec();expect(progress).toHaveLength(2);
    expect(new Set(progress.map(row=>row.data.identity.causalActionId))).toEqual(new Set([firstOrigin.causalActionId,second.origin.causalActionId]));
    const originals=await connection.model(AlertEntity.name).find({tenantId,id:{$in:[ruleEpisodeEventId(firstOpening.open,'open'),second.eventId]}}).lean().exec();
    expect(originals).toHaveLength(2);expect(originals.every(row=>row.severity==='low')).toBe(true);
    expect(await native.model('MeasurementRuleCheckpoint').countDocuments({currentActionablePin:{$exists:true}})).toBe(0);
  },180000);
  it.each(['normal','unrelated_case_in_transaction'] as const)('bridges a genuine human closure across two original SOURCE contributors: %s',async variant=>{
    const capture=PolicyResolutionCapture.prototype.capture,spy=variant==='unrelated_case_in_transaction'?jest.spyOn(PolicyResolutionCapture.prototype,'capture').mockImplementation(async function(this:PolicyResolutionCapture,...args:Parameters<PolicyResolutionCapture['capture']>){
      const session=args[0].session;if(!session?.inTransaction())throw new Error('fixture_closure_session_missing');
      const unrelated={...structuredClone(args[3]),id:'fixture-unrelated-case',policyId:'fixture-unrelated-policy'};
      await rows().create([{tenantId,policyId:'fixture-unrelated-policy',kind:'case',key:unrelated.id,data:unrelated}],{session});
      return capture.apply(this,args);
    }):undefined;
    try{
      await setup('named_location','occurrence','cross_camera',false,true);const first=await state(),firstOrigin={...sourceOrigin};
      const second=await nextOriginal(1020,'resource-b'),joined=await state();expect(joined.id).toBe(first.id);expect(joined.facts).toHaveLength(2);
      expect(new Set([firstOrigin.causalActionId,second.origin.causalActionId]).size).toBe(2);
      const stage=ActionableFactSchema.parse((await rows().findOne({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'stage'}).lean().exec())?.data);
      if(!resolutionCapability)throw new Error('fixture_resolution_owner_missing');
      const authority=new ResponsePolicyConfigAuthority({tenantId,actorRef:'fixture-admin',allowedCameraIds:new Set(allowed)},topology,
        new ResponsePolicyRuntimeAdmission(connection,true,undefined,false,undefined,resolutionCapability,()=>!!fixturePredicateRuntime&&hasMountedPredicateOwner(fixturePredicateRuntime)));
      const projection=new ResponsePolicyResultProjection(connection),service=new ResponsePolicyService(store,authority,undefined,undefined,()=>now,undefined,projection.record.bind(projection),undefined,resolutionCapability);
      await service.humanAction(tenantId,selected.policyId,joined.id,'fixture-admin','resolve',joined.version,'two-source-human-close',now);
      const resolution=ActionableFactSchema.parse((await rows().findOne({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'resolution'}).lean().exec())?.data);
      expect(resolution.resolution?.parentActionableId).toBe(stage.id);
      expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'i4.resolution-progress-edge',key:resolution.id})).toBe(1);
      const transitionId=`policy-resolution:${ruleEpisodeHash([tenantId,resolution.id])}`,actual={version:1 as const,tenantId,causalActionId:transitionId,kind:'scheduled_transition' as const,transitionId,registryIds:resolution.registryIds};
      if(variant==='normal'){
        const configured=Reflect.get(notifications,'configured'),prepare=Reflect.get(configured,'prepare');if(typeof prepare!=='function')throw new Error('fixture_configured_owner_missing');
        const edge=await rows().findOne({tenantId,policyId:selected.policyId,kind:'i4.resolution-progress-edge',key:resolution.id}).lean().exec();
        if(!edge?.data)throw new Error('fixture_closure_edge_missing');
        expect(await Reflect.apply(prepare,configured,[actual])).toBeTruthy();
        for(const fault of ['hash','scope','set_hash','missing'] as const){
          const changed=structuredClone(edge.data);if(fault==='hash')changed.edgeHash='0'.repeat(64);
          if(fault==='scope'){changed.tenantId='foreign-tenant';const {edgeHash:_old,...body}=changed;changed.edgeHash=policyHash(body);}
          if(fault==='set_hash'){changed.beforeCaseSetHash='0'.repeat(64);const {edgeHash:_old,...body}=changed;changed.edgeHash=policyHash(body);}
          if(fault==='missing')await rows().updateOne({_id:edge._id},{$set:{kind:'fixture-hidden-edge'}});
          else await rows().updateOne({_id:edge._id},{$set:{data:changed}});
          try{await expect(Reflect.apply(prepare,configured,[actual])).rejects.toThrow('prepared_policy_progress_unavailable');}
          finally{await rows().updateOne({_id:edge._id},{$set:{kind:'i4.resolution-progress-edge',data:edge.data}});}
          expect(await Reflect.apply(prepare,configured,[actual])).toBeTruthy();
        }
      }
      let prepareFailure:unknown;const configured=variant==='unrelated_case_in_transaction'?Reflect.get(notifications,'configured'):undefined;
      const originalPrepare=configured&&Reflect.get(configured,'prepare'),prepareDescriptor=configured&&Object.getOwnPropertyDescriptor(configured,'prepare');
      if(configured){if(typeof originalPrepare!=='function'||!Reflect.set(configured,'prepare',async function(this:unknown,...args:unknown[]){try{return await Reflect.apply(originalPrepare,this,args);}catch(error){prepareFailure=error;throw error;}}))throw new Error('fixture_prepare_probe_missing');}
      let result:Awaited<ReturnType<NotificationDecisionsService['resolve']>>;
      try{result=await notifications.resolve(actual);}finally{if(configured){if(prepareDescriptor)Object.defineProperty(configured,'prepare',prepareDescriptor);else Reflect.deleteProperty(configured,'prepare');}}
      if(variant==='unrelated_case_in_transaction'){
        expect(result.status).toBe('held');expect(prepareFailure).toMatchObject({message:'prepared_policy_progress_unavailable'});
        expect(prepareFailure&&typeof prepareFailure==='object'?Reflect.get(prepareFailure,'progressDiagnosticReason'):undefined).toBe('current_snapshot');
        expect(await jobs().countDocuments({tenantId})).toBe(0);
      }
      else {expect(result.status).toBe('resolved');await notifications.dispatch(actual);const send=provider();await nativeOutbox.processDueJobs(new Date(now));expect(send).toHaveBeenCalledTimes(1);
        await service.humanAction(tenantId,selected.policyId,joined.id,'fixture-admin','resolve',joined.version,'two-source-human-close',now);
        await notifications.resolve(actual);await notifications.dispatch(actual);await nativeOutbox.processDueJobs(new Date(now));expect(send).toHaveBeenCalledTimes(1);}
    }finally{spy?.mockRestore();}
  },240000);

  it('counts four actual closed-and-reopened native originals and dispatches the selected occurrence using four immutable owner cuts',async()=>{
    await setup('named_location','occurrence','recurrences');const caseId=(await state()).id;
    const causes=[{opening,origin:{...sourceOrigin},eventId:ruleEpisodeEventId(opening.open,'open')}];
    let closed=await native.closeEpisode(1020,registryId);await materializer.closeRuleEpisode(closed.close);
    for(const [offset,registry] of [[2020,'resource-b'],[4020,registryId],[6020,'resource-b']] as const){
      causes.push(await nextOriginal(offset,registry));expect((await state()).id).toBe(caseId);
      expect(await rows().countDocuments({tenantId,kind:'actionable','data.kind':'stage'})).toBe(causes.length===4?1:0);
      closed=await native.closeEpisode(offset+1000,registry);await materializer.closeRuleEpisode(closed.close);
    }
    expect(causes).toHaveLength(4);expect(new Set(causes.map(value=>value.opening.open.episodeId)).size).toBe(4);
    const retained=await state();expect(retained.facts).toHaveLength(4);expect(new Set(retained.facts.map(fact=>fact.incidentId)).size).toBe(4);
    expect(retained.facts.every(fact=>fact.originalSeverity==='low')).toBe(true);
    const evidence=await nativeEvidence.prepare({policy:selected,state:retained,now});expect(evidence.currentHeads).toEqual([]);expect(evidence.closedCuts).toHaveLength(4);
    const last=causes[3],actual={version:1 as const,tenantId,causalActionId:last.origin.causalActionId,kind:'source_event' as const,triggerEventId:last.eventId,registryIds:['resource-b']};
    expect((await notifications.resolve(actual)).status).toBe('resolved');await notifications.dispatch(actual);const send=provider();await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    const physical=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.providerExecution':{$exists:true}}).lean().exec();
    expect(physical?.data.operation.heads).toEqual([]);expect(physical?.data.operation.immutableCuts).toHaveLength(4);expect(physical?.data.state).toBe('committed');
    await notifications.resolve(actual);await notifications.dispatch(actual);await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    expect(await jobs().countDocuments()).toBe(1);expect(await rows().countDocuments({tenantId,kind:'i4.policy-progress-result'})).toBe(4);
    const stage=ActionableFactSchema.parse((await rows().findOne({tenantId,kind:'actionable','data.kind':'stage'}).lean().exec())?.data);expect(stage.factIds).toHaveLength(4);expect(stage.incidentIds).toHaveLength(4);
    expect(await native.model('MeasurementRuleCheckpoint').countDocuments({currentActionablePin:{$exists:true}})).toBe(0);
  },180000);
  it('retains the required other-SOURCE bridge after a genuine multi-original timer entry, even when its own head already equals current state',async()=>{
    await setup('named_location','occurrence','cross_camera');const firstOrigin={...sourceOrigin};await nextOriginal(1020,'resource-b');
    const beforeTimer=await state();expect(beforeTimer.dueAt).toBe(now+1000);now=beforeTimer.dueAt!;await timer();
    const original=await rows().findOne({tenantId,kind:'i4.policy-progress-result','data.identity.causalActionId':firstOrigin.causalActionId}).lean().exec();
    const snapshot=await rows().findOne({...sourceScope(),kind:'i4.policy-candidates',key:firstOrigin.causalActionId}).lean().exec();
    if(!original||!snapshot)throw new Error('fixture_original_progress_missing');
    const progress=new ConfiguredPolicyProgress(connection),identity=original.data.identity as PolicyProgressIdentity,captured=PolicyCandidateSnapshotSchema.parse(snapshot.data);
    expect(await transaction(session=>progress.resultInSession({session},identity,captured))).not.toBeNull();
    await rows().deleteOne({tenantId,kind:'i4.policy-progress-entry','data.identity.causalActionId':{$ne:firstOrigin.causalActionId},'data.sequence':1});
    await expect(transaction(session=>progress.resultInSession({session},identity,captured))).rejects.toThrow('prepared_policy_progress_unavailable');
    expect(await jobs().countDocuments()).toBe(0);
  },180000);
  it.each(['missing_original_result','missing_original_source','missing_bridge','ambiguous_bridge','unowned_case_change','foreign_identity','removed_member','current_work','foreign_camera','foreign_tenant'] as const)(
    'holds a real two-SOURCE escalation after %s before any job or physical adapter',async gate=>{
      await setup('named_location','occurrence','cross_camera');const firstOrigin={...sourceOrigin},second=await nextOriginal(1020,'resource-b');
      if(gate==='missing_original_result')await rows().deleteOne({tenantId,kind:'i4.policy-progress-result','data.identity.causalActionId':firstOrigin.causalActionId});
      if(gate==='missing_original_source')await rows().deleteOne({...sourceScope(),kind:SOURCE_COMPLETION_KIND,key:firstOrigin.causalActionId});
      if(gate==='missing_bridge')await rows().deleteOne({tenantId,kind:'i4.policy-progress-entry','data.identity.causalActionId':second.origin.causalActionId});
      if(gate==='ambiguous_bridge'){const entry=await rows().findOne({tenantId,kind:'i4.policy-progress-entry','data.identity.causalActionId':second.origin.causalActionId}).lean().exec();
        if(!entry)throw new Error('fixture_bridge_missing');await rows().create({tenantId,policyId:entry.policyId,kind:entry.kind,key:'corrupt-duplicate-sequence',data:entry.data});}
      if(gate==='unowned_case_change')await rows().updateOne({tenantId,policyId:selected.policyId,kind:'case'},{$inc:{'data.version':1}});
      if(gate==='foreign_identity')await rows().updateOne({tenantId,kind:'i4.policy-progress-result','data.identity.causalActionId':firstOrigin.causalActionId},{$set:{'data.identity.tenantId':'foreign'}});
      if(gate==='removed_member')locationEnabled=false;
      if(gate==='current_work')await rows().updateOne({tenantId,kind:'i4.work-head',key:workHeadKey(registryId,'crowd')},{$set:{'data.fence.state':'revoked'}});
      if(gate==='foreign_camera')allowed=['resource-b'];
      const permissionReads=gate==='foreign_camera'?jest.spyOn(iam,'assessRecipient'):undefined;
      const actual={version:1 as const,tenantId:gate==='foreign_tenant'?'foreign-tenant':tenantId,causalActionId:second.origin.causalActionId,kind:'source_event' as const,triggerEventId:second.eventId,registryIds:['resource-b']};
      const result=await notifications.resolve(actual);
      if(gate==='foreign_camera'){
        expect(result.status).toBe('resolved');expect(permissionReads?.mock.calls.some(([request])=>request.registryIds.includes(registryId)&&request.registryIds.includes('resource-b'))).toBe(true);
        const scope={tenantId,policyId:occurrencePolicyId(occurrenceId(actual))},decisions=await rows().find({...scope,kind:'i4.decision'}).lean().exec();
        expect(decisions.some(row=>row.data?.status==='suppressed'&&row.data?.reason==='notification_no_visible_eligible_reason'&&row.data?.recipient?.scopeEligible===false)).toBe(true);
        expect(await rows().countDocuments({...scope,kind:'i4.route'})).toBe(0);await notifications.dispatch(actual);
      }else expect(result.status).toBe('held');
      const send=provider();await nativeOutbox.processDueJobs(new Date());expect(send).not.toHaveBeenCalled();expect(await jobs().countDocuments()).toBe(0);
    },180000);
  it('retains actual count milestones until the original delayed SOURCE joins the configured owner',async()=>{
    await setup('named_location','occurrence','cross_camera');
    const event=await native.fresh(1020,12,'resource-b'),opened=await native.opening(event,'resource-b'),fence=native.fences.get('resource-b')!;
    const configScope=policyCatalogFenceScope(tenantId),grant={version:2,authorityEventId:'work-grant-resource-b',expectedGeneration:0,fence,
      commercialAuthority:{version:1,planGeneration:1,authorityEventId:'fixture-commercial',payloadHash:'c'.repeat(64)}};
    await rows().create([{tenantId,policyId:configScope.policyId,kind:'i4.config-head',key:'resource-b',
      data:{tenantId,registryId:'resource-b',phase:'final',state:'enabled',projectionSeq:1,calibrationVersion:1,payloadHash:opened.receipt.projectionHash}},
      {tenantId,policyId:configScope.policyId,kind:'i4.work-head',key:workHeadKey('resource-b','crowd'),data:{...grant,payloadHash:ruleEpisodeHash(grant)}}]);
    const eventId=ruleEpisodeEventId(opened.open,'open'),transport={send:({cmd}:{cmd:string},input:unknown)=>from(native.read(cmd,input)),close:()=>undefined};
    const intake=new ConfiguredActionIntake(connection),join=new ConfiguredActionJoin(connection,source);
    Reflect.set(intake,'client',transport);Reflect.set(join,'client',transport);
    const recovery=new ConfiguredPolicyRecovery(connection,decision,prepared),child=new MeasurementRuleCountsPolicyChild(connection,store,recovery);
    // Real Analytics readbacks and capture receipts; configured issuer, kernel and current-work fixture remain explicit existing boundaries.
    const authority=new MeasurementRuleCountsAnalyticsOwner(connection,workFixture as never),rpc=new MeasurementRuleReadbackController(native.connection);
    Reflect.set(authority,'client',{send:({cmd}:{cmd:string},input:unknown)=>from(cmd==='analytics.rule-readback.effects.v1'?rpc.effects(input):native.read(cmd,input)),close:()=>undefined});
    const counts=new MeasurementRuleCountsService(store,authority,authority,undefined,child);
    try{
      await intake.accept(opened.receipt);
      const candidate=await rows().findOne({tenantId,policyId:configuredDetectionPolicyId(tenantId,'resource-b',eventId),kind:'i4.configured-effect-pending'}).lean().exec();
      if(!candidate)throw new Error('fixture_count_candidate_missing');
      const opening=RuleMilestoneV1Schema.parse(opened.milestone),scope=countScope(opening);
      await native.fresh(2020,13,'resource-b');
      const laterRow=await native.model('AnalyticsBusinessOutbox').findOne({protocol:'rule_milestone_v1',registryId:'resource-b',
        'payload.episodeId':scope.episodeId,'payload.operationSequence':2}).lean().exec();
      const later=RuleMilestoneV1Schema.parse(laterRow?.payload);
      const page=await authority.page({...scope,throughDecision:opening.checkpoint.decisionThrough,episodeFirstDecision:opening.checkpoint.decisionThrough,
        afterDecision:opening.checkpoint.decisionThrough-1,limit:20,anchorHash:opening.checkpoint.payloadHash,countCutId:opening.checkpoint.counts.countCutId});
      expect(page.items).toHaveLength(1);
      await expect(authority.verify({...opening,registryId:'foreign-camera'},{})).rejects.toThrow();
      await expect(authority.page({...scope,tenantId:'foreign-tenant',throughDecision:opening.checkpoint.decisionThrough,episodeFirstDecision:opening.checkpoint.decisionThrough,
        afterDecision:opening.checkpoint.decisionThrough-1,limit:20,anchorHash:opening.checkpoint.payloadHash,countCutId:opening.checkpoint.counts.countCutId})).rejects.toThrow();
      await counts.accept(opening,{});await counts.accept(later,{});
      await expect(child.acceptCommitted({scope:{...scope,registryId:'foreign-camera'},intakeId:opening.milestoneId,intakeHash:opening.payloadHash,milestone:opening})).rejects.toThrow();
      await counts.reconcile(scope);await counts.reconcile(scope);
      expect(await store.transaction(tenantId,scopeKey(scope),tx=>tx.get('policy_child','head'))).toMatchObject({through:2,pending:true});
      expect(await child.reconcileOpening(scope)).toMatchObject({status:'held',reason:'original_source_join_unavailable'});
      expect((await state()).facts.filter(fact=>fact.registryId==='resource-b')).toHaveLength(0);
      expect((await materializer.openRuleEpisode(opened.open)).data.incidentId).toBeTruthy();
      expect(await join.reconcile(tenantId,candidate.policyId,candidate.key)).toBe('joined');
      const workKey={tenantId,policyId:configScope.policyId,kind:'i4.work-head',key:workHeadKey('resource-b','crowd')};
      await rows().updateOne(workKey,{$set:{'data.fence.state':'withdrawn'}});
      try{await child.reconcileOpening(scope);}catch{/* A withdrawn current-work fixture must hold. */}
      expect((await state()).facts.filter(fact=>fact.registryId==='resource-b')).toHaveLength(0);
      await rows().updateOne(workKey,{$set:{data:{...grant,payloadHash:ruleEpisodeHash(grant)}}});
      for(let attempt=0;attempt<12&&(await state()).facts.every(fact=>fact.registryId!=='resource-b');attempt++)await child.reconcileOpening(scope);
      expect((await state()).facts.filter(fact=>fact.registryId==='resource-b')).toHaveLength(1);
      await child.reconcileOpening(scope);expect((await state()).facts.filter(fact=>fact.registryId==='resource-b')).toHaveLength(1);
    }finally{authority.onModuleDestroy();intake.onModuleDestroy();join.onModuleDestroy();}
  },240000);
  it('holds a Count-first historical opening rather than promoting it to SOURCE',async()=>{
    await closeNative();native=new NativePolicyRuntimeWriterFixture(start,value=>{now=value;});await native.initialize(analyticsUri!,true);await useOwnedDriverSessions(native.connection,native.name,/^i4_runtime_native_[a-f0-9]{32}$/);
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    Reflect.set(native.writer,'rulePinAlerts',{send:(_pattern:unknown,input:Parameters<PreparedPolicyOperation['status']>[0])=>from(operations.status(input)),close:()=>undefined});
    await setup('drawing','occurrence','predicate',true);
  },240000);
  it('uses actual Count and SOURCE owners for a later ANY predicate and sends one pinned sequence stage',async()=>{
    await closeNative();native=new NativePolicyRuntimeWriterFixture(start,value=>{now=value;});await native.initialize(analyticsUri!,true);await useOwnedDriverSessions(native.connection,native.name,/^i4_runtime_native_[a-f0-9]{32}$/);
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    Reflect.set(native.writer,'rulePinAlerts',{send:(_pattern:unknown,input:Parameters<PreparedPolicyOperation['status']>[0])=>from(operations.status(input)),close:()=>undefined});
    await setup('drawing','occurrence','predicate');const later=RuleMilestoneV1Schema.parse(predicateLater),scope=countScope(later);
    const before=await state(),counts=fixtureMountedCounts!.counts;
    const child=Reflect.get(counts,'policy') as MeasurementRuleCountsPolicyChild;if(!child)throw new Error('fixture_mounted_child_missing');
    expect(before.facts.filter(fact=>fact.registryId===registryId)).toHaveLength(2);
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'actionable'})).toBe(0);
    expect(await store.transaction(tenantId,scopeKey(scope),tx=>tx.get('policy_child','predicate-trigger'))).toBeNull();
    await expect(child.reconcileOwned({...scope,tenantId:'foreign-tenant'})).rejects.toThrow();
    await expect(child.reconcileOwned({...scope,registryId:'foreign-camera'})).rejects.toThrow();
    const headKey={tenantId,policyId:selected.policyId,kind:'head',key:'head'},savedHead=await rows().findOne(headKey).lean().exec();
    if(!savedHead)throw new Error('fixture_predicate_head_missing');
    const revisionKey={tenantId,policyId:selected.policyId,kind:'revision',key:String(selected.revision)},savedRevision=await rows().findOne(revisionKey).lean().exec();
    if(!savedRevision)throw new Error('fixture_predicate_revision_missing');
    await rows().updateOne(revisionKey,{$set:{'data.windowMs':selected.windowMs+1}});
    await counts.reconcile(scope);
    expect(await store.transaction(tenantId,scopeKey(scope),tx=>tx.get('policy_child','predicate-trigger'))).toBeNull();
    await rows().updateOne(revisionKey,{$set:{data:savedRevision.data}});
    for(let attempt=0;attempt<8;attempt++)await counts.reconcile(scope);
    const predicateCursor=await store.transaction(tenantId,scopeKey(scope),tx=>tx.get<{through:number}>('policy_child','predicate-trigger'));
    if(predicateCursor?.through!==2)await diagnosePredicateOwner(child,scope,'any');
    expect(await store.transaction(tenantId,scopeKey(scope),tx=>tx.get('policy_child','predicate-trigger'))).toMatchObject({through:2});
    const after=await state(),points=after.facts.filter(fact=>fact.kind==='rule'&&fact.status==='observed_occurrence'&&fact.predicateTransition);
    expect(points).toHaveLength(1);expect(points[0].episodeId).toBe(opening.milestone.episodeId);expect(points[0].openingSourceId).toBe(opening.open.sourceEventId);
    const action=await rows().findOne({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'stage'}).lean().exec();
    if(!action)throw new Error('fixture_predicate_actionable_missing');const stage=ActionableFactSchema.parse(action.data);
    expect(stage.factIds).toContain(points[0].id);await counts.reconcile(scope);
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'actionable'})).toBe(1);
    await queue(stage,'dispatch');
    const queued=await jobs().findOne({tenantId,status:'queued'}).lean().exec();if(!queued)throw new Error('fixture_queued_job_missing');
    expect(fixtureEnqueueAt).toBeDefined();expect(queued.retryAfter?.getTime()).toBe(fixtureEnqueueAt);expect(queued.retryAfter!.getTime()).toBeLessThanOrEqual(now);
    const send=provider(),providerErrors:Array<{method:string;name:string;message:string;stack?:string}>=[];
    const registrations=[...(Reflect.get(nativeOutbox,'adapters') as Map<unknown,{adapter:{channel:string;provider:string}}>).values()];
    const rawExecution=Reflect.get(queued,'i4Execution'),rawPayload=Reflect.get(queued,'payload'),binding=rawPayload&&typeof rawPayload==='object'?Reflect.get(rawPayload,'notificationDecision'):undefined;
    const beforeClaim={draining:Reflect.get(nativeOutbox,'draining')===true,adapterRegistered:registrations.length>0,
      channelMatch:registrations.some(item=>item.adapter.channel===queued.channel),providerMatch:registrations.some(item=>item.adapter.channel===queued.channel&&item.adapter.provider===queued.provider),
      payloadPresent:rawPayload!==undefined,statusEligible:['queued','retry_scheduled'].includes(queued.status),retryDue:queued.retryAfter instanceof Date&&queued.retryAfter.getTime()<=now,
      acceptanceEligible:Reflect.get(binding&&typeof binding==='object'?binding:{},'policyExecutionVersion')!==1||Reflect.get(queued,'providerAcceptanceState')!=='indeterminate',
      executionEligible:rawExecution===undefined||!!rawExecution&&typeof rawExecution==='object'&&Reflect.get(rawExecution,'state')==='returned'&&(Reflect.get(rawExecution,'outcome')==='rejected'||Reflect.get(rawExecution,'outcome')==='not_invoked')};
    const providerDescriptors=new Map<string,PropertyDescriptor|undefined>();
    if(process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true')for(const method of ['prepare','begin']){
      const original=Reflect.get(providerOwner,method);if(typeof original!=='function')throw new Error('fixture_provider_probe_unavailable');
      providerDescriptors.set(method,Object.getOwnPropertyDescriptor(providerOwner,method));Reflect.set(providerOwner,method,async(...args:unknown[])=>{try{return await Reflect.apply(original,providerOwner,args);}catch(error){
        if(providerErrors.length<8)providerErrors.push(error instanceof Error?{method,name:error.name,message:error.message,stack:error.stack}:{method,name:'non_error',message:''});throw error;}});
    }
    let drainResult:Awaited<ReturnType<DeliveryOutboxService['processDueJobs']>>;
    try{drainResult=await nativeOutbox.processDueJobs(new Date(now));}finally{for(const [method,descriptor] of providerDescriptors){if(descriptor)Object.defineProperty(providerOwner,method,descriptor);else Reflect.deleteProperty(providerOwner,method);}}
    if(send.mock.calls.length!==1&&process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true'){
      const observed=await jobs().find({tenantId}).limit(16).lean().exec();
      const operations=await rows().find({tenantId,kind:'i4.actionable-operation'}).limit(32).lean().exec();
      capturePrivateFixtureDiagnostic('provider',{kind:'predicate-provider-refusal-v1',beforeClaim,processed:drainResult.processed,errors:providerErrors,jobs:observed.map(row=>({status:row.status,lastError:Reflect.get(row,'lastError'),execution:Reflect.get(row,'i4Execution')})),
        operations:operations.map(row=>({key:row.key,data:row.data}))});
    }
    expect(send).toHaveBeenCalledTimes(1);
  },240000);
  it('retains an unknown predicate transition and later admits one proved transition in the same episode',async()=>{
    await closeNative();native=new NativePolicyRuntimeWriterFixture(start,value=>{now=value;});await native.initialize(analyticsUri!,true);await useOwnedDriverSessions(native.connection,native.name,/^i4_runtime_native_[a-f0-9]{32}$/);
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    Reflect.set(native.writer,'rulePinAlerts',{send:(_pattern:unknown,input:Parameters<PreparedPolicyOperation['status']>[0])=>from(operations.status(input)),close:()=>undefined});
    await setup('drawing','occurrence','predicate_unknown');const scope=countScope(RuleMilestoneV1Schema.parse(predicateLater));
    const counts=fixtureMountedCounts!.counts,child=Reflect.get(counts,'policy') as MeasurementRuleCountsPolicyChild;
    if(!child)throw new Error('fixture_mounted_child_missing');
    {
      const last=RuleMilestoneV1Schema.parse(predicateLater),savedInput=await store.transaction(tenantId,scopeKey(scope),tx=>tx.get<{hash:string;milestone:RuleMilestoneV1}>('milestone_input',last.milestoneId));
      if(!savedInput)throw new Error('fixture_predicate_input_missing');
      await store.transaction(tenantId,scopeKey(scope),tx=>tx.put('milestone_input',last.milestoneId,{...savedInput,hash:'f'.repeat(64)}));
      for(let attempt=0;attempt<predicateMilestones.length+3;attempt++)await counts.reconcile(scope);
      const blocked=await store.transaction(tenantId,scopeKey(scope),tx=>tx.get<{through:number}>('policy_child','predicate-trigger'));
      expect(blocked?.through??0).toBeLessThan(last.operationSequence);
      expect((await state()).facts.filter(fact=>fact.kind==='rule'&&fact.predicateTransition)).toHaveLength(0);
      await store.transaction(tenantId,scopeKey(scope),tx=>tx.put('milestone_input',last.milestoneId,savedInput));
      for(let attempt=0;attempt<predicateMilestones.length+6;attempt++)await counts.reconcile(scope);
      const dispositions=await rows().find({tenantId,policyId:scopeKey(scope),kind:'predicate-disposition','data.predicateIndex':0}).lean().exec();
      expect(dispositions.some(row=>row.data.status==='indeterminate'&&row.data.reason==='unknown_prior')).toBe(true);
      if(dispositions.filter(row=>row.data.status==='proved').length!==1)await diagnosePredicateOwner(child,scope,'retry');
      expect(dispositions.filter(row=>row.data.status==='proved')).toHaveLength(1);
      const points=(await state()).facts.filter(fact=>fact.kind==='rule'&&fact.predicateTransition);expect(points).toHaveLength(1);
      const before=dispositions.map(row=>policyHash(row.data)).sort();await counts.reconcile(scope);
      const replay=await rows().find({tenantId,policyId:scopeKey(scope),kind:'predicate-disposition','data.predicateIndex':0}).lean().exec();
      expect(replay.map(row=>policyHash(row.data)).sort()).toEqual(before);
      const proved=replay.find(row=>row.data.status==='proved');if(!proved)throw new Error('fixture_proved_disposition_missing');
      const saved=structuredClone(proved.data);await rows().updateOne({_id:Reflect.get(proved,'_id')},{$set:{'data.evidenceHash':'f'.repeat(64)}});
      await expect(child.reconcileOwned(scope)).rejects.toThrow();
      await rows().updateOne({_id:Reflect.get(proved,'_id')},{$set:{data:saved}});
    }
  },240000);
  registerVisitNativeCases({setup:async variant=>{
    await closeNative();start=new Date().getTime()-4000;now=start+50;
    native=new NativePolicyRuntimeWriterFixture(start,value=>{now=value;});await native.initialize(analyticsUri!);await useOwnedDriverSessions(native.connection,native.name,/^i4_runtime_native_[a-f0-9]{32}$/);
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    Reflect.set(native.writer,'rulePinAlerts',{send:(_pattern:unknown,input:Parameters<PreparedPolicyOperation['status']>[0])=>from(operations.status(input)),close:()=>undefined});
    visitVariant=variant;await setup('named_location','occurrence','visit');
    if(!visitSources||!visitBindings||!visitAuthority||!visitCapability||!materializer)throw new Error('fixture_visit_owner_missing');
    const choices=await visitBindings.choices({tenantId,internalToken:'fixture-token',actorId:'fixture-admin',actorType:'user',permissionId:'alerts.response_policies.read',
      allowedCameraIds:[...allowed],siteId:'site-a',registryId:'resource-b'});
    if(!choices.available||choices.items.length!==1)throw new Error('fixture_visit_binding_missing');
    const send=jest.fn(async()=>({providerMessageId:'fixture-only-provider-id'}));let installed=false;
    const deliveryCounts=async()=>({calls:send.mock.calls.length,jobs:await jobs().countDocuments({tenantId})});
    const deliver=async(raw:unknown)=>{const fact=ActionableFactSchema.parse(raw),actual=trigger(fact);
      const configured=process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true'?Reflect.get(notifications,'configured'):undefined;
      let descriptor:PropertyDescriptor|undefined,reason:unknown;
      if(configured){const original=Reflect.get(configured,'resolve');if(typeof original!=='function')throw new Error('fixture_visit_resolve_probe_unavailable');
        descriptor=Object.getOwnPropertyDescriptor(configured,'resolve');Reflect.set(configured,'resolve',async(...args:unknown[])=>{try{return await Reflect.apply(original,configured,args);}catch(error){reason=error;throw error;}});}
      let resolved:Awaited<ReturnType<NotificationDecisionsService['resolve']>>;
      try{resolved=await notifications.resolve(actual);}finally{if(configured){if(descriptor)Object.defineProperty(configured,'resolve',descriptor);else Reflect.deleteProperty(configured,'resolve');}}
      if(resolved.status!=='resolved')capturePrivateFixtureDiagnostic('visit-resolve',{kind:'visit-resolve-rejection-v1',resolution:resolved,
        exceptionClass:reason instanceof Error?reason.name:'non_error',message:reason instanceof Error?reason.message:String(reason),stack:reason instanceof Error?reason.stack:undefined});
      expect(resolved.status).toBe('resolved');await notifications.dispatch(actual);
      if(!installed){const queued=await jobs().findOne({tenantId,status:'queued'}).lean().exec();if(!queued)throw new Error('fixture_visit_queued_missing');
        expect(fixtureEnqueueAt).toBeDefined();expect(queued.retryAfter?.getTime()).toBe(fixtureEnqueueAt);expect(queued.retryAfter!.getTime()).toBeLessThanOrEqual(now);
        provider(send);installed=true;}await nativeOutbox.processDueJobs(new Date(now));return deliveryCounts();};
    return {tenantId,policy:selected,binding:choices.items[0].binding,connection,app:materializer,source,bindings:visitBindings,native:nativeEvidence,
      operations,visitAuthority,reader:visitReader!,now:()=>now,advance:async(ms:number)=>{const target=Math.max(now+ms,new Date().getTime()+100);await native.fresh(Math.max(0,target-start),12,visitNativeRegistry);},deliver,deliveryCounts};
  }});
  async function closedOccurrence(kind:'drawing'|'named_location'='drawing'){
    await setup(kind,'occurrence');const closed=await native.closeEpisode(1020);await materializer.closeRuleEpisode(closed.close);
    const actual={version:1 as const,tenantId,causalActionId:sourceOrigin.causalActionId,kind:'source_event' as const,
      triggerEventId:ruleEpisodeEventId(opening.open,'open'),registryIds:[registryId]};
    expect(closed.milestone.checkpoint.episodeState).toBe('closed');
    expect((await notifications.resolve(actual)).status).toBe('resolved');await notifications.dispatch(actual);
    const job=await jobs().findOne({tenantId,status:'queued'}).lean().exec();if(!job)throw new Error('fixture_closed_queued_missing');return {actual,job,closed};
  }
  it.each(['drawing','named_location'] as const)('dispatches one authorized %s CLOSED occurrence and its genuine reminder under actual immutable cuts, with no public active head',async kind=>{
    const {job,closed}=await closedOccurrence(kind),send=provider();
    const admission=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.historicalAdmission':{$exists:true}}).lean().exec();
    expect(admission?.data.operation).toMatchObject({purpose:'configured_cut',heads:[],immutableCuts:[{checkpointHash:closed.milestone.checkpoint.payloadHash,
      closingMilestoneHash:closed.milestone.payloadHash,openingCheckpointHash:opening.milestone.checkpoint.payloadHash}]});
    await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    expect(await jobs().findById(job._id).lean().exec()).toMatchObject({status:'sent',providerAcceptanceState:'accepted',expiresAt:job.expiresAt});
    const physical=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.providerExecution':{$exists:true}}).lean().exec();
    expect(physical?.data).toMatchObject({state:'committed',releasePending:false,operation:{purpose:'configured_cut',heads:[]},terminal:{status:'committed',cutHash:physical?.data.providerExecution.cutSeal.cutHash}});
    expect(Object.keys(physical!.data.providerExecution.cutSeal).sort()).toEqual(['bindingHash','cutHash','proofHash','version']);
    expect(physical!.data.terminal.decisionHash).toBeUndefined();
    const before=await rows().countDocuments({tenantId,kind:SOURCE_COMPLETION_KIND});await timer();
    const reminder=ActionableFactSchema.parse((await rows().findOne({tenantId,kind:'actionable','data.kind':'reminder'}).lean().exec())?.data);
    expect(reminder.factIds).not.toEqual((await rows().findOne({tenantId,kind:'actionable','data.kind':'stage'}).lean().exec())?.data.factIds);
    await queue(reminder);await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(2);
    await nativeOutbox.processDueJobs(new Date(now+60000));await providerOwner.recoverPage();expect(send).toHaveBeenCalledTimes(2);
    expect(await rows().countDocuments({tenantId,kind:SOURCE_COMPLETION_KIND})).toBe(before);
    expect(await native.model('MeasurementRuleCheckpoint').countDocuments({currentActionablePin:{$exists:true}})).toBe(0);
    const timers=await rows().find({tenantId,kind:'i4.actionable-operation','data.operation.purpose':'policy_timer'}).lean().exec();
    expect(timers).toHaveLength(1);expect(timers[0].data.operation).toMatchObject({heads:[],immutableCuts:[{closingMilestoneHash:closed.milestone.payloadHash}]});
    expect(JSON.stringify(await rows().find({tenantId,kind:'i4.actionable-operation'}).lean().exec())).not.toMatch(/qa-only@example|fixture@example|https?:|snapshotUrl|mediaUrl/);
  },180000);
  it('retains an unknown CLOSED provider effect as minimal reconciliation provenance after job expiry, and never sends it again',async()=>{
    const {job}=await closedOccurrence(),send=provider(jest.fn(async()=>{throw new DeliveryProviderError('fixture-unknown-acceptance',{retryable:true,acceptanceIndeterminate:true});}));
    await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    const physical=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.providerExecution':{$exists:true}}).lean().exec();
    expect(physical?.data).toMatchObject({state:'committed',status:'reconciliation',releasePending:false,providerExecution:{phase:'returned',outcome:'indeterminate'}});
    expect((await jobs().findById(job._id).lean().exec())?.expiresAt).toEqual(job.expiresAt);
    await jobs().deleteOne({_id:job._id,tenantId});now+=31000;await providerOwner.recoverPage();await nativeOutbox.processDueJobs(new Date());
    expect(send).toHaveBeenCalledTimes(1);expect(await jobs().countDocuments()).toBe(0);
    const retained=await rows().findOne({_id:physical!._id}).lean().exec();expect(retained?.data.status).toBe('reconciliation');
    await expect(transaction(session=>operations.requireDrained(session,tenantId))).rejects.toThrow('prepared_policy_operation_drain_required');
  },180000);
  it('rejects a mutated Map coverage capability before native pin acquisition or any timer write',async()=>{
    await setup();await native.fresh(1020);await native.fresh(2020);await native.fresh(3020);const currentState=await state(),evidence=await nativeEvidence.prepare({policy:selected,state:currentState,now});
    expect(evidence.coverage.size).toBeGreaterThan(0);Reflect.apply(Map.prototype.clear,evidence.coverage,[]);
    const body={version:1 as const,purpose:'policy_timer' as const,tenantId,operationId:'mutated-coverage',inputHash:'0'.repeat(64),policyId:selected.policyId,policyRevision:selected.revision,
      policyHash:policyHash(selected),caseId:currentState.id,caseVersion:currentState.version,timerGeneration:currentState.timerGeneration,dueAt:currentState.dueAt!,attemptGeneration:0,
      factSnapshotHash:policyHash(currentState.facts),heads:evidence.currentHeads},operation={...body,inputHash:ruleActionableOperationHash(body)};
    expect(()=>nativeEvidence.bindOperation(evidence,operation)).toThrow('native_policy_runtime_evidence_unavailable');
    expect(await rows().countDocuments({tenantId,kind:'actionable'})).toBe(0);expect(await jobs().countDocuments()).toBe(0);
    expect(await native.model('MeasurementRuleActionableOperation').countDocuments()).toBe(0);expect(await state()).toEqual(currentState);
  },180000);
  it('enrolls real native N+1 with the unchanged retained N snapshot, pins N+1 while Alerts remains N, then commits through the actual operation owner',async()=>{
    await setup();const before=await state(),oldSnapshot=policyHash(before.facts),oldCheckpoint=before.facts[0].checkpoint!;
    await advanceToPersistedTimerDue(before);await native.fresh(Math.max(2020,now-start));const evidence=await nativeEvidence.prepare({policy:selected,state:before,now});
    expect(evidence.currentHeads).toHaveLength(1);const latest=evidence.currentHeads[0];expect(latest.decisionThrough).toBe(oldCheckpoint.decisionThrough+1);
    const body={version:1 as const,purpose:'policy_timer' as const,tenantId,operationId:'native-real-N-to-N1',inputHash:'0'.repeat(64),policyId:selected.policyId,policyRevision:selected.revision,
      policyHash:policyHash(selected),caseId:before.id,caseVersion:before.version,timerGeneration:before.timerGeneration,dueAt:before.dueAt!,attemptGeneration:0,
      factSnapshotHash:oldSnapshot,heads:evidence.currentHeads},operation={...body,inputHash:ruleActionableOperationHash(body)};
    nativeEvidence.bindOperation(evidence,operation);
    try{expect(await operations.enrollTimer(operation)).toBe('open');}catch(error){try{
      const due=await rows().findOne({tenantId,policyId:selected.policyId,kind:'i3.timer-due',key:before.id}).lean().exec();
      const head=await rows().findOne({tenantId,policyId:selected.policyId,kind:'head',key:'head'}).lean().exec();
      const revision=await rows().findOne({tenantId,policyId:selected.policyId,kind:'revision',key:String(operation.policyRevision)}).lean().exec(),parsedPolicy=ResponsePolicyV1Schema.safeParse(revision?.data);
      const current=await state();capturePrivateFixtureDiagnostic('timer-case',{kind:'timer-enroll-guard-v1',headEnabled:head?.data?.enabled===true,
        active:current.status==='active',caseIdentity:current.id===operation.caseId&&current.tenantId===operation.tenantId&&current.policyId===operation.policyId,caseRevision:current.revision===operation.policyRevision&&current.revision>policyWithdrawalCutoff(head?.data as Head|undefined),policyValid:parsedPolicy.success&&policyHash(parsedPolicy.data)===operation.policyHash,caseVersion:current.version===operation.caseVersion,
        generation:current.timerGeneration===operation.timerGeneration,dueMatches:current.dueAt===operation.dueAt,dueReached:operation.dueAt<=Date.now(),
        dueExists:!!due,duePending:due?.data?.status==='pending',dueScope:due?.data?.tenantId===operation.tenantId&&due?.data?.policyId===operation.policyId&&due?.data?.caseId===operation.caseId,
        dueCaseVersion:due?.data?.caseVersion===operation.caseVersion,dueGeneration:due?.data?.timerGeneration===operation.timerGeneration,
        dueTime:due?.data?.dueAt===operation.dueAt,dueAttempt:due?.data?.attemptGeneration===operation.attemptGeneration,factSnapshot:policyHash(current.facts)===operation.factSnapshotHash});}catch{/* Preserve the actual enrollment failure. */}throw error;
    }expect(await state()).toEqual(before);
    const pin=await operations.acquire(operation);expect(pin.heads).toEqual([latest]);expect(operation.factSnapshotHash).toBe(oldSnapshot);expect(await state()).toEqual(before);
    expect(await native.model('MeasurementRuleCheckpoint').findOne({tenantId,registryId,ruleId:'native-rule'}).lean().exec())
      .toMatchObject({currentActionablePin:{operationId:operation.operationId,inputHash:operation.inputHash}});
    const session=await connection.startSession();let committed=false;
    try{await nativeEvidence.withEvidence(evidence,operation,check=>session.withTransaction(async()=>operations.consumeTimerInSession(session,operation,pin,async tx=>{
      expect(await check(session)).toBe(true);
      const authority={verifyMilestone:async()=>null,verifyExternal:async()=>null,authorizePolicy:async()=>false,
        assertCurrent:async(_tx:unknown,input:typeof evidence.inputs[number])=>evidence.inputs.includes(input)&&input.validUntil>now&&await check(session)};
      const evaluator=new ResponsePolicyService(store,authority,undefined,undefined,()=>now,(inner,fact)=>nativeEvidence.captureInSession(inner,evidence,fact));
      await nativeEvidence.runInSession(tx,evidence,wrapped=>evaluator.runPreparedTimerInSession(wrapped,operation,evidence.inputs,now,evidence.coverage));
      expect(await check(session)).toBe(true);
    }),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}}));committed=true;
    }finally{await session.endSession();if(!committed)await operations.abort(operation);await operations.release(operation);}
    const after=await state();expect(after.version).toBe(before.version+1);expect(after.facts[0].checkpoint?.id).toBe(latest.checkpointId);
    expect(await jobs().countDocuments()).toBe(0);expect(await rows().countDocuments({tenantId,kind:'actionable'})).toBeLessThanOrEqual(1);
  },180000);
  it.each(['wrong_episode','fabricated_checkpoint'] as const)('rejects %s before real enrollment, pin creation, actionable or job',async change=>{
    await setup();const before=await state();await native.fresh(2020);const evidence=await nativeEvidence.prepare({policy:selected,state:before,now});
    const heads=evidence.currentHeads.map(head=>change==='wrong_episode'?{...head,episodeId:'foreign-episode'}:
      {...head,checkpointId:'fabricated-checkpoint',checkpointHash:'f'.repeat(64)});
    const body={version:1 as const,purpose:'policy_timer' as const,tenantId,operationId:`native-deny-${change}`,inputHash:'0'.repeat(64),policyId:selected.policyId,policyRevision:selected.revision,
      policyHash:policyHash(selected),caseId:before.id,caseVersion:before.version,timerGeneration:before.timerGeneration,dueAt:before.dueAt!,attemptGeneration:0,
      factSnapshotHash:policyHash(before.facts),heads},operation={...body,inputHash:ruleActionableOperationHash(body)};
    expect(()=>nativeEvidence.bindOperation(evidence,operation)).toThrow('native_policy_runtime_evidence_unavailable');
    expect(await rows().countDocuments({tenantId,kind:'i4.actionable-operation'})).toBe(0);expect(await native.model('MeasurementRuleActionableOperation').countDocuments()).toBe(0);
    expect(await rows().countDocuments({tenantId,kind:'actionable'})).toBe(0);expect(await jobs().countDocuments()).toBe(0);expect(await state()).toEqual(before);
  },180000);
  it.each(['consent','iam','work','policy','named_membership'] as const)('holds the real queued native stage after current %s revocation without a physical attempt',async gate=>{
    await setup(gate==='named_membership'?'named_location':'drawing');await queue(await duration());
    if(gate==='consent')await rows().updateOne({tenantId,kind:'i4.policy-route'},{$set:{'data.consent':'opted_out'},$inc:{'data.revision':1}});
    if(gate==='iam')allowed=[];
    if(gate==='work')await rows().updateOne({tenantId,kind:'i4.work-head'},{$set:{'data.fence.state':'revoked'}});
    if(gate==='policy')await rows().updateOne({tenantId,policyId:selected.policyId,kind:'head'},{$set:{'data.enabled':false,'data.withdrawnThroughRevision':selected.revision}});
    if(gate==='named_membership')locationEnabled=false;
    const send=provider();await nativeOutbox.processDueJobs(new Date());expect(send).not.toHaveBeenCalled();
    expect(await connection.model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);expect(await rows().countDocuments({tenantId,kind:'i4.actionable-operation','data.providerExecution.phase':'executing'})).toBe(0);
  },180000);
  it('rolls native timer, actionable capture and progress continuation back together, then advances the exact failed slot for a fresh retry',async()=>{
    await setup();await native.fresh(1020);await native.fresh(2020);await native.fresh(3020);const before=await state();
    const progressBefore=await rows().find({tenantId,kind:'i4.policy-progress-result'}).lean().exec(),capture=nativeEvidence.captureInSession.bind(nativeEvidence);
    const fail=jest.spyOn(nativeEvidence,'captureInSession').mockImplementationOnce(async(...args)=>{await capture(...args);throw new Error('fixture_after_real_capture');});
    let slotCaptured=false,timerCaseOutcome:'not_called'|'passed'|'rejected'='not_called';const captureSlot=(phase:'release'|'advance',error:unknown)=>{if(slotCaptured)return;slotCaptured=true;
      const message=error instanceof Error?error.message:'';try{capturePrivateFixtureDiagnostic('timer-slot',{kind:'timer-slot-refusal-v1',phase,timerCaseOutcome,code:message.includes('prepared_policy_operation_unavailable')?'operation_unavailable':'other'});}catch{/* Preserve the original owner failure. */}};
    const timerCase=Reflect.get(operations,'timerCase'),timerCaseDescriptor=Object.getOwnPropertyDescriptor(operations,'timerCase');
    if(typeof timerCase!=='function')throw new Error('fixture_timer_case_probe_unavailable');
    Reflect.set(operations,'timerCase',async(...args:unknown[])=>{try{const result=await Reflect.apply(timerCase,operations,args);timerCaseOutcome='passed';return result;}catch(error){timerCaseOutcome='rejected';throw error;}});
    const release=operations.release.bind(operations),advance=operations.advanceTimerSlot.bind(operations);
    const releaseSpy=jest.spyOn(operations,'release').mockImplementationOnce(async operation=>{try{return await release(operation);}catch(error){captureSlot('release',error);throw error;}});
    const advanceSpy=jest.spyOn(operations,'advanceTimerSlot').mockImplementationOnce(async operation=>{
      timerCaseOutcome='not_called';try{return await advance(operation);}catch(error){captureSlot('advance',error);throw error;}});
    try{await expect(timer()).rejects.toThrow('fixture_after_real_capture');}finally{fail.mockRestore();advanceSpy.mockRestore();releaseSpy.mockRestore();if(timerCaseDescriptor)Object.defineProperty(operations,'timerCase',timerCaseDescriptor);else Reflect.deleteProperty(operations,'timerCase');}
    expect(await state()).toEqual(before);expect(await rows().countDocuments({tenantId,kind:'actionable'})).toBe(0);expect(await jobs().countDocuments()).toBe(0);
    expect(await rows().find({tenantId,kind:'i4.policy-progress-result'}).lean().exec()).toEqual(progressBefore);
    const failed=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.operation.purpose':'policy_timer'}).lean().exec();
    expect(failed?.data).toMatchObject({state:'aborted',releasePending:false});
    const due=await rows().findOne({tenantId,kind:'i3.timer-due',key:before.id}).lean().exec();expect(due?.data.attemptGeneration).toBe(1);
    await timer();expect(await rows().countDocuments({tenantId,kind:'actionable','data.kind':'stage'})).toBe(1);
    expect(await rows().countDocuments({tenantId,kind:'i4.actionable-operation','data.operation.purpose':'policy_timer'})).toBe(2);
  },180000);
  it('allows driver retries on the same logical session and rejects a foreign session and a later replay of the spent native capability',async()=>{
    await setup();await native.fresh(1020);await native.fresh(2020);
    const currentState=await state();await advanceToPersistedTimerDue(currentState);await native.fresh(Math.max(3020,now-start));
    const evidence=await nativeEvidence.prepare({policy:selected,state:currentState,now});
    const body={version:1 as const,purpose:'policy_timer' as const,tenantId,operationId:'native-session-fence',inputHash:'0'.repeat(64),policyId:selected.policyId,policyRevision:selected.revision,
      policyHash:policyHash(selected),caseId:currentState.id,caseVersion:currentState.version,timerGeneration:currentState.timerGeneration,dueAt:currentState.dueAt!,attemptGeneration:0,
      factSnapshotHash:policyHash(currentState.facts),heads:evidence.currentHeads},operation={...body,inputHash:ruleActionableOperationHash(body)};
    nativeEvidence.bindOperation(evidence,operation);expect(await operations.enrollTimer(operation)).toBe('open');await operations.acquire(operation);
    const session=await connection.startSession(),foreign=await connection.startSession();let retries=0;
    try{await nativeEvidence.withEvidence(evidence,operation,async check=>{
      // A real aborted driver transaction reruns its callback with the SAME ClientSession.
      await session.withTransaction(async()=>{retries++;expect(await check(session)).toBe(true);
        if(retries===1){const error=new mongo.MongoServerError({message:'fixture_retry',code:112});error.addErrorLabel('TransientTransactionError');throw error;}
        foreign.startTransaction();await expect(check(foreign)).rejects.toThrow('native_policy_runtime_evidence_unavailable');await foreign.abortTransaction();
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
    });expect(retries).toBe(2);
    await expect(nativeEvidence.withEvidence(evidence,operation,async()=>undefined)).rejects.toThrow('native_policy_runtime_evidence_unavailable');
    }finally{if(session.inTransaction())await session.abortTransaction();if(foreign.inTransaction())await foreign.abortTransaction();await session.endSession();await foreign.endSession();
      const retained=await operations.status({tenantId,operationId:operation.operationId,inputHash:operation.inputHash});if(retained.data?.status==='open')await operations.abort(operation);await operations.release(operation);}
    expect(await rows().countDocuments({tenantId,kind:'actionable'})).toBe(0);expect(await jobs().countDocuments()).toBe(0);
  },180000);
  it('does not silently drop a historical external contributor when no genuine health owner is installed',async()=>{
    await setup();const current=await state(),nativeFact=current.facts[0];if(!nativeFact)throw new Error('fixture_native_fact_missing');
    const health={...nativeFact,id:'health-fact',kind:'external_alert' as const,status:'observed_interval' as const,domainClass:'health' as const,
      historicalCoverage:{openingObservationId:'opening',openingCutHash:'a'.repeat(64),terminalObservationId:'terminal',terminalCutHash:'b'.repeat(64),monitorRevision:'c'.repeat(64)}};
    await expect(nativeEvidence.prepare({policy:selected,state:{...current,facts:[...current.facts,health]},now})).rejects.toThrow('native_policy_runtime_evidence_unavailable');
  });
  it('evaluates and dispatches a configured reminder using real native plus immutable health owner evidence',async()=>{
    const {stage,delivery,evaluation,sample,setObserved}=await healthStage(true);const due=(await state()).dueAt;if(!due)throw new Error('fixture_mixed_health_due_missing');
    setObserved('ready');await sample(74000);now=Math.max(now,due+1);await timer();
    const reminder=ActionableFactSchema.parse((await rows().findOne({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'reminder'}).lean().exec())?.data);
    const operation=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.operation.purpose':'policy_timer','data.state':'committed'}).lean().exec();
    expect(operation?.data.operation.auxiliaryProofHash).toMatch(/^[a-f0-9]{64}$/);
    const healthFact=await rows().findOne({tenantId,policyId:selected.policyId,kind:'verified-fact',key:{$in:stage.factIds},'data.kind':'external_alert'}).lean().exec();
    if(!healthFact)throw new Error('fixture_health_history_missing');expect(reminder.factIds).toContain(healthFact.key);
    await queue(reminder,'health-resolve');const send=provider();await nativeOutbox.processDueJobs(new Date(now));expect(send).toHaveBeenCalledTimes(1);
    delivery.onModuleDestroy();evaluation.onModuleDestroy();
  },240000);
  it('holds a foreign trigger camera absent from genuine issued health and native facts',async()=>{
    const {stage,delivery,evaluation}=await healthStage();const actual=trigger(stage);
    expect(actual.registryIds.slice().sort()).toEqual(['resource-a','resource-b']);
    const scope={tenantId,policyId:occurrencePolicyId(occurrenceId(actual)),kind:'i4.intent',key:'head'};
    const original=await rows().findOne(scope).lean().exec();if(!original)throw new Error('fixture_health_intent_missing');
    const changed={...actual,registryIds:[...actual.registryIds,'foreign-camera']};
    const method=Reflect.get(owner,'reconstructOriginal'),descriptor=Object.getOwnPropertyDescriptor(owner,'reconstructOriginal');let reached=false;
    if(typeof method!=='function')throw new Error('fixture_cut_owner_probe_missing');
    Reflect.set(owner,'reconstructOriginal',async(...args:unknown[])=>{
      const head=args[1] as {trigger?:{registryIds?:string[]}},sets=args[6] as Record<string,PreparedNativePolicyEvidenceSet>|undefined;
      if(head?.trigger?.registryIds?.includes('foreign-camera')&&sets){
        const all=Object.values(sets).flatMap(set=>[...set.inputs,...nativeEvidence.healthInputsFor(set)]);
        reached=all.some(input=>input.fact.tenantId===tenantId&&input.fact.registryId==='resource-a')&&all.some(input=>input.fact.tenantId===tenantId&&input.fact.registryId==='resource-b')&&all.every(input=>input.fact.registryId!=='foreign-camera');
      }
      return Reflect.apply(method,owner,args);
    });
    await rows().updateOne(scope,{$set:{'data.trigger':changed}});
    try{expect((await notifications.resolve(changed)).status).toBe('held');expect(reached).toBe(true);expect(await jobs().countDocuments({tenantId})).toBe(0);}
    finally{if(descriptor)Object.defineProperty(owner,'reconstructOriginal',descriptor);else Reflect.deleteProperty(owner,'reconstructOriginal');await rows().updateOne(scope,{$set:{data:original.data}});}
    expect((await notifications.resolve(actual)).status).toBe('resolved');expect(await jobs().countDocuments({tenantId})).toBe(0);
    delivery.onModuleDestroy();evaluation.onModuleDestroy();
  },240000);

  it('revokes a genuine health continuation after callback failure and rejects a foreign session',async()=>{
    const result=await healthStage(false,false,'throw_once');expect(result.faultCount).toBe(1);expect(result.foreignChecked).toBe(true);expect(result.stage).toBeTruthy();
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'external-receipt','data.status':'accepted'})).toBeGreaterThan(0);
    if(!result.staleCheck||!result.staleEvidence)throw new Error('fixture_health_stale_capability_missing');
    const issued=Reflect.get(nativeEvidence,'issued') as WeakMap<object,unknown>;expect(issued.has(result.staleEvidence)).toBe(false);
    const stale=result.staleCheck;await transaction(async session=>{await expect(stale(session)).rejects.toThrow('native_policy_runtime_evidence_unavailable');});
    result.delivery.onModuleDestroy();result.evaluation.onModuleDestroy();
  },240000);
  it.each(['revoked_approval','wrong_input','wrong_operation'] as const)('holds health evaluation when %s changes after the genuine refresh',async fault=>{
    const result=await healthStage(false,false,fault);expect(result.faultCount).toBeGreaterThan(0);
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'stage'})).toBe(0);
    expect(await jobs().countDocuments({tenantId})).toBe(0);
    const evidence=await rows().find({tenantId,policyId:selected.policyId,kind:'health-evidence'}).lean().exec();expect(evidence.length).toBeGreaterThan(0);
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'external-receipt','data.status':'accepted'})).toBe(0);
  },240000);
  it('does not clear an owned health incident on a later unknown observation',async()=>{
    const {delivery,evaluation,sample,setObserved}=await healthStage(true);
    const alert=await connection.model<AlertEntity>(AlertEntity.name).findOne({tenantId,cameraId:'resource-b',type:'camera_health'}).lean().exec();
    if(!alert?.incidentId)throw new Error('fixture_health_source_missing');
    const due=(await state()).dueAt;if(!due)throw new Error('fixture_mixed_health_due_missing');
    setObserved('unknown');await sample(74000);now=Math.max(now,due+1);
    expect(await connection.model<AlertIncidentEntity>(AlertIncidentEntity.name).findOne({tenantId,id:alert.incidentId}).lean().exec()).toMatchObject({status:'active'});
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'health-evidence'})).toBeGreaterThan(0);
    await timer();expect(await rows().countDocuments({tenantId,kind:'actionable','data.kind':'reminder'})).toBe(1);
    delivery.onModuleDestroy();evaluation.onModuleDestroy();
  },240000);
  /** Real Alerts staff dispatcher, Ledger domain/outbox and verification receiver; IAM and provider are explicit fixture boundaries. */
  it.each(['verify','reopen_before_begin','verify_two_sources','verify_two_sources_stale_a','verify_two_sources_stale_b'] as const)('joins actual staff assignment and verify through %s',async variant=>{
    const twoSources=variant==='verify_two_sources'||variant==='verify_two_sources_stale_a'||variant==='verify_two_sources_stale_b';
    ledgerDbName=`i3_ledger_join_${randomUUID().replaceAll('-','')}`;ledgerConnection=await createConnection(uri!,{dbName:ledgerDbName}).asPromise();await useOwnedDriverSessions(ledgerConnection,ledgerDbName,/^i3_ledger_join_[a-f0-9]{32}$/);const l=ledgerConnection;
    await l.model(OperationsLedgerEventEntity.name,OperationsLedgerEventSchema).createIndexes();await l.model(OperationsLedgerOutboxEventEntity.name,OperationsLedgerOutboxEventSchema).createIndexes();
    await l.model(OperationsLedgerSettingsEntity.name,OperationsLedgerSettingsSchema).createIndexes();await l.model(OperationsAuditLogEntity.name,OperationsAuditLogSchema).createIndexes();
    await l.model(OperationsEscalationEntity.name,OperationsEscalationSchema).createIndexes();await l.model(OperationsTaskWorkflowEntity.name,OperationsTaskWorkflowSchema).createIndexes();
    await l.model(OperationsAlertTriageTenantFenceEntity.name,OperationsAlertTriageTenantFenceSchema).createIndexes();await l.model(OperationsAlertTriageTransitionEntity.name,OperationsAlertTriageTransitionSchema).createIndexes();
    const events=l.model<any>(OperationsLedgerEventEntity.name),outbox=l.model<OperationsLedgerOutboxEventEntity>(OperationsLedgerOutboxEventEntity.name),settings=l.model<any>(OperationsLedgerSettingsEntity.name),
      audits=l.model<any>(OperationsAuditLogEntity.name),escalations=l.model<any>(OperationsEscalationEntity.name),workflows=l.model<any>(OperationsTaskWorkflowEntity.name),
      fences=l.model<any>(OperationsAlertTriageTenantFenceEntity.name),projections=l.model<any>(OperationsAlertTriageTransitionEntity.name);
    await settings.create({tenantId,enabled:true,enabledSiteIds:[],rulePacks:[],updatedBy:'fixture'});
    const checkpoints=l.model(OperationsIngestionCheckpointEntity.name,OperationsIngestionCheckpointSchema),deadLetters=l.model(OperationsDeadLetterEntity.name,OperationsDeadLetterSchema),
      observations=l.model(OperationsObservationEntity.name,OperationsObservationSchema),areas=l.model(OperationsAreaEntity.name,OperationsAreaSchema),
      rules=l.model(OperationsRuleEntity.name,OperationsRuleSchema),contexts=l.model(OperationsContextEntity.name,OperationsContextSchema);
    await Promise.all([checkpoints.createIndexes(),deadLetters.createIndexes(),observations.createIndexes(),areas.createIndexes(),rules.createIndexes(),contexts.createIndexes()]);
    const unsupported=new Proxy({},{get(){throw new Error('fixture_unused_ledger_model');}}) as never;
    const domain=new OperationsLedgerDomainService(settings as never,checkpoints as never,deadLetters as never,outbox as never,unsupported,observations as never,areas as never,
      unsupported,rules as never,unsupported,contexts as never,unsupported,unsupported,events as never,escalations as never,unsupported,unsupported,unsupported,audits as never,unsupported,workflows as never);
    Reflect.set(domain,'escalationRoleActive',jest.fn().mockResolvedValue(true));Reflect.set(domain,'staffAssigneesEligible',jest.fn().mockResolvedValue(true));
    const actions=['assign','accept','attend','resolve','verify','reopen'],taskPolicy={revision:'r1',attendanceDueMs:60000,escalationRoleId:'supervisor',
      transitionRoles:Object.fromEntries(actions.map(action=>[action,['supervisor']])),evidenceKinds:Object.fromEntries(actions.map(action=>[action,['recordingId']]))};
    await domain.writeTaskPolicy({tenantId,actorId:'fixture-admin',actorRole:'supervisor',commandId:'staff-policy',expectedRevision:null,workflowId:'north',name:'North',cameraIds:twoSources?[registryId,'resource-b']:[registryId],allowedCameraIds:twoSources?[registryId,'resource-b']:[registryId],policy:taskPolicy});
    let deniedStaffCamera:string|undefined;
    const read=async(ownerName:string,command:string,tenant:string,body:any)=>{if(ownerName==='ledger')return domain.readStaffWorkflow(tenant,body);
      if(deniedStaffCamera&&command==='iam.permissions.resolve'&&body.context?.cameraId===deniedStaffCamera)return {data:[]};
      if(command==='iam.staff-enabled.read.v1')return {available:true,items:body.ids.map((id:string)=>({id,enabled:true}))};
      if(command==='iam.task-roles.resolve.v1')return {activeRoleIds:['supervisor'],matchedRoleIds:['supervisor']};
      return {data:['iam.bindings.read','operations.rules.write','alerts.response_policies.configure','operations.ledger.read','operations.events.review']};};
    const actualValidator=new ResponsePolicyFollowUpAuthorizer(read as never),validate=ResponsePolicyFollowUpAuthorizer.prototype.validate,config=ResponsePolicyFollowUpAuthorizer.prototype.validateConfigurator;
    const validateSpy=jest.spyOn(ResponsePolicyFollowUpAuthorizer.prototype,'validate').mockImplementation(policy=>validate.call(actualValidator,policy));
    const configSpy=jest.spyOn(ResponsePolicyFollowUpAuthorizer.prototype,'validateConfigurator').mockImplementation((policy,actorId)=>config.call(actualValidator,policy,actorId));
    const probing=twoSources&&process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true',witness:{receiver:string[];closure:Array<{outcome:string;matchingAttempts:number|null}>;verification:string[];capture:string[];probeUnavailable:boolean}={receiver:[],closure:[],verification:[],capture:[],probeUnavailable:false};
    const diagnosticCode=(error:unknown)=>{try{const d=error&&typeof error==='object'?Object.getOwnPropertyDescriptor(error,'message'):undefined,value=d&&'value'in d?d.value:undefined;
      return typeof value==='string'&&['INVALID_LEDGER_FACT','LEDGER_FACT_CAMERA_CONFLICT','LEDGER_FACT_OPENING_CONFLICT','LEDGER_FACT_JOURNAL_CONFLICT','LEDGER_TASK_TRANSITION_CONFLICT','response_policy_task_assignment_pending','response_policy_resolution_unavailable','prepared_policy_progress_unavailable','response_policy_result_unavailable','response_policy_task_receipt_unavailable'].includes(value)?value:'other';}catch{return 'other';}};
    const captureLedger=PolicyResolutionCapture.prototype.captureLedger;let captureSpy:jest.SpyInstance|undefined,openingTcpSpy:jest.SpyInstance|undefined;
    const previousAlertsTls=process.env.ALERTS_SERVICE_TLS_ENABLED;
    if(probing)try{captureSpy=jest.spyOn(PolicyResolutionCapture.prototype,'captureLedger').mockImplementation(async function(this:PolicyResolutionCapture,...args:Parameters<PolicyResolutionCapture['captureLedger']>){
      try{const result=await captureLedger.apply(this,args);witness.capture.push('returned');return result;}catch(error){witness.capture.push('threw:'+diagnosticCode(error));throw error;}});}catch{witness.probeUnavailable=true;}
    try{
      staffResolutionMode=true;await (twoSources?setup('named_location','occurrence','cross_camera',false,true):setup('named_location','duration','resolution'));
      if(!resolutionCapability)throw new Error('fixture_resolution_capability_missing');
      let twoSourceStage:ReturnType<typeof ActionableFactSchema.parse>|undefined,staffNativeOpening=opening,staffRegistry=registryId,staffSourceEvent=opening.open.sourceEventId,staffOpeningAlertId=ruleEpisodeEventId(opening.open,'open'),staffSourceCauses:string[]=[];
      if(twoSources){const first=await state(),firstSource=sourceOrigin.causalActionId,second=await nextOriginal(1020,'resource-b'),joined=await state();
        expect(joined.id).toBe(first.id);expect(joined.facts).toHaveLength(2);expect(second.origin.causalActionId).not.toBe(firstSource);staffNativeOpening=second.opening;staffRegistry='resource-b';staffSourceEvent=second.opening.open.sourceEventId;staffOpeningAlertId=second.eventId;staffSourceCauses=[firstSource,second.origin.causalActionId];
        twoSourceStage=ActionableFactSchema.parse((await rows().findOne({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'stage'}).lean().exec())?.data);}
      const incident=(await state()).facts.find(f=>f.kind==='rule'&&f.registryId===staffRegistry)?.incidentId;if(!incident)throw new Error('fixture_native_parent_missing');
      const workspace=new AlertsWorkspaceStore(connection.model(AlertTriageGenerationEntity.name) as never,connection.model(AlertIncidentEntity.name) as never,
        connection.model(AlertTriageReceiptEntity.name) as never,connection.model(AlertPreferenceEntity.name) as never,connection.model(AlertPreferenceReceiptEntity.name) as never,connection.model(ALERTS_OUTBOX_MODEL) as never);
      const triage=new AlertsTriageService(connection.model(AlertIncidentEntity.name) as never,connection.model(AlertTriageReceiptEntity.name) as never,connection.model(AlertTriageGenerationEntity.name) as never,
        connection.model(ALERTS_OUTBOX_MODEL) as never,workspace,materializer);
      await triage.transition({tenantId,incidentId:incident,actorId:'fixture-operator',allowedCameraIds:[staffRegistry],targetStatus:'acknowledged',expectedVersion:0,idempotencyKey:'staff-triage'});
      tokenDir=mkdtempSync(join(tmpdir(),'i3-ledger-token-'));writeFileSync(join(tokenDir,'token'),'fixture-ledger-token');process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE=join(tokenDir,'token');process.env.LEDGER_FACT_RESERVATIONS_ENABLED='true';process.env.ALERTS_SERVICE_TLS_ENABLED='true';
      const openingAuthority=new AlertsLedgerFactsService(materializer,new AlertsIncidentJournalService(connection.model(AlertsIncidentJournalEntity.name) as never,connection.model(AlertsIncidentJournalCursorEntity.name) as never),workspace);
      openingTcpSpy=jest.spyOn(ledgerTcp,'createInternalTcpClient').mockImplementation(()=>({send:(pattern:{cmd:string},payload:{tenantId:string;internalToken:string;body:{incidentId:string;allowedCameraIds:string[]}})=>{
        if(pattern.cmd!=='alerts.ledger.incident-task.opening.resolve.v1'||payload.tenantId!==tenantId)throw new Error('fixture_opening_command_unavailable');
        openingAuthority.authorizeLedgerFact(payload.internalToken);return from(triage.resolveForLedger({tenantId:payload.tenantId,...payload.body}));},close:async()=>undefined}) as never);
      const receipt=await connection.model<AlertTriageReceiptEntity>(AlertTriageReceiptEntity.name).findOne({tenantId,idempotencyKey:'staff-triage'}).lean().exec();
      const triageEvent=AlertTriageEventSchema.parse(receipt?.event);await new AlertsTriageProjectionService(projections as never,fences as never,new OperationsLedgerService({} as never)).project({tenantId,internalToken:'fixture-token',body:triageEvent});
      const checkpoint=staffNativeOpening.milestone.checkpoint,geometry=checkpoint.geometry,observed=checkpoint.predicates.find(value=>typeof value.value==='number')?.value;
      if(!checkpoint.sources.some(value=>value.eventId===staffSourceEvent)||typeof observed!=='number'||observed<=0)throw new Error('fixture_native_ledger_source_unavailable');
      await areas.create({id:'staff-area',tenantId,siteId:checkpoint.siteId,name:'Fixture area',areaType:'restricted',cameraIds:[staffRegistry],
        drawingRefs:[{registryId:staffRegistry,calibrationVersion:geometry.calibrationVersion,polygonIds:[geometry.id]}],enabledRulePackIds:['restricted_area_presence'],enabled:true});
      await rules.create({id:'staff-ledger-rule',tenantId,siteId:checkpoint.siteId,areaId:'staff-area',rulePackId:'restricted_area_presence',name:'Fixture rule',
        enabled:true,deployabilityStatus:'ready',financialBasisStatus:'unknown',parameters:{polygonId:geometry.id,cameraId:staffRegistry}});
      const ingested=await domain.publishAnalyticsEvents(tenantId,[{tenantId,eventId:staffSourceEvent,sourceEventId:staffSourceEvent,sourceService:'analytics-service',
        cameraId:staffRegistry,registryId:staffRegistry,siteId:checkpoint.siteId,calibrationVersion:geometry.calibrationVersion,topologyCursor:String(geometry.projectionSeq),
        polygonId:geometry.id,occupancy:observed,ts:Date.parse(checkpoint.occurredAt),evidenceRefs:{recordingId:'recording'}}]);
      expect(ingested).toMatchObject({published:1,failed:0,deadLettered:0});
      const materialized=await events.find({tenantId,'i5Materialization.sourceEventId':staffSourceEvent}).limit(2).lean().exec();
      expect(materialized).toHaveLength(1);const staffLedgerEventId=materialized[0].id;if(typeof staffLedgerEventId!=='string'||!staffLedgerEventId)throw new Error('fixture_ledger_materialization_missing');
      const stage=twoSourceStage??await duration(true);await new Promise(resolve=>setTimeout(resolve,Math.max(0,now-new Date().getTime()+5)));
      const runtime=new ResponsePolicyRuntimeAdmission(connection,true,undefined,true,undefined,resolutionCapability,()=>!!fixturePredicateRuntime&&hasMountedPredicateOwner(fixturePredicateRuntime)),alertsOutbox=new AlertsOutboxStore(connection.model(ALERTS_OUTBOX_MODEL) as never);
      const staffRows=connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL),staffNotice=await staffRows.findOne({tenantId,eventType:'alerts.response-policy.staff-follow-up.v1',aggregateId:stage.id}).lean().exec();
      if(!staffNotice)throw new Error('fixture_staff_notice_missing');
      expect(staffNotice.payload).toMatchObject({decisionId:stage.id,registryId:staffRegistry,sourceEventId:staffSourceEvent,openingAlertId:staffOpeningAlertId});
      expect(await staffRows.countDocuments({tenantId,eventType:'alerts.response-policy.staff-follow-up.v1',aggregateId:stage.id})).toBe(1);
      expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'response-result-history',key:stage.id})).toBe(1);
      expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'response-result-decision',key:stage.id})).toBe(1);
      const staff=new ResponsePolicyStaffOutboxDispatcher(alertsOutbox,materializer,connection,runtime,{healthSourceOwner:()=>source} as unknown as NotificationRuntime);
      if(twoSources){
        const event=staffNotice.payload as Parameters<typeof readCurrentStaffDecision>[1],anchorReader=(tx:import('../response-policy/response-policy.contract').PolicyTransaction,actionable:import('../response-policy/response-policy.contract').ActionableFact)=>staffSourceAnchor(connection,source,tx,actionable);
        const valid=async()=>expect(await readCurrentStaffDecision(store,event,anchorReader)).toMatchObject({policyId:selected.policyId}),
          invalid=()=>beginStaffDecision(store,event,materializer,actualValidator,Reflect.get(staff,'workspace'),runtime,anchorReader);
        await valid();
        const origin=await rows().findOne({tenantId,policyId:selected.policyId,kind:'i4.policy-actionable-origin',key:stage.id}).lean().exec();if(!origin)throw new Error('fixture_staff_origin_missing');
        await rows().updateOne({_id:origin._id},{$set:{'data.joinHash':'f'.repeat(64)}});
        await expect(invalid()).rejects.toThrow('response_policy_follow_up_source_unavailable');
        await rows().updateOne({_id:origin._id},{$set:{data:origin.data}});await valid();
        for(const cause of staffSourceCauses){const completion=await rows().findOne({...sourceScope(),kind:SOURCE_COMPLETION_KIND,key:cause}).lean().exec();if(!completion)throw new Error('fixture_staff_source_completion_missing');
          await rows().updateOne({_id:completion._id},{$set:{'data.causalActionId':'foreign-source'}});
          await expect(invalid()).rejects.toThrow('response_policy_follow_up_source_unavailable');
          await rows().updateOne({_id:completion._id},{$set:{data:completion.data}});await valid();}
        for(const camera of [registryId,'resource-b']){deniedStaffCamera=camera;await expect(invalid()).rejects.toThrow('staff_authority_unavailable');deniedStaffCamera=undefined;await valid();}
        expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'staff-follow-up-attempt'})).toBe(0);
      }
      let firstAssignment:Awaited<ReturnType<OperationsLedgerDomainService['assignStaffTask']>>|undefined,assignmentCalls=0;
      const firstDispatchCalls:Array<{command:string;outcome:string}>=[],assignmentReads:Array<Awaited<ReturnType<OperationsLedgerDomainService['readStaffAssignment']>>>=[];
      Reflect.set(Reflect.get(staff,'dispatcher'),'send',async(_owner:unknown,_command:unknown,tenant:string,body:any)=>{
        const entry={command:_command==='operations.ledger.staff-task.assignment.read.v1'?'assignment_read':_command==='operations.ledger.staff-task.assign.v2'?'assign_v2':'other',outcome:'pending'};firstDispatchCalls.push(entry);
        try{if(_owner!=='ledger'||tenant!==tenantId)throw new Error('fixture_ledger_command_unavailable');
          if(_command==='operations.ledger.staff-task.assignment.read.v1'){const value=await domain.readStaffAssignment(tenant,body);assignmentReads.push(structuredClone(value));entry.outcome='returned';return value;}
          if(_command!=='operations.ledger.staff-task.assign.v2')throw new Error('fixture_ledger_command_unavailable');
          assignmentCalls++;const result=await domain.assignStaffTaskV2(tenant,body);if(firstAssignment)expect(result).toEqual(firstAssignment);else firstAssignment=structuredClone(result);entry.outcome='returned';return result;}
        catch(error){entry.outcome=error instanceof Error&&error.name==='ZodError'?'zod_error':'other_error';throw error;}});
      const firstDispatchDiagnostic=(result:{claimedCount:number;publishedCount:number;failedCount:number})=>console.error('NATIVE_STAFF_FIRST_DIAGNOSTIC',JSON.stringify({claimedCount:result.claimedCount,publishedCount:result.publishedCount,failedCount:result.failedCount,assignmentCalls,calls:firstDispatchCalls}));
      if(twoSources){
        const stateBefore=await state(),incidentA=stateBefore.facts.find(f=>f.kind==='rule'&&f.registryId===registryId)?.incidentId,incidentB=stateBefore.facts.find(f=>f.kind==='rule'&&f.registryId==='resource-b')?.incidentId;
        if(!incidentA||!incidentB)throw new Error('fixture_staff_incident_missing');
        const retainedDecision=ResponsePolicyResultV1Schema.parse((await rows().findOne({tenantId,policyId:selected.policyId,kind:'response-result-decision',key:stage.id}).lean().exec())?.data);
        expect(retainedDecision.decisionId).toBe(stage.id);expect(retainedDecision.incidentIds).toHaveLength(2);expect(new Set(retainedDecision.incidentIds)).toEqual(new Set([incidentA,incidentB]));
        const [firstIncident,secondIncident]=retainedDecision.incidentIds,keys=retainedDecision.incidentIds.map(id=>policyHash([id,stage.caseId,stage.stageId]));
        const snapshot=async(session?:import('mongoose').ClientSession)=>{
          const views=await rows().find({tenantId,policyId:selected.policyId,kind:'incident-response',key:{$in:keys}}).sort({key:1}).session(session??null).lean().exec();
          const generation=await connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId}).session(session??null).lean().exec();
          const receipt=await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'staff-follow-up-receipt',key:stage.id}).session(session??null).exec();
          const history=await rows().find({tenantId,policyId:selected.policyId,kind:'response-result-history'}).sort({key:1}).session(session??null).lean().exec();
          const notices=await staffRows.find({tenantId,eventType:'alerts.incident-response.changed.v1'}).sort({_id:1}).session(session??null).lean().exec();
          return {views:views.map(row=>({key:row.key,data:row.data})),generation:generation?.generation??0,concurrencyVersion:generation?.concurrencyVersion??0,receipt,history:history.map(row=>({key:row.key,data:row.data})),notices:notices.map(row=>({_id:row._id,aggregateId:row.aggregateId,payload:row.payload,status:row.status}))};
        };
        const port=Reflect.get(staff,'workspace') as {fence(tx:import('../response-policy/response-policy.contract').PolicyTransaction,event:unknown):Promise<void>;changed(tx:import('../response-policy/response-policy.contract').PolicyTransaction,event:unknown,id:string,cameras:string[]):Promise<void>};
        const realFence=port.fence.bind(port),realChanged=port.changed.bind(port);let calls=0,preReceipt:Awaited<ReturnType<typeof snapshot>>|undefined,firstActuallyWritten=false,faultApplied=false;
        const fenceSpy=jest.spyOn(port,'fence').mockImplementation(async(tx,event)=>{calls++;if(calls===2&&tx.session)preReceipt=await snapshot(tx.session);return realFence(tx,event);});
        const changeSpy=jest.spyOn(port,'changed').mockImplementation(async(tx,event,id,cameras)=>{
          if(id===secondIncident){faultApplied=true;throw new Error('fixture_second_notice_failure');}
          await realChanged(tx,event,id,cameras);
          if(id===firstIncident&&preReceipt&&tx.session){const inside=await snapshot(tx.session),a=inside.views.find(row=>row.key===keys[0]),b=inside.views.find(row=>row.key===keys[1]);
            firstActuallyWritten=!!a?.data?.view?.task&&!b?.data?.view?.task&&inside.receipt===preReceipt.receipt+1&&inside.history.length===preReceipt.history.length+1&&inside.generation===preReceipt.generation+1&&inside.notices.length===preReceipt.notices.length+1;}
        });
        try{const failed=await staff.dispatchDue();firstDispatchDiagnostic(failed);expect(failed).toMatchObject({publishedCount:0,failedCount:1});}finally{changeSpy.mockRestore();fenceSpy.mockRestore();}
        expect(faultApplied).toBe(true);expect(firstActuallyWritten).toBe(true);if(!preReceipt)throw new Error('fixture_receipt_snapshot_missing');
        expect(preReceipt.receipt).toBe(0);expect(preReceipt.views).toHaveLength(2);expect(preReceipt.views.every(row=>!row.data.view.task)).toBe(true);
        expect(await snapshot()).toEqual(preReceipt);expect(await audits.countDocuments({tenantId,entityId:staffLedgerEventId,action:'task.assign'})).toBe(1);
        const retry=await staffRows.findOne({tenantId,eventType:'alerts.response-policy.staff-follow-up.v1',aggregateId:stage.id}).lean().exec();
        if(!retry?.nextAttemptAt)throw new Error('fixture_staff_retry_missing');expect((await staff.dispatchDue(retry.nextAttemptAt)).publishedCount).toBe(1);
      }else {const first=await staff.dispatchDue();firstDispatchDiagnostic(first);expect(first.publishedCount).toBe(1);}
      expect((await staff.dispatchDue()).publishedCount).toBe(0);if(twoSources){expect(assignmentCalls).toBe(1);expect(assignmentReads).toHaveLength(2);
        const [absent,committed]=assignmentReads;expect(absent.status).toBe('absent');expect(committed.status).toBe('committed');
        expect(absent).toMatchObject({tenantId,assignmentVersion:2});expect(committed).toMatchObject({tenantId,decisionId:absent.decisionId,assignmentVersion:2,commandId:absent.commandId,digest:absent.digest,outcome:firstAssignment});}
      expect(await staffRows.countDocuments({tenantId,eventType:'alerts.response-policy.staff-follow-up.v1',aggregateId:stage.id})).toBe(1);
      const assigned=await rows().findOne({tenantId,policyId:selected.policyId,kind:'staff-follow-up-receipt',key:stage.id}).lean().exec();
      if(!assigned)throw new Error('fixture_staff_assignment_receipt_missing');expect(assigned.data).toMatchObject({eventId:staffLedgerEventId,state:'assigned'});expect(assigned.data).toEqual(firstAssignment);
      const assignedEvent=await l.model<OperationsLedgerEventEntity>(OperationsLedgerEventEntity.name).findOne({tenantId,id:staffLedgerEventId}).lean().exec();
      if(!assignedEvent||Array.isArray(assignedEvent)||!(assignedEvent.task?.dueAt instanceof Date)||!(assignedEvent.lastUpdatedAt instanceof Date))throw new Error('fixture_staff_deadline_missing');
      expect(assignedEvent.task.dueAt.getTime()-assignedEvent.lastUpdatedAt.getTime()).toBe(60000);
      expect(await audits.countDocuments({tenantId,entityId:staffLedgerEventId,action:'task.assign'})).toBe(1);
      let closureNoticeBaseline=0;
      if(twoSources){
        const copies=await rows().find({tenantId,policyId:selected.policyId,kind:'incident-response',key:{$in:stage.incidentIds.map(id=>policyHash([id,stage.caseId,stage.stageId]))}}).lean().exec();
        expect(copies).toHaveLength(2);expect(copies.map(row=>row.data.view.task)).toEqual([expect.objectContaining({id:staffLedgerEventId,state:'assigned'}),expect.objectContaining({id:staffLedgerEventId,state:'assigned'})]);
        expect(copies[0].data.view.task).toEqual(copies[1].data.view.task);
        closureNoticeBaseline=await staffRows.countDocuments({tenantId,eventType:'alerts.incident-response.changed.v1'});
      }
      const closure=new ResponsePolicyTaskClosureOwner(connection,resolutionCapability),receiver=new AlertsLedgerFactsService(materializer,new AlertsIncidentJournalService(connection.model(AlertsIncidentJournalEntity.name) as never,connection.model(AlertsIncidentJournalCursorEntity.name) as never),workspace,closure);
      const receiverOriginal=receiver.accept.bind(receiver),closureOriginal=closure.acceptInSession.bind(closure),verification=Reflect.get(closure,'verify') as import('../response-policy/response-policy-task-verification.owner').ResponsePolicyTaskVerificationOwner,verificationOriginal=verification.currentInSession.bind(verification);
      const observerSpies:jest.SpyInstance[]=[];
      if(probing){
        try{observerSpies.push(jest.spyOn(receiver,'accept').mockImplementation(async value=>{const parsed=LedgerFactSchema.safeParse(value),label=parsed.success&&parsed.data.action==='verify'?'verify':'other';
          try{const result=await receiverOriginal(value);witness.receiver.push(label+':accepted');return result;}catch(error){witness.receiver.push(label+':threw:'+diagnosticCode(error));throw error;}}));}catch{witness.probeUnavailable=true;}
        try{observerSpies.push(jest.spyOn(closure,'acceptInSession').mockImplementation(async(session,value)=>{let matchingAttempts:number|null=null;try{const parsed=LedgerFactSchema.safeParse(value);
          if(parsed.success&&parsed.data.action==='verify'&&parsed.data.taskTransition)matchingAttempts=await rows().countDocuments({tenantId:parsed.data.tenantId,kind:'staff-follow-up-attempt','data.event.incidentId':parsed.data.incidentId,'data.event.registryId':parsed.data.registryId??parsed.data.cameraId,'data.event.openingAlertId':parsed.data.opening.openingAlertId,'data.event.sourceEventId':parsed.data.opening.sourceEventId}).session(session).exec();}catch{witness.probeUnavailable=true;}
          try{await closureOriginal(session,value);witness.closure.push({outcome:'returned',matchingAttempts});}catch(error){witness.closure.push({outcome:'threw:'+diagnosticCode(error),matchingAttempts});throw error;}}));}catch{witness.probeUnavailable=true;}
        try{observerSpies.push(jest.spyOn(verification,'currentInSession').mockImplementation(async(...args)=>{try{const result=await verificationOriginal(...args);witness.verification.push(result?'proof':'null');return result;}catch(error){witness.verification.push('threw:'+diagnosticCode(error));throw error;}}));}catch{witness.probeUnavailable=true;}
      }
      const sender=new LedgerFactDispatcher(outbox as never,projections as never);Reflect.set(sender,'client',{send:(_pattern:unknown,request:any)=>from((async()=>{receiver.authorizeLedgerFact(request.internalToken);return receiver.accept(request.body);})()),close:()=>undefined});
      try{for(const [index,action] of (['accept','attend','resolve','verify'] as const).entries()){
        await domain.taskAction({tenantId,eventId:staffLedgerEventId,commandId:`staff-${action}`,expectedVersion:2+index,action,actorId:action==='verify'?'fixture-verifier':'fixture-staff',actorRole:'supervisor',allowedCameraIds:[staffRegistry],
          ...(['resolve','verify'].includes(action)?{evidenceRefs:{recordingId:'recording'}}:{})});
        now=Math.max(now,new Date().getTime());for(let n=0;n<4;n++)await sender.dispatchOne(new Date(now+1000));
        if(action!=='verify')expect((await state()).status).toBe('active');
      }}finally{for(const spy of observerSpies.reverse())spy.mockRestore();}
      const closed=await state();if(probing&&closed.status!=='closed')try{capturePrivateFixtureDiagnostic('staff-two-closure',{kind:'staff-two-closure-witness-v1',...witness});}catch{/* Preserve the original assertion. */}
      expect(closed.status).toBe('closed');
      if(twoSources){
        expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'response-result-history',key:policyHash([stage.id,closed.version,'closed'])})).toBe(1);
        expect(await staffRows.countDocuments({tenantId,eventType:'alerts.incident-response.changed.v1'})).toBe(closureNoticeBaseline+2);
      }
      const verifiedRow=await outbox.findOne({tenantId,'envelope.action':'verify'}).lean().exec();
      if(!verifiedRow?.ledgerFactDelivery?.body)throw new Error('fixture_verified_delivery_missing');await receiver.accept(verifiedRow.ledgerFactDelivery.body);
      const resolution=ActionableFactSchema.parse((await rows().findOne({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'resolution'}).lean().exec())?.data);
      expect(resolution.resolution).toMatchObject({closureKind:'ledger',parentActionableId:stage.id});
      expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'i4.resolution-progress-edge',key:resolution.id})).toBe(1);
      const transitionId=`policy-resolution:${ruleEpisodeHash([tenantId,resolution.id])}`,actual={version:1 as const,tenantId,causalActionId:transitionId,kind:'scheduled_transition' as const,transitionId,registryIds:resolution.registryIds};
      if(twoSources){
        // These episodes are still active: retain real current owner checkpoints after the human workflow.
        const closedHash=policyHash(await state()),resolutionHash=policyHash(resolution),sourceBefore=await rows().find({tenantId,kind:SOURCE_COMPLETION_KIND,key:{$in:staffSourceCauses}}).sort({key:1}).lean().exec();
        expect(sourceBefore).toHaveLength(2);expect((await state()).status).toBe('closed');
        const baseOffset=Math.max(now-start,15000),fresh=variant==='verify_two_sources_stale_a'?['resource-b']:variant==='verify_two_sources_stale_b'?[registryId]:[registryId,'resource-b'];
        for(const [index,camera] of fresh.entries())await native.fresh(baseOffset+1+index*100,12,camera);
        for(const camera of [registryId,'resource-b']){
          const head=await native.model('MeasurementRuleCheckpoint').findOne({tenantId,registryId:camera,ruleId:'native-rule'}).lean().exec() as any;
          const projection=await native.model('MeasurementConfigProjectionEntity').findOne({tenantId,registryId:camera}).lean().exec() as any;
          const checkpoint=head?.checkpoint,rule=projection?.projection?.rules?.find((value:any)=>value.ruleId===checkpoint?.ruleId&&value.ruleRevisionId===checkpoint?.ruleRevisionId);
          if(!head?.active||!checkpoint?.sources?.length||!rule?.evaluationPolicy)throw new Error('fixture_staff_checkpoint_missing');
          const originalFact=closed.facts.find(value=>value.kind==='rule'&&value.registryId===camera);if(!originalFact||originalFact.kind!=='rule')throw new Error('fixture_staff_original_fact_missing');
          expect(checkpoint.episodeId).toBe(originalFact.episodeId);expect(checkpoint.episodeState).toBe('active');
          const freshness=await Promise.all(checkpoint.sources.map(async(source:any)=>{const inbox=await native.model('MeasurementInbox').findOne({tenantId,eventId:source.eventId,publisherId:source.publisherId,payloadHash:source.payloadHash}).lean().exec() as any;
            const receipt=CaptureClockReceiptSchema.parse(inbox?.captureClockReceipt),binding=projection.projection.bindings.find((value:any)=>value.measurementBindingId===source.measurementBindingId);
            if(!binding||receipt.capturedAt!==Date.parse(source.occurredAt))throw new Error('fixture_staff_capture_missing');
            return receipt.capturedAt+Math.min(rule.evaluationPolicy.maxAgeMs,binding.freshnessThresholdSeconds*1000)>Date.now();}));
          expect(freshness.every(Boolean)).toBe(fresh.includes(camera));
        }
        expect(policyHash(await state())).toBe(closedHash);
        expect(policyHash(ActionableFactSchema.parse((await rows().findOne({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'resolution'}).lean().exec())?.data))).toBe(resolutionHash);
        const sourceAfter=await rows().find({tenantId,kind:SOURCE_COMPLETION_KIND,key:{$in:staffSourceCauses}}).sort({key:1}).lean().exec();
        expect(sourceAfter.map(row=>({key:row.key,data:row.data}))).toEqual(sourceBefore.map(row=>({key:row.key,data:row.data})));
        if(variant!=='verify_two_sources'){
          const beforeJobs=await jobs().countDocuments({tenantId}),send=jest.fn(async()=>({providerMessageId:'fixture-only-provider-id'}));
          nativeOutbox.registerAdapter({channel:'email',provider:'smtp',send},{supportsProviderIdempotency:false});
          expect((await notifications.resolve(actual)).status).toBe('held');await notifications.dispatch(actual);await nativeOutbox.processDueJobs(new Date(now));
          expect(await jobs().countDocuments({tenantId})).toBe(beforeJobs);expect(send).not.toHaveBeenCalled();expect(policyHash(await state())).toBe(closedHash);
          await sender.onModuleDestroy();staff.onModuleDestroy();return;
        }
      }
      const pinProbing=process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true'&&(variant==='verify'||twoSources);
      const pinWitness:{probeUnavailable:boolean;acquires:Array<{heads:number|null;cuts:number|null;outcome:string;stack?:string}>;authorization:Array<{outcome:string;safe?:boolean;afterNow?:boolean;bounds?:Array<{assignmentExpired:boolean;configuredExpired:boolean;captureExpired:boolean;scheduleExpired:boolean;unknown:boolean}>;probeSlow?:boolean}>}={probeUnavailable:false,acquires:[],authorization:[]},pinRestores:Array<()=>void>=[];
      if(pinProbing){const writer=native.writer;
        for(const method of ['acquireRuleActionablePin','authorizeRuleActionablePin'] as const){
          const original=Reflect.get(writer,method),descriptor=Object.getOwnPropertyDescriptor(writer,method);if(typeof original!=='function'){pinWitness.probeUnavailable=true;continue;}
          const wrapped=async function(this:unknown,...args:unknown[]){
            if(method==='authorizeRuleActionablePin'){
              const startedAt=Date.now();
              try{const result=await Reflect.apply(original,this,args),observedAt=Date.now();
                const item:{outcome:string;safe?:boolean;afterNow?:boolean;bounds?:Array<{assignmentExpired:boolean;configuredExpired:boolean;captureExpired:boolean;scheduleExpired:boolean;unknown:boolean}>;probeSlow?:boolean}={outcome:'returned',safe:Number.isSafeInteger(result),afterNow:typeof result==='number'&&result>observedAt};
                if(twoSources&&typeof result==='number'&&result<=observedAt){const probeStart=process.hrtime.bigint();try{
                  const session=args[0] as ClientSession,operation=args[1] as {tenantId:string},heads=args[2] as Array<any>,bounds:NonNullable<typeof item.bounds>=[];
                  for(const checkpoint of heads){const row=await native.model('MeasurementConfigProjectionEntity').findOne({tenantId:operation.tenantId,registryId:checkpoint.registryId}).session(session).lean().exec() as any;
                    const rule=row?.projection?.rules?.find((value:any)=>value.ruleId===checkpoint.ruleId&&value.ruleRevisionId===checkpoint.ruleRevisionId),end=rule?firstScheduleEnd(rule,startedAt,startedAt+5000):undefined;
                    for(const source of checkpoint.sources){const clock=await native.model('MeasurementCaptureClock').findOne({tenantId:operation.tenantId,eventId:source.eventId}).session(session).lean().exec() as any;
                      const inbox=await native.model('MeasurementInbox').findOne({tenantId:operation.tenantId,eventId:source.eventId,publisherId:source.publisherId,payloadHash:source.payloadHash}).session(session).lean().exec() as any;
                      const challenge=CaptureClockChallengeSchema.safeParse(clock?.challenge),receipt=CaptureClockReceiptSchema.safeParse(inbox?.captureClockReceipt),binding=row?.projection?.bindings?.find((value:any)=>value.measurementBindingId===source.measurementBindingId);
                      const assignment=challenge.success?Date.parse(challenge.data.fence.expiresAt):NaN,configured=Date.parse(source.configuredEvaluationExpiresAt),capture=receipt.success?receipt.data.capturedAt:NaN,age=rule?.evaluationPolicy?.maxAgeMs,freshness=binding?.freshnessThresholdSeconds;
                      bounds.push({assignmentExpired:Number.isFinite(assignment)&&assignment<=observedAt,configuredExpired:Number.isFinite(configured)&&configured<=observedAt,captureExpired:Number.isFinite(capture)&&Number.isFinite(age)&&Number.isFinite(freshness)&&capture+Math.min(age,freshness*1000)<=observedAt,scheduleExpired:end!==undefined&&end<=observedAt,unknown:![assignment,configured,capture,age,freshness].every(Number.isFinite)});
                    }}item.bounds=bounds;
                }catch{pinWitness.probeUnavailable=true;}finally{item.probeSlow=process.hrtime.bigint()-probeStart>1000000000n;}}
                if(pinWitness.authorization.length<8)pinWitness.authorization.push(item);return result;}
              catch(error){if(pinWitness.authorization.length<8)pinWitness.authorization.push({outcome:'threw'});throw error;}
            }
            const operation=args[0],heads=operation&&typeof operation==='object'?Reflect.get(operation,'heads'):undefined,cuts=operation&&typeof operation==='object'?Reflect.get(operation,'immutableCuts'):undefined;
            const item:{heads:number|null;cuts:number|null;outcome:string;stack?:string}={heads:Array.isArray(heads)?heads.length:null,cuts:cuts===undefined?0:Array.isArray(cuts)?cuts.length:null,outcome:'returned'};
            try{return await Reflect.apply(original,this,args);}catch(error){item.outcome='threw';
              if(error instanceof Error&&error.message==='measurement_rule_actionable_pin_unavailable')try{const stack=error.stack;if(typeof stack==='string')item.stack=stack.slice(0,8192);}catch{/* Preserve the original error. */}
              throw error;}finally{if(pinWitness.acquires.length<8)pinWitness.acquires.push(item);}
          };
          const restore=()=>{try{if(descriptor)Object.defineProperty(writer,method,descriptor);else Reflect.deleteProperty(writer,method);}catch{/* Preserve the actual outcome. */}};
          let changed=false,installed=false;try{changed=Reflect.set(writer,method,wrapped);installed=changed&&Reflect.get(writer,method)===wrapped;}catch{/* Leave actual owner untouched. */}
          if(!installed){if(changed)restore();pinWitness.probeUnavailable=true;continue;}
          pinRestores.push(restore);
        }
      }
      let resolved:Awaited<ReturnType<NotificationDecisionsService['resolve']>>;
      try{resolved=variant!=='reopen_before_begin'?await resolveWithWitness(actual,twoSources?'staff-two-resolution-resolve':'staff-resolution-resolve'):await notifications.resolve(actual);}
      finally{for(const restore of pinRestores.reverse())restore();}
      if(pinProbing&&resolved.status!=='resolved')try{capturePrivateFixtureDiagnostic(twoSources?'staff-pin-two':'staff-pin-single',{kind:'staff-pin-witness-v1',...pinWitness});}catch{/* Preserve original assertion. */}
      expect(resolved.status).toBe('resolved');await notifications.dispatch(actual);
      if(variant==='reopen_before_begin'){await domain.taskAction({tenantId,eventId:staffLedgerEventId,commandId:'staff-reopen',expectedVersion:6,action:'reopen',actorId:'fixture-staff',actorRole:'supervisor',allowedCameraIds:[registryId]});
        now=Math.max(now,new Date().getTime());for(let n=0;n<4;n++)await sender.dispatchOne(new Date(now+1000));}
      const send=jest.fn(async()=>({providerMessageId:'fixture-only-provider-id'}));nativeOutbox.registerAdapter({channel:'email',provider:'smtp',send},{supportsProviderIdempotency:false});
      await nativeOutbox.processDueJobs(new Date(now));expect(send).toHaveBeenCalledTimes(variant==='reopen_before_begin'?0:1);
      expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'resolution'})).toBe(1);
      await sender.onModuleDestroy();staff.onModuleDestroy();
    }finally{openingTcpSpy?.mockRestore();if(previousAlertsTls===undefined)delete process.env.ALERTS_SERVICE_TLS_ENABLED;else process.env.ALERTS_SERVICE_TLS_ENABLED=previousAlertsTls;captureSpy?.mockRestore();validateSpy.mockRestore();configSpy.mockRestore();}
  },300000);
  it('wakes the original native duration case at its opening-bound deadline and retains one stage',async()=>{
    await setup('named_location','duration');const original=await state(),fact=original.facts[0],due=original.dueAt;
    expect(fact.kind).toBe('rule');expect(fact.qualifiedAtOpen).toBe(true);expect(typeof due).toBe('number');
    expect(due).toBe(fact.firstSeenAt+fact.clockErrorMs+2000);expect(due!).toBeLessThan(start+120000);
    const slot=await rows().findOne({tenantId,policyId:selected.policyId,kind:'i3.timer-due',key:original.id}).lean().exec();
    if(!slot||typeof due!=='number')throw new Error('fixture_timer_due_missing');
    const expected={caseVersion:original.version,timerGeneration:original.timerGeneration,dueAt:due,attemptGeneration:slot.data.attemptGeneration};
    const sourceCount=await rows().countDocuments({tenantId,kind:SOURCE_COMPLETION_KIND});
    await native.fresh(1020);await native.fresh(due-start+fact.clockErrorMs);await timer();
    expect(now).toBeLessThanOrEqual(due+fact.clockErrorMs+50);
    const first=ActionableFactSchema.parse((await rows().findOne({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'stage'}).lean().exec())?.data),after=await state();
    expect(after.id).toBe(original.id);expect(first.caseId).toBe(original.id);
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'stage'})).toBe(1);
    expect(await rows().countDocuments({tenantId,kind:SOURCE_COMPLETION_KIND})).toBe(sourceCount);
    const owner=new PreparedPolicyTimer(connection,{timerOwners:()=>({prepared,source})} as unknown as NotificationRuntime,operations,nativeEvidence,resolutionCapability);
    await expect(owner.process(tenantId,selected.policyId,original.id,expected)).rejects.toThrow();
    await expect(owner.process('foreign-tenant',selected.policyId,original.id,expected)).rejects.toThrow();
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'stage'})).toBe(1);
  },240000);

  it('accepts only its exact immutable closing cut for a delayed native resolution',async()=>{
    await setup('named_location','duration','resolution');await duration(true);
    const closed=await native.closeEpisode(Math.max(4020,now-start+1));await materializer.closeRuleEpisode(closed.close);
    await timer();const pending=await state();expect(pending.status).toBe('active');
    const due=pending.dueAt,slot=await rows().findOne({tenantId,policyId:selected.policyId,kind:'i3.timer-due',key:pending.id}).lean().exec();
    if(typeof due!=='number'||!slot)throw new Error('fixture_timer_due_missing');
    const expected={caseVersion:pending.version,timerGeneration:pending.timerGeneration,dueAt:due,attemptGeneration:slot.data.attemptGeneration};
    now=Math.max(now,new Date(closed.close.closedAt).getTime()+selected.windowMs+1);
    const proto=ResponsePolicyService.prototype,method=Reflect.get(proto,'runNativePreparedTimer'),descriptor=Object.getOwnPropertyDescriptor(proto,'runNativePreparedTimer');
    if(typeof method!=='function')throw new Error('fixture_timer_probe_missing');let checked=false;
    Reflect.set(proto,'runNativePreparedTimer',async function(this:unknown,...args:unknown[]){
      const operation=args[1] as any,inputs=args[2] as Array<any>,cut=operation.immutableCuts?.[0],fact=inputs[0]?.fact;
      if(!cut||fact?.status!=='closed')throw new Error('fixture_immutable_timer_missing');
      const stale={...fact,status:'active'};delete stale.closedAt;
      const faults=[{operation:{...operation,immutableCuts:[]},inputs},
        {operation:{...operation,immutableCuts:[{...cut,checkpointHash:'0'.repeat(64)}]},inputs},
        {operation,inputs:[{...inputs[0],fact:{...fact,checkpoint:{...fact.checkpoint,hash:'0'.repeat(64)}}}]},
        {operation,inputs:[{...inputs[0],fact:{...fact,tenantId:'foreign-tenant'}}]},
        {operation,inputs:[{...inputs[0],fact:{...fact,registryId:'foreign-camera'}}]},
        {operation,inputs:[{...inputs[0],fact:stale}]}];
      const tx=args[0] as import('../response-policy/response-policy.contract').PolicyTransaction;
      for(const fault of faults){
        await expect(Reflect.apply(method,this,[tx,fault.operation,fault.inputs,...args.slice(3)])).rejects.toThrow('response_policy_timer_unavailable');
        expect((await tx.get<CaseState>('case',pending.id))?.status).toBe('active');
        expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'resolution'}).session(tx.session!)).toBe(0);
      }
      checked=true;return Reflect.apply(method,this,args);
    });
    try{await timer();}finally{if(descriptor)Object.defineProperty(proto,'runNativePreparedTimer',descriptor);else Reflect.deleteProperty(proto,'runNativePreparedTimer');}
    expect(checked).toBe(true);expect((await state()).status).toBe('closed');
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'resolution'})).toBe(1);
    const owner=new PreparedPolicyTimer(connection,{timerOwners:()=>({prepared,source})} as unknown as NotificationRuntime,operations,nativeEvidence,resolutionCapability);
    await expect(owner.process(tenantId,selected.policyId,pending.id,expected)).rejects.toThrow('prepared_policy_timer_unavailable');
    await expect(owner.process('foreign-tenant',selected.policyId,pending.id,expected)).rejects.toThrow('prepared_policy_timer_unavailable');
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'resolution'})).toBe(1);
  },240000);

  it('automatically closes from a real closed native checkpoint and sends one resolution',async()=>{
    let resolutionPhase:'initial_duration'|'close_episode'|'closure_timer'|'resolution_resolve'|'resolution_dispatch'='initial_duration';
    await setup('named_location','duration','resolution');
    if(process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true'){
      const method=Reflect.get(native.writer,'authorizeRuleActionablePin'),descriptor=Object.getOwnPropertyDescriptor(native.writer,'authorizeRuleActionablePin');
      if(typeof method!=='function')throw new Error('fixture_resolution_probe_unavailable');
      Reflect.set(native.writer,'authorizeRuleActionablePin',async(...args:unknown[])=>{
        const horizon=await Reflect.apply(method,native.writer,args),at=Date.now();
        if(typeof horizon==='number'&&horizon<=at){try{
          const session=args[0] as ClientSession,operation=args[1] as {tenantId:string},heads=args[2] as Array<any>,history=args[3] as unknown[];
          const bounds:Array<{assignmentExpired:boolean;configuredExpired:boolean;captureExpired:boolean;unknown:boolean}>=[];
          for(const checkpoint of heads){const row=await native.model('MeasurementConfigProjectionEntity').findOne({tenantId:operation.tenantId,registryId:checkpoint.registryId}).session(session).lean().exec() as any;
            const rule=row?.projection?.rules?.find((value:any)=>value.ruleId===checkpoint.ruleId&&value.ruleRevisionId===checkpoint.ruleRevisionId);
            for(const source of checkpoint.sources){const clock=await native.model('MeasurementCaptureClock').findOne({tenantId:operation.tenantId,eventId:source.eventId}).session(session).lean().exec() as any;
              const inbox=await native.model('MeasurementInbox').findOne({tenantId:operation.tenantId,eventId:source.eventId,publisherId:source.publisherId,payloadHash:source.payloadHash}).session(session).lean().exec() as any;
              const challenge=CaptureClockChallengeSchema.safeParse(clock?.challenge),receipt=CaptureClockReceiptSchema.safeParse(inbox?.captureClockReceipt);
              const binding=row?.projection?.bindings?.find((value:any)=>value.measurementBindingId===source.measurementBindingId),assignment=challenge.success?Date.parse(challenge.data.fence.expiresAt):NaN,configured=Date.parse(source.configuredEvaluationExpiresAt),capture=receipt.success?receipt.data.capturedAt:NaN,age=rule?.evaluationPolicy?.maxAgeMs,freshness=binding?.freshnessThresholdSeconds;
              bounds.push({assignmentExpired:Number.isFinite(assignment)&&assignment<=at,configuredExpired:Number.isFinite(configured)&&configured<=at,
                captureExpired:Number.isFinite(capture)&&Number.isFinite(age)&&Number.isFinite(freshness)&&capture+Math.min(age,freshness*1000)<=at,
                unknown:![assignment,configured,capture,age,freshness].every(Number.isFinite)});
            }}
          capturePrivateFixtureDiagnostic('resolution-horizon',{kind:'resolution-pin-horizon-v1',phase:resolutionPhase,horizonExpired:true,activeHeads:heads.length,historicalCuts:history?.length??0,bounds});
        }catch(error){try{capturePrivateFixtureDiagnostic('resolution-horizon',{kind:'resolution-pin-horizon-v1',probeUnavailable:true,
          probeError:error instanceof Error&&error.name==='MissingSchemaError'?'missing_schema':error instanceof TypeError?'type_error':'other'});}catch{/* Preserve the actual authorizer result. */}}}return horizon;
      });
      restoreResolutionProbe=()=>{if(descriptor)Object.defineProperty(native.writer,'authorizeRuleActionablePin',descriptor);else Reflect.deleteProperty(native.writer,'authorizeRuleActionablePin');};
    }
    const initial=await duration(true);
    resolutionPhase='close_episode';const closed=await native.closeEpisode(Math.max(4020,now-start+1));await materializer.closeRuleEpisode(closed.close);
    resolutionPhase='closure_timer';await timer();const pending=await state();expect(pending.status).toBe('active');
    const closedAt=new Date(closed.close.closedAt).getTime();now=Math.max(now,closedAt+selected.windowMs+1);await timerWithWitness(process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true');
    const result=await state();expect(result.status).toBe('closed');
    const row=await rows().findOne({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'resolution'}).lean().exec();
    if(!row)throw new Error('fixture_automatic_resolution_missing');const fact=ActionableFactSchema.parse(row.data);
    expect(fact.resolution).toMatchObject({closureKind:'automatic',parentActionableId:initial.id,resultCaseHash:policyHash(result)});
    const journalWrites=await rows().find({...sourceScope(),kind:'i4.policy-progress-entry','data.writes':{$elemMatch:{kind:'actionable',key:fact.id}}}).lean().exec();
    expect(journalWrites.length).toBeGreaterThan(0);
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'i4.policy-actionable-origin',key:fact.id})).toBe(0);
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'i4.policy-actionable-origin',key:initial.id})).toBe(1);
    const transitionId=`policy-resolution:${ruleEpisodeHash([tenantId,fact.id])}`,actual={version:1 as const,tenantId,causalActionId:transitionId,
      kind:'scheduled_transition' as const,transitionId,registryIds:fact.registryIds};
    resolutionPhase='resolution_resolve';
    const resolved=await resolveWithWitness(actual,'resolution-resolve');
    expect(resolved.status).toBe('resolved');resolutionPhase='resolution_dispatch';await notifications.dispatch(actual);
    const send=provider();await nativeOutbox.processDueJobs(new Date(now));expect(send).toHaveBeenCalledTimes(1);
    await notifications.resolve(actual);await notifications.dispatch(actual);await nativeOutbox.processDueJobs(new Date(now));expect(send).toHaveBeenCalledTimes(1);
  },240000);
  it.each(['send','withdraw_before_begin','revoke_before_begin'] as const)('commits a direct owner resolution and respects %s',async variant=>{
    await setup('named_location','duration','resolution');const initial=await duration(true);if(!resolutionCapability||!ledgerPolicyOwner)throw new Error('fixture_resolution_owner_missing');
    const projection=new ResponsePolicyResultProjection(connection),authority=new ResponsePolicyConfigAuthority({tenantId,actorRef:'fixture-admin',allowedCameraIds:new Set(allowed)},topology,
      new ResponsePolicyRuntimeAdmission(connection,true,undefined,false,undefined,resolutionCapability,()=>!!fixturePredicateRuntime&&hasMountedPredicateOwner(fixturePredicateRuntime)));
    const service=new ResponsePolicyService(store,authority,undefined,undefined,()=>now,undefined,projection.record.bind(projection),undefined,resolutionCapability);
    const before=await state(),command='resolve-fixture';await service.humanAction(tenantId,selected.policyId,before.id,'fixture-admin','resolve',before.version,command,now);
    await service.humanAction(tenantId,selected.policyId,before.id,'fixture-admin','resolve',before.version,command,now);
    const row=await rows().findOne({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'resolution'}).lean().exec();if(!row)throw new Error('fixture_resolution_missing');
    const fact=ActionableFactSchema.parse(row.data);expect(fact.resolution?.parentActionableId).toBe(initial.id);
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'resolution'})).toBe(1);
    const transitionId=`policy-resolution:${ruleEpisodeHash([tenantId,fact.id])}`;
    const actual={version:1 as const,tenantId,causalActionId:transitionId,kind:'scheduled_transition' as const,transitionId,registryIds:fact.registryIds};
    const resolved=variant==='send'?await resolveWithWitness(actual,'direct-resolution-resolve'):await notifications.resolve(actual);
    expect(resolved.status).toBe('resolved');await notifications.dispatch(actual);
    if(variant==='withdraw_before_begin')await ledgerPolicyOwner.withdraw({...actor(true),policyId:selected.policyId,expectedRevision:selected.revision});
    if(variant==='revoke_before_begin')await routing.setI4Binding(tenantId,{recipientId:'recipient',principalId:'principal',consent:'opted_out',subscriptions:{groupOpen:false,eventTypes:[]},expectedRevision:2,commandId:'fixture-revoke'},'fixture-admin');
    const send=provider();await nativeOutbox.processDueJobs(new Date(now));expect(send).toHaveBeenCalledTimes(variant==='send'?1:0);
  },240000);
  it('keeps unknown coverage historical and closes only its owned incident on actual ready, idempotently',async()=>{
    const {delivery,evaluation,sample,setObserved,transitions}=await healthStage(true);
    const alert=await connection.model<AlertEntity>(AlertEntity.name).findOne({tenantId,cameraId:'resource-b',type:'camera_health'}).lean().exec();
    const before=await state(),security=before.facts.find(f=>f.kind==='rule');
    if(!alert?.incidentId||!security?.incidentId||security.incidentId===alert.incidentId)throw new Error('fixture_distinct_incidents_missing');
    const history=async()=>{const records=await rows().find({tenantId,policyId:selected.policyId,kind:'health-evidence'}).sort({key:1}).lean().exec();return records.map(record=>({key:record.key,data:record.data}));};
    const frozen=await history();if(!frozen.length)throw new Error('fixture_health_history_missing');
    setObserved('unknown');await sample(74000);await sample(75000);
    expect(await connection.model<AlertIncidentEntity>(AlertIncidentEntity.name).findOne({tenantId,id:alert.incidentId}).lean().exec()).toMatchObject({status:'active'});
    expect(await history()).toEqual(frozen);
    setObserved('ready');await sample(76000);
    const transition=transitions.at(-1);if(!transition)throw new Error('fixture_ready_delivery_missing');
    const proof=await new PolicyCoverageImmutableReader(native.connection).transition(transition.transition);
    if(!proof||proof.state!=='ready'||proof.observedUpperAt===undefined)throw new Error('fixture_ready_proof_missing');
    expect(await connection.model<AlertIncidentEntity>(AlertIncidentEntity.name).findOne({tenantId,id:alert.incidentId}).lean().exec()).toMatchObject({status:'closed',closedAt:proof.observedUpperAt,closeReason:'condition_cleared'});
    expect(await connection.model<AlertIncidentEntity>(AlertIncidentEntity.name).findOne({tenantId,id:security.incidentId}).lean().exec()).toMatchObject({status:'active'});
    expect((await state()).status).toBe('active');expect(await history()).toEqual(frozen);
    const journal=connection.model(AlertsIncidentJournalEntity.name),outbox=connection.model(ALERTS_OUTBOX_MODEL);
    const counts={journal:await journal.countDocuments({tenantId}),outbox:await outbox.countDocuments({tenantId}),jobs:await jobs().countDocuments({tenantId})};
    expect(await healthLifecycle.accept(transition)).toEqual({status:'duplicate'});
    for(let i=0;i<4;i++)await delivery.tick();
    const send=provider();await nativeOutbox.processDueJobs(new Date(now));
    expect({journal:await journal.countDocuments({tenantId}),outbox:await outbox.countDocuments({tenantId}),jobs:await jobs().countDocuments({tenantId})}).toEqual(counts);
    expect(send).not.toHaveBeenCalled();delivery.onModuleDestroy();evaluation.onModuleDestroy();
  },240000);
  it('rolls health closure and transition history back together, then commits one exact retry',async()=>{
    const {delivery,evaluation,sample,setObserved,transitions}=await healthStage(true);
    const alert=await connection.model<AlertEntity>(AlertEntity.name).findOne({tenantId,cameraId:'resource-b',type:'camera_health'}).lean().exec();
    if(!alert?.incidentId)throw new Error('fixture_health_source_missing');
    setObserved('unknown');await sample(74000);
    const journal=Reflect.get(healthLifecycle,'journal') as AlertsIncidentJournalService,append=journal.appendInSession.bind(journal);
    const count=async()=>({journal:await connection.model(AlertsIncidentJournalEntity.name).countDocuments({tenantId,action:'coverage_recovered'}),
      outbox:await connection.model(ALERTS_OUTBOX_MODEL).countDocuments({tenantId,'payload.state':'ready'}),receipts:await rows().countDocuments({tenantId,kind:'health-lifecycle-transition','data.state':'ready'})});
    const before=await count(),fail=jest.spyOn(journal,'appendInSession').mockImplementation(async(...args)=>{const result=await append(...args);if(args[0].action==='coverage_recovered')throw new Error('fixture_after_health_close_and_journal');return result;});
    try{setObserved('ready');await sample(76000);
      expect(await connection.model<AlertIncidentEntity>(AlertIncidentEntity.name).findOne({tenantId,id:alert.incidentId}).lean().exec()).toMatchObject({status:'active'});
      expect(await count()).toEqual(before);
    }finally{fail.mockRestore();}
    const transition=transitions.at(-1);if(!transition)throw new Error('fixture_ready_delivery_missing');
    const proof=await new PolicyCoverageImmutableReader(native.connection).transition(transition.transition);
    if(!proof||proof.state!=='ready'||proof.observedUpperAt===undefined)throw new Error('fixture_ready_proof_missing');
    expect(await healthLifecycle.accept(transition)).toEqual({status:'applied'});
    expect(await connection.model<AlertIncidentEntity>(AlertIncidentEntity.name).findOne({tenantId,id:alert.incidentId}).lean().exec()).toMatchObject({status:'closed',closedAt:proof.observedUpperAt});
    const committed=await count();expect(committed.receipts).toBe(before.receipts+1);expect(await healthLifecycle.accept(transition)).toEqual({status:'duplicate'});expect(await count()).toEqual(committed);
    expect((await connection.model<AlertEntity>(AlertEntity.name).findOne({tenantId,id:alert.id}).lean().exec())?.incidentJournalRevision).toBe(alert.incidentJournalRevision);
    delivery.onModuleDestroy();evaluation.onModuleDestroy();
  },240000);
  it('holds a mixed health timer after actual source maintenance changes',async()=>{
    const {monitor,delivery,evaluation}=await healthStage(true);const approval=await healthSources.current(tenantId,monitor.sourceId,new Set(allowed));if(!approval)throw new Error('fixture_health_approval_missing');
    await healthSources.save({tenantId,internalToken:'fixture-token',actorId:'fixture-admin',actorType:'user',permissionId:'alerts.types.configure',allowedCameraIds:[...allowed],
      body:{approvalId:approval.approvalId,expectedRevision:approval.revision,commandId:'timer-health-suppress',definition:{...approval.definition,maintenance:'suppress'}}});
    const due=(await state()).dueAt;if(!due)throw new Error('fixture_mixed_health_due_missing');await native.fresh(74000);now=Math.max(now,due+1);
    await expect(timer()).rejects.toBeDefined();expect(await rows().countDocuments({tenantId,kind:'actionable','data.kind':'reminder'})).toBe(0);
    expect(await jobs().countDocuments()).toBe(0);delivery.onModuleDestroy();evaluation.onModuleDestroy();
  },240000);
  it('retains immutable health coverage and the private Ledger roots through one real mixed timer',async()=>{
    const health=await healthStage(true,true);const {stage,evaluation,n2}=await ledgerStage(true,true);
    const retained=await state(),due=retained.dueAt;if(!due)throw new Error('fixture_three_due_missing');
    const historicalHealth=retained.facts.find(f=>f.kind==='external_alert'&&f.status==='observed_interval');
    const historicalLedger=retained.facts.find(f=>f.kind==='ledger_overdue'&&f.status==='observed_occurrence');
    if(!historicalHealth||!historicalLedger)throw new Error('fixture_three_history_missing');
    expect(stage.factIds).toEqual(expect.arrayContaining([historicalHealth.id,historicalLedger.id]));
    const proofSet=await nativeEvidence.prepare({policy:selected,state:retained,now});
    const healthProof=(await nativeEvidence.healthProofsFor(proofSet)).get(historicalHealth.id);
    expect(healthProof).toMatchObject({quality:'immutable_observed_interval',factId:historicalHealth.id});
    const roots=nativeEvidence.ledgerLineageProofsFor(proofSet).get(historicalLedger.id);
    expect(roots?.roots).toContain(opening.open.sourceEventId);expect(roots?.roots).toContain(n2);
    await native.fresh(76000);now=Math.max(now,due+1);await timer();
    const reminder=ActionableFactSchema.parse((await rows().findOne({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'reminder'}).lean().exec())?.data);
    expect(reminder.factIds).toEqual(expect.arrayContaining([historicalHealth.id,historicalLedger.id]));
    const operation=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.operation.purpose':'policy_timer','data.state':'committed'}).lean().exec();
    expect(operation?.data.operation.auxiliaryProofHash).toMatch(/^[a-f0-9]{64}$/);
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'verified-fact','data.kind':'ledger_overdue'})).toBe(1);
    await queue(reminder);const send=provider();await nativeOutbox.processDueJobs(new Date(now));expect(send).toHaveBeenCalledTimes(1);
    health.delivery.onModuleDestroy();health.evaluation.onModuleDestroy();evaluation.onModuleDestroy();
  },240000);
  it.each(['wrong_input','wrong_operation','withdrawn_policy','changed_parent'] as const)('holds genuine Ledger continuation after %s changes on refresh',async fault=>{
    await expect(ledgerStage(false,false,fault)).rejects.toThrow('fixture_ledger_fault_held');
  },240000);

  it('retains the immutable Ledger point and its private lineage through a genuine native timer',async()=>{
    const {stage,evaluation}=await ledgerStage(true);const due=(await state()).dueAt;if(!due)throw new Error('fixture_mixed_ledger_due_missing');
    const priorWall=Date.now();await native.fresh(3020);const wallMovedBackwards=Date.now()<priorWall;now=Math.max(priorWall,now,due+1);expect(Date.now()).toBeGreaterThanOrEqual(priorWall);
    const nativeRead=native.read.bind(native),heads:unknown[]=[],pages:unknown[]=[];
    const readSpy=jest.spyOn(native,'read').mockImplementation(async(cmd,input)=>{const value=await nativeRead(cmd,input);
      if(cmd==='analytics.rule-readback.checkpoint.v1')heads.push(value);if(cmd==='analytics.rule-readback.evidence.v1')pages.push(value);return value;});
    try{await timer();}catch(error){try{
      const object=(value:unknown):Record<string,unknown>|undefined=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:undefined;
      const head=object(object(heads.at(-1))?.data),latest=RuleCheckpointV1Schema.safeParse(head?.checkpoint);
      const rawRows=pages.flatMap(value=>{const data=object(object(value)?.data);return Array.isArray(data?.items)?data.items:[];});
      const cuts=rawRows.map(value=>RuleCheckpointV1Schema.safeParse(object(value)?.checkpoint));
      const row=await native.model('MeasurementConfigProjectionEntity').findOne({tenantId,registryId}).lean().exec(),projection=MeasurementConfigProjectionV2Schema.safeParse(row?.projection);
      if(!latest.success||!projection.success||!cuts.length||cuts.some(cut=>!cut.success))throw new Error('diagnostic_unavailable');
      const rule=projection.data.rules.find(value=>value.ruleId===latest.data.ruleId&&value.ruleRevisionId===latest.data.ruleRevisionId&&value.ruleHash===latest.data.ruleHash&&value.active&&value.enabled&&value.reviewStatus==='approved');
      if(!rule)throw new Error('diagnostic_unavailable');const checkpoints=cuts.flatMap(cut=>cut.success?[cut.data]:[]);
      console.error('NATIVE_TIMER_DIAGNOSTIC',JSON.stringify({wallMovedBackwards,revisionMatches:checkpoints.every(cut=>cut.ruleRevisionId===rule.ruleRevisionId),
        ruleHashMatches:checkpoints.every(cut=>cut.ruleHash===rule.ruleHash),geometryMatches:checkpoints.every(cut=>nativeEvidenceHash(cut.geometry)===nativeEvidenceHash(latest.data.geometry)),
        operatorMatches:checkpoints.every(cut=>cut.condition.operator===rule.condition.operator),predicateCountMatches:checkpoints.every(cut=>cut.predicates.length===rule.condition.predicates.length),
        notFuture:checkpoints.every(cut=>Date.parse(cut.occurredAt)<=now)}));
      }catch{console.error('NATIVE_TIMER_DIAGNOSTIC',JSON.stringify({wallMovedBackwards,diagnosticReadFailed:true}));}throw error;
    }finally{readSpy.mockRestore();}
    const reminder=ActionableFactSchema.parse((await rows().findOne({tenantId,policyId:selected.policyId,kind:'actionable','data.kind':'reminder'}).lean().exec())?.data);
    const operation=await rows().findOne({tenantId,kind:'i4.actionable-operation','data.operation.purpose':'policy_timer','data.state':'committed'}).lean().exec();
    expect(operation?.data.operation.auxiliaryProofHash).toMatch(/^[a-f0-9]{64}$/);
    const ledgerFact=await rows().findOne({tenantId,policyId:selected.policyId,kind:'verified-fact',key:{$in:stage.factIds},'data.kind':'ledger_overdue'}).lean().exec();
    if(!ledgerFact)throw new Error('fixture_ledger_history_missing');expect(reminder.factIds).toContain(ledgerFact.key);
    expect(await rows().countDocuments({tenantId,policyId:selected.policyId,kind:'verified-fact','data.kind':'ledger_overdue'})).toBe(1);
    evaluation.onModuleDestroy();
  },240000);
  it.each(['normal','withdraw_before_begin','tamper_pin_before_begin','missing_pin_before_begin'] as const)('joins native N+1 and actual Ledger deadline owners with %s provider ordering',async variant=>{
    const {stage,evaluation}=await ledgerStage();await queue(stage,variant==='normal'?'ledger-resolve':undefined);
    if(variant==='withdraw_before_begin'){if(!ledgerPolicyOwner)throw new Error('fixture_policy_owner_missing');await ledgerPolicyOwner.withdraw({...actor(true),policyId:selected.policyId,expectedRevision:selected.revision});}
    let tampered=false,missingOperationId:string|undefined,missingChecked=false;
    if(variant==='tamper_pin_before_begin'){
      const acquire=operations.acquire.bind(operations);
      jest.spyOn(operations,'acquire').mockImplementation(async operation=>{const pin=await acquire(operation);
        const changed=await native.model('MeasurementRuleCheckpoint').updateOne({tenantId,registryId,'currentActionablePin.operationId':pin.operationId},{$set:{'currentActionablePin.inputHash':'0'.repeat(64)}});
        tampered=changed.matchedCount===1;return pin;});
    }
    if(variant==='missing_pin_before_begin'){
      const revalidate=operations.revalidateExistingPin.bind(operations);
      jest.spyOn(operations,'revalidateExistingPin').mockImplementation(async (...args)=>{try{return await revalidate(...args);}catch(error){
        expect(missingOperationId).toBeDefined();
        expect(await native.model('MeasurementRuleActionableOperation').countDocuments({tenantId,operationId:missingOperationId})).toBe(0);
        expect(await native.model('MeasurementRuleCheckpoint').countDocuments({tenantId,'currentActionablePin.operationId':missingOperationId})).toBe(0);
        missingChecked=true;throw error;
      }});
      const acquire=operations.acquire.bind(operations);
      jest.spyOn(operations,'acquire').mockImplementation(async operation=>{const pin=await acquire(operation);
        missingOperationId=pin.operationId;const removed=await native.model('MeasurementRuleActionableOperation').deleteOne({tenantId,operationId:pin.operationId});
        const cleared=await native.model('MeasurementRuleCheckpoint').updateMany({tenantId,'currentActionablePin.operationId':pin.operationId},{$unset:{currentActionablePin:1}});
        tampered=removed.deletedCount===1&&cleared.modifiedCount>0;return pin;});
    }
    const send=jest.fn(async()=>({providerMessageId:'fixture-only-provider-id'}));nativeOutbox.registerAdapter({channel:'email',provider:'smtp',send},{supportsProviderIdempotency:false});
    await nativeOutbox.processDueJobs(new Date(now));
    if(variant==='withdraw_before_begin'||variant==='tamper_pin_before_begin'||variant==='missing_pin_before_begin'){
      if(variant!=='withdraw_before_begin')expect(tampered).toBe(true);expect(send).not.toHaveBeenCalled();expect(await connection.model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);
      if(variant==='missing_pin_before_begin'){
        expect(missingChecked).toBe(true);
        expect(await native.model('MeasurementRuleActionableOperation').countDocuments({tenantId,operationId:missingOperationId,state:'active'})).toBe(0);
        expect(await native.model('MeasurementRuleCheckpoint').countDocuments({tenantId,'currentActionablePin.operationId':missingOperationId})).toBe(0);
      }
    }
    else {expect(send).toHaveBeenCalledTimes(1);await notifications.resolve(trigger(stage));await notifications.dispatch(trigger(stage));await nativeOutbox.processDueJobs(new Date(now));expect(send).toHaveBeenCalledTimes(1);}
    evaluation.onModuleDestroy();
  },240000);
  it.each(['normal','withdraw_before_begin','withdraw_after_begin'] as const)('joins real native and health SOURCE owners and respects %s dispatch ordering',async variant=>{
    const {stage,monitor,delivery}=await healthStage();await queue(stage);
    const suspend=async()=>{const approval=await healthSources.current(tenantId,monitor.sourceId,new Set(allowed));if(!approval)throw new Error('fixture_health_approval_missing');
      await healthSources.save({tenantId,internalToken:'fixture-token',actorId:'fixture-admin',actorType:'user',permissionId:'alerts.types.configure',allowedCameraIds:[...allowed],
        body:{approvalId:approval.approvalId,expectedRevision:approval.revision,commandId:`health-suppress-${variant}`,definition:{...approval.definition,maintenance:'suppress'}}});};
    if(variant==='withdraw_before_begin')await suspend();
    const send=provider(jest.fn(async()=>{if(variant==='withdraw_after_begin')await suspend();return {providerMessageId:'fixture-only-provider-id'};}));
    await nativeOutbox.processDueJobs(new Date(now));
    if(variant==='withdraw_before_begin'){expect(send).not.toHaveBeenCalled();expect(await connection.model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);}
    else {expect(send).toHaveBeenCalledTimes(1);expect(await jobs().countDocuments({status:'sent',providerAcceptanceState:'accepted'})).toBe(1);}
    delivery.onModuleDestroy();
  },240000);
});
