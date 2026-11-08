import { MeasurementClassificationPurposeInstallSchema, MeasurementClassificationPurposeAckSchema } from '@veyviz/contracts/dist/measurement-plan-control-v1';
import {GoneException,Injectable,ServiceUnavailableException,type OnModuleDestroy} from '@nestjs/common';
import {InjectConnection} from '@nestjs/mongoose';
import type {Connection,ClientSession,Model} from 'mongoose';
import type {ClientProxy} from '@nestjs/microservices';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {z} from 'zod';
import {MeasurementWorkFenceSchema,MeasurementWorkInstallSchema,MeasurementWorkAckSchema,measurementWorkCanonical,type MeasurementWorkFence} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {MeasurementPlanControlInstallSchema,MeasurementPlanControlAckSchema,MeasurementPlanWorkInstallV2Schema,MeasurementPlanWorkAckV2Schema} from '@veyviz/contracts/dist/measurement-plan-control-v1';
import {RuntimeProjectionIntentReadSchema,RuntimeProjectionIntentReadResponseSchema,RUNTIME_PROJECTION_INTENT_COMMAND} from '@veyviz/contracts/dist/runtime-projection-intent-v1';
import {RuntimeConfigInstallSchema,RuntimeConfigAckSchema,RuntimeConfigReadRequestSchema,RuntimeConfigReadResponseSchema,RUNTIME_CONFIG_COMMANDS} from '@veyviz/contracts/dist/runtime-config-projection-intent-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {policyCatalogFenceScope,RESPONSE_POLICY_MODEL} from '../response-policy/response-policy.store';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';

type Row={tenantId:string;policyId:string;kind:string;key:string;data:unknown;fence?:number};
const id=z.string().min(1).max(200),hash=z.string().regex(/^[a-f0-9]{64}$/),positive=z.number().int().positive().safe();
const currentWork=z.object({data:z.object({fence:MeasurementWorkFenceSchema,authorityEventId:id,projectionSeq:positive,calibrationVersion:positive}).strict()}).strict();
const configHead=z.object({tenantId:id,registryId:id,projectionSeq:positive,calibrationVersion:positive,payloadHash:hash,state:z.enum(['enabled','disabled']),phase:z.enum(['hold','final'])}).strict();
const workInstall=z.union([MeasurementWorkInstallSchema,MeasurementPlanWorkInstallV2Schema]);
const digest=(value:unknown)=>createHash('sha256').update(measurementWorkCanonical(value)).digest('hex');
export const workHeadKey=(registryId:string,bindingId:string)=>ruleEpisodeHash([registryId,bindingId]);
type Prepared=z.infer<typeof currentWork>['data'];
/** Exact owner preflight occurs outside Mongo; the local projection fences are checked again in the caller's transaction. */
@Injectable()
export class AlertsWorkCurrentProjection implements OnModuleDestroy{
  private client?:ClientProxy;private analyticsClient?:ClientProxy;private readonly records:Model<Row>;private readonly prepared=new WeakMap<object,string>();private readonly leased=new WeakSet<object>();
  constructor(@InjectConnection() private readonly connection:Connection){this.records=connection.model<Row>(RESPONSE_POLICY_MODEL);}
  private async ownerIntent(kind:'work'|'plan'|'classificationPurpose',install:{authorityEventId:string;payloadHash:string;fence:{tenantId:string;registryId?:string;assignmentId?:string}}){
    const file=process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const token=(file?readFileSync(file,'utf8'):process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN)?.trim();
    if(!token)throw new ServiceUnavailableException('notification_work_owner_unavailable');
    this.client??=createInternalTcpClient({hostEnvKeys:['DEVICE_IDENTITY_SERVICE_HOST'],portEnvKeys:['DEVICE_IDENTITY_SERVICE_PORT'],
      defaultHost:'device-identity-service',defaultPort:7012});
    const request=RuntimeProjectionIntentReadSchema.parse({tenantId:install.fence.tenantId,authorityEventId:install.authorityEventId,kind,payloadHash:install.payloadHash,
      ...(kind!=='plan'?{registryId:install.fence.registryId,assignmentId:install.fence.assignmentId}:{})});
    const response=RuntimeProjectionIntentReadResponseSchema.parse(await firstValueFrom(this.client.send({cmd:RUNTIME_PROJECTION_INTENT_COMMAND},
      {...request,internalToken:token}).pipe(timeout(5000)))).data;
    if(!response||response.kind!==kind||measurementWorkCanonical(response.install)!==measurementWorkCanonical(install))
      throw new ServiceUnavailableException('notification_owner_intent_unavailable');
    return response.disposition;
  }
  /** First installs perform no local write until the current owner has confirmed the exact intent. */
  private async maybeRetainedReplay(kind:'work'|'plan',install:{authorityEventId:string;fence:{tenantId:string}}){
    const tenantId=install.fence.tenantId,scope=policyCatalogFenceScope(tenantId);
    const hint=await this.records.findOne({tenantId,policyId:scope.policyId,kind:'i4.intent-receipt',key:install.authorityEventId})
      .readConcern('majority').select({_id:1}).lean().exec();
    return hint?this.retainedReplay(kind,install):false;
  }
  private async requireReplayHeads(kind:'work'|'plan',raw:unknown,session:ClientSession){
    if(kind==='plan'){
      const install=MeasurementPlanControlInstallSchema.parse(raw),tenantId=install.fence.tenantId,scope=policyCatalogFenceScope(tenantId);
      const row=await this.records.findOne({tenantId,policyId:scope.policyId,kind:'i4.plan-head',key:'head'}).session(session).lean().exec();
      const parsed=MeasurementPlanControlInstallSchema.safeParse(row?.data);if(!parsed.success)throw new ServiceUnavailableException('notification_replay_head_unavailable');
      const head=parsed.data,{payloadHash,...content}=head;
      if(digest(content)!==payloadHash||head.fence.tenantId!==tenantId||head.fence.planGeneration<install.fence.planGeneration||
        (head.fence.planGeneration===install.fence.planGeneration&&measurementWorkCanonical(head)!==measurementWorkCanonical(install)))
        throw new ServiceUnavailableException('notification_replay_head_unavailable');
      const touched=await this.records.updateOne({_id:row!._id,data:row!.data},{$inc:{fence:1}},{session}).exec();
      if(touched.matchedCount!==1)throw new ServiceUnavailableException('notification_replay_head_unavailable');
      return;
    }
    const install=workInstall.parse(raw),fence=install.fence,scope=policyCatalogFenceScope(fence.tenantId);
    let currentBundle:string|undefined;
    for(const binding of fence.measurementBindingIds){
      const row=await this.records.findOne({tenantId:fence.tenantId,policyId:scope.policyId,kind:'i4.work-head',key:workHeadKey(fence.registryId,binding)}).session(session).lean().exec();
      const parsed=workInstall.safeParse(row?.data);if(!parsed.success)throw new ServiceUnavailableException('notification_replay_head_unavailable');
      const head=parsed.data,{payloadHash,...content}=head,h=head.fence;
      const bundle=measurementWorkCanonical(head);if(currentBundle!==undefined&&currentBundle!==bundle)throw new ServiceUnavailableException('notification_replay_head_unavailable');
      currentBundle=bundle;
      if(digest(content)!==payloadHash||h.tenantId!==fence.tenantId||h.registryId!==fence.registryId||h.assignmentId!==fence.assignmentId||
        measurementWorkCanonical(h.measurementBindingIds)!==measurementWorkCanonical(fence.measurementBindingIds)||h.workGeneration<fence.workGeneration)
        throw new ServiceUnavailableException('notification_replay_head_unavailable');
      if(h.workGeneration===fence.workGeneration&&measurementWorkCanonical(head)!==measurementWorkCanonical(install)){
        if(fence.state!=='active'||h.state!=='active'||Date.parse(h.expiresAt)<=Date.parse(fence.expiresAt)||
          ['publisherId','installationRef','sessionEpoch','sourceInstanceId'].some(k=>h[k as keyof MeasurementWorkFence]!==fence[k as keyof MeasurementWorkFence])||
          ('version' in head)!==('version' in install)||('version' in head&&'version' in install&&measurementWorkCanonical(head.commercialAuthority)!==measurementWorkCanonical(install.commercialAuthority)))
          throw new ServiceUnavailableException('notification_replay_head_unavailable');
      }
      const touched=await this.records.updateOne({_id:row!._id,data:row!.data},{$inc:{fence:1}},{session}).exec();
      if(touched.matchedCount!==1)throw new ServiceUnavailableException('notification_replay_head_unavailable');
    }
  }
  private async requireConfigReplayHead(raw:unknown,session:ClientSession){
    const request=RuntimeConfigInstallSchema.parse(raw),{intent,phase}=request,scope=policyCatalogFenceScope(intent.tenantId);
    const row=await this.records.findOne({tenantId:intent.tenantId,policyId:scope.policyId,kind:'i4.config-head',key:intent.registryId}).session(session).lean().exec();
    const parsed=configHead.safeParse(row?.data);if(!parsed.success)throw new ServiceUnavailableException('notification_config_replay_head_unavailable');
    const head=parsed.data;
    if(head.tenantId!==intent.tenantId||head.registryId!==intent.registryId||head.projectionSeq<intent.projectionSeq||
      (head.projectionSeq===intent.projectionSeq&&(head.payloadHash!==intent.payloadHash||head.calibrationVersion!==intent.calibrationVersion||
        (phase==='final'&&(head.phase!=='final'||head.state!==intent.state)))))throw new ServiceUnavailableException('notification_config_replay_head_unavailable');
    const touched=await this.records.updateOne({_id:row!._id,data:row!.data},{$inc:{fence:1}},{session}).exec();
    if(touched.matchedCount!==1)throw new ServiceUnavailableException('notification_config_replay_head_unavailable');
  }
  /** Exact retained receipt replay touches the tenant tombstone but never restores a head. */
  private async retainedReplay(kind:'work'|'plan',install:{authorityEventId:string;fence:{tenantId:string}}){
    const tenantId=install.fence.tenantId,scope=policyCatalogFenceScope(tenantId),session=await this.connection.startSession();
    try{
      const result=await session.withTransaction(async()=>{
        await touchActiveAlertsTenant(this.connection,session,tenantId);
        const row=await this.records.findOne({tenantId,policyId:scope.policyId,kind:'i4.intent-receipt',key:install.authorityEventId}).session(session).lean().exec();
        if(row&&measurementWorkCanonical(row.data)!==measurementWorkCanonical({kind,install}))throw new ServiceUnavailableException('notification_intent_conflict');
        if(row)await this.requireReplayHeads(kind,install,session);
        return {found:!!row,completed:session.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.completed)throw new ServiceUnavailableException('notification_replay_commit_unconfirmed');
      return result.found;
    }finally{await session.endSession();}
  }
  async installPlanControl(raw:unknown){
    const install=MeasurementPlanControlInstallSchema.parse(raw),{payloadHash,...content}=install;
    if(digest(content)!==payloadHash)throw new ServiceUnavailableException('notification_plan_hash_conflict');
    const ack=MeasurementPlanControlAckSchema.parse({data:{version:1,authorityEventId:install.authorityEventId,payloadHash,fence:install.fence}});
    if(await this.maybeRetainedReplay('plan',install))return ack;
    await this.ownerIntent('plan',install);
    const tenantId=install.fence.tenantId,scope=policyCatalogFenceScope(tenantId);
    const session=await this.connection.startSession();
    try{
      const result=await session.withTransaction(async()=>{
        await touchActiveAlertsTenant(this.connection,session,tenantId);
        const key={tenantId,policyId:scope.policyId,kind:'i4.intent-receipt',key:install.authorityEventId};
        const receipt=await this.records.findOne(key).session(session).lean().exec();
        if(receipt){if(measurementWorkCanonical(receipt.data)!==measurementWorkCanonical({kind:'plan',install}))throw new ServiceUnavailableException('notification_intent_conflict');await this.requireReplayHeads('plan',install,session);return {completed:session.inTransaction()};}
        const head={tenantId,policyId:scope.policyId,kind:'i4.plan-head',key:'head'};
        const current=await this.records.findOne(head).session(session).lean().exec();
        const old=current?MeasurementPlanControlInstallSchema.parse(current.data):null;
        if(old){const {payloadHash:oldHash,...oldContent}=old;
          if(old.fence.tenantId!==tenantId||digest(oldContent)!==oldHash)throw new ServiceUnavailableException('notification_plan_scope_conflict');}
        if((old?.fence.planGeneration??0)!==install.expectedGeneration)throw new ServiceUnavailableException('notification_plan_generation_conflict');
        await this.records.updateOne(head,{$set:{data:install},$inc:{fence:1}},{upsert:true,session}).exec();
        await this.records.create([{...key,data:{kind:'plan',install}}],{session});
        await this.bumpEpoch(tenantId,scope.policyId,session);
        return {completed:session.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.completed)throw new ServiceUnavailableException('notification_plan_commit_unconfirmed');
      return ack;
    }finally{await session.endSession();}
  }
  async installWork(raw:unknown){
    const install=workInstall.parse(raw),{payloadHash,...content}=install,fence=install.fence;
    if(digest(content)!==payloadHash)throw new ServiceUnavailableException('notification_work_hash_conflict');
    const ack='version' in install?MeasurementPlanWorkAckV2Schema.parse({data:{version:2,authorityEventId:install.authorityEventId,payloadHash,fence,
      commercialAuthority:install.commercialAuthority}}):MeasurementWorkAckSchema.parse({data:{authorityEventId:install.authorityEventId,payloadHash,fence}});
    if(await this.maybeRetainedReplay('work',install))return ack;
    await this.ownerIntent('work',install);
    const tenantId=fence.tenantId,scope=policyCatalogFenceScope(tenantId),session=await this.connection.startSession();
    try{
      const result=await session.withTransaction(async()=>{
        await touchActiveAlertsTenant(this.connection,session,tenantId);
        const receiptKey={tenantId,policyId:scope.policyId,kind:'i4.intent-receipt',key:install.authorityEventId};
        const receipt=await this.records.findOne(receiptKey).session(session).lean().exec();
        if(receipt){if(measurementWorkCanonical(receipt.data)!==measurementWorkCanonical({kind:'work',install}))throw new ServiceUnavailableException('notification_intent_conflict');await this.requireReplayHeads('work',install,session);return {completed:session.inTransaction()};}
        if(fence.state==='active'&&Date.parse(fence.expiresAt)<=Date.now())throw new ServiceUnavailableException('notification_work_expired');
        if(fence.state==='active'&&!('version' in install)){
          const planRow=await this.records.findOne({tenantId,policyId:scope.policyId,kind:'i4.plan-head',key:'head'}).session(session).lean().exec();
          if(planRow)throw new ServiceUnavailableException('notification_plan_unavailable');
        }
        if(fence.state==='active'&&'version' in install){
          const planRow=await this.records.findOne({tenantId,policyId:scope.policyId,kind:'i4.plan-head',key:'head'}).session(session).lean().exec();
          const plan=MeasurementPlanControlInstallSchema.safeParse(planRow?.data);
          if(!planRow||!plan.success||plan.data.fence.tenantId!==tenantId||plan.data.fence.state!=='enabled')throw new ServiceUnavailableException('notification_plan_unavailable');
          const {payloadHash:planHash,...planPayload}=plan.data;
          const commercial={version:1,planGeneration:plan.data.fence.planGeneration,authorityEventId:plan.data.authorityEventId,payloadHash:planHash};
          if(digest(planPayload)!==planHash||measurementWorkCanonical(commercial)!==measurementWorkCanonical(install.commercialAuthority))
            throw new ServiceUnavailableException('notification_plan_unavailable');
          const touched=await this.records.updateOne({_id:planRow._id,data:planRow.data},{$inc:{fence:1}},{session}).exec();
          if(touched.matchedCount!==1)throw new ServiceUnavailableException('notification_plan_unavailable');
        }
        for(const bindingId of fence.measurementBindingIds){
          const key={tenantId,policyId:scope.policyId,kind:'i4.work-head',key:workHeadKey(fence.registryId,bindingId)};
          const row=await this.records.findOne(key).session(session).lean().exec(),previous=row?workInstall.parse(row.data):null;
          const generation=previous?.fence.workGeneration??0;
          if(previous){const {payloadHash:oldHash,...oldContent}=previous;
            if(previous.fence.tenantId!==tenantId||previous.fence.registryId!==fence.registryId||digest(oldContent)!==oldHash)
              throw new ServiceUnavailableException('notification_work_scope_conflict');}
          if(generation!==install.expectedGeneration||generation>0&&(!previous||previous.fence.assignmentId!==fence.assignmentId||
            measurementWorkCanonical(previous.fence.measurementBindingIds)!==measurementWorkCanonical(fence.measurementBindingIds)))
            throw new ServiceUnavailableException('notification_work_generation_conflict');
          if(fence.workGeneration===generation){
            if(!previous)throw new ServiceUnavailableException('notification_work_renewal_conflict');
            const old=previous.fence;
            if(old.state!=='active'||fence.state!=='active'||Date.parse(old.expiresAt)<=Date.now()||Date.parse(fence.expiresAt)<=Date.parse(old.expiresAt)||
              ['publisherId','installationRef','sessionEpoch','sourceInstanceId'].some(k=>old[k as keyof MeasurementWorkFence]!==fence[k as keyof MeasurementWorkFence])||
              ('commercialAuthority' in install&&'commercialAuthority' in previous&&measurementWorkCanonical(install.commercialAuthority)!==measurementWorkCanonical(previous.commercialAuthority))||
              ('version' in install)!==('version' in previous))throw new ServiceUnavailableException('notification_work_renewal_conflict');
          }else if(fence.workGeneration!==generation+1)throw new ServiceUnavailableException('notification_work_generation_conflict');
          await this.records.updateOne(key,{$set:{data:install},$inc:{fence:1}},{upsert:true,session}).exec();
        }
        await this.records.create([{...receiptKey,data:{kind:'work',install}}],{session});
        await this.bumpEpoch(tenantId,scope.policyId,session);
        return {completed:session.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.completed)throw new ServiceUnavailableException('notification_work_commit_unconfirmed');
      return ack;
    }finally{await session.endSession();}
  }
  async installClassificationPurpose(raw:unknown){
    const install=MeasurementClassificationPurposeInstallSchema.parse(raw),{payloadHash,...payload}=install,fence=install.fence;
    if(digest(payload)!==payloadHash)throw new ServiceUnavailableException('classification_purpose_hash_conflict');
    await this.ownerIntent('classificationPurpose',install);
    const scope=policyCatalogFenceScope(fence.tenantId),session=await this.connection.startSession();
    try{
      const result=await session.withTransaction(async()=>{
        await touchActiveAlertsTenant(this.connection,session,fence.tenantId);
        for(const binding of fence.measurementBindingIds){
          const row=await this.records.findOne({tenantId:fence.tenantId,policyId:scope.policyId,kind:'i4.work-head',key:workHeadKey(fence.registryId,binding)}).session(session).lean().exec();
          const current=workInstall.safeParse(row?.data);
          if(!row||!current.success||current.data.fence.assignmentId!==fence.assignmentId||measurementWorkCanonical(current.data.fence.measurementBindingIds)!==measurementWorkCanonical(fence.measurementBindingIds))
            throw new ServiceUnavailableException('classification_work_scope_unavailable');
          const {payloadHash:workHash,...workPayload}=current.data;
          if(digest(workPayload)!==workHash)throw new ServiceUnavailableException('classification_work_hash_conflict');
          if(install.purpose.state==='active'&&(fence.state!=='active'||Date.parse(fence.expiresAt)<=Date.now()||measurementWorkCanonical(current.data.fence)!==measurementWorkCanonical(fence)))
            throw new ServiceUnavailableException('classification_active_work_changed');
          const touched=await this.records.updateOne({_id:row._id,data:row.data},{$inc:{fence:1}},{session}).exec();
          if(touched.matchedCount!==1)throw new ServiceUnavailableException('classification_work_changed');
        }
        const key={tenantId:fence.tenantId,policyId:scope.policyId,kind:'i4.purpose-head',key:ruleEpisodeHash([fence.registryId,fence.assignmentId])};
        const row=await this.records.findOne(key).session(session).lean().exec();
        const prior=row?MeasurementClassificationPurposeInstallSchema.parse(row.data):null;
        if(prior){const {payloadHash:oldHash,...old}=prior;
          if(digest(old)!==oldHash||prior.fence.tenantId!==fence.tenantId||prior.fence.registryId!==fence.registryId||prior.fence.assignmentId!==fence.assignmentId)
            throw new ServiceUnavailableException('classification_purpose_head_invalid');}
        const revision=prior?.purpose.revision??0,replay=revision===install.purpose.revision&&measurementWorkCanonical(prior)===measurementWorkCanonical(install);
        if(!replay&&(revision>=install.purpose.revision||(install.purpose.state==='active'&&revision!==install.expectedRevision)))throw new ServiceUnavailableException('classification_purpose_revision_changed');
        await this.records.updateOne(key,{$set:{data:install},$inc:{fence:1}},{upsert:true,session}).exec();
        await this.bumpEpoch(fence.tenantId,scope.policyId,session);
        return {completed:session.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.completed)throw new ServiceUnavailableException('classification_purpose_commit_unconfirmed');
      const {expectedRevision:_,...ack}=install;return MeasurementClassificationPurposeAckSchema.parse({data:ack});
    }finally{await session.endSession();}
  }
  private async bumpEpoch(tenantId:string,policyId:string,session:ClientSession){
    await this.records.updateOne({tenantId,policyId,kind:'i4.admission-epoch',key:'head'},{$setOnInsert:{data:{}},$inc:{fence:1}},{upsert:true,session}).exec();
  }

  /** A config head is held/finalized only after reading the exact persisted Analytics owner phase. */
  async installConfig(raw:unknown){
    const request=RuntimeConfigInstallSchema.parse(raw),{intent,phase}=request,tenantId=intent.tenantId,scope=policyCatalogFenceScope(tenantId);
    const receiptKey={tenantId,policyId:scope.policyId,kind:'i4.config-receipt',key:`${intent.registryId}:${intent.projectionSeq}:${phase}`};
    const replay=async()=>{
      const session=await this.connection.startSession();try{
        const result=await session.withTransaction(async()=>{
          await touchActiveAlertsTenant(this.connection,session,tenantId);
          const row=await this.records.findOne(receiptKey).session(session).lean().exec();
          if(row&&measurementWorkCanonical(row.data)!==measurementWorkCanonical(request))throw new ServiceUnavailableException('notification_config_receipt_conflict');
          if(row)await this.requireConfigReplayHead(request,session);
          return {found:!!row,completed:session.inTransaction()};
        },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
        if(!result?.completed)throw new ServiceUnavailableException('notification_config_replay_unconfirmed');return result.found;
      }finally{await session.endSession();}
    };
    const hint=await this.records.findOne(receiptKey).readConcern('majority').select({_id:1}).lean().exec();
    if(hint&&await replay())return RuntimeConfigAckSchema.parse({data:request});
    const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const token=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();
    if(!token)throw new ServiceUnavailableException('notification_config_owner_unavailable');
    this.analyticsClient??=createInternalTcpClient({hostEnvKeys:['ANALYTICS_SERVICE_HOST','ANALYTICS_HOST'],portEnvKeys:['ANALYTICS_SERVICE_PORT','ANALYTICS_PORT'],
      defaultHost:'analytics-service',defaultPort:7001});
    const query=RuntimeConfigReadRequestSchema.parse({tenantId,registryId:intent.registryId,projectionSeq:intent.projectionSeq,payloadHash:intent.payloadHash});
    const owner=RuntimeConfigReadResponseSchema.parse(await firstValueFrom(this.analyticsClient.send({cmd:RUNTIME_CONFIG_COMMANDS.readIntent},
      {...query,internalToken:token}).pipe(timeout(5000)))).data;
    if(!owner||owner.phase!==(phase==='hold'?'staged':'committed')||measurementWorkCanonical(owner.intent)!==measurementWorkCanonical(intent))
      throw new ServiceUnavailableException('notification_config_owner_unavailable');
    const session=await this.connection.startSession();try{
      const result=await session.withTransaction(async()=>{
        await touchActiveAlertsTenant(this.connection,session,tenantId);
        const oldReceipt=await this.records.findOne(receiptKey).session(session).lean().exec();
        if(oldReceipt){if(measurementWorkCanonical(oldReceipt.data)!==measurementWorkCanonical(request))throw new ServiceUnavailableException('notification_config_receipt_conflict');await this.requireConfigReplayHead(request,session);return {completed:session.inTransaction()};}
        const key={tenantId,policyId:scope.policyId,kind:'i4.config-head',key:intent.registryId};
        const row=await this.records.findOne(key).session(session).lean().exec(),old=row?configHead.parse(row.data):null;
        if(old&&(old.tenantId!==tenantId||old.registryId!==intent.registryId))throw new ServiceUnavailableException('notification_config_scope_conflict');
        if(phase==='hold'){
          if(old&&old.projectionSeq>=intent.projectionSeq)throw new ServiceUnavailableException('notification_config_sequence_conflict');
        }else if(!old||old.phase!=='hold'||old.projectionSeq!==intent.projectionSeq||old.payloadHash!==intent.payloadHash||
          old.calibrationVersion!==intent.calibrationVersion)throw new ServiceUnavailableException('notification_config_hold_unavailable');
        const data={tenantId,registryId:intent.registryId,projectionSeq:intent.projectionSeq,calibrationVersion:intent.calibrationVersion,
          payloadHash:intent.payloadHash,state:phase==='hold'?'disabled':intent.state,phase};
        await this.records.updateOne(key,{$set:{data},$inc:{fence:1}},{upsert:true,session}).exec();
        await this.records.create([{...receiptKey,data:request}],{session});await this.bumpEpoch(tenantId,scope.policyId,session);
        return {completed:session.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.completed)throw new ServiceUnavailableException('notification_config_commit_unconfirmed');
      return RuntimeConfigAckSchema.parse({data:request});
    }finally{await session.endSession();}
  }

  async prepare(fenceInput:unknown):Promise<Prepared>{
    const fence=MeasurementWorkFenceSchema.parse(fenceInput);
    const file=process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const token=(file?readFileSync(file,'utf8'):process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN)?.trim();
    if(!token)throw new ServiceUnavailableException('notification_work_owner_unavailable');
    this.client??=createInternalTcpClient({hostEnvKeys:['DEVICE_IDENTITY_SERVICE_HOST'],portEnvKeys:['DEVICE_IDENTITY_SERVICE_PORT'],
      defaultHost:'device-identity-service',defaultPort:7012});
    const current=currentWork.parse(await firstValueFrom(this.client.send({cmd:'device_identity.ai-work.resolve.v1'},{
      tenantId:fence.tenantId,registryId:fence.registryId,assignmentId:fence.assignmentId,measurementBindingIds:fence.measurementBindingIds,
      publisherId:fence.publisherId,installationRef:fence.installationRef,sessionEpoch:fence.sessionEpoch,sourceInstanceId:fence.sourceInstanceId,
      internalToken:token}).pipe(timeout(5000)))).data;
    if(measurementWorkCanonical(current.fence)!==measurementWorkCanonical(fence)||fence.state!=='active'||Date.parse(fence.expiresAt)<=Date.now())
      throw new ServiceUnavailableException('notification_work_owner_unavailable');
    this.prepared.set(current,digest(current));return current;
  }
  async assertWorkInSession(session:ClientSession,proof:Prepared):Promise<boolean>{
    if(proof&&this.leased.has(proof))throw new ServiceUnavailableException('notification_fresh_work_preflight_required');
    const issued=proof&&this.prepared.get(proof);if(proof)this.prepared.delete(proof);
    if(!proof||!issued||issued!==digest(proof)||!session.inTransaction())throw new ServiceUnavailableException('notification_fresh_work_preflight_required');
    return this.checkWorkInSession(session,proof);
  }
  async withPreparedWork<T>(proof:Prepared,operationIdentity:unknown,work:(checkInSession:(session:ClientSession)=>Promise<boolean>)=>Promise<T>):Promise<T>{
    const issued=proof&&this.prepared.get(proof),operationHash=ruleEpisodeHash(operationIdentity);
    if(!proof||!issued||issued!==digest(proof)||this.leased.has(proof)||!operationIdentity)
      throw new ServiceUnavailableException('notification_fresh_work_preflight_required');
    this.leased.add(proof);let bound:ClientSession|undefined,active=true;
    const check=async(session:ClientSession)=>{
      if(!active||!this.leased.has(proof)||this.prepared.get(proof)!==issued||digest(proof)!==issued||
        ruleEpisodeHash(operationIdentity)!==operationHash||!session.inTransaction()||(bound&&bound!==session))
        throw new ServiceUnavailableException('notification_fresh_work_preflight_required');
      bound??=session;return this.checkWorkInSession(session,proof);
    };
    try{return await work(check);}finally{active=false;this.leased.delete(proof);this.prepared.delete(proof);}
  }
  private async checkWorkInSession(session:ClientSession,proof:Prepared):Promise<boolean>{
    try{
      const parsed=currentWork.safeParse({data:proof});if(!parsed.success)return false;
      const {fence,authorityEventId,projectionSeq,calibrationVersion}=parsed.data.data;
      if(fence.state!=='active'||Date.parse(fence.expiresAt)<=Date.now())return false;
      await touchActiveAlertsTenant(this.connection,session,fence.tenantId);
      const tenant=policyCatalogFenceScope(fence.tenantId),scope={tenantId:fence.tenantId,policyId:tenant.policyId};
      const planRow=await this.records.findOne({...scope,kind:'i4.plan-head',key:'head'}).session(session).lean().exec();
      const plan=MeasurementPlanControlInstallSchema.safeParse(planRow?.data);
      const configRow=await this.records.findOne({...scope,kind:'i4.config-head',key:fence.registryId}).session(session).lean().exec();
      const config=configHead.safeParse(configRow?.data);
      if(!plan.success||!config.success||config.data.tenantId!==fence.tenantId||config.data.registryId!==fence.registryId||
        config.data.phase!=='final'||config.data.state!=='enabled'||config.data.projectionSeq!==projectionSeq||config.data.calibrationVersion!==calibrationVersion||
        plan.data.fence.tenantId!==fence.tenantId||plan.data.fence.state!=='enabled')return false;
      const {payloadHash:planHash,...planPayload}=plan.data;if(digest(planPayload)!==planHash)return false;
      const commercial={version:1,planGeneration:plan.data.fence.planGeneration,authorityEventId:plan.data.authorityEventId,payloadHash:planHash};
      const epoch=await this.records.findOne({...scope,kind:'i4.admission-epoch',key:'head'}).session(session).lean().exec();
      if(!epoch)return false;
      const locked=[planRow,configRow,epoch];
      for(const binding of fence.measurementBindingIds){
        const row=await this.records.findOne({...scope,kind:'i4.work-head',key:workHeadKey(fence.registryId,binding)}).session(session).lean().exec();
        const work=MeasurementPlanWorkInstallV2Schema.safeParse(row?.data);if(!work.success||work.data.authorityEventId!==authorityEventId||
          measurementWorkCanonical(work.data.fence)!==measurementWorkCanonical(fence)||
          measurementWorkCanonical(work.data.commercialAuthority)!==measurementWorkCanonical(commercial))return false;
        const {payloadHash,...payload}=work.data;if(digest(payload)!==payloadHash)return false;
        locked.push(row);
      }
      for(const row of locked){
        if(!row)return false;
        const changed=await this.records.updateOne({_id:row._id,data:row.data,
          ...(row.kind==='i4.work-head'?{$expr:{$gt:[{$toDate:'$data.fence.expiresAt'},'$$NOW']}}:{})},{$inc:{fence:1}},{session}).exec();
        if(changed.matchedCount!==1)return false;
      }
      return Date.parse(fence.expiresAt)>Date.now();
    }catch(error){if(error instanceof GoneException)return false;throw error;}
  }
  onModuleDestroy(){this.client?.close();this.analyticsClient?.close();}
}
