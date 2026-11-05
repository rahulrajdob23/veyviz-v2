import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import type {Connection} from 'mongoose';
import {isTestReplay} from '@veyviz/shared/dist/domain/operator-presentation';
import {PolicyCoverageTransitionRequestSchema,PolicyCoverageTransitionResultSchema,POLICY_COVERAGE_TRANSITION_READ} from '@veyviz/contracts/dist/policy-coverage-immutable-v1';
import {z} from 'zod';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {AlertEntity} from '../models/alert.model';
import {AlertIncidentEntity} from '../models/alert-incident.model';
import {AppService} from '../app.service';
import {AlertsIncidentJournalService} from '../services/alerts-incident-journal.service';
import {ALERTS_OUTBOX_MODEL} from '../workflow/alerts-outbox.store';
import {ResponsePolicyV1Schema,policyHash,policyWithdrawalCutoff,type Head} from '../response-policy/response-policy.contract';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicySourceOwner} from '../response-policy/response-policy-source.owner';
import {actionableReference} from './notification-decisions.contract';
import {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import {healthPolicyLocationInSession} from './health-policy-location';
import {SOURCE_FACT_KIND,SourceFactRecordSchema,sourceControlPolicyId,sourceFactId} from './source-owner/notification-source-owner.contract';
const ref=z.string().min(1).max(200);
const inputSchema=z.object({policyId:ref,source:z.object({tenantId:ref,registryId:ref,eventId:ref}).strict(),transition:PolicyCoverageTransitionRequestSchema}).strict();
const payloadSchema=z.object({version:z.literal(1),sourceId:z.string().min(1),sourceRevision:z.number().int().positive(),monitorRevision:z.string().regex(/^[a-f0-9]{64}$/),episodeId:z.string().uuid(),openingObservationId:z.string().uuid(),openingCutHash:z.string().regex(/^[a-f0-9]{64}$/),scopeHash:z.string().regex(/^[a-f0-9]{64}$/),meaning:z.literal('observed_stream_readiness_loss')}).strict();
/** Applies only a privately verified historical transition to its original health incident. */
export class HealthCoverageLifecycleOwner{
 private readonly store:MongoResponsePolicyStore;
 private readonly analytics=createInternalTcpClient({hostEnvKeys:['ANALYTICS_SERVICE_HOST','ANALYTICS_HOST'],portEnvKeys:['ANALYTICS_SERVICE_PORT','ANALYTICS_PORT'],defaultHost:'analytics-service',defaultPort:7001});
 constructor(private readonly connection:Connection,private readonly approvals:ResponsePolicySourceOwner,private readonly sources:Pick<MongoNotificationSourceOwner,'readCurrentInSession'>,private readonly journal:AlertsIncidentJournalService,private readonly app:Pick<AppService,'commitHealthStatusInSession'>){this.store=new MongoResponsePolicyStore(connection);}
 async accept(raw:unknown){
  if(process.env.I3_HEALTH_PATH_QUALIFIED!=='true')return null;
  const input=inputSchema.parse(raw);if(input.source.tenantId!==input.transition.tenantId||input.source.registryId!==input.transition.registryId)return null;
  const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),token=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();if(!token)return null;
  const proof=PolicyCoverageTransitionResultSchema.parse(await firstValueFrom(this.analytics.send({cmd:POLICY_COVERAGE_TRANSITION_READ},{...input.transition,internalToken:token}).pipe(timeout(5000)))).data;
  if(!proof||!this.journal.sharesConnection(this.connection))return null;
  const {source,policyId}=input,interval=proof.interval;
  return this.store.transaction(source.tenantId,policyId,async tx=>{
   if(!tx.session)return null;
   const head=await tx.get<Head>('head','head');if(!head?.enabled||!head.publishedRevision||head.publishedRevision<=policyWithdrawalCutoff(head))return null;
   const revision=ResponsePolicyV1Schema.safeParse(await tx.get('revision',String(head.publishedRevision)));
   if(!revision.success||revision.data.tenantId!==source.tenantId||revision.data.policyId!==policyId)return null;
   const sourceId=sourceFactId(source.tenantId,source.registryId,source.eventId,'exact_type');
   const saved=await this.connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL).findOne({tenantId:source.tenantId,policyId:sourceControlPolicyId(source.tenantId),kind:SOURCE_FACT_KIND,key:sourceId}).session(tx.session).lean().exec();
   const retained=SourceFactRecordSchema.safeParse(saved?.data);if(!retained.success)return null;
   const reference=actionableReference(retained.data.fact);if(reference.kind!=='source_actionable'||reference.id!==sourceId||reference.tenantId!==source.tenantId||reference.registryId!==source.registryId)return null;
   const fact=await this.sources.readCurrentInSession(tx.session,reference);if(!fact||fact.edge!=='exact_type'||fact.eventId!==source.eventId)return null;
   const alert=await this.connection.model<AlertEntity>(AlertEntity.name).findOne({tenantId:source.tenantId,id:fact.eventId,incidentId:fact.incidentId,cameraId:source.registryId,incidentJournalRevision:fact.sourceRevision,type:fact.typeKey,severity:fact.severity,ts:fact.occurredAt}).session(tx.session).lean().exec();
   if(!alert||isTestReplay(alert)||!alert.payload||typeof alert.payload!=='object'||Object.prototype.hasOwnProperty.call(alert.payload,'camerasOffline'))return null;
   const claim=payloadSchema.safeParse(Reflect.get(alert.payload,'policyCoverage'));if(!claim.success)return null;
   const c=claim.data,selectors=revision.data.selectors.filter(v=>v.kind==='external_alert'&&v.domainClass==='health'&&v.sourceId===c.sourceId&&v.registryIds.includes(source.registryId));
   if(!selectors.length||policyHash(interval.approvalEpoch)!==policyHash({sourceId:c.sourceId,sourceRevision:c.sourceRevision,monitorRevision:c.monitorRevision})||c.episodeId!==interval.episodeId||c.openingObservationId!==interval.openingObservationId||c.openingCutHash!==interval.openingCutHash||c.scopeHash!==policyHash(interval.scope)||fact.occurredAt<interval.onsetLowerAt||fact.occurredAt>interval.onsetUpperAt||
     fact.eventId!==`observed-coverage:${policyHash([source.tenantId,source.registryId,c.sourceId,c.episodeId])}`)return null;
   const admission={version:1,eventId:fact.eventId,sourceId:c.sourceId,sourceRevision:c.sourceRevision,monitorRevision:c.monitorRevision,episodeId:c.episodeId,
    openingObservationId:c.openingObservationId,openingCutHash:c.openingCutHash,scopeHash:c.scopeHash,policyHash:policyHash(revision.data)};
   if(policyHash(await tx.get('health-create-admission',fact.eventId))!==policyHash(admission))return null;
   const allowed=new Set(revision.data.selectors.flatMap(v=>v.registryIds)),approval=await this.approvals.current(source.tenantId,c.sourceId,allowed,tx.session);
   if(!approval||!await healthPolicyLocationInSession(tx,revision.data,source.registryId,interval.scope.siteId)||approval.revision!==c.sourceRevision||policyHash(approval)!==c.monitorRevision||approval.approvedAt>interval.onsetLowerAt||approval.definition.kind!=='coverage_observation'||
     approval.definition.typeKey!==fact.typeKey||approval.definition.siteId!==interval.scope.siteId||policyHash(approval.definition.location)!==policyHash(revision.data.location))return null;
   const key=policyHash([reference.id,interval.episodeId]),receiptKey=policyHash([key,proof.sequence]);
   const receipt=await tx.get<{sequence:number;transitionHash:string}>('health-lifecycle-transition',receiptKey);
   if(receipt)return receipt.sequence===proof.sequence&&receipt.transitionHash===proof.transitionCutHash?{status:'duplicate' as const}:null;
   const prior=await tx.get<{sequence:number;transitionHash:string;state?:'ready'|'unknown'}>('health-lifecycle',key);
   if(prior?.sequence===proof.sequence)return prior.transitionHash===proof.transitionCutHash?{status:'duplicate' as const}:null;
   if(prior&&(proof.sequence<prior.sequence||prior.state==='ready'))return null;
   const incident=await this.connection.model<AlertIncidentEntity>(AlertIncidentEntity.name).findOne({tenantId:source.tenantId,id:fact.incidentId,cameraId:source.registryId,type:fact.typeKey}).session(tx.session).lean().exec();
   if(!incident||incident.detectionCount!==1||incident.sourceEventIds.length!==1||incident.sourceEventIds[0]!==fact.eventId)return null;
   if(proof.state==='ready'){
    if(proof.observedUpperAt===undefined||incident.status!=='active')return null;
    const changed=await this.connection.model<AlertIncidentEntity>(AlertIncidentEntity.name).updateOne({_id:incident._id,status:'active',detectionCount:1,sourceEventIds:[fact.eventId]},{$set:{status:'closed',closedAt:proof.observedUpperAt,closeReason:'condition_cleared'}},{session:tx.session});
    if(changed.modifiedCount!==1)return null;
    await this.app.commitHealthStatusInSession(alert,tx.session,incident.firstSeenAt);
   }
   const eventId=`health-transition:${policyHash([reference.id,proof.transitionCutHash])}`;
   await this.journal.appendInSession({tenantId:source.tenantId,sourceEventId:eventId,incidentId:fact.incidentId,cameraId:source.registryId,occurredAt:proof.observedUpperAt??interval.confirmedThrough,
    type:fact.typeKey,severity:fact.severity,action:proof.state==='ready'?'coverage_recovered':'coverage_unknown_after_last_confirmed',evidenceRefs:{transitionCutHash:proof.transitionCutHash,openingCutHash:interval.openingCutHash}},tx.session);
   await this.connection.model(ALERTS_OUTBOX_MODEL).create([{tenantId:source.tenantId,eventType:'alerts.health.coverage.transition.v1',aggregateId:fact.incidentId,idempotencyKey:eventId,
    payload:{incidentId:fact.incidentId,registryId:source.registryId,state:proof.state,transitionCutHash:proof.transitionCutHash},status:'pending',attemptCount:0,nextAttemptAt:new Date()}],{session:tx.session});
   const transition={sequence:proof.sequence,transitionHash:proof.transitionCutHash,state:proof.state};
   await tx.append('health-lifecycle-transition',receiptKey,transition);await tx.put('health-lifecycle',key,transition);return {status:'applied' as const};
  });
 }
 onModuleDestroy(){this.analytics.close();}
}
