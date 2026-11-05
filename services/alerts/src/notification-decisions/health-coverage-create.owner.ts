import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {z} from 'zod';
import type {Connection} from 'mongoose';
import {ServiceUnavailableException} from '@nestjs/common';
import {isTestReplay} from '@veyviz/shared/dist/domain/operator-presentation';
import {PolicyCoverageMonitorSchema} from '@veyviz/contracts/dist/policy-coverage-observation-v1';
import {POLICY_COVERAGE_IMMUTABLE_READ,PolicyCoverageImmutableRequestSchema,PolicyCoverageImmutableResultSchema} from '@veyviz/contracts/dist/policy-coverage-immutable-v1';
import {AppService} from '../app.service';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {ResponsePolicyV1Schema,policyHash,policyWithdrawalCutoff,type Head} from '../response-policy/response-policy.contract';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicySourceOwner} from '../response-policy/response-policy-source.owner';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {actionableReference} from './notification-decisions.contract';
import {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import {SOURCE_FACT_KIND,SourceFactRecordSchema,sourceControlPolicyId,sourceFactId} from './source-owner/notification-source-owner.contract';
import {healthPolicyLocationInSession} from './health-policy-location';
const inputSchema=z.object({monitor:PolicyCoverageMonitorSchema,interval:PolicyCoverageImmutableRequestSchema}).strict();
const unavailable=()=>new ServiceUnavailableException('health_coverage_create_unavailable');
/** Private create admission: only local transaction fences authorize the original SOURCE write. */
export class HealthCoverageCreateOwner{
 private readonly store:MongoResponsePolicyStore;
 private readonly analytics=createInternalTcpClient({hostEnvKeys:['ANALYTICS_SERVICE_HOST','ANALYTICS_HOST'],portEnvKeys:['ANALYTICS_SERVICE_PORT','ANALYTICS_PORT'],defaultHost:'analytics-service',defaultPort:7001});
 constructor(private readonly connection:Connection,private readonly app:AppService,private readonly approvals:ResponsePolicySourceOwner,private readonly sources:Pick<MongoNotificationSourceOwner,'readCurrentInSession'>){this.store=new MongoResponsePolicyStore(connection);}
 async create(raw:unknown){
  if(process.env.I3_HEALTH_PATH_QUALIFIED!=='true')throw unavailable();
  const {monitor:m,interval}=inputSchema.parse(raw),epoch={sourceId:m.sourceId,sourceRevision:m.sourceRevision,monitorRevision:m.monitorRevision};
  if(interval.tenantId!==m.tenantId||interval.registryId!==m.registryId||policyHash(interval.approvalEpoch)!==policyHash(epoch))throw unavailable();
  const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),token=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();if(!token)throw unavailable();
  const cut=PolicyCoverageImmutableResultSchema.parse(await firstValueFrom(this.analytics.send({cmd:POLICY_COVERAGE_IMMUTABLE_READ},{...interval,internalToken:token}).pipe(timeout(5000)))).data;
  if(!cut||cut.scope.siteId!==m.siteId)throw unavailable();
  const id=`observed-coverage:${policyHash([m.tenantId,m.registryId,m.sourceId,cut.episodeId])}`;
  const policyCoverage={version:1 as const,sourceId:m.sourceId,sourceRevision:m.sourceRevision,monitorRevision:m.monitorRevision,episodeId:cut.episodeId,
   openingObservationId:cut.openingObservationId,openingCutHash:cut.openingCutHash,scopeHash:policyHash(cut.scope),meaning:'observed_stream_readiness_loss' as const};
  const dto={id,cameraId:m.registryId,ts:cut.firstBadLowerAt,type:m.typeKey,payload:{policyCoverage}};
  return this.app.create(dto,m.tenantId,undefined,undefined,async(session,existing)=>{
   if(!session.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient())throw unavailable();
   await touchActiveAlertsTenant(this.connection,session,m.tenantId);
   await this.store.inSession(m.tenantId,m.policyId,session,async tx=>{
    const head=await tx.get<Head>('head','head');if(!head?.enabled||head.publishedRevision!==m.policyRevision||head.publishedRevision<=policyWithdrawalCutoff(head))throw unavailable();
    const parsed=ResponsePolicyV1Schema.safeParse(await tx.get('revision',String(m.policyRevision)));if(!parsed.success||policyHash(parsed.data)!==m.policyHash)throw unavailable();const policy=parsed.data;
    if(policy.tenantId!==m.tenantId||policy.policyId!==m.policyId||!await healthPolicyLocationInSession(tx,policy,m.registryId,cut.scope.siteId)||
      !policy.selectors.some(v=>v.kind==='external_alert'&&v.domainClass==='health'&&v.sourceId===m.sourceId&&v.registryIds.includes(m.registryId)))throw unavailable();
    const allowed=new Set(policy.selectors.flatMap(v=>v.registryIds)),approval=await this.approvals.current(m.tenantId,m.sourceId,allowed,session);
    if(!approval||approval.revision!==m.sourceRevision||policyHash(approval)!==m.monitorRevision||approval.approvedAt>cut.onsetLowerAt||approval.definition.kind!=='coverage_observation'||
      approval.definition.domainClass!=='health'||approval.definition.typeKey!==m.typeKey||approval.definition.siteId!==m.siteId||policyHash(approval.definition.location)!==policyHash(policy.location))throw unavailable();
    const admission={version:1,eventId:id,sourceId:m.sourceId,sourceRevision:m.sourceRevision,monitorRevision:m.monitorRevision,episodeId:cut.episodeId,
      openingObservationId:cut.openingObservationId,openingCutHash:cut.openingCutHash,scopeHash:policyHash(cut.scope),policyHash:m.policyHash};
    const prior=await tx.get<unknown>('health-create-admission',id);
    if(existing){if(!prior||policyHash(prior)!==policyHash(admission))throw unavailable();}
    else {if(prior)throw unavailable();await tx.append('health-create-admission',id,admission);}
    if(existing){
      if(isTestReplay(existing)||existing.tenantId!==m.tenantId||existing.id!==id||existing.cameraId!==m.registryId||existing.type!==m.typeKey||existing.ts!==dto.ts||
        !existing.payload||typeof existing.payload!=='object'||Object.prototype.hasOwnProperty.call(existing.payload,'camerasOffline')||policyHash(Reflect.get(existing.payload,'policyCoverage'))!==policyHash(policyCoverage))throw unavailable();
      const sourceId=sourceFactId(m.tenantId,m.registryId,id,'exact_type');
      const row=await this.connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL).findOne({tenantId:m.tenantId,policyId:sourceControlPolicyId(m.tenantId),kind:SOURCE_FACT_KIND,key:sourceId}).session(session).lean().exec();
      const saved=SourceFactRecordSchema.safeParse(row?.data);if(!saved.success)throw unavailable();const reference=actionableReference(saved.data.fact);
      if(reference.kind!=='source_actionable'||reference.id!==sourceId||reference.tenantId!==m.tenantId||reference.registryId!==m.registryId||!await this.sources.readCurrentInSession(session,reference))throw unavailable();
    }
   });
  });
 }
 onModuleDestroy(){this.analytics.close();}
}
