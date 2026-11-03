import {ConflictException,ServiceUnavailableException} from '@nestjs/common';
import type {ClientSession,Connection,Model} from 'mongoose';
import {AlertEntity} from '../../models/alert.model';
import {AlertIncidentEntity} from '../../models/alert-incident.model';
import {AlertsIncidentJournalEntity} from '../../models/alerts-incident-journal.model';
import {RESPONSE_POLICY_MODEL} from '../../response-policy/response-policy.store';
import type {NotificationRoutingService} from '../../services/notification-routing.service';
import {ruleEpisodeHash} from '../../dto/rule-episode.dto';
import type {NotificationDecisionsService} from '../notification-decisions.service';
import type {SourceActionableOwner} from '../notification-actionable-authority';
import {SourceActionableV1Schema,ActionableReferenceSchema,TriggerSchema,actionableReference,
  type SourceActionableReference,type SourceActionableFact,type OwnerActionableFact,type Trigger,type NotificationTransaction} from '../notification-decisions.contract';
import {SourceCaptureInputSchema,SourceControlSchema,SourceFactRecordSchema,SourceCaptureRecordSchema,sourceControlPolicyId,
  sourceCausalActionId,sourceFactId,SOURCE_CONTROL_KIND,SOURCE_CAPTURE_KIND,SOURCE_FACT_KIND,
  type SourceCaptureInput,type SourceControl,type SourceFactRecord,type SourceCaptureRecord} from './notification-source-owner.contract';

type OwnerRow={tenantId:string;policyId:string;kind:string;key:string;data:unknown;fence?:number};
type ControlRead={recordId:string;rawData:unknown;control:SourceControl;hash:string};
type Routing=Pick<NotificationRoutingService,'readVersioned'|'assertVersionInSession'>;
const unavailable=()=>new ServiceUnavailableException('notification_source_owner_proof_unavailable');
/** Module-only Alerts owner. Root installs control, mounts genuine source hooks and composes the causal/I3 authority. */
export class MongoNotificationSourceOwner implements SourceActionableOwner{
  private readonly records:Model<OwnerRow>;
  private readonly alerts:Model<AlertEntity>;
  private readonly incidents:Model<AlertIncidentEntity>;
  private readonly journal:Model<AlertsIncidentJournalEntity>;
  constructor(private readonly connection:Connection,private readonly routing:Routing,
    private readonly decisions:Pick<NotificationDecisionsService,'captureInSession'>){
    this.records=connection.model<OwnerRow>(RESPONSE_POLICY_MODEL);
    this.alerts=connection.model<AlertEntity>(AlertEntity.name);
    this.incidents=connection.model<AlertIncidentEntity>(AlertIncidentEntity.name);
    this.journal=connection.model<AlertsIncidentJournalEntity>(AlertsIncidentJournalEntity.name);
  }

  async captureInSession(session:ClientSession,raw:SourceCaptureInput){
    const input=SourceCaptureInputSchema.parse(raw);
    const control=await this.controlInSession(session,input.tenantId);
    if(!control)return {status:'held' as const,reason:'notification_source_cutover_unavailable'};
    const alert=await this.alerts.findOne({tenantId:input.tenantId,id:input.eventId,incidentId:input.incidentId})
      .session(session).maxTimeMS(3000).lean().exec();
    if(!alert||!Number.isSafeInteger(alert.incidentJournalRevision)||alert.incidentJournalRevision!<1)throw unavailable();
    if(alert.incidentJournalRevision!<=control.control.throughJournalRevision)
      return {status:'held' as const,reason:'notification_source_legacy_prefix'};
    const incident=await this.sourceInSession(session,input.tenantId,input.eventId,input.incidentId,alert.cameraId,
      alert.incidentJournalRevision!,alert.type,alert.severity,alert.ts);
    if(!incident)throw unavailable();
    const causalActionId=sourceCausalActionId(input.tenantId,alert.cameraId,input.eventId),scope=this.partition(input.tenantId);
    const prior=await this.records.findOne({...scope,kind:SOURCE_CAPTURE_KIND,key:causalActionId}).session(session).lean().exec();
    if(!prior&&input.groupOpened&&(incident.detectionCount!==1||incident.firstSeenAt!==alert.ts||incident.sourceEventIds[0]!==input.eventId))throw unavailable();
    const routing=await this.routing.readVersioned(input.tenantId);
    if(!routing||!await this.routing.assertVersionInSession(session,routing)||!await this.fenceControl(session,input.tenantId,control))throw unavailable();
    const cutover={controlRecordId:control.recordId,controlHash:control.hash,writerGeneration:control.control.writerGeneration,
      throughJournalRevision:control.control.throughJournalRevision};
    const edges=input.groupOpened?['group_open','exact_type'] as const:['exact_type'] as const;
    const facts=edges.map(edge=>SourceActionableV1Schema.parse({contractVersion:'alerts.source-actionable.v1',
      id:sourceFactId(input.tenantId,alert.cameraId,input.eventId,edge),tenantId:input.tenantId,registryId:alert.cameraId,
      eventId:input.eventId,incidentId:input.incidentId,typeKey:alert.type,severity:alert.severity,occurredAt:alert.ts,edge,causalActionId,
      sourceRevision:alert.incidentJournalRevision,routingAuthorityRef:routing.routingAuthorityRef,routingRevision:routing.routingRevision}));
    const capture=SourceCaptureRecordSchema.parse({version:1,...input,registryId:alert.cameraId,sourceRevision:alert.incidentJournalRevision,
      causalActionId,factIds:facts.map(fact=>fact.id),cutover});
    await this.append(session,input.tenantId,SOURCE_CAPTURE_KIND,causalActionId,capture);
    const trigger=TriggerSchema.parse({version:1,tenantId:input.tenantId,causalActionId,kind:'source_event',triggerEventId:input.eventId,registryIds:[alert.cameraId]});
    for(const fact of facts){
      const record=SourceFactRecordSchema.parse({version:1,fact,factHash:ruleEpisodeHash(fact),cutover});
      await this.append(session,input.tenantId,SOURCE_FACT_KIND,fact.id,record);
      await this.decisions.captureInSession(session,fact,trigger);
    }
    return {status:'captured' as const,trigger,facts,writerGeneration:control.control.writerGeneration};
  }

  /** Genuine stored fact/current-owner readback. It never constructs a fact from a request body. */
  async current(raw:SourceActionableReference,_now:number){
    const reference=ActionableReferenceSchema.safeParse(raw);
    if(!reference.success||reference.data.kind!=='source_actionable')return null;
    const session=await this.connection.startSession();
    try{
      const result=await session.withTransaction(async()=>({fact:await this.readCurrentInSession(session,reference.data as SourceActionableReference)}),
        {readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      return result?.fact??null;
    }catch{return null;}finally{await session.endSession();}
  }

  /** Only the source branch of root's composed local authority; this does NOT prove a complete causal reason cut. */
  async assertTriggerInSession(tx:NotificationTransaction,raw:OwnerActionableFact,trigger:Trigger){
    const fact=SourceActionableV1Schema.safeParse(raw),parsed=TriggerSchema.safeParse(trigger);
    if(!fact.success||!parsed.success||!this.sameTrigger(fact.data,parsed.data))return false;
    try{return (await this.readCurrentInSession(tx.session,actionableReference(fact.data) as SourceActionableReference))!==null;}
    catch{return false;}
  }

  private async readCurrentInSession(session:ClientSession,reference:SourceActionableReference){
    const control=await this.controlInSession(session,reference.tenantId);if(!control)return null;
    const row=await this.records.findOne({...this.partition(reference.tenantId),kind:SOURCE_FACT_KIND,key:reference.id}).session(session).lean().exec();
    const parsed=SourceFactRecordSchema.safeParse(row?.data);if(!parsed.success)return null;
    const stored=parsed.data,fact=stored.fact;
    if(fact.tenantId!==reference.tenantId||fact.registryId!==reference.registryId||fact.id!==reference.id||stored.factHash!==reference.hash||
      stored.cutover.controlRecordId!==control.recordId||stored.cutover.controlHash!==control.hash||
      stored.cutover.writerGeneration!==control.control.writerGeneration||stored.cutover.throughJournalRevision!==control.control.throughJournalRevision)return null;
    const header=await this.records.findOne({...this.partition(reference.tenantId),kind:SOURCE_CAPTURE_KIND,key:fact.causalActionId}).session(session).lean().exec();
    const capture=SourceCaptureRecordSchema.safeParse(header?.data);
    if(!capture.success||!this.sameCapture(capture.data,stored))return null;
    if(!await this.sourceInSession(session,fact.tenantId,fact.eventId,fact.incidentId,fact.registryId,fact.sourceRevision,fact.typeKey,fact.severity,fact.occurredAt))return null;
    const routing=await this.routing.readVersioned(fact.tenantId);
    if(!routing||routing.routingAuthorityRef!==fact.routingAuthorityRef||routing.routingRevision!==fact.routingRevision)return null;
    if(!await this.routing.assertVersionInSession(session,routing)||!await this.fenceControl(session,fact.tenantId,control))return null;
    return fact;
  }

  private sameTrigger(fact:SourceActionableFact,trigger:Trigger){
    return trigger.kind==='source_event'&&trigger.tenantId===fact.tenantId&&trigger.causalActionId===fact.causalActionId&&
      trigger.triggerEventId===fact.eventId&&trigger.registryIds.length===1&&trigger.registryIds[0]===fact.registryId;
  }
  private sameCapture(capture:SourceCaptureRecord,stored:SourceFactRecord){
    const fact=stored.fact,expected=(capture.groupOpened?['group_open','exact_type']:['exact_type']) as Array<'group_open'|'exact_type'>;
    return capture.tenantId===fact.tenantId&&capture.eventId===fact.eventId&&capture.incidentId===fact.incidentId&&capture.registryId===fact.registryId&&
      capture.sourceRevision===fact.sourceRevision&&capture.causalActionId===fact.causalActionId&&
      fact.causalActionId===sourceCausalActionId(fact.tenantId,fact.registryId,fact.eventId)&&
      fact.id===sourceFactId(fact.tenantId,fact.registryId,fact.eventId,fact.edge)&&expected.includes(fact.edge)&&
      ruleEpisodeHash(capture.factIds)===ruleEpisodeHash(expected.map(edge=>sourceFactId(fact.tenantId,fact.registryId,fact.eventId,edge)))&&
      ruleEpisodeHash(capture.cutover)===ruleEpisodeHash(stored.cutover);
  }
  private partition(tenantId:string){return {tenantId,policyId:sourceControlPolicyId(tenantId)};}
  private async controlInSession(session:ClientSession,tenantId:string):Promise<ControlRead|null>{
    if(!session.inTransaction())throw unavailable();
    let row;
    try{row=await this.records.findOne({...this.partition(tenantId),kind:SOURCE_CONTROL_KIND,key:'head'})
      .session(session).maxTimeMS(3000).lean().exec();}catch{throw unavailable();}
    const parsed=SourceControlSchema.safeParse(row?.data);if(!row||!parsed.success)return null;
    return {recordId:row._id.toString(),rawData:row.data,control:parsed.data,hash:ruleEpisodeHash(row.data)};
  }
  private async fenceControl(session:ClientSession,tenantId:string,control:ControlRead){
    const result=await this.records.updateOne({...this.partition(tenantId),kind:SOURCE_CONTROL_KIND,key:'head',_id:control.recordId,data:control.rawData},
      {$inc:{fence:1}},{session}).maxTimeMS(3000).exec();
    return result.matchedCount===1;
  }
  private async sourceInSession(session:ClientSession,tenantId:string,eventId:string,incidentId:string,registryId:string,revision:number,type:string,severity:string,ts:number){
    const alert=await this.alerts.findOne({tenantId,id:eventId,incidentId,cameraId:registryId,incidentJournalRevision:revision,type,severity,ts})
      .session(session).maxTimeMS(3000).lean().exec();if(!alert)return null;
    const journal=await this.journal.findOne({tenantId,sourceEventId:eventId,incidentId,cameraId:registryId,revision,type,severity,occurredAt:ts})
      .session(session).maxTimeMS(3000).lean().exec();if(!journal)return null;
    return this.incidents.findOne({tenantId,id:incidentId,cameraId:registryId}).session(session).maxTimeMS(3000).lean().exec();
  }
  private async append(session:ClientSession,tenantId:string,kind:string,key:string,data:SourceFactRecord|SourceCaptureRecord){
    const scope={...this.partition(tenantId),kind,key},existing=await this.records.findOne(scope).session(session).lean().exec();
    if(existing){if(ruleEpisodeHash(existing.data)!==ruleEpisodeHash(data))throw new ConflictException('notification_source_immutable_conflict');return;}
    await this.records.create([{...scope,data}],{session,ordered:true});
  }
}
