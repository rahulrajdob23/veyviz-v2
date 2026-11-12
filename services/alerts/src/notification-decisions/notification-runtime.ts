import {z} from 'zod';
import {GenericObservationGrantProjection} from '../response-policy/response-policy-v2-generic-grant-projection';
import {GenericObservationSimulatedCapabilityOwner} from '../response-policy/response-policy-v2-generic-observation-capability.owner';
import {GenericObservationCompletenessOwner} from '../response-policy/response-policy-v2-generic-completeness.owner';
import {GenericObservationEpochClockOwner} from '../response-policy/response-policy-v2-generic-observation-clock.owner';
import {GenericObservationGrantEnrollmentClient} from '../response-policy/generic-observation-grant-enrollment.client';
import {GenericObservationReceiver} from '../response-policy/generic-observation-receiver';
import {GenericObservationSignatureOwner} from '../response-policy/generic-observation-signature.owner';
import {hasMountedPredicateOwner} from '../measurement-rule-counts/measurement-rule-counts-mounted';
import {bindVisitRuntime,type VisitRuntimeCapability} from './visit-runtime-capability';
import type {VisitHistoricalAuthority} from './visit-historical-authority';
import {PolicyResolutionCapture} from './policy-resolution-capture';
import {bindResolutionExecution,type ResolutionExecutionCapability} from './policy-resolution-capability';
import {LedgerDeadlineReceiptReader} from './ledger-deadline-receipt-reader';
import {LedgerHistoricalAuthority} from './ledger-historical-authority';
import {LedgerDeadlineHistoricalOwner} from './ledger-deadline-historical-owner';
import {LedgerSourceEvaluation} from './ledger-source-evaluation';
import type {PolicyLedgerSourceScope} from '../response-policy/response-policy.topology-scope';
import type {SourceReleaseWritePhase} from './source-owner/source-cutover-release.contract';
import {HealthHistoricalAuthority} from './health-historical-authority';
import {HealthSourceEvaluation} from './health-source-evaluation';
import {ResponsePolicySourceOwner} from '../response-policy/response-policy-source.owner';
import {ResponsePolicyV2SourceEnrollment} from '../response-policy/response-policy-v2-source-enrollment';
import type {GenericHttpAdmissionInput} from '../response-policy/response-policy-v2-generic-admission';
import {GenericCameraAuthority,ResponsePolicyV2GenericEvidence} from '../response-policy/response-policy-v2-generic-evidence';
import {GenericCameraScopeProjection} from '../response-policy/response-policy-v2-generic-camera-authority';
import {ResponsePolicyService} from '../response-policy/response-policy.service';
import {MongoResponsePolicyStore} from '../response-policy/response-policy.store';
import {ResponsePolicyV2ActionableCapture} from '../response-policy/response-policy-v2-actionable-capture';
import {ResponsePolicyResultProjection} from '../response-policy/response-policy-result-projection';
import {bindV2GenericPoint,bindV2GenericInitialEffects,bindV2GenericOrdered} from '../response-policy/response-policy-v2-generic-capability';
import {GenericProducerTimeOwner} from '../response-policy/response-policy-v2-producer-time.owner';
import {GenericProducerTimeAccess} from '../response-policy/response-policy-v2-producer-time-access';
import type {ResponsePolicyOwner} from '../response-policy/response-policy.owner';
import type {ResponsePolicyStaffOutboxDispatcher} from '../response-policy/response-policy-staff-outbox-dispatcher';
import type {ResponsePolicyV2GenericLedgerOpening} from '../response-policy/response-policy-v2-generic-ledger-opening';
import type {ResponsePolicyGenericLedgerFactOwner} from '../response-policy/response-policy-generic-ledger-fact.owner';
import type {ResponsePolicyGenericTaskClosureOwner} from '../response-policy/response-policy-generic-task-closure.owner';
import type {PolicyAuthority} from '../response-policy/response-policy.contract';
import {PolicyNotificationTypes} from './policy-notification-types';
import {Injectable,Inject,Optional,type OnModuleInit,type OnModuleDestroy} from '@nestjs/common';
import {startAdaptivePoller,type AdaptivePoller} from '@veyviz/shared/dist/domain/adaptive-poller';
import {InjectConnection,InjectModel} from '@nestjs/mongoose';
import type {ClientSession,Connection,Model} from 'mongoose';
import {DeliveryJobEntity} from '../models/delivery-job.model';
import {NotificationService} from '../notification.service';
import {NotificationRoutingService} from '../services/notification-routing.service';
import {DeliveryOutboxService} from '../services/delivery-outbox.service';
import {NotificationRecipientAuthority} from './notification-recipient-authority';
import {MongoNotificationDecisionStore} from './notification-decisions.store';
import {NotificationActionableAuthority} from './notification-actionable-authority';
import {NotificationDecisionsService} from './notification-decisions.service';
import {NotificationDecisionRecovery} from './notification-decisions.recovery';
import {MongoPendingNotificationOccurrences,MongoPendingConfiguredActionJoins,MongoPendingConfiguredPolicyDecisions} from './notification-pending-owner';
import {AlertsWorkCurrentProjection} from './alerts-work-current-projection';
import {ConfiguredPolicyDecision} from './configured-policy-decision';
import {ConfiguredPolicyRecovery} from './configured-policy-recovery';
import {PreparedPolicyMilestone} from './prepared-policy-milestone';
import {ConfiguredActionJoin} from './configured-action-join';
import {SourceCutoverCoordinator} from './source-owner/source-cutover-coordinator';
import {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import {MongoSourceOnlyCut} from './source-owner/notification-source-only-cut';
import {RuntimeSourceRecipients} from './notification-runtime-recipient';
import {RuntimeSourceOutbox} from './notification-runtime-outbox';
import {RuntimeConfiguredOutbox} from './notification-configured-outbox';
import {PolicyNotificationRoutes} from './policy-notification-routes';
import {ConfiguredPolicyCut} from './configured-policy-cut';
import {ConfiguredCurrentAuthority} from './configured-current-authority';
import {PreparedPolicyOperation} from './prepared-policy-operation';
import {ConfiguredProviderExecution} from './configured-provider-execution';
import {NativePolicyRuntimeEvidence} from './native-policy-runtime-evidence';
import {PredicateSourceEvaluation} from './predicate-source-evaluation';
import {HistoricalConfiguredExecution} from './historical-configured-execution';
import type {SourceCaptureInput} from './source-owner/notification-source-owner.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {eligibleReasons,intentPayload,type NotificationDecision,type RoutingHead} from './notification-decisions.contract';

export function ledgerPolicyScopeAllowed(policy:import('../response-policy/response-policy.contract').ResponsePolicyV1,allowed:ReadonlySet<string>){
    const selectors=policy.selectors.filter(selector=>selector.kind==='ledger_overdue');
    if(!selectors.length)return true;
    if(selectors.some(selector=>!['ledger-deadline:acceptance','ledger-deadline:attendance'].includes(selector.sourceId)||selector.domainClass!=='operational'||
      selector.ruleRevisions!==undefined||selector.predicateIndex!==undefined||selector.registryIds.some(id=>!allowed.has(id)||
        !policy.selectors.some(parent=>parent.kind==='rule'&&parent.registryIds.includes(id)))))return false;
    return true;
}

/** SOURCE-only coordinator; I3 candidate sets deliberately remain held by the cut owner. */
@Injectable()
export class NotificationRuntime implements OnModuleInit,OnModuleDestroy {
  private readonly source:MongoNotificationSourceOwner;
  private readonly v2Source?:ResponsePolicyV2SourceEnrollment;
  private readonly simulatedReceiver?:GenericObservationReceiver;private readonly simulatedSignature?:GenericObservationSignatureOwner;
  private readonly genericCapability?:Readonly<object>;
  private genericInitialEffectCapability?:Readonly<object>;
  private genericOrderedCapability?:Readonly<object>;
  private orderedProducer?:GenericProducerTimeOwner;
  private readonly decisions:NotificationDecisionsService;
  private readonly recovery:NotificationDecisionRecovery;private readonly join:ConfiguredActionJoin;private readonly cutover:SourceCutoverCoordinator;private poller?:AdaptivePoller;
  private cursor:string|null=null;private joinCursor:string|null=null;private policyCursor:string|null=null;private recoveryTurn=0;
  private readonly policyWork:AlertsWorkCurrentProjection;private readonly policyDecision:ConfiguredPolicyDecision;private readonly preparedPolicy:PreparedPolicyMilestone;
  private readonly configuredPolicyRecovery:ConfiguredPolicyRecovery;
  private readonly providerExecution?:ConfiguredProviderExecution;
  private readonly resolutionCapability?:ResolutionExecutionCapability;
  private readonly nativeEvidence?:NativePolicyRuntimeEvidence;
  private readonly visitOperations?:PreparedPolicyOperation;
  private visitAuthority?:VisitHistoricalAuthority;
  private visitCapability?:VisitRuntimeCapability;
  private readonly healthEvidence?:HealthHistoricalAuthority;
  private readonly healthEvaluation?:HealthSourceEvaluation;
  private readonly predicateEvaluation?:PredicateSourceEvaluation;
  private readonly ledgerReader?:LedgerDeadlineReceiptReader;
  private readonly ledgerEvidence?:LedgerHistoricalAuthority;
  private readonly ledgerRegistration?:LedgerDeadlineHistoricalOwner;
  private readonly ledgerEvaluation?:LedgerSourceEvaluation;
  private readonly ledgerCapability:PolicyLedgerSourceScope={allows:async(policy,allowed,requireProvider)=>{
    if(!ledgerPolicyScopeAllowed(policy,allowed))return false;
    return !requireProvider||process.env.I3_LEDGER_PATH_QUALIFIED==='true'&&!!this.ledgerReader&&!!this.ledgerEvidence&&!!this.ledgerRegistration&&!!this.ledgerEvaluation;
  }};
  constructor(@InjectConnection() private readonly connection:Connection,routing:NotificationRoutingService,recipientAuthority:NotificationRecipientAuthority,
    outbox:DeliveryOutboxService,notification:NotificationService,
    @InjectModel(DeliveryJobEntity.name) jobs:Model<any>,
    @Optional() @Inject('I4_CONFIGURED_PATH_QUALIFIED') configuredQualified?:boolean,@Optional() configuredOperations?:PreparedPolicyOperation,@Optional() notificationTypes?:PolicyNotificationTypes,
    @Optional() healthApprovals?:ResponsePolicySourceOwner,@Optional() @Inject('I3_HEALTH_PATH_QUALIFIED') healthQualified?:boolean,
    @Optional() @Inject('I3_LEDGER_PATH_QUALIFIED') ledgerQualified?:boolean,
    @Optional() @Inject('I3_PREDICATE_PATH_QUALIFIED') predicateQualified?:boolean,
    @Optional() @Inject('I3_GENERIC_POINT_PATH_QUALIFIED') genericQualified?:boolean,
    @Optional() cameraProjection?:GenericCameraScopeProjection,@Optional() producerTime?:GenericProducerTimeOwner,
    @Optional() @Inject('I3_GENERIC_ORDERED_PATH_QUALIFIED') orderedQualified?:boolean,
    @Optional() @Inject('I3_GENERIC_SIMULATED_CONFIG') simulatedConfig?:unknown){
    if(simulatedConfig!==undefined&&simulatedConfig!==null&&genericQualified!==true)throw new Error('notification_simulated_owner_unavailable');
    if(orderedQualified===true&&(!(producerTime instanceof GenericProducerTimeOwner)||!producerTime.usesConnection(connection)||genericQualified!==true||configuredQualified!==true||!cameraProjection))throw new Error('notification_generic_ordered_owner_unavailable');
    this.orderedProducer=orderedQualified===true?producerTime:undefined;
    this.cutover=new SourceCutoverCoordinator(connection,notification);
    const store=new MongoNotificationDecisionStore(connection);let decisions:NotificationDecisionsService;
    this.source=new MongoNotificationSourceOwner(connection,routing,{captureInSession:(...args)=>decisions.captureInSession(...args)},healthApprovals,
      configuredQualified===true?async(session,reference,snapshot)=>{await this.v2Source!.enqueueSnapshotInSession(session,reference,snapshot);}:undefined,this.orderedProducer);
    let genericService:ResponsePolicyService|undefined,genericEvidence:ResponsePolicyV2GenericEvidence|undefined;
    if(genericQualified===true){
      if(configuredQualified!==true||!cameraProjection)throw new Error('notification_generic_owner_unavailable');
      const policies=new MongoResponsePolicyStore(connection),camera=new GenericCameraAuthority(connection,cameraProjection);
      let completeness:GenericObservationCompletenessOwner|undefined;
      if(simulatedConfig!==undefined&&simulatedConfig!==null){
        if(orderedQualified!==true||!this.orderedProducer)throw new Error('notification_simulated_owner_unavailable');
        const cfg=z.object({tenantId:z.string().min(1).max(200),principalId:z.string().min(1).max(200),registryId:z.string().min(1).max(200),maxLatenessMs:z.number().int().nonnegative().safe(),maxEpochMs:z.number().int().positive().max(86400000),authMaxAgeMs:z.number().int().positive().safe(),authFutureSkewMs:z.number().int().nonnegative().safe()}).strict().parse(simulatedConfig);
        const grants=new GenericObservationGrantProjection(connection),capability=new GenericObservationSimulatedCapabilityOwner(connection,this.orderedProducer,grants,cameraProjection,{tenantId:cfg.tenantId,principalId:cfg.principalId,registryId:cfg.registryId,maxLatenessMs:cfg.maxLatenessMs,maxEpochMs:cfg.maxEpochMs});
        completeness=new GenericObservationCompletenessOwner(connection,capability,grants,this.source);const clock=new GenericObservationEpochClockOwner(connection,this.source,capability);
        this.simulatedReceiver=new GenericObservationReceiver(connection,new GenericObservationGrantEnrollmentClient(),grants,cameraProjection,capability,completeness,clock);
        this.simulatedSignature=new GenericObservationSignatureOwner(new GenericProducerTimeAccess(),cfg.authMaxAgeMs,cfg.authFutureSkewMs);
      }
      // Simulated completeness is admitted only through the explicitly scoped owner composition.
      genericEvidence=new ResponsePolicyV2GenericEvidence(connection,this.source,camera,undefined,5000,Date.now,this.orderedProducer,completeness);
      const noConfigurationAuthority:PolicyAuthority={verifyMilestone:async()=>null,verifyExternal:async()=>null,
        assertCurrent:async()=>false,authorizePolicy:async()=>false};
      genericService=new ResponsePolicyService(policies,noConfigurationAuthority,undefined,undefined,Date.now,undefined,undefined,undefined,
        undefined,undefined,genericEvidence.owner,
        (tx,policy,before,after,fact,evidence,operation)=>new ResponsePolicyV2ActionableCapture(connection,this.source,decisions).captureInSession(tx,policy,before,after,fact,evidence,operation),
        (tx,policy,_before,after,facts,evidence)=>new ResponsePolicyResultProjection(connection,this.source).recordV2(tx,policy,after,facts,evidence));
      this.v2Source=new ResponsePolicyV2SourceEnrollment(connection,this.source,Date.now,genericService,camera);
    }else this.v2Source=configuredQualified===true?new ResponsePolicyV2SourceEnrollment(connection,this.source):undefined;
    const genericStore=genericService?new MongoResponsePolicyStore(connection):undefined;
    const cut=new MongoSourceOnlyCut(connection,store,this.source,
      genericService?(session,tenantId,policyId,actionId)=>genericStore!.inSession(tenantId,policyId,session,async tx=>!!await genericService!.currentActionableInSession(tx,tenantId,policyId,actionId)):undefined,
      genericService?(session,tenantId,policyId,caseId,eventRef,eventHash)=>genericStore!.inSession(tenantId,policyId,session,tx=>genericService!.currentGenericEventInSession(tx,tenantId,policyId,caseId,eventRef,eventHash)):undefined,
      ()=>this.genericInitialEffectCapability,()=>this.genericOrderedCapability);
    this.visitOperations=configuredOperations;
    this.policyWork=new AlertsWorkCurrentProjection(connection);
    this.preparedPolicy=new PreparedPolicyMilestone(connection,this.policyWork,this.source);
    let authority:NotificationActionableAuthority|ConfiguredCurrentAuthority=new NotificationActionableAuthority(genericService,cut,cut,this.source);
    const sourceRecipients=new RuntimeSourceRecipients(routing,recipientAuthority,this.source);
    let recipients:RuntimeSourceRecipients|PolicyNotificationRoutes=sourceRecipients;
    let delivery:RuntimeSourceOutbox|RuntimeConfiguredOutbox=new RuntimeSourceOutbox(jobs,outbox,routing,this.source,notification);
    let configured:ConfiguredPolicyCut|undefined;
    if(healthQualified===true){
      if(configuredQualified!==true||!healthApprovals)throw new Error('notification_health_owner_unavailable');
      this.healthEvidence=new HealthHistoricalAuthority(connection,healthApprovals,this.source);
    }
    if(ledgerQualified===true){
      if(configuredQualified!==true)throw new Error('notification_ledger_owner_unavailable');
      this.ledgerReader=new LedgerDeadlineReceiptReader(connection,this.source);
      this.ledgerEvidence=new LedgerHistoricalAuthority(connection,this.ledgerReader);
      this.ledgerRegistration=new LedgerDeadlineHistoricalOwner(connection,this.ledgerReader);
    }
    // Deployment qualification is default OFF; actual tenant cutover admission is separately required.
    if(configuredQualified===true){
      if(!configuredOperations)throw new Error('notification_configured_operation_owner_unavailable');
      this.nativeEvidence=new NativePolicyRuntimeEvidence(connection,this.preparedPolicy,this.source,this.policyWork,configuredOperations,this.healthEvidence,this.ledgerEvidence);
      configuredOperations.registerNativeTimerEvidenceOwner(this.nativeEvidence);
      configuredOperations.registerNativeSourceEvidenceOwner(this.nativeEvidence);
      if(predicateQualified===true){
        configuredOperations.registerNativePredicateEvidenceOwner(this.nativeEvidence);
        this.predicateEvaluation=new PredicateSourceEvaluation(connection,this.nativeEvidence,configuredOperations);
      }
      if(this.healthEvidence){
        configuredOperations.registerNativeHealthEvidenceOwner(this.nativeEvidence);
        this.healthEvaluation=new HealthSourceEvaluation(connection,this.nativeEvidence,configuredOperations,this.healthEvidence);
      }
      if(this.ledgerEvidence){
        configuredOperations.registerNativeLedgerEvidenceOwner(this.nativeEvidence);
        this.ledgerEvaluation=new LedgerSourceEvaluation(connection,this.nativeEvidence,configuredOperations,this.ledgerEvidence,this.healthEvidence);
      }
      this.preparedPolicy.installNativeOpeningOwner(this.nativeEvidence);
      recipients=new PolicyNotificationRoutes(connection,routing,recipientAuthority,this.source,sourceRecipients,notificationTypes);
      configured=new ConfiguredPolicyCut(connection,this.source,this.preparedPolicy,configuredOperations,recipients,this.nativeEvidence);
      const historical=new HistoricalConfiguredExecution(configured,configuredOperations);
      const configuredAuthority=new ConfiguredCurrentAuthority(configured,configuredOperations,authority,trigger=>store.transaction(trigger.tenantId,
        `notification-occurrence:${ruleEpisodeHash([trigger.tenantId,trigger.causalActionId])}`,async tx=>(await tx.get<RoutingHead>('i4.intent','head'))?.cut??null),historical,
        genericService?store:undefined,genericService?(trigger,refs)=>cut.hasGenericOrigin(trigger,refs):undefined);
      authority=configuredAuthority;
      delivery=new RuntimeConfiguredOutbox(jobs,outbox,routing,this.source,notification,configuredAuthority,recipients);
      this.providerExecution=new ConfiguredProviderExecution(connection,configuredAuthority,recipients,routing,configuredOperations,historical);
      outbox.registerI4ProviderExecutionOwner(this.providerExecution);
      this.resolutionCapability=bindResolutionExecution(new PolicyResolutionCapture(connection,this.source),configured,this.providerExecution);
    }
    decisions=new NotificationDecisionsService(store,authority,recipients,delivery,configured);this.decisions=decisions;
    if(genericService&&genericEvidence&&this.v2Source&&authority instanceof ConfiguredCurrentAuthority)
      this.genericCapability=bindV2GenericPoint(connection,this.source,genericEvidence,genericService,this.v2Source,cut,authority);
    this.join=new ConfiguredActionJoin(connection,this.source);
    const pendingJoins=new MongoPendingConfiguredActionJoins(connection),pendingPolicies=new MongoPendingConfiguredPolicyDecisions(connection);
    this.policyDecision=new ConfiguredPolicyDecision(connection,this.policyWork,this.source);
    const policyRecovery=new ConfiguredPolicyRecovery(connection,this.policyDecision,this.preparedPolicy);this.configuredPolicyRecovery=policyRecovery;
    this.recovery=new NotificationDecisionRecovery(decisions,new MongoPendingNotificationOccurrences(connection),{
      page:(after,limit)=>pendingJoins.page(after,limit),defer:item=>pendingJoins.defer(item),
      reconcile:item=>this.join.reconcile(item.tenantId,item.policyId,item.key),
    },{page:(after,limit)=>pendingPolicies.page(after,limit),defer:item=>pendingPolicies.defer(item),
      reconcile:item=>policyRecovery.reconcile(item)});
    outbox.registerI4AttemptGuard(async job=>{
      try{
        const reference=job.i4Reference,binding=(job.payload as any)?.notificationDecision;
        if(!reference||!binding||job.sourceDomain!=='alerts'||job.sourceId!==reference.decisionKey||typeof binding.occurrenceId!=='string'||
          binding.recipientKey!==reference.recipientId||typeof binding.payloadHash!=='string')return 'unavailable';
        const state=await store.transaction(job.tenantId,binding.occurrenceId,async tx=>({
          head:await tx.get<RoutingHead>('i4.intent','head'),decision:await tx.get<NotificationDecision>('i4.decision',reference.decisionKey)}));
        if(!state.head||state.head.status!=='resolved'||!state.decision||state.decision.payloadHash!==binding.payloadHash||
          state.decision.recipientKey!==reference.recipientId||state.decision.channel!==job.channel||state.decision.occurrenceId!==binding.occurrenceId||
          ['suppressed','failed','delivered','read','test_only','unknown'].includes(state.decision.status))return 'unavailable';
        const assess=async()=>{
          const status=await recipientAuthority.assess(job);if(status!=='denied')return status;
          const marked=await store.transaction(job.tenantId,binding.occurrenceId,async tx=>{
            const decision=await tx.get<NotificationDecision>('i4.decision',reference.decisionKey);
            if(!decision||decision.payloadHash!==binding.payloadHash||['submitted','delivered','read','unknown'].includes(decision.status))return false;
            await tx.put('i4.decision',reference.decisionKey,{...decision,status:'suppressed',reason:'notification_current_authority_denied',revision:decision.revision+1});return true;
          });return marked?'denied' as const:'unavailable' as const;
        };
        const initial=await assess();if(initial!=='eligible')return initial;
        const cut=await authority.current(state.head.trigger,state.head.references,Date.now());if(!cut)return 'unavailable';
        const hash=ruleEpisodeHash({trigger:cut.trigger,reasonCut:cut.reasonCut,reasons:cut.reasons});
        if(hash!==state.decision.cutHash||hash!==state.head.cutHash)return 'unavailable';
        const recipient=await recipients.current(cut,state.decision.recipient,Date.now());if(!recipient||
          ruleEpisodeHash([recipient.tenantId,recipient.recipientKey,recipient.channel,recipient.recipientRef,recipient.revision])!==
          ruleEpisodeHash([state.decision.recipient.tenantId,state.decision.recipient.recipientKey,state.decision.recipient.channel,state.decision.recipient.recipientRef,state.decision.recipient.revision])||
          ruleEpisodeHash(intentPayload(cut,eligibleReasons(cut,recipient,Date.now())))!==state.decision.payloadHash)return 'unavailable';
        if(binding.policyExecutionVersion!==undefined){
          if(binding.policyExecutionVersion===1||binding.policyExecutionVersion===2)return this.providerExecution?.assess(job)??'unavailable';
          return 'unavailable';
        }
        if(eligibleReasons(cut,recipient,Date.now()).some(reason=>'actionable' in reason))return 'unavailable';
        const valid=await store.transaction(job.tenantId,binding.occurrenceId,async tx=>{
          const head=await tx.get<RoutingHead>('i4.intent','head'),decision=await tx.get<NotificationDecision>('i4.decision',reference.decisionKey);
          return !!head&&head.status==='resolved'&&head.cutHash===hash&&!!decision&&decision.payloadHash===binding.payloadHash&&
            !['suppressed','failed','delivered','read','test_only','unknown'].includes(decision.status)&&
            await authority.assertCutInSession(tx,cut)&&await recipients.assertInSession(tx,cut,undefined,recipient);
        });
        return valid?await assess():'unavailable';
      }catch{return 'unavailable';}
    });
  }
  /** Internal owner ports for the policy timer; never serialized or exposed by RPC. */
  timerOwners():{source:Pick<MongoNotificationSourceOwner,'readCurrentInSession'|'readRetainedGenericInSession'>;
    prepared:Pick<PreparedPolicyMilestone,'prepareTimerEvidence'|'withTimerEvidence'|'sourceOpeningInSession'>}{
    return {source:this.source,prepared:this.preparedPolicy};
  }
  releaseSourceCutover(tenantId:string,prepareId:string,phase:SourceReleaseWritePhase){
    if(phase==='prepare')return this.cutover.prepare(tenantId,prepareId,true);
    if(phase==='baseline')return this.cutover.recordHistoricalBaseline(tenantId,prepareId);
    if(phase==='drain')return this.cutover.pauseAndDrain(tenantId,prepareId,true);
    return this.cutover.complete(tenantId,prepareId,true);
  }
  sourceCutoverStatus(tenantId:string,prepareId:string){return this.cutover.status(tenantId,prepareId);}
  countOwnerPorts(){return this.nativeEvidence?{work:this.policyWork,recovery:this.configuredPolicyRecovery}:undefined;}
  nativeTimerEvidenceOwner(){return this.nativeEvidence;}
  installVisitSourceOwner(authority:VisitHistoricalAuthority,operations:PreparedPolicyOperation):VisitRuntimeCapability|undefined {
    if(process.env.I3_VISIT_PATH_QUALIFIED!=='true'||!this.nativeEvidence||this.visitOperations!==operations||!hasMountedPredicateOwner(this))return undefined;
    if(this.visitAuthority){if(this.visitAuthority!==authority)throw new Error('visit_runtime_owner_conflict');return this.visitCapability;}
    // The owner rejects any existing registration before the native authority is touched.
    operations.registerNativeVisitEvidenceOwner(this.nativeEvidence);
    this.nativeEvidence.installVisitAuthority(authority);
    const capability=bindVisitRuntime(this.nativeEvidence,operations,authority);
    this.visitAuthority=authority;this.visitCapability=capability;return capability;
  }
  visitSourceCapability(){return this.visitCapability;}
  visitHistoricalOwners(){return {health:this.healthEvidence,ledger:this.ledgerEvidence};}
  resolutionExecutionCapability(){return this.resolutionCapability;}
  ledgerSourceOwners(){return {reader:this.ledgerReader,registrar:this.ledgerRegistration,evaluation:this.ledgerEvaluation};}
  ledgerPolicyCapability(){return this.ledgerCapability;}
  healthEvaluationOwner(){return this.healthEvaluation;}
  predicateEvaluationOwner(){return this.predicateEvaluation;}
  // SOURCE cut still requires V2-aware current-owner evidence. Do not advertise V2 until it is mounted.
  v2NativeOccurrenceCapability():undefined{return undefined;}
  genericObservationReceiver(){return this.simulatedReceiver;}
  genericObservationSignature(){return this.simulatedSignature;}
  v2GenericPointCapability(){return this.genericCapability;}
  v2GenericInitialEffectsCapability(){return this.genericInitialEffectCapability;}
  v2GenericOrderedCapability(){return this.genericOrderedCapability;}
  genericProducerTimeOwner(){return this.orderedProducer;}
  installGenericOrdered(writer:ResponsePolicyOwner,access:GenericProducerTimeAccess,camera:GenericCameraScopeProjection){
    if(this.genericOrderedCapability||!this.genericCapability||!this.orderedProducer)throw new Error('notification_generic_ordered_owner_unavailable');
    this.genericOrderedCapability=bindV2GenericOrdered(this.connection,this.genericCapability,this.orderedProducer,access,camera,writer);return this.genericOrderedCapability;
  }
  installGenericInitialEffects(staff:ResponsePolicyStaffOutboxDispatcher,opening:ResponsePolicyV2GenericLedgerOpening,
    fact:ResponsePolicyGenericLedgerFactOwner,closure:ResponsePolicyGenericTaskClosureOwner){
    if(this.genericInitialEffectCapability||!this.genericCapability||!this.providerExecution)
      throw new Error('response_policy_v2_generic_effect_composition_unavailable');
    this.genericInitialEffectCapability=bindV2GenericInitialEffects(this.connection,this.genericCapability,this.providerExecution,staff,opening,fact,closure);
    return this.genericInitialEffectCapability;
  }
  healthSourceOwner():Pick<MongoNotificationSourceOwner,'readCurrentInSession'|'readRetainedGenericInSession'>{return this.source;}
  publishWatchlistClassification(event:import('../workflow/alerts-outbox.store').ClaimedAlertCreatedWorkflowEvent,receipt:unknown){return this.source.publishWatchlistClassification(event,receipt);}
  onModuleInit(){this.poller=startAdaptivePoller({activeIntervalMs:3000,maxIdleIntervalMs:30000},async()=>{
    const turn=this.recoveryTurn++%((this.providerExecution?4:3)+(this.v2Source?1:0));
    try{
      if(turn===0){const result=await this.recovery.recoverJoins(this.joinCursor);this.joinCursor=result.next;return result.status==='processed_batch'&&result.hasMore;}
      if(turn===1){const result=await this.recoverPolicy(this.policyCursor);this.policyCursor=result.next;return result.status==='processed_batch'&&result.hasMore;}
      if(this.v2Source&&turn===(this.providerExecution?4:3)){const result=await this.v2Source.recoverPage();return result.processed===25;}
      if(turn===3)return this.providerExecution!.recoverPage();
      const result=await this.recovery.recover(this.cursor);this.cursor=result.next;return result.status==='processed_batch'&&result.hasMore;
    }catch{if(turn===0)this.joinCursor=null;else if(turn===1)this.policyCursor=null;else this.cursor=null;return false;}
  });}
  onModuleDestroy(){this.poller?.stop();this.poller=undefined;this.join.onModuleDestroy();this.policyDecision.onModuleDestroy();this.nativeEvidence?.onModuleDestroy();this.preparedPolicy.onModuleDestroy();this.policyWork.onModuleDestroy();}
  /** One bounded owner recovery page, also used by the adaptive scheduler. */
  async recoverPolicy(after:string|null=null){return this.recovery.recoverPolicy(after);}
  captureInSession(session:ClientSession,input:SourceCaptureInput,catalog?:import('./source-owner/catalog-event-binding').CatalogCaptureSelection,admission?:GenericHttpAdmissionInput){return this.source.captureInSession(session,input,catalog,admission);}
  captureUnlinkedInSession(session:ClientSession,input:{tenantId:string;eventId:string}){return this.source.captureUnlinkedInSession(session,input);}
  classifyReplay(tenantId:string,eventId:string,registryId:string,admission?:GenericHttpAdmissionInput){return this.source.classifyReplay(tenantId,eventId,registryId,admission);}
  completeLegacyAdmission(tenantId:string,eventId:string){return this.cutover.completeLegacyAdmission(tenantId,eventId);}
  async process(trigger:unknown){const resolved=await this.decisions.resolve(trigger);if(resolved.status!=='resolved')return resolved;
    return this.decisions.dispatch(trigger);}
}
