import {Injectable,ServiceUnavailableException} from '@nestjs/common';
import {InjectModel} from '@nestjs/mongoose';
import type {ClientSession,Model} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import {GenericCameraAuthorityBlockV1Schema,GenericCameraAuthorityConfirmV1Schema,GenericCameraAuthorityAckV1Schema,
  GENERIC_CAMERA_AUTHORITY_MAX_MEMBERS,type GenericCameraCanonicalScopeV1,type GenericCameraAuthorityBlockV1,type GenericCameraAuthorityConfirmV1} from '@veyviz/contracts/dist/generic-camera-authority-v1';
import {GenericCameraScopeTenantGuardEntity,GenericCameraScopeHeadEntity,GenericCameraScopeCommandEntity} from '../models/generic-camera-scope.model';
import {CameraEntity} from '../models/camera.model';
import {SiteEntity} from '../models/site.model';
import {AgentEntity} from '../models/agent.model';
import {ZoneEntity} from '../models/zone.model';
import {SyncCounterEntity} from '../models/sync-counter.model';
import {TopologySyncOutboxService} from './topology-sync-outbox.service';

export type GenericCameraBefore={registryId:string;canonicalScope:GenericCameraCanonicalScopeV1|null;enabled:boolean};
type Actor={principalType:string;principalId:string;requiredPermission?:string};
export type GenericCameraAuthorityTransport={block(input:GenericCameraAuthorityBlockV1):Promise<unknown>;confirm(input:GenericCameraAuthorityConfirmV1):Promise<unknown>};
const unavailable=()=>new ServiceUnavailableException('generic camera authority unavailable');
const stateHash=(tenantId:string,member:GenericCameraBefore)=>ruleEpisodeHash({tenantId,registryId:member.registryId,...(member.canonicalScope??{}),enabled:member.enabled});

/** Topology-owned durable reservation. The caller supplies real mutation and authorization owners. */
@Injectable()
export class GenericCameraScopeCommandService {
  private readonly cursors=new Map<string,{createdAt:number;commandId:string}>();
  constructor(@InjectModel(GenericCameraScopeTenantGuardEntity.name) private readonly guards:Model<GenericCameraScopeTenantGuardEntity>,
    @InjectModel(GenericCameraScopeHeadEntity.name) private readonly heads:Model<GenericCameraScopeHeadEntity>,
    @InjectModel(GenericCameraScopeCommandEntity.name) private readonly commands:Model<GenericCameraScopeCommandEntity>,
    @InjectModel(CameraEntity.name) private readonly cameras:Model<CameraEntity>,
    @InjectModel(SiteEntity.name) private readonly sites:Model<SiteEntity>,
    @InjectModel(AgentEntity.name) private readonly agents:Model<AgentEntity>,
    @InjectModel(ZoneEntity.name) private readonly zones:Model<ZoneEntity>,
    @InjectModel(SyncCounterEntity.name) private readonly counters:Model<SyncCounterEntity>,private readonly topologyOutbox:TopologySyncOutboxService){}
  private async transaction<T>(work:(session:ClientSession)=>Promise<T>){
    if(process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK==='true')throw unavailable();
    return this.topologyOutbox.withTransaction('generic camera authority',async session=>{
      if(!session?.inTransaction())throw unavailable();return work(session);
    });
  }
  /** The cohort callback must read actual camera and parent rows within this same session. */
  async reserve(input:{tenantId:string;requestHash:string;operation:string;targetId:string;actor:Actor},cohort:(session:ClientSession)=>Promise<GenericCameraBefore[]>){
    if(!input.tenantId||!input.operation||!input.targetId||!input.actor?.principalId||!input.actor.principalType||!/^[a-f0-9]{64}$/.test(input.requestHash))throw unavailable();
    const commandId=randomUUID();return this.transaction(async session=>{
      await this.guards.updateOne({tenantId:input.tenantId},{$setOnInsert:{tenantId:input.tenantId,version:0}},{upsert:true,session}).exec();
      const guard=await this.guards.findOneAndUpdate({tenantId:input.tenantId,activeCommandId:{$exists:false},purgedAt:{$exists:false}},{$set:{activeCommandId:commandId},$inc:{version:1}},{new:true,session}).lean().exec();
      if(!guard)throw unavailable();const cameras=(await cohort(session)).sort((a,b)=>a.registryId<b.registryId?-1:a.registryId>b.registryId?1:0);
      if(cameras.length>GENERIC_CAMERA_AUTHORITY_MAX_MEMBERS||new Set(cameras.map(x=>x.registryId)).size!==cameras.length)throw unavailable();
      const members=[];for(const camera of cameras){
        if(!camera.registryId||camera.enabled&&!camera.canonicalScope||camera.canonicalScope&&(camera.canonicalScope.tenantId!==input.tenantId||camera.canonicalScope.registryId!==camera.registryId))throw unavailable();
        const head=await this.heads.findOneAndUpdate({tenantId:input.tenantId,registryId:camera.registryId},{$inc:{generation:1},$setOnInsert:{tenantId:input.tenantId,registryId:camera.registryId}},
          {upsert:true,new:true,session,setDefaultsOnInsert:false}).lean().exec();
        if(!head||!Number.isSafeInteger(head.generation)||head.generation<1)throw unavailable();
        members.push({registryId:camera.registryId,previousGeneration:head.generation-1,reservedGeneration:head.generation,
          beforeSemanticHash:stateHash(input.tenantId,camera),beforeCanonicalScope:camera.canonicalScope,beforeEnabled:camera.enabled});
      }
      const cohortDigest=ruleEpisodeHash(members),block=GenericCameraAuthorityBlockV1Schema.parse({version:1,tenantId:input.tenantId,commandId,
        requestHash:input.requestHash,cohortDigest,members:members.map(x=>({registryId:x.registryId,generation:x.reservedGeneration}))});
      await this.commands.create([{...input,commandId,phase:'reserved',cohortDigest,members,createdAt:Date.now()}],{session});return block;
    });
  }
  /** Called only after the authenticated Alerts owner proves its permanent purge tombstone. */
  async markTenantPurged(tenantId:string){
    if(!tenantId||tenantId!==tenantId.trim())throw unavailable();
    await this.transaction(async session=>{
      await this.guards.updateOne({tenantId},{$setOnInsert:{tenantId,version:0}},{upsert:true,session}).exec();
      const guard=await this.guards.findOne({tenantId}).session(session).lean().exec();if(!guard)throw unavailable();
      if(guard.purgedAt)return;
      const changed=await this.guards.updateOne({tenantId,version:guard.version,purgedAt:{$exists:false}},
        {$set:{purgedAt:new Date()},$unset:{activeCommandId:1},$inc:{version:1}},{session}).exec();
      if(changed.matchedCount!==1)throw unavailable();
    });
  }
  /** Authenticated transport exposes only immutable command identity and committed confirmation. */
  async readCommand(tenantId:string,commandId:string){
    if(!tenantId||!commandId)throw unavailable();
    const row=await this.commands.findOne({tenantId,commandId}).readConcern('majority').lean().exec();
    if(!row||row.tenantId!==tenantId||row.commandId!==commandId||ruleEpisodeHash(row.members)!==row.cohortDigest)throw unavailable();
    const block=GenericCameraAuthorityBlockV1Schema.parse({version:1,tenantId,commandId,requestHash:row.requestHash,cohortDigest:row.cohortDigest,
      members:row.members.map(member=>({registryId:member.registryId,generation:member.reservedGeneration}))});
    if(row.phase==='reserved'||row.phase==='blocked'){
      if(row.confirmation!==undefined||row.confirmationStatus!==undefined)throw unavailable();
      return {block,confirmation:null};
    }
    if(row.phase!=='applied'&&row.phase!=='cancelled')throw unavailable();
    const confirmation=GenericCameraAuthorityConfirmV1Schema.parse(row.confirmation);
    if(confirmation.outcome!==row.phase||confirmation.tenantId!==tenantId||confirmation.commandId!==commandId||
      confirmation.requestHash!==block.requestHash||confirmation.cohortDigest!==block.cohortDigest||
      confirmation.members.length!==block.members.length||confirmation.members.some((member,i)=>member.registryId!==block.members[i].registryId||member.generation!==block.members[i].generation)||
      !['pending','delivered'].includes(row.confirmationStatus??'')||!Number.isSafeInteger(row.confirmationOutboxSeq)||!Number.isSafeInteger(row.terminalAt))throw unavailable();
    return {block,confirmation};
  }
  /** No transaction remains open while waiting for Alerts. */
  async block(input:GenericCameraAuthorityBlockV1,remote:GenericCameraAuthorityTransport){
    const block=GenericCameraAuthorityBlockV1Schema.parse(input),ack=GenericCameraAuthorityAckV1Schema.parse(await remote.block(block));
    if(ack.tenantId!==block.tenantId||ack.commandId!==block.commandId||ack.requestHash!==block.requestHash||ack.cohortDigest!==block.cohortDigest||
      ack.members.length!==block.members.length||ack.members.some((x,i)=>x.registryId!==block.members[i].registryId||x.requestedGeneration!==block.members[i].generation||x.result==='stale'))throw unavailable();
    await this.transaction(async session=>{
      const guard=await this.guards.findOne({tenantId:block.tenantId,activeCommandId:block.commandId,purgedAt:{$exists:false}}).session(session).lean().exec();
      const changed=await this.commands.updateOne({tenantId:block.tenantId,commandId:block.commandId,requestHash:block.requestHash,cohortDigest:block.cohortDigest,phase:'reserved'},{$set:{phase:'blocked'}},{session}).exec();
      if(!guard)throw unavailable();
      if(changed.matchedCount!==1){const already=await this.commands.findOne({tenantId:block.tenantId,commandId:block.commandId,requestHash:block.requestHash,cohortDigest:block.cohortDigest,phase:'blocked'}).session(session).lean().exec();if(!already)throw unavailable();}
    });
  }
  /** Actual canonical camera and parent rows, read only inside the guarded transaction. */
  async canonical(session:ClientSession,tenantId:string,registryId:string):Promise<GenericCameraBefore>{
    const cameras=await this.cameras.find({tenantId,id:registryId}).limit(2).session(session).lean().exec();
    if(cameras.length>1)throw unavailable();if(!cameras.length)return {registryId,canonicalScope:null,enabled:false};
    const camera=cameras[0],sites=await this.sites.find({tenantId,id:camera.siteId}).limit(2).session(session).lean().exec();
    const agents=await this.agents.find({tenantId,id:camera.agentId}).limit(2).session(session).lean().exec();
    if(sites.length!==1||agents.length!==1||agents[0].siteId!==camera.siteId)throw unavailable();
    if(camera.zoneId){const zones=await this.zones.find({tenantId,id:camera.zoneId}).limit(2).session(session).lean().exec();
      if(zones.length!==1||zones[0].floorId!==camera.agentId)throw unavailable();}
    return {registryId,canonicalScope:{tenantId,registryId,siteId:camera.siteId,cameraId:camera.cameraId,agentId:camera.agentId,
      ...(camera.zoneId?{zoneId:camera.zoneId}:{})},enabled:camera.permitted!==false&&sites[0].status!=='archived'};
  }
  /** The mutation callback runs once only after the current human or machine owner reauthorizes. */
  async apply(input:GenericCameraAuthorityBlockV1,authorize:()=>Promise<boolean>,currentCohort:(session:ClientSession)=>Promise<string[]>,mutation:(session:ClientSession)=>Promise<void>){
    if(!await authorize())throw unavailable();return this.terminal(input,'applied',mutation,currentCohort);
  }
  /** Cancellation only reads the canonical owner rows; it cannot replay a user mutation. */
  async cancel(input:GenericCameraAuthorityBlockV1,recoveryReason?:'recovery_abort_unresolved'){return this.terminal(input,'cancelled',undefined,undefined,recoveryReason);}
  private async terminal(input:GenericCameraAuthorityBlockV1,outcome:'applied'|'cancelled',mutation?: (session:ClientSession)=>Promise<void>,currentCohort?:(session:ClientSession)=>Promise<string[]>,recoveryReason?:'recovery_abort_unresolved'){
    const block=GenericCameraAuthorityBlockV1Schema.parse(input);return this.transaction(async session=>{
      const guard=await this.guards.findOne({tenantId:block.tenantId,activeCommandId:block.commandId,purgedAt:{$exists:false}}).session(session).lean().exec();
      const row=await this.commands.findOne({tenantId:block.tenantId,commandId:block.commandId,requestHash:block.requestHash,cohortDigest:block.cohortDigest,
        phase:outcome==='applied'?'blocked':{$in:['reserved','blocked']}}).session(session).lean().exec();
      if(!guard||!row||ruleEpisodeHash(row.members)!==row.cohortDigest||row.members.length!==block.members.length||
        row.members.some((member,i)=>member.registryId!==block.members[i].registryId||member.reservedGeneration!==block.members[i].generation))throw unavailable();
      const before:GenericCameraBefore[]=[];for(const member of block.members)before.push(await this.canonical(session,block.tenantId,member.registryId));
      if(before.some((x,i)=>stateHash(block.tenantId,x)!==row.members[i]?.beforeSemanticHash))throw unavailable();
      if(outcome==='applied'){
        if(!mutation||!currentCohort)throw unavailable();
        const ids=(await currentCohort(session)).sort();
        if(ids.length!==block.members.length||ids.some((id,i)=>id!==block.members[i].registryId))throw unavailable();
        await mutation(session);
      }
      const states:GenericCameraBefore[]=[];for(const member of block.members)states.push(await this.canonical(session,block.tenantId,member.registryId));
      if(outcome==='cancelled'&&states.some((x,i)=>stateHash(block.tenantId,x)!==row.members[i]?.beforeSemanticHash))throw unavailable();
      const confirmation=GenericCameraAuthorityConfirmV1Schema.parse({...block,outcome,members:states.map((x,i)=>({registryId:x.registryId,generation:block.members[i].generation,
        canonicalScope:x.canonicalScope,enabled:x.enabled,semanticHash:stateHash(block.tenantId,x)}))});
      // The command row is the durable confirmation outbox; this dedicated tenant sequence orders its delivery.
      const counterId=`tenant:${block.tenantId}:generic-camera-confirm`,counter=await this.counters.findOneAndUpdate({_id:counterId},
        {$inc:{nextSeq:1},$set:{updatedAt:new Date()},$setOnInsert:{_id:counterId}},{upsert:true,new:true,session,setDefaultsOnInsert:true}).lean().exec();
      if(!counter||!Number.isSafeInteger(counter.nextSeq)||counter.nextSeq<1)throw unavailable();
      const changed=await this.commands.updateOne({_id:row._id,phase:row.phase},{$set:{phase:outcome,terminalAt:Date.now(),confirmation,confirmationStatus:'pending',confirmationOutboxSeq:counter.nextSeq,...(recoveryReason?{recoveryReason}:{})}},{session}).exec();
      const cleared=await this.guards.updateOne({tenantId:block.tenantId,activeCommandId:block.commandId,purgedAt:{$exists:false}},{$unset:{activeCommandId:1},$inc:{version:1}},{session}).exec();
      if(changed.matchedCount!==1||cleared.matchedCount!==1)throw unavailable();return confirmation;
    });
  }
  /** Only committed terminal records may be delivered; retry never replays the mutation. */
  async deliver(tenantId:string,commandId:string,remote:GenericCameraAuthorityTransport){
    const row=await this.commands.findOne({tenantId,commandId,phase:{$in:['applied','cancelled']},confirmationStatus:{$in:['pending','delivered']}}).readConcern('majority').lean().exec();
    if(!row)throw unavailable();const confirmation=GenericCameraAuthorityConfirmV1Schema.parse(row.confirmation);
    // Cancellation may have occurred after a partial block; replay BLOCK first.
    const block=GenericCameraAuthorityBlockV1Schema.parse({version:confirmation.version,tenantId:confirmation.tenantId,commandId:confirmation.commandId,requestHash:confirmation.requestHash,cohortDigest:confirmation.cohortDigest,members:confirmation.members.map(x=>({registryId:x.registryId,generation:x.generation}))});
    const blocked=GenericCameraAuthorityAckV1Schema.parse(await remote.block(block));
    if(blocked.tenantId!==tenantId||blocked.commandId!==commandId||blocked.requestHash!==block.requestHash||blocked.cohortDigest!==block.cohortDigest||
      blocked.members.length!==block.members.length||blocked.members.some((x,i)=>x.registryId!==block.members[i].registryId||x.requestedGeneration!==block.members[i].generation))throw unavailable();
    const ack=GenericCameraAuthorityAckV1Schema.parse(await remote.confirm(confirmation));
    if(ack.tenantId!==tenantId||ack.commandId!==commandId||ack.requestHash!==confirmation.requestHash||ack.cohortDigest!==confirmation.cohortDigest||
      ack.members.length!==confirmation.members.length||ack.members.some((x,i)=>x.registryId!==confirmation.members[i].registryId||x.requestedGeneration!==confirmation.members[i].generation||x.result!=='stale'&&x.state!=='confirmed'))throw unavailable();
    if(row.confirmationStatus==='delivered')return ack;
    const changed=await this.commands.updateOne({_id:row._id,confirmationStatus:'pending',confirmation:{$eq:row.confirmation}},{$set:{confirmationStatus:'delivered'}}).exec();
    if(changed.matchedCount!==1){const current=await this.commands.findOne({_id:row._id,confirmationStatus:'delivered',confirmation:{$eq:row.confirmation}}).readConcern('majority').lean().exec();if(!current)throw unavailable();}
    return ack;
  }
  /** Recovery only redelivers a terminal outbox record; it never replays a user mutation. */
  async recover(tenantId:string,commandId:string,remote:GenericCameraAuthorityTransport){
    const row=await this.commands.findOne({tenantId,commandId}).readConcern('majority').lean().exec();
    if(!row||ruleEpisodeHash(row.members)!==row.cohortDigest)throw unavailable();
    const block=GenericCameraAuthorityBlockV1Schema.parse({version:1,tenantId,commandId,requestHash:row.requestHash,cohortDigest:row.cohortDigest,
      members:row.members.map(member=>({registryId:member.registryId,generation:member.reservedGeneration}))});
    if(row.phase!=='applied'&&row.phase!=='cancelled')throw unavailable();
    void block;
    const current=await this.commands.findOne({tenantId,commandId}).readConcern('majority').lean().exec();
    if(current?.confirmationStatus==='delivered')return;
    await this.deliver(tenantId,commandId,remote);
  }
  /** Select once at pass start: live apply and cancellation race on the same guard/command CAS. */
  async recoverUnresolvedAtPassStart(tenantId:string,remote:GenericCameraAuthorityTransport){
    const selected=await this.guards.findOne({tenantId}).readConcern('majority').lean().exec();
    if(!selected?.activeCommandId)return {selected:false};
    return this.recoverSelectedAtPassStart(tenantId,selected.activeCommandId,remote);
  }
  /** The scheduler passes an identity captured in its one startup snapshot. */
  async recoverSelectedAtPassStart(tenantId:string,commandId:string,remote:GenericCameraAuthorityTransport){
    const guard=await this.guards.findOne({tenantId,activeCommandId:commandId,purgedAt:{$exists:false}}).readConcern('majority').lean().exec();
    if(!guard)return {selected:false};
    const row=await this.commands.findOne({tenantId,commandId}).readConcern('majority').lean().exec();
    if(!row||ruleEpisodeHash(row.members)!==row.cohortDigest)throw unavailable();
    const block=GenericCameraAuthorityBlockV1Schema.parse({version:1,tenantId,commandId,requestHash:row.requestHash,cohortDigest:row.cohortDigest,
      members:row.members.map(member=>({registryId:member.registryId,generation:member.reservedGeneration}))});
    if(row.phase==='reserved'||row.phase==='blocked')try{await this.cancel(block,'recovery_abort_unresolved');}catch{
      const after=await this.commands.findOne({tenantId,commandId}).readConcern('majority').lean().exec();
      if(!after||after.phase!=='applied'&&after.phase!=='cancelled')throw unavailable();
    }
    await this.recover(tenantId,commandId,remote);return {selected:true,commandId};
  }
  /** A failed row remains durable for the next bounded recovery pass. */
  async recoverPage(tenantId:string,remote:GenericCameraAuthorityTransport){
    const cursor=this.cursors.get(tenantId),tail=cursor?{$or:[{createdAt:{$gt:cursor.createdAt}},{createdAt:cursor.createdAt,commandId:{$gt:cursor.commandId}}]}:{};
    const rows=await this.commands.find({tenantId,$and:[{phase:{$in:['applied','cancelled']},confirmationStatus:'pending'},tail]})
      .sort({createdAt:1,commandId:1}).limit(16).lean().exec();
    let completed=0;for(const row of rows)try{await this.recover(tenantId,row.commandId,remote);completed++;}catch{/* Retain each obligation without discarding the rest of the page. */}
    const last=rows.at(-1);if(rows.length===16&&last)this.cursors.set(tenantId,{createdAt:last.createdAt,commandId:last.commandId});else this.cursors.delete(tenantId);
    return {processed:rows.length,completed};
  }

}