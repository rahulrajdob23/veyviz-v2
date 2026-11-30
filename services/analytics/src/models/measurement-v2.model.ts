import {POLICY_COVERAGE_DELIVERY_MODEL,PolicyCoverageDeliverySchema} from './policy-coverage-delivery.model';
import {POLICY_COVERAGE_MODELS} from './policy-coverage-observation.model';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { MeasurementConfigProjectionV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import { Schema as MongoSchema } from 'mongoose';

@Schema({collection:'measurement_config_projections',versionKey:false,minimize:false})
export class MeasurementConfigProjectionEntity {
  @Prop({required:true,index:true}) tenantId!:string;
  @Prop({required:true}) registryId!:string;
  @Prop({required:true}) calibrationVersion!:number;
  @Prop({required:true}) projectionSeq!:number;
  @Prop({required:true}) payloadHash!:string;
  @Prop({required:true,type:Object}) projection!:MeasurementConfigProjectionV2;
  @Prop({default:0}) executionFence!:number;
  @Prop() activeAvailable?:boolean;
  @Prop() handoffRequired?:boolean;
  @Prop({type:Object}) configHandoff?:Record<string,unknown>;
}
export const MeasurementConfigProjectionSchema=SchemaFactory.createForClass(MeasurementConfigProjectionEntity);
MeasurementConfigProjectionSchema.index({tenantId:1,registryId:1},{unique:true,name:'measurement_config_tenant_registry'});
@Schema({collection:'measurement_config_handoff_receipts',versionKey:false,autoIndex:false})
export class MeasurementConfigHandoffReceiptEntity {
  @Prop({required:true}) tenantId!:string;
  @Prop({required:true}) registryId!:string;
  @Prop({required:true}) projectionSeq!:number;
  @Prop({required:true}) calibrationVersion!:number;
  @Prop({required:true}) payloadHash!:string;
  @Prop({required:true,type:Object}) finalAck!:Record<string,unknown>;
}
export const MeasurementConfigHandoffReceiptSchema=SchemaFactory.createForClass(MeasurementConfigHandoffReceiptEntity);
MeasurementConfigHandoffReceiptSchema.index({tenantId:1,registryId:1,projectionSeq:1},{unique:true,name:'measurement_config_handoff_receipt_identity'});


const requiredString={type:String,required:true};
const ownerSchema=(collection:string,fields:Record<string,unknown>)=>new MongoSchema({tenantId:requiredString,...fields} as any,{collection,versionKey:false,minimize:false});
export const MeasurementInboxSchema=ownerSchema('measurement_inbox',{
  eventId:requiredString,payloadHash:requiredString,frame:{type:Object,required:true},publisherId:requiredString,
  acceptedAt:{type:Date,required:true},outcome:{type:Object,required:true},bindingOutcomes:{type:[Object],default:undefined},configuredActionId:String,configuredActionHash:String,
  appliedBindingChanges:{type:[Object],default:undefined},captureClockReceipt:Object,
});
MeasurementInboxSchema.index({tenantId:1,eventId:1},{unique:true,name:'measurement_inbox_tenant_event'});
export const MeasurementDeliveryReceiptSchema=ownerSchema('measurement_delivery_receipts',{
  stream:requiredString,cut:requiredString,deliveryId:requiredString,identity:{type:Object,required:true},
  publisherId:requiredString,eventId:requiredString,payloadHash:requiredString,outcome:{type:Object,required:true},configuredAuthorityRef:String,recordedAt:{type:Date,required:true},
});
MeasurementDeliveryReceiptSchema.index({stream:1,cut:1,deliveryId:1},{unique:true,name:'measurement_delivery_stream_cut_id_v1'});
export const MeasurementCurrentStateSchema=ownerSchema('measurement_current_state',{
  registryId:requiredString,geometryId:requiredString,measurementKind:requiredString,measurementBindingId:requiredString,
  bindingRevisionId:String,bindingHash:String,projectionSeq:Number,publisherId:String,sourceInstanceId:String,
  sequence:Number,occurredAt:Number,sourceEventId:String,sourcePayloadHash:String,analyticsEnabled:Boolean,observation:Object,counter:Object,
  discontinuous:Boolean,historyFence:{type:Number,default:0},assignmentId:String,workGeneration:Number,
  evaluationEvidence:Object,
});
// Approved pack14 amendment: explicit bindings/classes cannot overwrite or falsely refresh siblings.
MeasurementCurrentStateSchema.index({tenantId:1,registryId:1,geometryId:1,measurementKind:1,measurementBindingId:1},{unique:true,name:'measurement_current_explicit_binding'});
export const MeasurementHistorySchema=ownerSchema('measurement_history',{
  siteId:String,calibrationVersion:Number,projectionSeq:Number,
  eventId:requiredString,registryId:requiredString,geometryId:requiredString,measurementKind:requiredString,
  measurementBindingId:requiredString,bindingRevisionId:requiredString,bindingHash:requiredString,
  publisherId:requiredString,sourceInstanceId:requiredString,sequence:{type:Number,required:true},occurredAt:{type:Number,required:true},
  retainedAt:{type:Date,required:true},observation:{type:Object,required:true},discontinuous:Boolean,
});
MeasurementHistorySchema.index({tenantId:1,eventId:1,geometryId:1,measurementKind:1,measurementBindingId:1},{unique:true,name:'measurement_history_event_binding'});
MeasurementHistorySchema.index({tenantId:1,registryId:1,measurementBindingId:1,occurredAt:1});
MeasurementHistorySchema.index({tenantId:1,siteId:1,occurredAt:-1,_id:-1},{name:'measurement_history_site_page'});
MeasurementHistorySchema.index({retainedAt:1},{expireAfterSeconds:30*86_400,name:'measurement_history_retention'});
export const RuleEpisodeSchema=ownerSchema('rule_episodes',{
  ruleId:requiredString,ruleRevisionId:requiredString,ruleHash:requiredString,registryId:requiredString,
  episodeId:requiredString,active:{type:Boolean,required:true},phase:requiredString,openedAt:{type:Number,required:true},
  closedAt:Number,closeReason:String,cooldownUntil:Number,clearSince:Number,lastEvidenceAt:Number,
  evidenceLostAt:Number,evidenceLossDeadline:Number,projectionSeq:{type:Number,required:true},
  ruleSnapshot:Object,openIntent:Object,lastSourceEventId:String,
  outboxSequence:{type:Number,default:0},
  predecessorEpisodeId:String,
});
RuleEpisodeSchema.index({tenantId:1,ruleId:1,episodeId:1},{unique:true,name:'rule_episode_identity'});
// createIndexes retains the old rule_episode_one_active in existing databases; only the fenced release may drop it.
RuleEpisodeSchema.index({tenantId:1,registryId:1,ruleId:1},{unique:true,partialFilterExpression:{active:true},name:'rule_episode_camera_active_v2'});
RuleEpisodeSchema.index({tenantId:1,registryId:1,ruleId:1,closedAt:-1},{name:'rule_episode_camera_predecessor_v2'});
export const AnalyticsBusinessOutboxSchema=ownerSchema('analytics_business_outbox',{
  idempotencyKey:requiredString,command:requiredString,payload:{type:Object,required:true},payloadHash:requiredString,
  registryId:requiredString,ruleId:{type:String,required:function(this:{protocol?:string}){return this.protocol!=='configured_action_v1';}},episodeId:{type:String,required:function(this:{protocol?:string}){return this.protocol!=='configured_action_v1';}},status:requiredString,
  attempts:{type:Number,default:0},nextAttemptAt:Number,claimToken:String,claimExpiresAt:Number,
  acknowledgedAt:Date,ownerReceipt:Object,lastError:String,
  operationSequence:{type:Number,required:function(this:{protocol?:string}){return this.protocol!=='configured_action_v1';}},
  protocol:String,priority:Number,quarantinedAt:Date,quarantineReason:String,
  predecessorEpisodeId:String,
});
AnalyticsBusinessOutboxSchema.index({tenantId:1,idempotencyKey:1},{unique:true,name:'analytics_business_outbox_identity'});
AnalyticsBusinessOutboxSchema.index({status:1,nextAttemptAt:1});
export const MeasurementDeadLetterSchema=ownerSchema('measurement_dead_letters',{
  eventId:requiredString,payloadHash:requiredString,reason:requiredString,body:Object,recordedAt:{type:Date,required:true},
});
MeasurementDeadLetterSchema.index({tenantId:1,eventId:1,payloadHash:1,reason:1},{unique:true,name:'measurement_dead_letter_identity'});
export const MeasurementWorkFenceSchema=ownerSchema('measurement_work_fences',{
  kind:{type:String,required:true,enum:['binding','install_receipt','tenant_control','tenant_control_receipt']},purgedAt:Date,registryId:String,measurementBindingId:String,
  assignmentId:String,measurementBindingIds:{type:[String],default:undefined},workGeneration:Number,state:String,
  publisherId:String,installationRef:String,sessionEpoch:Number,sourceInstanceId:String,expiresAt:String,
  authorityEventId:String,payloadHash:String,planGeneration:Number,commercialAuthority:Object,admission:String,usageFence:{type:Number,default:0},fence:Object,recordedAt:Date,
  configuredEvaluationAuthorityRef:String,configuredEvaluationContract:String,
  configuredEvaluationProjectionHash:String,configuredEvaluationProjectionSeq:Number,configuredEvaluationExpiresAt:String,
});
MeasurementWorkFenceSchema.index({tenantId:1,registryId:1,measurementBindingId:1},{unique:true,name:'measurement_work_binding_v1',partialFilterExpression:{kind:'binding'}});
MeasurementWorkFenceSchema.index({tenantId:1,authorityEventId:1},{unique:true,name:'measurement_work_install_receipt_v1',partialFilterExpression:{kind:'install_receipt'}});
MeasurementWorkFenceSchema.index({tenantId:1},{unique:true,name:'measurement_plan_control_tenant_v1',partialFilterExpression:{kind:'tenant_control'}});
MeasurementWorkFenceSchema.index({tenantId:1,authorityEventId:1},{unique:true,name:'measurement_plan_control_receipt_v1',partialFilterExpression:{kind:'tenant_control_receipt'}});
export const MeasurementRuleCheckpointSchema=ownerSchema('measurement_rule_checkpoints',{
  registryId:requiredString,ruleId:requiredString,ruleRevisionId:requiredString,ruleHash:requiredString,
  streamGeneration:{type:Number,required:true},decisionThrough:{type:Number,required:true},
  milestoneThrough:{type:Number,required:true},checkpoint:{type:Object,required:true},
  active:{type:Boolean,required:true},updatedAt:{type:Date,required:true},
  writerUseFence:{type:Number,default:0},currentActionablePin:Object,
});
MeasurementRuleCheckpointSchema.index({tenantId:1,registryId:1,ruleId:1},{unique:true,name:'measurement_rule_checkpoint_scope'});
export const MeasurementRuleDecisionSchema=ownerSchema('measurement_rule_decisions',{
  registryId:requiredString,ruleId:requiredString,streamGeneration:{type:Number,required:true},
  decisionSequence:{type:Number,required:true},decisionId:requiredString,payloadHash:requiredString,
  sourceEventId:String,episodeId:String,occurredAt:{type:Number,required:true},
  qualifying:{type:Boolean,required:true},checkpoint:{type:Object,required:true},originalEffects:Object,recordedAt:{type:Date,required:true},
});
MeasurementRuleDecisionSchema.index({tenantId:1,registryId:1,ruleId:1,streamGeneration:1,decisionSequence:1},{unique:true,name:'measurement_rule_decision_order'});
MeasurementRuleDecisionSchema.index({tenantId:1,decisionId:1},{unique:true,name:'measurement_rule_decision_identity'});
MeasurementRuleDecisionSchema.index({tenantId:1,registryId:1,ruleId:1,episodeId:1,occurredAt:1,decisionSequence:1},{name:'measurement_rule_episode_evidence'});
MeasurementRuleDecisionSchema.index({tenantId:1,registryId:1,ruleId:1,episodeId:1,streamGeneration:1,qualifying:1,decisionSequence:1},{name:'measurement_rule_exact_count_cut'});
AnalyticsBusinessOutboxSchema.index({tenantId:1,registryId:1,ruleId:1,episodeId:1,protocol:1,operationSequence:1},{name:'analytics_outbox_scoped_protocol_order'});
AnalyticsBusinessOutboxSchema.index({tenantId:1,status:1,command:1,nextAttemptAt:1,_id:1},{name:'analytics_outbox_tenant_due_critical'});
AnalyticsBusinessOutboxSchema.index({tenantId:1,status:1,claimExpiresAt:1,_id:1},{name:'analytics_outbox_tenant_expired_lease'});
AnalyticsBusinessOutboxSchema.index({tenantId:1,status:1,priority:1,nextAttemptAt:1,_id:1},{name:'analytics_outbox_tenant_pending_priority'});
AnalyticsBusinessOutboxSchema.index({tenantId:1,status:1,command:1,claimExpiresAt:1,_id:1},{name:'analytics_outbox_tenant_expired_urgent'});

// This unique index is admitted separately; runtime only verifies it, never creates it.
export const MeasurementConfiguredActionSchema = new MongoSchema({tenantId:requiredString,registryId:requiredString,actionId:requiredString,receiptHash:requiredString,receipt:{type:Object,required:true}}, {collection:'measurement_configured_actions',versionKey:false,autoIndex:false,minimize:false});
MeasurementConfiguredActionSchema.index({tenantId:1,registryId:1,actionId:1},{unique:true,name:'measurement_configured_action_identity_v1'});

export const MeasurementCaptureClockSchema=ownerSchema('measurement_capture_clocks',{
  eventId:requiredString,nonceHash:requiredString,requestHash:requiredString,workIdentityHash:requiredString,
  state:{type:String,required:true,enum:['issued','consumed']},challenge:{type:Object,required:true},
  issueSample:{type:Object,required:true},receiveSample:Object,framePayloadHash:String,receipt:Object,
});
MeasurementCaptureClockSchema.index({tenantId:1,eventId:1},{unique:true,name:'measurement_capture_clock_event_v1'});
MeasurementCaptureClockSchema.index({tenantId:1,nonceHash:1},{unique:true,name:'measurement_capture_clock_nonce_v1'});

export const MeasurementRuleActionableOperationSchema=ownerSchema('measurement_rule_actionable_operations',{
  operationId:requiredString,inputHash:requiredString,operation:{type:Object,required:true},
  state:{type:String,required:true,enum:['active','committed','aborted']},pin:Object,terminal:Object,
  writerBarrierHeads:{type:[Object],default:undefined},writerBarrierHash:String,
});
MeasurementRuleActionableOperationSchema.index({tenantId:1,operationId:1},{unique:true,name:'measurement_rule_actionable_operation_v1'});
MeasurementRuleActionableOperationSchema.set('autoIndex',false);

export const MEASUREMENT_V2_DURABLE_MODELS=[
  {name:'MeasurementDeliveryReceipt',schema:MeasurementDeliveryReceiptSchema},
  ...POLICY_COVERAGE_MODELS,
  {name:POLICY_COVERAGE_DELIVERY_MODEL,schema:PolicyCoverageDeliverySchema},
  {name:'MeasurementRuleActionableOperation',schema:MeasurementRuleActionableOperationSchema},
  {name:'MeasurementCaptureClock',schema:MeasurementCaptureClockSchema},
  {name:'MeasurementConfiguredAction',schema:MeasurementConfiguredActionSchema},
  {name:'MeasurementRuleCheckpoint',schema:MeasurementRuleCheckpointSchema},
  {name:'MeasurementRuleDecision',schema:MeasurementRuleDecisionSchema},
  {name:'MeasurementInbox',schema:MeasurementInboxSchema},
  {name:'MeasurementCurrentState',schema:MeasurementCurrentStateSchema},
  {name:'MeasurementHistory',schema:MeasurementHistorySchema},
  {name:'RuleEpisode',schema:RuleEpisodeSchema},
  {name:'AnalyticsBusinessOutbox',schema:AnalyticsBusinessOutboxSchema},
  {name:'MeasurementDeadLetter',schema:MeasurementDeadLetterSchema},
  {name:'MeasurementWorkFence',schema:MeasurementWorkFenceSchema},
] as const;
export const MEASUREMENT_V2_PURGE_KEYS={MeasurementDeliveryReceipt:'measurementDeliveryReceipts',PolicyCoverageDelivery:'policyCoverageDelivery',PolicyCoverageCurrent:'policyCoverageCurrent',PolicyCoverageJournal:'policyCoverageJournal',MeasurementRuleActionableOperation:'measurementRuleActionableOperations',MeasurementCaptureClock:'measurementCaptureClocks',MeasurementConfiguredAction:'measurementConfiguredActions',MeasurementRuleCheckpoint:'measurementRuleCheckpoints',MeasurementRuleDecision:'measurementRuleDecisions',MeasurementInbox:'measurementInbox',MeasurementCurrentState:'measurementCurrentState',MeasurementHistory:'measurementHistory',RuleEpisode:'ruleEpisodes',AnalyticsBusinessOutbox:'analyticsBusinessOutbox',MeasurementDeadLetter:'measurementDeadLetters',MeasurementWorkFence:'measurementWorkFences'} as const;
