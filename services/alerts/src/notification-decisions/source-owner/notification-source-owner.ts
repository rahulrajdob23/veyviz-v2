import {guardGenericObservationEventInSession,guardUncertifiedObservationEventInSession} from '../../response-policy/response-policy-v2-generic-completeness.owner';
import type {ResponsePolicySourceOwner} from '../../response-policy/response-policy-source.owner';
import type {GenericProducerTimeOwner} from '../../response-policy/response-policy-v2-producer-time.owner';
import {GENERIC_EVENT_ADMISSION_KIND,GenericEventAdmissionReceiptSchema,genericEventAdmissionReceipt,
  type GenericHttpAdmissionInput} from '../../response-policy/response-policy-v2-generic-admission';
import {ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxEntity,type ClaimedAlertCreatedWorkflowEvent} from '../../workflow/alerts-outbox.store';
import {ALERT_WATCHLIST_PUBLICATION_PENDING,ALERT_WATCHLIST_RECEIPT_PENDING,WatchlistClassificationPublicationSchema,WatchlistClassificationReceiptSchema,watchlistReceiptHash,watchlistClassificationHash,watchlistParentAlertHash} from '../../workflow/watchlist-match-projection.event';
import {isIssuedWatchlistReceipt} from '../../services/watchlist-events.service';
import type {ResponsePolicyRecord} from '../../response-policy/response-policy.store';
import {AlertTriageGenerationEntity} from '../../models/alert-triage.model';
import {selectAlertTypeForScope} from '@veyviz/shared/dist/domain/alert-type-scope';
import {AlertTypeEntity} from '../../models/alert-type.model';
import {ConflictException,ServiceUnavailableException} from '@nestjs/common';
import type {ClientSession,Connection,Model} from 'mongoose';
import {AlertEntity} from '../../models/alert.model';
import {AlertIncidentEntity} from '../../models/alert-incident.model';
import {AlertsIncidentJournalEntity} from '../../models/alerts-incident-journal.model';
import {RESPONSE_POLICY_MODEL} from '../../response-policy/response-policy.store';
import type {NotificationRoutingService} from '../../services/notification-routing.service';
import {ruleEpisodeHash} from '../../dto/rule-episode.dto';
import {touchActiveAlertsTenant} from '../alerts-tenant-fence';
import {snapshotPolicyCandidatesInSession,PolicyCandidateSnapshotSchema,type PolicyCandidateSnapshot} from './notification-policy-manifest';
import {isTestReplay} from '@veyviz/shared/dist/domain/operator-presentation';
import {selectUniqueCatalogType,typeSemanticRevision,CatalogSelectionContextSchema} from '../../response-policy/alert-type-catalog-selection';
import {catalogEventBinding,validCatalogEventBinding,CATALOG_EVENT_BINDING_KIND,type CatalogCaptureSelection} from './catalog-event-binding';
import {alertEventSchema} from '@veyviz/shared/dist/schemas/alert';
import type {NotificationDecisionsService} from '../notification-decisions.service';
import type {SourceActionableOwner} from '../notification-actionable-authority';
import {SourceActionableV1Schema,ActionableFactSchema,ActionableReferenceSchema,TriggerSchema,actionableReference,
  type SourceActionableReference,type SourceActionableFact,type OwnerActionableFact,type Trigger,type NotificationTransaction} from '../notification-decisions.contract';
import {SourceCaptureInputSchema,SourceControlSchema,PendingSourceControlSchema,SourceFactRecordSchema,SourceCaptureRecordSchema,sourceControlPolicyId,
  sourceCausalActionId,sourceFactId,SOURCE_CONTROL_KIND,SOURCE_CAPTURE_KIND,SOURCE_FACT_KIND, SOURCE_COMPLETION_KIND,SourceProducerCompletionSchema, SOURCE_DRAIN_KIND,SourceDrainReceiptSchema, LEGACY_ADMISSION_KIND,
  type SourceCaptureInput,type SourceControl,type SourceFactRecord,type SourceCaptureRecord,type SourceProducerCompletion} from './notification-source-owner.contract';

type OwnerRow=ResponsePolicyRecord;
type ControlRead={recordId:string;rawData:unknown;control:SourceControl;hash:string};
type Routing=Pick<NotificationRoutingService,'readVersioned'|'assertVersionInSession'>;
const unavailable=()=>new ServiceUnavailableException('notification_source_owner_proof_unavailable');
const watchlistCausalActionId=(tenantId:string,registryId:string,eventId:string)=>`watchlist-source-action:${ruleEpisodeHash([tenantId,registryId,eventId])}`;
const watchlistFactId=(tenantId:string,registryId:string,eventId:string)=>`watchlist-source-actionable:${ruleEpisodeHash([tenantId,registryId,eventId,'exact_type'])}`;
const legacySourceApplicable=(alert:{type:string;watchlistPersonId?:string;payload?:unknown})=>{
  if(alert.watchlistPersonId||alert.type.trim().toLowerCase()==='watchlist_match')return false;
  if(!alert.payload||typeof alert.payload!=='object'||Array.isArray(alert.payload))return false;
  const payload=alert.payload as Record<string,unknown>;
  if(['watchlistPersonId','personId','matchedPersonId','watchlist','watchlistPerson','matchedPerson'].some(key=>payload[key]!==undefined&&payload[key]!==null))return false;
  return ['watchlistHit','watchlist_match'].every(key=>payload[key]===undefined||payload[key]===false);
};

/** Module-only Alerts owner. Root installs control, mounts genuine source hooks and composes the causal/I3 authority. */
export class MongoNotificationSourceOwner implements SourceActionableOwner{
  private readonly records:Model<OwnerRow>;
  private readonly alerts:Model<AlertEntity>;
  private readonly types:Model<AlertTypeEntity>;
  private readonly incidents:Model<AlertIncidentEntity>;
  private readonly journal:Model<AlertsIncidentJournalEntity>;
  constructor(private readonly connection:Connection,private readonly routing:Routing,
    private readonly decisions:Pick<NotificationDecisionsService,'captureInSession'>,private readonly approvals?:ResponsePolicySourceOwner,
    private readonly enrollV2?:(session:ClientSession,reference:SourceActionableReference,snapshot:PolicyCandidateSnapshot)=>Promise<void>,
    private readonly producerTime?:GenericProducerTimeOwner){
    this.records=connection.model<OwnerRow>(RESPONSE_POLICY_MODEL);
    this.alerts=connection.model<AlertEntity>(AlertEntity.name);
    this.types=connection.model<AlertTypeEntity>(AlertTypeEntity.name);
    this.incidents=connection.model<AlertIncidentEntity>(AlertIncidentEntity.name);
    this.journal=connection.model<AlertsIncidentJournalEntity>(AlertsIncidentJournalEntity.name);
  }
  supportsV2Enrollment(connection:Connection){return this.connection===connection&&typeof this.enrollV2==='function';}
  usesProducerTime(connection:Connection,owner:GenericProducerTimeOwner){return this.connection===connection&&this.producerTime===owner&&owner.usesConnection(connection);}
  usesObservationConnection(connection:Connection){return this.connection===connection;}
  async assertObservationWriterInSession(session:ClientSession,tenantId:string){
    if(!session.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient())throw unavailable();
    await touchActiveAlertsTenant(this.connection,session,tenantId);
    const workspace=await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId}).session(session).lean().exec();
    const control=await this.controlInSession(session,tenantId);
    if(workspace?.i4EverAdmitted!==true||!control||!await this.fenceControl(session,tenantId,control))throw unavailable();
    return {controlHash:control.hash,writerGeneration:control.control.writerGeneration};
  }


  async captureInSession(session:ClientSession,raw:SourceCaptureInput,catalog?:CatalogCaptureSelection,admission?:GenericHttpAdmissionInput){
    const input=SourceCaptureInputSchema.parse(raw);
    // The pinned MongoDB driver retains the creating client; reject before any owner write.
    if(!session.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient())throw unavailable();
    await touchActiveAlertsTenant(this.connection,session,input.tenantId);
    const control=await this.controlInSession(session,input.tenantId);
    const workspace=await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId:input.tenantId}).session(session).lean().exec();
    const alert=await this.alerts.findOne({tenantId:input.tenantId,id:input.eventId,incidentId:input.incidentId})
      .session(session).maxTimeMS(3000).lean().exec();
    if(!alert)throw unavailable();
    if(!control&&workspace?.i4EverAdmitted!==true&&!alert.i4SourceCapture){
      const invalid=await this.records.exists({...this.partition(input.tenantId),kind:SOURCE_CONTROL_KIND,key:'head'}).session(session);
      if(!invalid){
        const key={...this.partition(input.tenantId),kind:LEGACY_ADMISSION_KIND,key:input.eventId};
        const immutable={eventId:input.eventId,incidentId:input.incidentId,registryId:alert.cameraId,
          revision:alert.incidentJournalRevision,selectionHash:ruleEpisodeHash(alert.notifications??{})};
        const prior=await this.records.findOne(key).session(session).lean().exec();
        if(prior&&ruleEpisodeHash(prior.data?.immutable)!==ruleEpisodeHash(immutable))throw new ConflictException('legacy_admission_identity_conflict');
        const willNotify=alert.incidentNotification===true&&alert.ruleEpisodeOperation!=='observe';
        if(!prior)await this.records.create([{...key,data:{immutable,status:willNotify?'pending':'complete',...(willNotify?{}:{disposition:'suppressed'})}}],{session});
        return willNotify?{status:'legacy' as const,admissionEventId:input.eventId}:{status:'legacy' as const};
      }
    }
    if(workspace?.i4EverAdmitted===true&&!control)throw unavailable();
    if(!control||workspace?.i4EverAdmitted!==true)return {status:'held' as const,reason:'notification_source_cutover_unavailable'};
    if(!Number.isSafeInteger(alert.incidentJournalRevision)||alert.incidentJournalRevision!<1)throw unavailable();
    if(isTestReplay(alert))return {status:'held' as const,reason:'notification_test_replay'};
    if(alert.payload&&typeof alert.payload==='object'&&!Array.isArray(alert.payload)&&
      Object.prototype.hasOwnProperty.call(alert.payload,'measurementRuleCounts'))
      return {status:'held' as const,reason:'notification_historical_count_projection'};
    if(alert.incidentJournalRevision!<=control.control.throughJournalRevision)
      return alert.i4SourceCapture?{status:'held' as const,reason:'notification_source_cutover_unavailable'}:{status:'legacy' as const};
    const incident=await this.sourceInSession(session,input.tenantId,input.eventId,input.incidentId,alert.cameraId,
      alert.incidentJournalRevision!,alert.type,alert.severity,alert.ts);
    if(!incident)throw unavailable();
    const causalActionId=sourceCausalActionId(input.tenantId,alert.cameraId,input.eventId),scope=this.partition(input.tenantId);
    const prior=await this.records.findOne({...scope,kind:SOURCE_CAPTURE_KIND,key:causalActionId}).session(session).lean().exec();
    const exactId=sourceFactId(input.tenantId,alert.cameraId,input.eventId,'exact_type');
    const oldFact=await this.records.findOne({...scope,kind:SOURCE_FACT_KIND,key:exactId}).session(session).lean().exec();
    const oldBinding=await this.records.findOne({...scope,kind:CATALOG_EVENT_BINDING_KIND,key:exactId}).session(session).lean().exec();
    if(!prior&&(oldFact||oldBinding)||prior&&!oldFact)throw unavailable();
    const anchor={tenantId:input.tenantId,registryId:alert.cameraId,siteId:alert.siteId??'',eventId:input.eventId,
      agentId:alert.agentId,floorId:alert.floorId,zoneId:alert.zoneId,incidentId:input.incidentId,typeKey:alert.type,
      category:alert.category??'',sourceRevision:alert.incidentJournalRevision!,occurredAt:alert.ts,severity:alert.severity};
    if(prior&&oldBinding&&(!oldFact||!validCatalogEventBinding(oldBinding.data,oldFact.data,anchor)))throw unavailable();
    let selectedCatalog:NonNullable<CatalogCaptureSelection['selection']>|undefined;
    if(!prior&&catalog?.eligible){
      const selection=catalog.selection;
      if(!selection||!CatalogSelectionContextSchema.safeParse(selection.context).success||!legacySourceApplicable(alert)||
        alert.ruleEpisodeOperation||isTestReplay(alert)||alert.cameraId!==selection.context.cameraId||alert.siteId!==selection.context.siteId||
        alert.type!==selection.definition.key||alert.category!==selection.definition.category||selection.definition.tenantId!==input.tenantId||
        (['agentId','zoneId','floorId'] as const).some(key=>alert[key]!==selection.context[key]))throw unavailable();
      const rows=await this.types.find({tenantId:input.tenantId,key:selection.definition.key}).session(session).limit(1001).maxTimeMS(3000).lean().exec();
      const current=selectUniqueCatalogType(rows,input.tenantId,selection.definition.key,selection.context);
      if(!current||typeSemanticRevision(current)!==selection.revision)throw unavailable();
      selectedCatalog=selection;
    }
    if(!prior&&(!admission||!selectedCatalog))await guardUncertifiedObservationEventInSession(this.connection,session,{tenantId:input.tenantId,registryId:alert.cameraId,sourceId:alert.type});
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
    // Freeze policy candidates before SOURCE commits. Evaluator enrollment remains pending;
    // this snapshot is not itself evidence that an occurrence is closed.
    const snapshotKind='i4.policy-candidates';
    const existingSnapshot=await this.records.findOne({...scope,kind:snapshotKind,key:causalActionId}).session(session).lean().exec();
    const snapshot=existingSnapshot?PolicyCandidateSnapshotSchema.parse(existingSnapshot.data):
      await snapshotPolicyCandidatesInSession(this.records,session,input.tenantId,alert.cameraId,causalActionId);
    if(!existingSnapshot)await this.append(session,input.tenantId,snapshotKind,causalActionId,snapshot);
    await this.append(session,input.tenantId,SOURCE_CAPTURE_KIND,causalActionId,capture);
    const trigger=TriggerSchema.parse({version:1,tenantId:input.tenantId,causalActionId,kind:'source_event',triggerEventId:input.eventId,registryIds:[alert.cameraId]});
    for(const fact of facts){
      const record=SourceFactRecordSchema.parse({version:1,fact,factHash:ruleEpisodeHash(fact),cutover});
      await this.append(session,input.tenantId,SOURCE_FACT_KIND,fact.id,record);
      if(selectedCatalog&&fact.edge==='exact_type'){
        const selectionContext=selectedCatalog.context;
        const binding=catalogEventBinding({version:1,tenantId:input.tenantId,registryId:alert.cameraId,siteId:selectionContext.siteId,
          eventId:input.eventId,incidentId:input.incidentId,sourceFactId:fact.id,sourceFactHash:record.factHash,
          catalogKey:selectedCatalog.definition.key,catalogSemanticRevision:selectedCatalog.revision,
          domainClass:selectedCatalog.definition.category==='operational'?'operational':'security',selectionContext,
          selectionContextHash:ruleEpisodeHash(selectionContext)});
        if(!validCatalogEventBinding(binding,record,anchor))throw unavailable();
        await this.records.create([{...scope,kind:CATALOG_EVENT_BINDING_KIND,key:fact.id,data:binding}],{session,ordered:true});
      }
      if(admission&&fact.edge==='exact_type'&&(selectedCatalog||oldBinding)){
        const binding=await this.records.findOne({...scope,kind:CATALOG_EVENT_BINDING_KIND,key:fact.id}).session(session).lean().exec();
        if(!binding||!validCatalogEventBinding(binding.data,record,anchor)||admission.tenantId!==input.tenantId||
          admission.registryId!==alert.cameraId||admission.eventId!==input.eventId||admission.occurredAtMs!==alert.ts)throw unavailable();
        const key={...scope,kind:GENERIC_EVENT_ADMISSION_KIND,key:fact.id};
        const existing=await this.records.findOne(key).session(session).lean().exec();
        if(existing){
          const receipt=GenericEventAdmissionReceiptSchema.safeParse(existing.data);
          if(!receipt.success||receipt.data.admission.inputHash!==admission.inputHash||
            receipt.data.admission.principalId!==admission.principalId||receipt.data.admission.principalType!==admission.principalType||
            receipt.data.admission.eventId!==admission.eventId||receipt.data.admission.occurredAtMs!==admission.occurredAtMs||
            ruleEpisodeHash(receipt.data.reference)!==ruleEpisodeHash(actionableReference(fact))||
            receipt.data.incidentId!==input.incidentId||receipt.data.catalogBindingHash!==binding.data.digest)
            throw new ConflictException('generic_event_admission_identity_conflict');
        }else if(!prior){
          // Legacy captures cannot be retrospectively promoted to a timed admission.
          if(!selectedCatalog)throw unavailable();
          const assumptions=this.producerTime?await this.producerTime.resolveNewInSession(session,{tenantId:input.tenantId,registryId:admission.registryId,principalId:admission.principalId}):undefined;
          const receipt=genericEventAdmissionReceipt(admission,assumptions,actionableReference(fact),input.incidentId,selectedCatalog.definition.id,binding.data.digest);
          if(!receipt)throw unavailable();
          await guardGenericObservationEventInSession(this.connection,session,receipt,binding.data);
          await this.records.create([{...key,data:receipt}],{session,ordered:true});
        }
      }
      await this.decisions.captureInSession(session,fact,trigger);
    }
    const completion=SourceProducerCompletionSchema.parse({version:1,producer:'source',tenantId:input.tenantId,causalActionId,
      captureHash:ruleEpisodeHash(capture),sourceRevision:alert.incidentJournalRevision,routingAuthorityRef:routing.routingAuthorityRef,
      routingRevision:routing.routingRevision,controlHash:control.hash,references:facts.map(actionableReference)});
    await this.append(session,input.tenantId,SOURCE_COMPLETION_KIND,causalActionId,completion);
    const captureRef={causalActionId,writerGeneration:control.control.writerGeneration,receiptHash:ruleEpisodeHash(completion)};
    if(alert.i4SourceCapture&&ruleEpisodeHash(alert.i4SourceCapture)!==ruleEpisodeHash(captureRef))throw new ConflictException('notification_source_receipt_conflict');
    const recorded=await this.alerts.updateOne({_id:alert._id,tenantId:input.tenantId,id:input.eventId,
      ...(alert.i4SourceCapture?{i4SourceCapture:alert.i4SourceCapture}:{i4SourceCapture:{$exists:false}})},
      {$set:{i4SourceCapture:captureRef},$inc:{notificationSelectionUseFence:1}},{session}).exec();
    if(recorded.matchedCount!==1)throw unavailable();
    if(this.enrollV2&&(selectedCatalog||oldBinding)){
      const exact=facts.find(fact=>fact.edge==='exact_type');if(!exact)throw unavailable();
      const reference=actionableReference(exact);if(reference.kind!=='source_actionable')throw unavailable();
      await this.enrollV2(session,reference,snapshot);
    }
    return {status:'captured' as const,trigger,facts,writerGeneration:control.control.writerGeneration};
  }

  /** Publish the authenticated owner occurrence and its outbox acknowledgement atomically. */
  async publishWatchlistClassification(event:ClaimedAlertCreatedWorkflowEvent,rawReceipt:unknown){
    const input=WatchlistClassificationPublicationSchema.parse(event.payload),receipt=WatchlistClassificationReceiptSchema.parse(rawReceipt);
    if(event.eventType!==ALERT_WATCHLIST_PUBLICATION_PENDING||event.tenantId!==input.tenantId||event.aggregateId!==input.classificationOccurrenceId||
      !isIssuedWatchlistReceipt(rawReceipt,input.tenantId,receipt.bodyHash)||watchlistReceiptHash(receipt)!==input.receiptHash||
      receipt.classificationOccurrenceId!==input.classificationOccurrenceId||receipt.classificationRecordedAt!==input.classificationRecordedAt||
      receipt.timeAuthority!==input.timeAuthority||receipt.classification.alertId!==input.parentAlertId||receipt.classification.cameraResourceId!==input.registryId)throw unavailable();
    const outbox=this.connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL),causalActionId=watchlistCausalActionId(input.tenantId,input.registryId,input.classificationOccurrenceId),sourceFactId=watchlistFactId(input.tenantId,input.registryId,input.classificationOccurrenceId);
    const original=await this.records.findOne({...this.partition(input.tenantId),kind:SOURCE_CAPTURE_KIND,key:causalActionId}).lean().exec();let selectionCapability:object|undefined;
    const scope={tenantId:input.tenantId,registryId:input.registryId,occurrenceId:input.classificationOccurrenceId,receiptHash:input.receiptHash,parentAlertHash:input.parentAlertHash,typeKey:'',sourceFactId};
    if(!original){if(!this.approvals)throw unavailable();const parents=await this.alerts.find({tenantId:input.tenantId,id:input.parentAlertId,incidentId:input.parentIncidentId,cameraId:input.registryId,incidentJournalRevision:input.parentJournalRevision}).limit(2).lean().exec();
      if(parents.length!==1||watchlistParentAlertHash(input.tenantId,parents[0])!==input.parentAlertHash)throw unavailable();scope.typeKey=parents[0].type;selectionCapability=await this.approvals.prepareWatchlistSelection(scope);}
    const session=await this.connection.startSession();
    try{return await session.withTransaction(async()=>{
      await touchActiveAlertsTenant(this.connection,session,input.tenantId);
      const pending=await outbox.findOne({_id:event._id,tenantId:input.tenantId,eventType:ALERT_WATCHLIST_PUBLICATION_PENDING,status:'claimed',...(event.claimToken?{claimToken:event.claimToken}:{})}).session(session).lean().exec();
      if(!pending||ruleEpisodeHash(pending.payload)!==ruleEpisodeHash(input))throw unavailable();
      const retained=await outbox.findOne({_id:input.receiptOutboxId,tenantId:input.tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,status:'published',aggregateId:input.parentAlertId}).session(session).lean().exec();
      const saved=WatchlistClassificationReceiptSchema.safeParse(retained?.payload?.receipt);
      if(!saved.success||watchlistReceiptHash(saved.data)!==input.receiptHash||watchlistClassificationHash(input.tenantId,saved.data.classification)!==receipt.bodyHash)throw unavailable();
      const control=await this.controlInSession(session,input.tenantId),workspace=await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId:input.tenantId}).session(session).lean().exec();
      if(!control||workspace?.i4EverAdmitted!==true||input.parentJournalRevision<=control.control.throughJournalRevision)throw unavailable();
      const matches=await this.alerts.find({tenantId:input.tenantId,id:input.parentAlertId,incidentId:input.parentIncidentId,cameraId:input.registryId,incidentJournalRevision:input.parentJournalRevision}).limit(2).session(session).lean().exec();
      if(matches.length!==1||watchlistParentAlertHash(input.tenantId,matches[0])!==input.parentAlertHash||isTestReplay(matches[0]))throw unavailable();
      const alert=matches[0],journals=await this.journal.find({tenantId:input.tenantId,sourceEventId:input.parentAlertId,incidentId:input.parentIncidentId,cameraId:input.registryId,revision:input.parentJournalRevision,type:alert.type,severity:alert.severity,occurredAt:alert.ts}).limit(2).session(session).lean().exec();
      const incident=await this.sourceInSession(session,input.tenantId,input.parentAlertId,input.parentIncidentId,input.registryId,input.parentJournalRevision,alert.type,alert.severity,alert.ts);
      if(journals.length!==1||!incident)throw unavailable();
      const origin={kind:'watchlist_classification' as const,receiptHash:input.receiptHash,classificationOccurrenceId:input.classificationOccurrenceId,classificationRecordedAt:input.classificationRecordedAt,timeAuthority:input.timeAuthority,parentAlertId:input.parentAlertId,parentAlertHash:input.parentAlertHash,parentIncidentId:input.parentIncidentId,parentJournalRevision:input.parentJournalRevision};
      const prior=await this.records.findOne({...this.partition(input.tenantId),kind:SOURCE_CAPTURE_KIND,key:causalActionId}).session(session).lean().exec();
      if(prior){const captured=SourceCaptureRecordSchema.safeParse(prior.data),completionRow=await this.records.findOne({...this.partition(input.tenantId),kind:SOURCE_COMPLETION_KIND,key:causalActionId}).session(session).lean().exec(),completion=SourceProducerCompletionSchema.safeParse(completionRow?.data),factRow=await this.records.findOne({...this.partition(input.tenantId),kind:SOURCE_FACT_KIND,key:sourceFactId}).session(session).lean().exec(),fact=SourceFactRecordSchema.safeParse(factRow?.data);
        if(!captured.success||!completion.success||!fact.success||ruleEpisodeHash(captured.data.origin??null)!==ruleEpisodeHash(origin)||captured.data.cutover.controlHash!==control.hash||completion.data.captureHash!==ruleEpisodeHash(captured.data)||completion.data.references.length!==1||ruleEpisodeHash(completion.data.references[0])!==ruleEpisodeHash(actionableReference(fact.data.fact)))throw unavailable();
        const done=await outbox.updateOne({_id:pending._id,tenantId:input.tenantId,status:'claimed',payload:pending.payload,...(event.claimToken?{claimToken:event.claimToken}:{})},{$set:{status:'published',publishedAt:new Date()},$unset:{lastError:'',nextAttemptAt:'',claimToken:'',claimedAt:'',claimExpiresAt:''}},{session}).exec();if(done.modifiedCount!==1)throw unavailable();
        return {status:'captured' as const,trigger:TriggerSchema.parse({version:1,tenantId:input.tenantId,causalActionId,kind:'source_event',triggerEventId:input.classificationOccurrenceId,registryIds:[input.registryId]}),fact:fact.data.fact};}
      if(!selectionCapability||!this.approvals||scope.typeKey!==alert.type)throw unavailable();
      const routing=await this.routing.readVersioned(input.tenantId);if(!routing||!await this.routing.assertVersionInSession(session,routing)||!await this.fenceControl(session,input.tenantId,control))throw unavailable();
      const cutover={controlRecordId:control.recordId,controlHash:control.hash,writerGeneration:control.control.writerGeneration,throughJournalRevision:control.control.throughJournalRevision};
      const fact=SourceActionableV1Schema.parse({contractVersion:'alerts.source-actionable.v1',id:sourceFactId,tenantId:input.tenantId,registryId:input.registryId,eventId:input.classificationOccurrenceId,incidentId:input.parentIncidentId,typeKey:alert.type,severity:alert.severity,occurredAt:Date.parse(input.classificationRecordedAt),edge:'exact_type',causalActionId,sourceRevision:input.parentJournalRevision,routingAuthorityRef:routing.routingAuthorityRef,routingRevision:routing.routingRevision,origin});
      const capture=SourceCaptureRecordSchema.parse({version:1,tenantId:input.tenantId,eventId:input.classificationOccurrenceId,incidentId:input.parentIncidentId,registryId:input.registryId,sourceRevision:input.parentJournalRevision,groupOpened:false,causalActionId,factIds:[fact.id],cutover,origin});
      const snapshotRow=await this.records.findOne({...this.partition(input.tenantId),kind:'i4.policy-candidates',key:causalActionId}).session(session).lean().exec();
      const snapshot=snapshotRow?PolicyCandidateSnapshotSchema.parse(snapshotRow.data):await snapshotPolicyCandidatesInSession(this.records,session,input.tenantId,input.registryId,causalActionId);
      if(!snapshotRow)await this.append(session,input.tenantId,'i4.policy-candidates',causalActionId,snapshot);
      await this.append(session,input.tenantId,SOURCE_CAPTURE_KIND,causalActionId,capture);
      await this.append(session,input.tenantId,SOURCE_FACT_KIND,fact.id,SourceFactRecordSchema.parse({version:1,fact,factHash:ruleEpisodeHash(fact),cutover}));
      await this.approvals.recordWatchlistSelectionInSession(session,scope,selectionCapability,snapshot.catalogHash,fact);
      const trigger=TriggerSchema.parse({version:1,tenantId:input.tenantId,causalActionId,kind:'source_event',triggerEventId:input.classificationOccurrenceId,registryIds:[input.registryId]});
      await this.decisions.captureInSession(session,fact,trigger);
      const completion=SourceProducerCompletionSchema.parse({version:1,producer:'source',tenantId:input.tenantId,causalActionId,captureHash:ruleEpisodeHash(capture),sourceRevision:input.parentJournalRevision,routingAuthorityRef:routing.routingAuthorityRef,routingRevision:routing.routingRevision,controlHash:control.hash,references:[actionableReference(fact)]});
      await this.append(session,input.tenantId,SOURCE_COMPLETION_KIND,causalActionId,completion);
      const touched=await this.alerts.updateOne({_id:alert._id,tenantId:input.tenantId,id:input.parentAlertId,incidentId:input.parentIncidentId,cameraId:input.registryId,incidentJournalRevision:input.parentJournalRevision},{$inc:{notificationSelectionUseFence:1}},{session}).exec();if(touched.matchedCount!==1)throw unavailable();
      const done=await outbox.updateOne({_id:pending._id,tenantId:input.tenantId,status:'claimed',payload:pending.payload,...(event.claimToken?{claimToken:event.claimToken}:{})},{$set:{status:'published',publishedAt:new Date()},$unset:{lastError:'',nextAttemptAt:'',claimToken:'',claimedAt:'',claimExpiresAt:''}},{session}).exec();if(done.modifiedCount!==1)throw unavailable();
      return {status:'captured' as const,trigger,fact};
    });}finally{if(selectionCapability)this.approvals?.releaseWatchlistSelection(selectionCapability);await session.endSession();}
  }

  /** Missing control after admission is held; only a proved never-admitted prefix uses legacy. */
  async classifyReplay(tenantId:string,eventId:string,registryId:string,admission?:GenericHttpAdmissionInput){
    const session=await this.connection.startSession();try{
      const result=await session.withTransaction(async()=>{
        await touchActiveAlertsTenant(this.connection,session,tenantId);
        const workspace=await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId}).session(session).lean().exec();
        const control=await this.controlInSession(session,tenantId),alert=await this.alerts.findOne({tenantId,id:eventId,cameraId:registryId}).session(session).lean().exec();
        if(!alert)return {status:'unavailable' as const};
        if(admission){
          const id=sourceFactId(tenantId,registryId,eventId,'exact_type');
          const row=await this.records.findOne({...this.partition(tenantId),kind:GENERIC_EVENT_ADMISSION_KIND,key:id}).session(session).lean().exec();
          if(row){
            const receipt=GenericEventAdmissionReceiptSchema.safeParse(row.data);
            if(!receipt.success||receipt.data.admission.tenantId!==tenantId||receipt.data.admission.registryId!==registryId||
              receipt.data.admission.eventId!==eventId||receipt.data.incidentId!==alert.incidentId||
              receipt.data.admission.principalType!==admission.principalType||receipt.data.admission.principalId!==admission.principalId||
              receipt.data.admission.inputHash!==admission.inputHash||receipt.data.admission.occurredAtMs!==admission.occurredAtMs||
              admission.tenantId!==tenantId||admission.registryId!==registryId||admission.eventId!==eventId)
              return {status:'unavailable' as const};
          }
        }
        const admitted=workspace?.i4EverAdmitted===true,capture=alert.i4SourceCapture;
        const rawControl=await this.records.findOne({...this.partition(tenantId),kind:SOURCE_CONTROL_KIND,key:'head'}).session(session).lean().exec();
        const pending=PendingSourceControlSchema.safeParse(rawControl?.data);
        if(admitted&&pending.success&&!capture){
          const admission=await this.records.findOne({...this.partition(tenantId),kind:LEGACY_ADMISSION_KIND,key:eventId}).session(session).lean().exec();
          const immutable=admission?.data?.immutable,prePause=immutable?.unlinked===true||Number.isSafeInteger(alert.incidentJournalRevision)&&
            alert.incidentJournalRevision!<=pending.data.throughJournalRevision&&immutable?.revision===alert.incidentJournalRevision;
          if(admission&&prePause&&immutable?.eventId===eventId&&immutable.registryId===registryId&&immutable.selectionHash===ruleEpisodeHash(alert.notifications??{})&&
            ['pending','awaiting_jobs','complete'].includes(admission.data.status))return {status:'legacy' as const};
          return {status:'unavailable' as const};
        }
        if(!admitted&&!control&&!capture){
          const invalid=await this.records.exists({...this.partition(tenantId),kind:SOURCE_CONTROL_KIND,key:'head'}).session(session);
          if(!invalid)return {status:'legacy' as const};
        }
        if(!admitted||!control)return {status:'unavailable' as const};
        if(!capture&&Number.isSafeInteger(alert.incidentJournalRevision)&&alert.incidentJournalRevision!<=control.control.throughJournalRevision)
          return {status:'legacy' as const};
        if(!capture||capture.causalActionId!==sourceCausalActionId(tenantId,registryId,eventId)||capture.writerGeneration!==control.control.writerGeneration)return {status:'unavailable' as const};
        const row=await this.records.findOne({...this.partition(tenantId),kind:SOURCE_COMPLETION_KIND,key:capture.causalActionId}).session(session).lean().exec();
        const completion=SourceProducerCompletionSchema.safeParse(row?.data);
        if(!completion.success||ruleEpisodeHash(completion.data)!==capture.receiptHash||completion.data.causalActionId!==capture.causalActionId)return {status:'unavailable' as const};
        for(const reference of completion.data.references){if(reference.kind!=='source_actionable'||!await this.readCurrentInSession(session,reference))return {status:'unavailable' as const};}
        return {status:'captured' as const,trigger:TriggerSchema.parse({version:1,tenantId,causalActionId:capture.causalActionId,kind:'source_event',triggerEventId:eventId,registryIds:[registryId]})};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      return result??{status:'unavailable' as const};
    }catch{return {status:'unavailable' as const};}finally{await session.endSession();}
  }

  /** Flag-off unlinked alerts may notify, so their legacy admission is retained before commit too. */
  async captureUnlinkedInSession(session:ClientSession,input:{tenantId:string;eventId:string}){
    if(!session.inTransaction())throw unavailable();await touchActiveAlertsTenant(this.connection,session,input.tenantId);
    const workspace=await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId:input.tenantId}).session(session).lean().exec();
    const control=await this.records.exists({...this.partition(input.tenantId),kind:SOURCE_CONTROL_KIND,key:'head'}).session(session);
    if(workspace?.i4EverAdmitted===true||control)throw unavailable();
    const alert=await this.alerts.findOne({tenantId:input.tenantId,id:input.eventId}).session(session).lean().exec();if(!alert||alert.i4SourceCapture)throw unavailable();
    const key={...this.partition(input.tenantId),kind:LEGACY_ADMISSION_KIND,key:input.eventId};
    const immutable={eventId:input.eventId,registryId:alert.cameraId,unlinked:true,selectionHash:ruleEpisodeHash(alert.notifications??{})};
    const prior=await this.records.findOne(key).session(session).lean().exec();
    if(prior&&ruleEpisodeHash(prior.data?.immutable)!==ruleEpisodeHash(immutable))throw new ConflictException('legacy_admission_identity_conflict');
    if(!prior)await this.records.create([{...key,data:{immutable,status:'pending'}}],{session});
    return {status:'legacy' as const,admissionEventId:input.eventId};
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

  /** Neutral provider view: only the exact current authorized SOURCE fact and its retained alert supply fields. */
  async currentNotificationEvent(reference:SourceActionableReference){
    const parsed=ActionableReferenceSchema.safeParse(reference);
    if(!parsed.success||parsed.data.kind!=='source_actionable')return null;
    const session=await this.connection.startSession();
    try{
      const result=await session.withTransaction(async()=>{
        const fact=await this.readCurrentInSession(session,parsed.data as SourceActionableReference);
        if(!fact)return null;
        const alert=await this.alerts.findOne({tenantId:fact.tenantId,id:fact.origin?.parentAlertId??fact.eventId,incidentId:fact.incidentId,cameraId:fact.registryId,
          incidentJournalRevision:fact.sourceRevision}).session(session).maxTimeMS(3000).lean().exec();
        if(!alert||isTestReplay(alert))return null;
        const level=fact.severity==='critical'||fact.severity==='high'?'critical':fact.severity==='medium'?'warning':'info';
        const view=alertEventSchema.safeParse({id:fact.origin?.parentAlertId??fact.eventId,deviceId:fact.registryId,type:fact.typeKey,category:alert.category,
          severity:fact.severity,level,message:`Incident reference ${fact.incidentId}`,payload:{},createdAt:new Date(fact.occurredAt).toISOString()});
        return view.success?{...view.data,tenantId:fact.tenantId}:null;
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      return result??null;
    }catch{return null;}finally{await session.endSession();}
  }

  /** Selection is returned only from the exact current owner fact and its stored alert, never request input. */
  async currentNotificationSelection(reference:SourceActionableReference){
    const parsed=ActionableReferenceSchema.safeParse(reference);
    if(!parsed.success||parsed.data.kind!=='source_actionable')return null;
    const session=await this.connection.startSession();
    try{
      const result=await session.withTransaction(async()=>{
        const fact=await this.readCurrentInSession(session,parsed.data as SourceActionableReference);
        if(!fact)return null;
        const alert=await this.alerts.findOne({tenantId:fact.tenantId,id:fact.eventId,incidentId:fact.incidentId,
          cameraId:fact.registryId,incidentJournalRevision:fact.sourceRevision}).session(session).maxTimeMS(3000).lean().exec();
        if(!alert||isTestReplay(alert)||!legacySourceApplicable(alert))return null;
        const type=await this.currentTypeInSession(session,fact.tenantId,alert);if(!type||!['open','observe',undefined].includes(alert.ruleEpisodeOperation))return null;
        const sourceOperation=alert.ruleEpisodeOperation??null;
        const selection=alert.notifications;
        if(ruleEpisodeHash(selection??{})!==ruleEpisodeHash(type.notifications??{}))return null;
        if(!selection)return {email:[],whatsapp:[],notifyOnSeverities:undefined,sourceOperation,selectionHash:ruleEpisodeHash([{},type,sourceOperation])};
        if((selection.email!==undefined&&(!Array.isArray(selection.email)||(selection.email.length>100||selection.email.some(x=>typeof x!=='string'||x.length>320)))) ||
          (selection.whatsapp!==undefined&&(!Array.isArray(selection.whatsapp)||(selection.whatsapp.length>100||selection.whatsapp.some(x=>typeof x!=='string'||x.length>320)))) ||
          (selection.notifyOnSeverities!==undefined&&(!Array.isArray(selection.notifyOnSeverities)||selection.notifyOnSeverities.some(x=>!['low','medium','high','critical'].includes(x)))))return null;
        return {email:selection.email??[],whatsapp:selection.whatsapp??[],notifyOnSeverities:selection.notifyOnSeverities,sourceOperation,selectionHash:ruleEpisodeHash([selection,type,sourceOperation])};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      return result??null;
    }catch{return null;}finally{await session.endSession();}
  }

  /** Same-session selection fence: a concurrent Alert writer must conflict with this increment. */
  async assertNotificationSelectionInSession(session:ClientSession,reference:SourceActionableReference,expectedHash:string){
    if(!session.inTransaction()||!/^[a-f0-9]{64}$/.test(expectedHash))return false;
    const fact=await this.readCurrentInSession(session,reference);if(!fact)return false;
    const selector={tenantId:fact.tenantId,id:fact.eventId,incidentId:fact.incidentId,cameraId:fact.registryId,incidentJournalRevision:fact.sourceRevision};
    const alert=await this.alerts.findOne(selector).session(session).maxTimeMS(3000).lean().exec();
    if(!alert||isTestReplay(alert)||!legacySourceApplicable(alert))return false;
    const selection=alert.notifications??{},type=await this.currentTypeInSession(session,fact.tenantId,alert);
    if(!type||ruleEpisodeHash(selection)!==ruleEpisodeHash(type.notifications??{})||ruleEpisodeHash([selection,type,alert.ruleEpisodeOperation??null])!==expectedHash)return false;
    const notifications=alert.notifications===undefined?{$exists:false}:{$eq:alert.notifications};
    const operation=alert.ruleEpisodeOperation===undefined?{$exists:false}:{$eq:alert.ruleEpisodeOperation};
    const touched=await this.alerts.updateOne({...selector,notifications,type:alert.type,payload:{$eq:alert.payload},ruleEpisodeOperation:operation,watchlistPersonId:{$exists:false}},
      {$inc:{notificationSelectionUseFence:1}},{session}).maxTimeMS(3000).exec();
    return touched.matchedCount===1;
  }

  private async currentTypeInSession(session:ClientSession,tenantId:string,alert:AlertEntity){
    const rows=await this.types.find({tenantId,key:alert.type,enabled:{$ne:false}}).limit(101).session(session).lean().exec();
    if(rows.length>100)return null;
    const selected=selectAlertTypeForScope(rows,{cameraId:alert.cameraId,siteId:alert.siteId,agentId:alert.agentId,floorId:alert.floorId,zoneId:alert.zoneId});
    // Scheduled types require their own current schedule evaluation; do not treat them as always open.
    if(!selected||selected.schedule)return null;
    return {id:String(selected._id),key:selected.key,notifications:selected.notifications??{}};
  }

  /** Read SOURCE completion under the current owner fences; this is not a global producer cut. */
  async currentSourceCompletion(tenantId:string,causalActionId:string){
    const session=await this.connection.startSession();
    try{
      const result=await session.withTransaction(async()=>{
        await touchActiveAlertsTenant(this.connection,session,tenantId);
        const row=await this.records.findOne({...this.partition(tenantId),kind:SOURCE_COMPLETION_KIND,key:causalActionId}).session(session).lean().exec();
        const parsed=SourceProducerCompletionSchema.safeParse(row?.data);if(!parsed.success)return null;
        const receipt=parsed.data;if(receipt.tenantId!==tenantId||receipt.causalActionId!==causalActionId)return null;
        const captureRow=await this.records.findOne({...this.partition(tenantId),kind:SOURCE_CAPTURE_KIND,key:causalActionId}).session(session).lean().exec();
        const capture=SourceCaptureRecordSchema.safeParse(captureRow?.data);
        if(!capture.success||capture.data.tenantId!==tenantId||capture.data.causalActionId!==causalActionId||
          ruleEpisodeHash(capture.data)!==receipt.captureHash||capture.data.sourceRevision!==receipt.sourceRevision||
          ruleEpisodeHash(capture.data.factIds)!==ruleEpisodeHash(receipt.references.map(ref=>ref.id))||capture.data.cutover.controlHash!==receipt.controlHash)return null;
        for(const reference of receipt.references){
          if(reference.kind!=='source_actionable')return null;
          const fact=await this.readCurrentInSession(session,reference);
          if(!fact||fact.routingAuthorityRef!==receipt.routingAuthorityRef||fact.routingRevision!==receipt.routingRevision)return null;
        }
        return receipt;
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      return result??null;
    }catch{return null;}finally{await session.endSession();}
  }

  /** Only the source branch of root's composed local authority; this does NOT prove a complete causal reason cut. */
  async assertTriggerInSession(tx:NotificationTransaction,raw:OwnerActionableFact,trigger:Trigger){
    const fact=SourceActionableV1Schema.safeParse(raw),parsed=TriggerSchema.safeParse(trigger);
    if(!parsed.success)return false;
    if(!fact.success){
      const action=ActionableFactSchema.safeParse(raw);if(!action.success||parsed.data.kind!=='source_event'||parsed.data.registryIds.length!==1)return false;
      const row=await this.records.findOne({tenantId:action.data.tenantId,policyId:action.data.policyId,kind:'i3.generic-actionable-origin',key:action.data.id}).session(tx.session).lean().exec();
      const origin=row?.data as {version?:number;tenantId?:string;policyId?:string;caseId?:string;stageId?:string;causalActionId?:string;sourceEventId?:string;sourceFactId?:string;sourceFactHash?:string;actionableHash?:string}|undefined;
      if(!origin||origin.version!==1||origin.tenantId!==action.data.tenantId||origin.policyId!==action.data.policyId||origin.caseId!==action.data.caseId||
        origin.stageId!==action.data.stageId||origin.causalActionId!==parsed.data.causalActionId||origin.sourceEventId!==parsed.data.triggerEventId||
        origin.actionableHash!==ruleEpisodeHash(action.data)||typeof origin.sourceFactId!=='string'||typeof origin.sourceFactHash!=='string')return false;
      const reference:SourceActionableReference={kind:'source_actionable',contractVersion:'alerts.source-actionable.v1',tenantId:action.data.tenantId,
        registryId:parsed.data.registryIds[0],id:origin.sourceFactId,hash:origin.sourceFactHash};
      try{const cause=await this.readCurrentInSession(tx.session,reference);return !!cause&&cause.edge==='exact_type'&&this.sameTrigger(cause,parsed.data);}catch{return false;}
    }
    if(!this.sameTrigger(fact.data,parsed.data))return false;
    try{return (await this.readCurrentInSession(tx.session,actionableReference(fact.data) as SourceActionableReference))!==null;}
    catch{return false;}
  }

  async readCurrentInSession(session:ClientSession,reference:SourceActionableReference){
    await touchActiveAlertsTenant(this.connection,session,reference.tenantId);
    const control=await this.controlInSession(session,reference.tenantId);if(!control)return null;
    const row=await this.records.findOne({...this.partition(reference.tenantId),kind:SOURCE_FACT_KIND,key:reference.id}).session(session).lean().exec();
    const parsed=SourceFactRecordSchema.safeParse(row?.data);if(!parsed.success)return null;
    const stored=parsed.data,fact=stored.fact;
    if((fact.origin?.kind??undefined)!==reference.originKind||fact.tenantId!==reference.tenantId||fact.registryId!==reference.registryId||fact.id!==reference.id||stored.factHash!==reference.hash||
      stored.cutover.controlRecordId!==control.recordId||stored.cutover.controlHash!==control.hash||
      stored.cutover.writerGeneration!==control.control.writerGeneration||stored.cutover.throughJournalRevision!==control.control.throughJournalRevision)return null;
    const header=await this.records.findOne({...this.partition(reference.tenantId),kind:SOURCE_CAPTURE_KIND,key:fact.causalActionId}).session(session).lean().exec();
    const capture=SourceCaptureRecordSchema.safeParse(header?.data);
    if(!capture.success||!this.sameCapture(capture.data,stored))return null;
    if(fact.origin){if(!await this.watchlistParentInSession(session,fact))return null;}
    else if(!await this.sourceInSession(session,fact.tenantId,fact.eventId,fact.incidentId,fact.registryId,fact.sourceRevision,fact.typeKey,fact.severity,fact.occurredAt))return null;
    const routing=await this.routing.readVersioned(fact.tenantId);
    if(!routing||routing.routingAuthorityRef!==fact.routingAuthorityRef||routing.routingRevision!==fact.routingRevision)return null;
    if(!await this.routing.assertVersionInSession(session,routing)||!await this.fenceControl(session,fact.tenantId,control))return null;
    return fact;
  }

  /** Immutable historical generic SOURCE only; current effect authority is checked separately. */
  async readRetainedGenericInSession(session:ClientSession,reference:SourceActionableReference){
    if(!session.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient()||reference.originKind)return null;
    await touchActiveAlertsTenant(this.connection,session,reference.tenantId);
    const scope=this.partition(reference.tenantId);
    const row=await this.records.findOne({...scope,kind:SOURCE_FACT_KIND,key:reference.id}).session(session).lean().exec();
    const stored=SourceFactRecordSchema.safeParse(row?.data);if(!stored.success)return null;
    const fact=stored.data.fact;
    if(fact.origin||fact.edge!=='exact_type'||fact.tenantId!==reference.tenantId||fact.registryId!==reference.registryId||
      fact.id!==reference.id||stored.data.factHash!==reference.hash)return null;
    const captureRow=await this.records.findOne({...scope,kind:SOURCE_CAPTURE_KIND,key:fact.causalActionId}).session(session).lean().exec();
    const completionRow=await this.records.findOne({...scope,kind:SOURCE_COMPLETION_KIND,key:fact.causalActionId}).session(session).lean().exec();
    const capture=SourceCaptureRecordSchema.safeParse(captureRow?.data),completion=SourceProducerCompletionSchema.safeParse(completionRow?.data);
    if(!capture.success||!completion.success||!this.sameCapture(capture.data,stored.data)||completion.data.tenantId!==fact.tenantId||
      completion.data.causalActionId!==fact.causalActionId||completion.data.sourceRevision!==fact.sourceRevision||
      completion.data.captureHash!==ruleEpisodeHash(capture.data)||completion.data.controlHash!==stored.data.cutover.controlHash||
      completion.data.references.filter(value=>ruleEpisodeHash(value)===ruleEpisodeHash(reference)).length!==1)return null;
    const alert=await this.alerts.findOne({tenantId:fact.tenantId,id:fact.eventId,incidentId:fact.incidentId,cameraId:fact.registryId,
      incidentJournalRevision:fact.sourceRevision,type:fact.typeKey,severity:fact.severity,ts:fact.occurredAt}).session(session).lean().exec();
    if(!alert||alert.i4SourceCapture?.causalActionId!==fact.causalActionId||
      alert.i4SourceCapture.writerGeneration!==stored.data.cutover.writerGeneration||
      alert.i4SourceCapture.receiptHash!==ruleEpisodeHash(completion.data)||
      !await this.sourceInSession(session,fact.tenantId,fact.eventId,fact.incidentId,fact.registryId,fact.sourceRevision,fact.typeKey,fact.severity,fact.occurredAt))return null;
    return fact;
  }

  private async watchlistParentInSession(session:ClientSession,fact:SourceActionableFact){
    const origin=fact.origin;if(!origin)return null;
    const rows=await this.connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL).find({tenantId:fact.tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,status:'published',aggregateId:origin.parentAlertId}).limit(2).session(session).lean().exec();
    if(rows.length!==1)return null;const receipt=WatchlistClassificationReceiptSchema.safeParse(rows[0].payload?.receipt);
    if(!receipt.success||watchlistClassificationHash(fact.tenantId,receipt.data.classification)!==receipt.data.bodyHash||watchlistReceiptHash(receipt.data)!==origin.receiptHash||receipt.data.classificationOccurrenceId!==fact.eventId||receipt.data.classificationRecordedAt!==origin.classificationRecordedAt||receipt.data.timeAuthority!==origin.timeAuthority||receipt.data.classification.cameraResourceId!==fact.registryId||receipt.data.classification.alertId!==origin.parentAlertId||receipt.data.classification.decision!=='matched')return null;
    const alerts=await this.alerts.find({tenantId:fact.tenantId,id:origin.parentAlertId,incidentId:fact.incidentId,cameraId:fact.registryId,incidentJournalRevision:fact.sourceRevision}).limit(2).session(session).lean().exec();
    if(alerts.length!==1||watchlistParentAlertHash(fact.tenantId,alerts[0])!==origin.parentAlertHash)return null;
    const alert=alerts[0];const journals=await this.journal.find({tenantId:fact.tenantId,sourceEventId:origin.parentAlertId,incidentId:fact.incidentId,cameraId:fact.registryId,revision:fact.sourceRevision,type:fact.typeKey,severity:fact.severity,occurredAt:alert.ts}).limit(2).session(session).lean().exec();
    if(journals.length!==1||!await this.sourceInSession(session,fact.tenantId,origin.parentAlertId,fact.incidentId,fact.registryId,fact.sourceRevision,fact.typeKey,fact.severity,alert.ts))return null;
    const fenced=await this.alerts.updateOne({_id:alert._id,tenantId:fact.tenantId,id:origin.parentAlertId,incidentId:fact.incidentId,cameraId:fact.registryId,incidentJournalRevision:fact.sourceRevision},{$inc:{notificationSelectionUseFence:1}},{session}).exec();
    return fenced.matchedCount===1?alert:null;
  }

  private sameTrigger(fact:SourceActionableFact,trigger:Trigger){
    return trigger.kind==='source_event'&&trigger.tenantId===fact.tenantId&&trigger.causalActionId===fact.causalActionId&&
      trigger.triggerEventId===fact.eventId&&trigger.registryIds.length===1&&trigger.registryIds[0]===fact.registryId;
  }
  private sameCapture(capture:SourceCaptureRecord,stored:SourceFactRecord){
    const fact=stored.fact,expected=(capture.groupOpened?['group_open','exact_type']:['exact_type']) as Array<'group_open'|'exact_type'>;
    return ruleEpisodeHash(capture.origin??null)===ruleEpisodeHash(fact.origin??null)&&capture.tenantId===fact.tenantId&&capture.eventId===fact.eventId&&capture.incidentId===fact.incidentId&&capture.registryId===fact.registryId&&
      capture.sourceRevision===fact.sourceRevision&&capture.causalActionId===fact.causalActionId&&
      fact.causalActionId===(fact.origin?watchlistCausalActionId(fact.tenantId,fact.registryId,fact.eventId):sourceCausalActionId(fact.tenantId,fact.registryId,fact.eventId))&&
      fact.id===(fact.origin?watchlistFactId(fact.tenantId,fact.registryId,fact.eventId):sourceFactId(fact.tenantId,fact.registryId,fact.eventId,fact.edge))&&expected.includes(fact.edge)&&
      ruleEpisodeHash(capture.factIds)===ruleEpisodeHash(fact.origin?[watchlistFactId(fact.tenantId,fact.registryId,fact.eventId)]:expected.map(edge=>sourceFactId(fact.tenantId,fact.registryId,fact.eventId,edge)))&&
      ruleEpisodeHash(capture.cutover)===ruleEpisodeHash(stored.cutover);
  }
  private partition(tenantId:string){return {tenantId,policyId:sourceControlPolicyId(tenantId)};}
  private async controlInSession(session:ClientSession,tenantId:string):Promise<ControlRead|null>{
    if(!session.inTransaction())throw unavailable();
    let row;
    try{row=await this.records.findOne({...this.partition(tenantId),kind:SOURCE_CONTROL_KIND,key:'head'})
      .session(session).maxTimeMS(3000).lean().exec();}catch{throw unavailable();}
    const parsed=SourceControlSchema.safeParse(row?.data);if(!row||!parsed.success)return null;
    const receiptRow=await this.records.findOne({...this.partition(tenantId),kind:SOURCE_DRAIN_KIND,key:parsed.data.prepareId}).session(session).lean().exec();
    const receipt=SourceDrainReceiptSchema.safeParse(receiptRow?.data);
    if(!receipt.success||receipt.data.tenantId!==tenantId||receipt.data.prepareId!==parsed.data.prepareId||
      receipt.data.writerGeneration!==parsed.data.writerGeneration||receipt.data.throughJournalRevision!==parsed.data.throughJournalRevision||
      ruleEpisodeHash(receipt.data)!==parsed.data.drainReceiptHash)return null;
    return {recordId:row._id.toString(),rawData:row.data,control:parsed.data,hash:ruleEpisodeHash(row.data)};
  }
  private async fenceControl(session:ClientSession,tenantId:string,control:ControlRead){
    const result=await this.records.updateOne({...this.partition(tenantId),kind:SOURCE_CONTROL_KIND,key:'head',_id:control.recordId,data:control.rawData},
      {$inc:{fence:1}},{session}).maxTimeMS(3000).exec();
    return result.matchedCount===1;
  }
  private async sourceInSession(session:ClientSession,tenantId:string,eventId:string,incidentId:string,registryId:string,revision:number,type:string,severity:string,ts:number){
    const alert=await this.alerts.findOne({tenantId,id:eventId,incidentId,cameraId:registryId,incidentJournalRevision:revision,type,severity,ts})
      .session(session).maxTimeMS(3000).lean().exec();if(!alert||isTestReplay(alert)||
        (alert.payload&&typeof alert.payload==='object'&&!Array.isArray(alert.payload)&&Object.prototype.hasOwnProperty.call(alert.payload,'measurementRuleCounts')))return null;
    const journal=await this.journal.findOne({tenantId,sourceEventId:eventId,incidentId,cameraId:registryId,revision,type,severity,occurredAt:ts})
      .session(session).maxTimeMS(3000).lean().exec();if(!journal)return null;
    return this.incidents.findOne({tenantId,id:incidentId,cameraId:registryId}).session(session).maxTimeMS(3000).lean().exec();
  }
  private async append(session:ClientSession,tenantId:string,kind:string,key:string,data:SourceFactRecord|SourceCaptureRecord|SourceProducerCompletion|PolicyCandidateSnapshot){
    const scope={...this.partition(tenantId),kind,key},existing=await this.records.findOne(scope).session(session).lean().exec();
    if(existing){if(ruleEpisodeHash(existing.data)!==ruleEpisodeHash(data))throw new ConflictException('notification_source_immutable_conflict');return;}
    await this.records.create([{...scope,data}],{session,ordered:true});
  }
}
