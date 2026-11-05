import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {z} from 'zod';
import type {Connection} from 'mongoose';
import {isTestReplay} from '@veyviz/shared/dist/domain/operator-presentation';
import {POLICY_COVERAGE_IMMUTABLE_READ,PolicyCoverageImmutableRequestSchema,PolicyCoverageImmutableResultSchema} from '@veyviz/contracts/dist/policy-coverage-immutable-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {AlertEntity} from '../models/alert.model';
import {ALERTS_OUTBOX_MODEL} from '../workflow/alerts-outbox.store';
import {ExternalHistoricalCoverageProofSchema,PolicyFactSchema,ResponsePolicyV1Schema,policyHash,policyWithdrawalCutoff,type Head} from '../response-policy/response-policy.contract';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicySourceOwner} from '../response-policy/response-policy-source.owner';
import {actionableReference} from './notification-decisions.contract';
import {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import {SOURCE_FACT_KIND,SourceFactRecordSchema,sourceControlPolicyId,sourceFactId} from './source-owner/notification-source-owner.contract';
import {healthPolicyLocationInSession} from './health-policy-location';
const ref=z.string().min(1).max(200),digest=z.string().regex(/^[a-f0-9]{64}$/);
const inputSchema=z.object({policyId:ref,source:z.object({tenantId:ref,registryId:ref,eventId:ref}).strict(),interval:PolicyCoverageImmutableRequestSchema}).strict();
const claimSchema=z.object({version:z.literal(1),sourceId:ref,sourceRevision:z.number().int().positive(),monitorRevision:digest,episodeId:z.string().uuid(),openingObservationId:z.string().uuid(),openingCutHash:digest,scopeHash:digest,meaning:z.literal('observed_stream_readiness_loss')}).strict();
/** Registration stores historical evidence only; future action still requires current local authorization. */
export class HealthCoverageEvidenceOwner{
 private readonly store:MongoResponsePolicyStore;
 private readonly analytics=createInternalTcpClient({hostEnvKeys:['ANALYTICS_SERVICE_HOST','ANALYTICS_HOST'],portEnvKeys:['ANALYTICS_SERVICE_PORT','ANALYTICS_PORT'],defaultHost:'analytics-service',defaultPort:7001});
 constructor(private readonly connection:Connection,private readonly approvals:ResponsePolicySourceOwner,private readonly sources:Pick<MongoNotificationSourceOwner,'readCurrentInSession'>){this.store=new MongoResponsePolicyStore(connection);}
 async accept(raw:unknown){
  if(process.env.I3_HEALTH_PATH_QUALIFIED!=='true')return null;
  const input=inputSchema.parse(raw),{source,policyId}=input;if(source.tenantId!==input.interval.tenantId||source.registryId!==input.interval.registryId)return null;
  const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),token=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();if(!token)return null;
  const cut=PolicyCoverageImmutableResultSchema.parse(await firstValueFrom(this.analytics.send({cmd:POLICY_COVERAGE_IMMUTABLE_READ},{...input.interval,internalToken:token}).pipe(timeout(5000)))).data;
  if(!cut)return null;
  return this.store.transaction(source.tenantId,policyId,async tx=>{
   if(!tx.session)return null;
   const head=await tx.get<Head>('head','head');if(!head?.enabled||!head.publishedRevision||head.publishedRevision<=policyWithdrawalCutoff(head))return null;
   const parsed=ResponsePolicyV1Schema.safeParse(await tx.get('revision',String(head.publishedRevision)));
   if(!parsed.success||parsed.data.tenantId!==source.tenantId||parsed.data.policyId!==policyId)return null;const policy=parsed.data;
   const id=sourceFactId(source.tenantId,source.registryId,source.eventId,'exact_type');
   const saved=await this.connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL).findOne({tenantId:source.tenantId,policyId:sourceControlPolicyId(source.tenantId),kind:SOURCE_FACT_KIND,key:id}).session(tx.session).lean().exec();
   const record=SourceFactRecordSchema.safeParse(saved?.data);if(!record.success)return null;
   const reference=actionableReference(record.data.fact);if(reference.kind!=='source_actionable'||reference.id!==id||reference.tenantId!==source.tenantId||reference.registryId!==source.registryId)return null;
   const original=await this.sources.readCurrentInSession(tx.session,reference);if(!original||original.eventId!==source.eventId||original.edge!=='exact_type')return null;
   const alert=await this.connection.model<AlertEntity>(AlertEntity.name).findOne({tenantId:source.tenantId,id:original.eventId,incidentId:original.incidentId,cameraId:source.registryId,incidentJournalRevision:original.sourceRevision,type:original.typeKey,severity:original.severity,ts:original.occurredAt}).session(tx.session).lean().exec();
   if(!alert||isTestReplay(alert)||alert.receivedAt===undefined||!alert.payload||typeof alert.payload!=='object'||Object.prototype.hasOwnProperty.call(alert.payload,'camerasOffline'))return null;
   const claim=claimSchema.safeParse(Reflect.get(alert.payload,'policyCoverage'));if(!claim.success)return null;const c=claim.data;
   if(policyHash(cut.approvalEpoch)!==policyHash({sourceId:c.sourceId,sourceRevision:c.sourceRevision,monitorRevision:c.monitorRevision})||c.episodeId!==cut.episodeId||c.openingObservationId!==cut.openingObservationId||c.openingCutHash!==cut.openingCutHash||c.scopeHash!==policyHash(cut.scope)||
    source.eventId!==`observed-coverage:${policyHash([source.tenantId,source.registryId,c.sourceId,c.episodeId])}`||original.occurredAt<cut.onsetLowerAt||original.occurredAt>cut.onsetUpperAt)return null;
   const admission={version:1,eventId:source.eventId,sourceId:c.sourceId,sourceRevision:c.sourceRevision,monitorRevision:c.monitorRevision,episodeId:c.episodeId,
    openingObservationId:c.openingObservationId,openingCutHash:c.openingCutHash,scopeHash:c.scopeHash,policyHash:policyHash(policy)};
   if(policyHash(await tx.get('health-create-admission',source.eventId))!==policyHash(admission))return null;
   const allowed=new Set(policy.selectors.flatMap(v=>v.registryIds)),approval=await this.approvals.current(source.tenantId,c.sourceId,allowed,tx.session);
   if(!approval||!await healthPolicyLocationInSession(tx,policy,source.registryId,cut.scope.siteId)||approval.revision!==c.sourceRevision||policyHash(approval)!==c.monitorRevision||approval.approvedAt>cut.onsetLowerAt||approval.definition.kind!=='coverage_observation'||approval.definition.domainClass!=='health'||
    approval.definition.typeKey!==original.typeKey||approval.definition.siteId!==cut.scope.siteId||policyHash(approval.definition.location)!==policyHash(policy.location)||
    !policy.selectors.some(v=>v.kind==='external_alert'&&v.domainClass==='health'&&v.sourceId===c.sourceId&&v.registryIds.includes(source.registryId)))return null;
   const historicalCoverage={openingObservationId:cut.openingObservationId,openingCutHash:cut.openingCutHash,terminalObservationId:cut.terminalObservationId,terminalCutHash:cut.terminalCutHash,monitorRevision:c.monitorRevision};
   const firstSeenAt=Math.floor((cut.onsetLowerAt+cut.onsetUpperAt)/2);
   const fact=PolicyFactSchema.parse({id:`coverage-policy-fact:${policyHash([reference.id,cut.terminalCutHash])}`,sourceId:c.sourceId,kind:'external_alert',tenantId:source.tenantId,registryId:source.registryId,
    incidentId:original.incidentId,episodeId:cut.episodeId,domainClass:'health',location:policy.location,qualifiedAtOpen:true,firstSeenAt,occurredAt:cut.confirmedThrough,status:'observed_interval',originalSeverity:original.severity,
    roots:[`observed-coverage-episode:${policyHash([source.tenantId,source.registryId,cut.episodeId])}`],openingSourceId:original.eventId,sourceRevision:String(original.sourceRevision),clockErrorMs:cut.clockErrorMs,clockVerified:true,simulation:false,
    display:{eventName:approval.definition.name,receivedAt:alert.receivedAt},historicalCoverage});
   const proof=ExternalHistoricalCoverageProofSchema.parse({contractVersion:'alerts.response.historical-coverage-proof.v1',quality:'immutable_observed_interval',tenantId:source.tenantId,registryId:source.registryId,factId:fact.id,factHash:policyHash(fact),...historicalCoverage,
    positiveSince:cut.positiveSince,confirmedThrough:cut.confirmedThrough,maxGapMs:cut.maxGapMs,clockErrorMs:cut.clockErrorMs});
   const key=policyHash([reference.id,cut.terminalCutHash]),prior=await tx.get<unknown>('health-evidence',key),value={version:1,reference,fact,proof};
   if(prior)return policyHash(prior)===policyHash(value)?{status:'duplicate' as const}:null;
   await tx.append('health-evidence',key,value);
   await this.connection.model(ALERTS_OUTBOX_MODEL).create([{tenantId:source.tenantId,eventType:'alerts.health.coverage.evaluate.v1',aggregateId:policyId,idempotencyKey:`health-evaluation:${key}`,
     payload:{tenantId:source.tenantId,policyId,key},status:'pending',attemptCount:0,nextAttemptAt:new Date()}],{session:tx.session});
   return {status:'applied' as const};
  });
 }
 onModuleDestroy(){this.analytics.close();}
}
