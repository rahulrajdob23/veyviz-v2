import {ConflictException,ForbiddenException,Injectable,NotFoundException,ServiceUnavailableException} from '@nestjs/common';
import {InjectConnection} from '@nestjs/mongoose';
import type {ClientSession,Connection} from 'mongoose';
import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import {ref} from '@veyviz/contracts/dist/response-policy-v1';
import {PolicyLocationSaveRequestV1Schema,PolicyLocationReadRequestV1Schema,PolicyLocationCurrentRequestV1Schema,
  PolicyLocationReadResultV1Schema,PolicyLocationCurrentResultV1Schema,PolicyLocationMembershipRequestV1Schema,PolicyLocationMembershipResultV1Schema,PolicyLocationV1Schema,type PolicyLocationV1} from '@veyviz/contracts/dist/policy-location-v1';
import {requireInternalServiceToken} from '../domains/internal-auth';
import {CameraEntity} from '../models/camera.model';
import {CameraCalibrationEntity} from '../models/camera-calibration.model';
import {SiteEntity} from '../models/site.model';
import {DrawingGeometryRevisionEntity,DrawingRuleRevisionEntity,MeasurementBindingRevisionEntity} from '../models/drawing-revisions.model';
import {POLICY_LOCATION_HEAD,POLICY_LOCATION_REVISION,POLICY_LOCATION_PURGE_MODELS} from '../models/policy-location.model';

const unavailable=()=>new ServiceUnavailableException('policy_location_unavailable'),hidden=()=>new NotFoundException('policy_location_unavailable');
type Context={tenantId:string;actorId:string;actorType:'user';permissionId:'alerts.response_policies.read'|'alerts.response_policies.configure';allowedCameraIds:string[];internalToken?:string};

@Injectable()
export class PolicyLocationService{
  constructor(@InjectConnection() private readonly connection:Connection){}
  private model(name:string){return this.connection.model<Record<string,any>>(name);}
  private actor(context:Context,permission:Context['permissionId']){
    requireInternalServiceToken(context,'topology policy location');if(context.permissionId!==permission)throw new ForbiddenException('policy_location_unavailable');
    return new Set(context.allowedCameraIds);
  }
  private async indexes(){
    for(const [name,indexName,keys] of [[POLICY_LOCATION_HEAD,'policy_location_head_v1',{tenantId:1,locationId:1}],
      [POLICY_LOCATION_REVISION,'policy_location_revision_v1',{tenantId:1,locationId:1,revision:1}],
      [POLICY_LOCATION_REVISION,'policy_location_command_v1',{tenantId:1,commandId:1}]] as const){
      const indexes=await this.model(name).collection.indexes();
      if(!indexes.some(index=>index.name===indexName&&index.unique===true&&index.sparse!==true&&index.partialFilterExpression===undefined&&
        index.expireAfterSeconds===undefined&&index.collation===undefined&&JSON.stringify(index.key)===JSON.stringify(keys)))throw unavailable();
    }
  }
  private checked(raw:unknown){const value=PolicyLocationV1Schema.parse(raw),{revisionId,payloadHash,...body}=value;
    if(ruleEpisodeHash(body)!==payloadHash||revisionId!==`policy-location-revision:${payloadHash}`)throw unavailable();return value;}
  private async authorizedMembers(location:Pick<PolicyLocationV1,'tenantId'|'siteId'|'members'>,allowed:ReadonlySet<string>,session:ClientSession){
    if(location.members.some(member=>!allowed.has(member.registryId)))throw hidden();
    const site=await this.model(SiteEntity.name).findOne({tenantId:location.tenantId,id:location.siteId,status:{$ne:'archived'},archivedAt:{$exists:false}})
      .session(session).maxTimeMS(5000).lean().exec();if(!site)throw hidden();
    const ids=[...new Set(location.members.map(member=>member.registryId))],cameras=await this.model(CameraEntity.name).find({tenantId:location.tenantId,
      id:{$in:ids},siteId:location.siteId,permitted:{$ne:false},siteArchived:{$ne:true}}).limit(65).session(session).maxTimeMS(5000).lean().exec();
    if(cameras.length!==ids.length||new Set(cameras.map(camera=>camera.id)).size!==ids.length)throw hidden();return new Map(cameras.map(camera=>[camera.id,camera]));
  }
  private async currentMembers(location:Pick<PolicyLocationV1,'tenantId'|'siteId'|'members'>,allowed:ReadonlySet<string>,session:ClientSession){
    const cameras=await this.authorizedMembers(location,allowed,session);
    for(const member of location.members){const camera=cameras.get(member.registryId)!;
      const calibration=await this.model(CameraCalibrationEntity.name).findOne({tenantId:location.tenantId,registryId:member.registryId,calibrationVersion:{$exists:true}})
        .sort({calibrationVersion:-1}).session(session).maxTimeMS(5000).lean().exec();
      if(!calibration||calibration.status!=='published'||calibration.calibrationVersion!==member.calibrationVersion||calibration.siteId!==location.siteId||calibration.cameraId!==camera.cameraId)throw unavailable();
      const geometry=await this.model(DrawingGeometryRevisionEntity.name).findOne({tenantId:location.tenantId,registryId:member.registryId,siteId:location.siteId,cameraId:camera.cameraId,
        calibrationVersion:member.calibrationVersion,geometryId:member.geometryId,geometryRevisionId:member.geometryRevisionId,geometryHash:member.geometryHash})
        .session(session).maxTimeMS(5000).lean().exec();if(!geometry)throw unavailable();
      const active={tenantId:location.tenantId,registryId:member.registryId,calibrationVersion:member.calibrationVersion,geometryRevisionId:member.geometryRevisionId,active:true,withdrawn:false};
      if(!await this.model(DrawingRuleRevisionEntity.name).exists(active).session(session).maxTimeMS(5000)&&
        !await this.model(MeasurementBindingRevisionEntity.name).exists(active).session(session).maxTimeMS(5000))throw unavailable();
    }
  }
  private async retained(context:Pick<Context,'tenantId'>&{allowedCameraIds?:string[]},locationId:string,session:ClientSession){
    const scope={tenantId:context.tenantId,locationId},head=await this.model(POLICY_LOCATION_HEAD).findOne(scope).session(session).maxTimeMS(5000).lean().exec();
    if(!head)throw hidden();
    const row=await this.model(POLICY_LOCATION_REVISION).findOne({...scope,revision:head.revision}).session(session).maxTimeMS(5000).lean().exec();
    if(!row)throw unavailable();const location=this.checked(row.location);
    if(location.tenantId!==context.tenantId||location.locationId!==locationId||location.revision!==head.revision||location.revisionId!==head.revisionId||location.payloadHash!==head.payloadHash||
      row.revisionId!==location.revisionId)throw unavailable();
    if(context.allowedCameraIds&&location.members.some(member=>!context.allowedCameraIds!.includes(member.registryId)))throw hidden();
    return {head,row,location};
  }
  private async transaction<T>(work:(session:ClientSession)=>Promise<T>){
    await this.indexes();const session=await this.connection.startSession();
    try{const result=await session.withTransaction(async()=>({value:await work(session),active:session.inTransaction()}),
      {readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});
      if(!result?.active)throw unavailable();return result.value;
    }finally{await session.endSession();}
  }
  async save(raw:unknown){
    const request=PolicyLocationSaveRequestV1Schema.parse(raw),allowed=this.actor(request,'alerts.response_policies.configure'),input=request.body;
    return this.transaction(async session=>{
      const scope={tenantId:request.tenantId,locationId:input.definition.locationId},commandHash=ruleEpisodeHash([request.actorId,input]);
      const existing=await this.model(POLICY_LOCATION_HEAD).findOne(scope).session(session).maxTimeMS(5000).lean().exec();
      if(existing){const prior=await this.retained(request,input.definition.locationId,session);
        if(prior.location.siteId!==input.definition.siteId)throw new ConflictException('policy_location_conflict');}
      const locationScope={tenantId:request.tenantId,...input.definition};await this.currentMembers(locationScope,allowed,session);
      const fence=await this.model(SiteEntity.name).updateOne({tenantId:request.tenantId,id:input.definition.siteId,status:{$ne:'archived'},archivedAt:{$exists:false}},
        {$inc:{activityVersion:1}},{session,maxTimeMS:5000}).exec();if(fence.matchedCount!==1)throw hidden();
      const priorCommand=await this.model(POLICY_LOCATION_REVISION).findOne({tenantId:request.tenantId,commandId:input.commandId}).session(session).maxTimeMS(5000).lean().exec();
      if(priorCommand){if(priorCommand.commandHash!==commandHash||priorCommand.locationId!==scope.locationId)throw new ConflictException('policy_location_conflict');
        return PolicyLocationReadResultV1Schema.parse({data:this.checked(priorCommand.location)});}
      if((existing?.revision??0)!==input.expectedRevision)throw new ConflictException('policy_location_conflict');
      const revision=input.expectedRevision+1;if(!Number.isSafeInteger(revision))throw new ConflictException('policy_location_conflict');
      const body={version:1 as const,tenantId:request.tenantId,...input.definition,revision,createdBy:request.actorId,createdAt:new Date().toISOString()},payloadHash=ruleEpisodeHash(body);
      const location=PolicyLocationV1Schema.parse({...body,payloadHash,revisionId:`policy-location-revision:${payloadHash}`});
      await this.model(POLICY_LOCATION_REVISION).create([{...scope,revision,revisionId:location.revisionId,commandId:input.commandId,commandHash,location}],{session});
      if(existing){const updated=await this.model(POLICY_LOCATION_HEAD).updateOne({...scope,revision:existing.revision,revisionId:existing.revisionId},
        {$set:{revision,revisionId:location.revisionId,payloadHash},$inc:{useFence:1}},{session,maxTimeMS:5000}).exec();if(updated.matchedCount!==1)throw new ConflictException('policy_location_conflict');}
      else await this.model(POLICY_LOCATION_HEAD).create([{...scope,revision,revisionId:location.revisionId,payloadHash}],{session});
      return PolicyLocationReadResultV1Schema.parse({data:location});
    });
  }
  async read(raw:unknown){
    const request=PolicyLocationReadRequestV1Schema.parse(raw);this.actor(request,'alerts.response_policies.read');
    return this.transaction(async session=>{const {location}=await this.retained(request,request.locationId,session);
      await this.authorizedMembers(location,new Set(request.allowedCameraIds),session);return PolicyLocationReadResultV1Schema.parse({data:location});});
  }
  async current(raw:unknown){
    const request=PolicyLocationCurrentRequestV1Schema.parse(raw),allowed=this.actor(request,'alerts.response_policies.read');
    return this.transaction(async session=>{
      const {location,head}=await this.retained(request,request.locationId,session);
      if(!location.enabled||location.revisionId!==request.revisionId)throw unavailable();
      await this.currentMembers(location,allowed,session);
      const siteFence=await this.model(SiteEntity.name).updateOne({tenantId:request.tenantId,id:location.siteId,status:{$ne:'archived'},archivedAt:{$exists:false}},
        {$inc:{activityVersion:1}},{session,maxTimeMS:5000}).exec();if(siteFence.matchedCount!==1)throw unavailable();
      const fenced=await this.model(POLICY_LOCATION_HEAD).updateOne({_id:head._id,tenantId:request.tenantId,locationId:request.locationId,revisionId:request.revisionId},
        {$inc:{useFence:1}},{session,maxTimeMS:5000}).exec();if(fenced.matchedCount!==1)throw unavailable();
      return PolicyLocationCurrentResultV1Schema.parse({data:{location,quality:'current_at_owner_snapshot'}});
    });
  }
  async purgeTenant(tenantId:string){
    // The existing Topology purge coordinator calls this delegate before completing its two collection counts.
    const tenant=ref.parse(tenantId),result:Record<string,number>={};for(const name of POLICY_LOCATION_PURGE_MODELS)result[name]=(await this.model(name).deleteMany({tenantId:tenant}).exec()).deletedCount;return result;
  }
  async verifyPublishedMembership(raw:unknown){
    const request=PolicyLocationMembershipRequestV1Schema.parse(raw);requireInternalServiceToken(request,'topology published policy membership');
    return this.transaction(async session=>{
      const {location,head}=await this.retained({tenantId:request.tenantId},request.locationId,session);
      const canonical=(values:PolicyLocationV1['members'])=>[...values].sort((a,b)=>a.registryId.localeCompare(b.registryId)||a.geometryId.localeCompare(b.geometryId));
      const membersDigest=ruleEpisodeHash(canonical(request.members));
      if(!location.enabled||location.revisionId!==request.revisionId||location.siteId!==request.siteId||membersDigest!==ruleEpisodeHash(canonical(location.members)))throw unavailable();
      await this.currentMembers(location,new Set(request.members.map(member=>member.registryId)),session);
      const siteFence=await this.model(SiteEntity.name).updateOne({tenantId:request.tenantId,id:location.siteId,status:{$ne:'archived'},archivedAt:{$exists:false}},
        {$inc:{activityVersion:1}},{session,maxTimeMS:5000}).exec();if(siteFence.matchedCount!==1)throw unavailable();
      const fenced=await this.model(POLICY_LOCATION_HEAD).updateOne({_id:head._id,tenantId:request.tenantId,locationId:request.locationId,revisionId:request.revisionId},
        {$inc:{useFence:1}},{session,maxTimeMS:5000}).exec();if(fenced.matchedCount!==1)throw unavailable();
      const body={version:1 as const,tenantId:request.tenantId,locationId:request.locationId,revisionId:request.revisionId,policyId:request.policyId,
        policyRevision:request.policyRevision,policyHash:request.policyHash,membersDigest,quality:'current_at_owner_snapshot' as const};
      // This binds a read to the caller's policy cut; it grants no human permission, SOURCE authority or durable lease.
      return PolicyLocationMembershipResultV1Schema.parse({data:{...body,proofHash:ruleEpisodeHash(body)}});
    });
  }
}
