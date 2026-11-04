import type {ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {ServiceUnavailableException,type OnModuleDestroy} from '@nestjs/common';
import type {ClientProxy} from '@nestjs/microservices';
import type {Connection,Model} from 'mongoose';
import {firstValueFrom,timeout} from 'rxjs';
import {ConfiguredActionMilestoneReadSchema,ConfiguredActionMilestoneReadResultSchema} from '@veyviz/contracts/dist/configured-action-milestone-v1';
import type {ConfiguredActionReceipt} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {AlertEntity} from '../models/alert.model';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,policyCatalogFenceScope} from '../response-policy/response-policy.store';
import {ResponsePolicyService} from '../response-policy/response-policy.service';
import {ResponsePolicyV1Schema,locationKey,policyHash,type Head,type PolicyAuthority,type PolicyStore,type PolicyTransaction} from '../response-policy/response-policy.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {AlertsWorkCurrentProjection} from './alerts-work-current-projection';
import {PolicyCandidateSnapshotSchema,snapshotPolicyCandidatesInSession} from './source-owner/notification-policy-manifest';
import {sourceControlPolicyId,SOURCE_COMPLETION_KIND,SourceProducerCompletionSchema} from './source-owner/notification-source-owner.contract';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';

const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
type Source={policyId:string;key:string;causalActionId:string};
/** No sampled timestamp or frame receipt is a clock proof. These cache-only ports deliberately hold. */
const unavailableAuthority:PolicyAuthority={verifyMilestone:async()=>null,verifyExternal:async()=>null,
  assertCurrent:async()=>false,authorizePolicy:async()=>false};
export class PreparedPolicyMilestone implements OnModuleDestroy{
  private client?:ClientProxy;private readonly records:Model<ResponsePolicyRecord>;private readonly alerts:Model<AlertEntity>;private readonly store:MongoResponsePolicyStore;
  constructor(private readonly connection:Connection,private readonly work:AlertsWorkCurrentProjection,private readonly source:MongoNotificationSourceOwner){
    this.records=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);this.alerts=connection.model<AlertEntity>(AlertEntity.name);this.store=new MongoResponsePolicyStore(connection);
  }
  async policyIds(tenantId:string,registryId:string,causalActionId:string){
    const row=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.policy-candidates',key:causalActionId}).readConcern('majority').lean().exec();
    const parsed=PolicyCandidateSnapshotSchema.safeParse(row?.data);
    if(!parsed.success||parsed.data.tenantId!==tenantId||parsed.data.registryId!==registryId||parsed.data.causalActionId!==causalActionId)
      throw new ServiceUnavailableException('prepared_policy_manifest_unavailable');
    return [...new Set([...parsed.data.candidates.map(item=>item.policyId),...parsed.data.pinnedCases.map(item=>item.policyId)])].sort();
  }
  async run(receipt:ConfiguredActionReceipt,decisionId:string,source:Source,policyId:string){
    const completion=receipt.completions.find(item=>item.decisionId===decisionId);
    if(!completion||completion.result!=='true')throw new ServiceUnavailableException('prepared_policy_positive_unavailable');
    const ids=await this.policyIds(receipt.tenantId,receipt.registryId,source.causalActionId);
    if(!ids.includes(policyId))throw new ServiceUnavailableException('prepared_policy_not_enrolled');
    const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),token=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();
    if(!token)throw new ServiceUnavailableException('prepared_policy_owner_unavailable');
    this.client??=createInternalTcpClient({hostEnvKeys:['ANALYTICS_SERVICE_HOST','ANALYTICS_HOST'],portEnvKeys:['ANALYTICS_SERVICE_PORT','ANALYTICS_PORT'],defaultHost:'analytics-service',defaultPort:7001});
    const request=ConfiguredActionMilestoneReadSchema.parse({tenantId:receipt.tenantId,registryId:receipt.registryId,actionId:receipt.actionId,receiptHash:receipt.receiptHash,decisionId,internalToken:token});
    const milestone=ConfiguredActionMilestoneReadResultSchema.parse(await firstValueFrom(this.client.send({cmd:'analytics.measurements.configured-action.milestone.read.v1'},request).pipe(timeout(5000)))).data;
    if(milestone.tenantId!==receipt.tenantId||milestone.registryId!==receipt.registryId||milestone.ruleId!==completion.ruleId||
      milestone.checkpoint.checkpointId!==decisionId||milestone.checkpoint.payloadHash!==completion.decisionHash||
      milestone.checkpoint.ruleRevisionId!==completion.ruleRevisionId||milestone.checkpoint.ruleHash!==completion.ruleHash||milestone.checkpoint.condition.result!=='true')
      throw new ServiceUnavailableException('prepared_policy_milestone_conflict');
    const fingerprint=await this.store.transaction(receipt.tenantId,policyId,tx=>this.fingerprint(tx,milestone));
    const proof=await this.work.prepare(receipt.assignment);
    const scoped:PolicyStore={transaction:async(tenantId,selectedPolicy,callback)=>{
      if(tenantId!==receipt.tenantId||selectedPolicy!==policyId)throw new ServiceUnavailableException('prepared_policy_scope_conflict');
      return this.store.transaction(tenantId,selectedPolicy,async tx=>{
        if(!tx.session)throw new ServiceUnavailableException('prepared_policy_session_unavailable');
        await touchActiveAlertsTenant(this.connection,tx.session,tenantId);
        if(!await this.work.assertWorkInSession(tx.session,proof))throw new ServiceUnavailableException('prepared_policy_current_authority_unavailable');
        if(await this.fingerprint(tx,milestone)!==fingerprint)throw new ServiceUnavailableException('prepared_policy_snapshot_changed');
        const configScope=policyCatalogFenceScope(tenantId);
        const config=await this.records.findOne({tenantId,policyId:configScope.policyId,kind:'i4.config-head',key:receipt.registryId}).session(tx.session).lean().exec();
        if(config?.data?.phase!=='final'||config.data.state!=='enabled'||config.data.projectionSeq!==receipt.projectionSeq||
          config.data.calibrationVersion!==receipt.calibrationVersion||config.data.payloadHash!==receipt.projectionHash)
          throw new ServiceUnavailableException('prepared_policy_projection_changed');
        const scope={tenantId,policyId:sourceControlPolicyId(tenantId)};
        const original=await this.records.findOne({...scope,kind:'i4.policy-candidates',key:source.causalActionId}).session(tx.session).lean().exec();
        const parsed=PolicyCandidateSnapshotSchema.safeParse(original?.data);
        if(!parsed.success||ruleEpisodeHash([...new Set([...parsed.data.candidates.map(item=>item.policyId),...parsed.data.pinnedCases.map(item=>item.policyId)])].sort())!==ruleEpisodeHash(ids)||!ids.includes(policyId))throw new ServiceUnavailableException('prepared_policy_manifest_unavailable');
        const current=await snapshotPolicyCandidatesInSession(this.records,tx.session,tenantId,receipt.registryId,source.causalActionId);
        if(ruleEpisodeHash(parsed.data)!==ruleEpisodeHash(current))throw new ServiceUnavailableException('prepared_policy_manifest_changed');
        if(receipt.commercialAuthority){
          const plan=await this.records.findOne({tenantId,policyId:configScope.policyId,kind:'i4.plan-head',key:'head'}).session(tx.session).lean().exec();
          const currentPlan={version:1,planGeneration:plan?.data?.fence?.planGeneration,authorityEventId:plan?.data?.authorityEventId,payloadHash:plan?.data?.payloadHash};
          if(ruleEpisodeHash(currentPlan)!==ruleEpisodeHash(receipt.commercialAuthority))throw new ServiceUnavailableException('prepared_policy_plan_changed');
        }
        const intakePolicy=`i4-configured-intake:${digest([tenantId,receipt.registryId,receipt.actionId])}`;
        const saved=await this.records.findOne({tenantId,policyId:intakePolicy,kind:'i4.configured-action-intake',key:'receipt'}).session(tx.session).lean().exec();
        const decision=await this.records.findOne({tenantId,policyId:intakePolicy,kind:'i4.configured-policy-decision',key:digest([decisionId,source.causalActionId])}).session(tx.session).lean().exec();
        if(ruleEpisodeHash(saved?.data?.receipt)!==ruleEpisodeHash(receipt)||decision?.data?.result!=='true'||decision.data.actionId!==receipt.actionId||decision.data.receiptHash!==receipt.receiptHash||decision.data.decisionHash!==completion.decisionHash)
          throw new ServiceUnavailableException('prepared_policy_decision_unavailable');
        const joined=await this.records.findOne({tenantId,policyId:source.policyId,kind:'i4.configured-effect-pending',key:source.key}).session(tx.session).lean().exec();
        if(joined?.data?.status!=='joined'||joined.data.join?.actionId!==receipt.actionId||joined.data.join?.receiptHash!==receipt.receiptHash||
          joined.data.join?.sourceCausalActionId!==source.causalActionId||joined.data.candidate?.decisionId!==decisionId)
          throw new ServiceUnavailableException('prepared_policy_source_unavailable');
        const sourceCompletionRecord=await this.records.findOne({...scope,kind:SOURCE_COMPLETION_KIND,key:source.causalActionId}).session(tx.session).lean().exec();
        const verified=SourceProducerCompletionSchema.safeParse(sourceCompletionRecord?.data);
        if(!verified.success||ruleEpisodeHash(verified.data)!==joined.data.join.sourceCompletionHash)throw new ServiceUnavailableException('prepared_policy_source_unavailable');
        const ref=verified.data.references.find(item=>item.kind==='source_actionable'&&item.registryId===receipt.registryId);
        if(!ref||ref.kind!=='source_actionable')throw new ServiceUnavailableException('prepared_policy_source_unavailable');
        const fact=await this.source.readCurrentInSession(tx.session,ref);
        if(!fact||fact.eventId!==joined.data.join.detectionId||fact.causalActionId!==source.causalActionId)throw new ServiceUnavailableException('prepared_policy_source_unavailable');
        const fenced=await this.alerts.updateOne({tenantId,id:fact.eventId,cameraId:receipt.registryId,incidentId:fact.incidentId,incidentJournalRevision:fact.sourceRevision},
          {$inc:{notificationSelectionUseFence:1}},{session:tx.session}).exec();
        if(fenced.matchedCount!==1)throw new ServiceUnavailableException('prepared_policy_source_unavailable');
        return callback(tx);
      });
    }};
    const result=await new ResponsePolicyService(scoped,unavailableAuthority).acceptMilestone(policyId,milestone);
    if(result.data.status!=='held'||result.data.reason!=='current_owner_authority_unavailable')throw new ServiceUnavailableException('prepared_policy_evaluation_not_ready');
    return result;
  }
  private async fingerprint(tx:PolicyTransaction,milestone:{registryId:string;ruleId:string;episodeId:string;streamGeneration:number;milestoneId:string}){
    const head=await tx.get<Head>('head','head');if(!head?.enabled||!head.publishedRevision)throw new ServiceUnavailableException('prepared_policy_unavailable');
    const raw=await tx.get<unknown>('revision',String(head.publishedRevision)),published=ResponsePolicyV1Schema.safeParse(raw);
    if(!published.success||published.data.state!=='published')throw new ServiceUnavailableException('prepared_policy_unavailable');
    const state=await tx.latestCase(locationKey(published.data.location));
    const pinned=state?.status==='active'?await tx.get<unknown>('revision',String(state.revision)):raw;
    const key=policyHash([milestone.registryId,milestone.ruleId,milestone.episodeId,milestone.streamGeneration]);
    return policyHash([head,raw,state??null,pinned??null,await tx.get('checkpoint',key),await tx.get('receipt',milestone.milestoneId)]);
  }
  onModuleDestroy(){this.client?.close();}
}
