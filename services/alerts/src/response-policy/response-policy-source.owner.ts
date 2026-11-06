import {visitPublicationSupported} from '@veyviz/contracts/dist/visit-publication-guard-v1';
import type {NotificationRuntime} from '../notification-decisions/notification-runtime';
import {isVisitRuntimeCapability} from '../notification-decisions/visit-runtime-capability';
import {PolicyCoverageMonitorsResultSchema} from '@veyviz/contracts/dist/policy-coverage-observation-v1';
import {ResponsePolicyV1Schema,policyWithdrawalCutoff,type Head} from './response-policy.contract';
import {ConflictException,ForbiddenException} from '@nestjs/common';
import type {Connection,Model,ClientSession} from 'mongoose';
import {PolicySourceApprovalSchema,PolicySourceSaveRequestSchema,PolicySourceChoicesRequestSchema,PolicySourceManageRequestSchema,PolicySourceManageResultSchema,type PolicySourceApproval} from '@veyviz/contracts/dist/response-policy-source-approval-v1';
import {selectAlertTypeForScope} from '@veyviz/shared/dist/domain/alert-type-scope';
import {AlertTypeEntity} from '../models/alert-type.model';
import {requireInternalServiceToken,type InternalMessage} from '../domains/internal-auth';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,policyCatalogFenceScope,type ResponsePolicyRecord} from './response-policy.store';
import {policyHash,ref,type PolicyTransaction,type ResponsePolicyV1} from './response-policy.contract';
import type {ResponsePolicyTopologyScope} from './response-policy.topology-scope';
import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import {AlertTriageGenerationEntity} from '../models/alert-triage.model';
import {assertWorkspaceActive} from '../services/alerts-workspace.store';

type Envelope=InternalMessage&{actorId?:string;actorType?:string;permissionId?:string;allowedCameraIds?:string[];body:unknown};
type Provider={supports(kind:PolicySourceApproval['definition']['kind']):boolean};
const partition=(tenantId:string)=>`i3-source-approval:${policyHash(tenantId)}`;
export class ResponsePolicySourceOwner {
  private visitRuntime?:NotificationRuntime;
  bindVisitRuntime(runtime:NotificationRuntime){if(this.visitRuntime&&this.visitRuntime!==runtime)throw new Error('visit_runtime_owner_conflict');this.visitRuntime=runtime;}
  private supports(kind:PolicySourceApproval['definition']['kind']){if(kind!=='visit_state')return this.provider?.supports(kind)===true;const capability=this.visitRuntime?.visitSourceCapability();return isVisitRuntimeCapability(capability)&&capability.supportsVisitSource();}
  private readonly rows:Model<ResponsePolicyRecord<unknown>>;private readonly types:Model<AlertTypeEntity>;private readonly store:MongoResponsePolicyStore;
  constructor(private readonly connection:Connection,private readonly topology:Pick<ResponsePolicyTopologyScope,'currentCameraContext'|'sourceLocationContext'>&Partial<Pick<ResponsePolicyTopologyScope,'bindExternalSources'|'publishedSourceLocationCurrent'>>,private readonly provider?:Provider){
    this.rows=connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);this.types=connection.model<AlertTypeEntity>(AlertTypeEntity.name);this.store=new MongoResponsePolicyStore(connection);this.topology.bindExternalSources?.(this);
  }
  private actor(payload:Envelope,permission:'alerts.types.configure'|'alerts.response_policies.read'){
    requireInternalServiceToken(payload);if(payload.actorType!=='user'||payload.permissionId!==permission||!Array.isArray(payload.allowedCameraIds)||payload.allowedCameraIds.length>1000)throw new ForbiddenException('response_policy_denied');
    return {tenantId:ref.parse(payload.tenantId),actorId:ref.parse(payload.actorId),allowed:new Set(payload.allowedCameraIds.map(value=>ref.parse(value)))};
  }
  private async cuts(tenantId:string,definition:PolicySourceApproval['definition'],session?:ClientSession){
    const contexts=await Promise.all([...definition.registryIds].sort().map(id=>this.topology.currentCameraContext(tenantId,id)));
    if(contexts.some(camera=>!camera||camera.siteId!==definition.siteId))return null;
    const rows=await this.types.find({tenantId,key:definition.typeKey}).sort({_id:1}).session(session??null).lean().exec();if(!rows.length)return null;
    const selected=contexts.map(camera=>camera?selectAlertTypeForScope(rows,{cameraId:camera.registryId,siteId:camera.siteId,agentId:camera.agentId,zoneId:camera.zoneId,floorId:camera.floorId}):null);
    if(selected.some(type=>!type||type.enabled===false||!!type.schedule))return null;
    if(session)for(const type of selected){
      const touched=await this.types.collection.updateOne({_id:type!._id,tenantId,key:definition.typeKey,enabled:{$ne:false}},{$inc:{i3SourceApprovalFence:1}},{session});
      if(touched.matchedCount!==1)return null;
    }
    return {scopeHash:policyHash([contexts,definition.location]),typeHash:policyHash(selected.map(type=>({id:type!.id,key:type!.key,enabled:type!.enabled,scope:type!.scope,
      policyOwner:type!.policyOwner,policyRevision:type!.policyRevision}))),contexts};
  }
  async save(payload:Envelope){
    const actor=this.actor(payload,'alerts.types.configure'),request=PolicySourceSaveRequestSchema.parse(payload.body),definition=request.definition;
    if(definition.registryIds.some(id=>!actor.allowed.has(id)))throw new ForbiddenException('response_policy_denied');
    if(!await this.topology.sourceLocationContext(actor.tenantId,definition.location,definition.registryIds,actor.actorId,actor.allowed))throw new ForbiddenException('response_policy_source_scope_unavailable');
    const cuts=await this.cuts(actor.tenantId,definition);if(!cuts)throw new ForbiddenException('response_policy_source_scope_unavailable');
    return this.store.transaction(actor.tenantId,partition(actor.tenantId),async tx=>{
      if(!tx.session)throw new Error('response_policy_unavailable');await touchActiveAlertsTenant(this.connection,tx.session,actor.tenantId);
      const catalog=policyCatalogFenceScope(actor.tenantId);await this.rows.updateOne(catalog,{$inc:{fence:1},$setOnInsert:{data:{}}},{session:tx.session,upsert:true});
      const receipt=await tx.get<{hash:string;value:PolicySourceApproval}>('source-command',request.commandId),digest=policyHash(request);
      if(receipt){if(receipt.hash!==digest)throw new ConflictException('response_policy_command_conflict');return {data:receipt.value};}
      const prior=await tx.get<PolicySourceApproval>('source-head',request.approvalId);
      if((prior?.revision??0)!==request.expectedRevision)throw new ConflictException('response_policy_revision_conflict');
      if(prior?.definition.registryIds.some(id=>!actor.allowed.has(id)))throw new ForbiddenException('response_policy_denied');
      if(!await this.topology.sourceLocationContext(actor.tenantId,definition.location,definition.registryIds,actor.actorId,actor.allowed))throw new ForbiddenException('response_policy_source_scope_unavailable');
      const fresh=await this.cuts(actor.tenantId,definition,tx.session);if(!fresh||fresh.scopeHash!==cuts.scopeHash||fresh.typeHash!==cuts.typeHash)throw new Error('response_policy_unavailable');
      const revision=request.expectedRevision+1,sourceId=`approved-source:${policyHash([actor.tenantId,request.approvalId,revision,definition,cuts.scopeHash,cuts.typeHash])}`;
      const value=PolicySourceApprovalSchema.parse({version:1,tenantId:actor.tenantId,approvalId:request.approvalId,revision,sourceId,definition,
        scopeHash:cuts.scopeHash,typeHash:cuts.typeHash,approvedBy:actor.actorId,approvedAt:Date.now()});
      await tx.append('source-revision',sourceId,value);await tx.put('source-head',request.approvalId,value);await tx.append('source-command',request.commandId,{hash:digest,value});return {data:value};
    });
  }
  async current(tenantId:string,sourceId:string,allowed:ReadonlySet<string>,session?:PolicyTransaction['session']){
    const workspace=await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId}).session(session??null).lean().exec();
    if(!workspace)return null;assertWorkspaceActive(workspace);
    const row=await this.rows.findOne({tenantId,policyId:partition(tenantId),kind:'source-revision',key:sourceId}).session(session??null).lean().exec();
    const parsed=PolicySourceApprovalSchema.safeParse(row?.data);if(!parsed.success)return null;const value=parsed.data;
    if(value.tenantId!==tenantId||value.sourceId!==sourceId||!value.definition.enabled||value.definition.maintenance!=='none'||value.definition.registryIds.some(id=>!allowed.has(id)))return null;
    const head=await this.rows.findOne({tenantId,policyId:partition(tenantId),kind:'source-head',key:value.approvalId}).session(session??null).lean().exec();
    if(!head||policyHash(head.data)!==policyHash(value))return null;
    if(session){const pinned=await this.rows.updateOne({_id:head._id,data:head.data},{$inc:{fence:1}},{session});if(pinned.matchedCount!==1)return null;}
    const cuts=await this.cuts(tenantId,value.definition,session);return cuts?.scopeHash===value.scopeHash&&cuts.typeHash===value.typeHash?value:null;
  }
  async allows(policy:ResponsePolicyV1,allowed:ReadonlySet<string>,requireProvider:boolean,tx?:PolicyTransaction){
    const visits=new Set<string>();
    for(const selector of policy.selectors.filter(item=>item.kind==='external_alert')){
      if(selector.ruleRevisions!==undefined||selector.predicateIndex!==undefined)return false;
      const current=await this.current(policy.tenantId,selector.sourceId,allowed,tx?.session);
      if(current?.definition.kind==='visit_state')visits.add(selector.id);
      if(!current||current.definition.siteId!==policy.location.siteId||policyHash(current.definition.location)!==policyHash(policy.location)||current.definition.domainClass!==selector.domainClass||
        selector.registryIds.some(id=>!current.definition.registryIds.includes(id))||requireProvider&&(!this.supports(current.definition.kind)||(current.definition.kind==='visit_state'&&(!policy.selectors.some(anchor=>anchor.kind==='rule')||policy.selectors.some(item=>item.registryIds.some(id=>!allowed.has(id)))))))return false;
    }
    return !requireProvider||visitPublicationSupported(policy,visits);
  }
  async monitors(payload:InternalMessage){
    requireInternalServiceToken(payload);const tenantId=ref.parse(payload.tenantId),data=[];
    const heads=await this.rows.find({tenantId,kind:'head','data.enabled':true}).limit(101).readConcern('majority').lean().exec();if(heads.length>100)throw new Error('coverage_monitor_bound');
    for(const row of heads){const head=row.data as Head;if(!Number.isSafeInteger(head.publishedRevision)||(head.publishedRevision??0)<=policyWithdrawalCutoff(head))continue;
      const revision=await this.rows.findOne({tenantId,policyId:row.policyId,kind:'revision',key:String(head.publishedRevision)}).readConcern('majority').lean().exec();
      const parsed=ResponsePolicyV1Schema.safeParse(revision?.data);if(!parsed.success||parsed.data.state!=='published')continue;const policy=parsed.data;
      if(policy.tenantId!==tenantId||policy.policyId!==row.policyId||policy.revision!==head.publishedRevision)continue;
      const membership=policy.location.kind==='named_location'?await this.rows.findOne({tenantId,policyId:policy.policyId,kind:'i3.location-membership',key:String(policy.revision)}).lean().exec():null;
      if(policy.location.kind==='named_location'&&(membership?.data as {policyHash?:string}|undefined)?.policyHash!==policyHash(policy))continue;
      if(!await this.topology.publishedSourceLocationCurrent?.(policy,(membership?.data as {location?:unknown}|undefined)?.location))continue;
      const allowed=new Set(policy.selectors.flatMap(selector=>selector.registryIds));
      for(const selector of policy.selectors.filter(value=>value.kind==='external_alert')){
        const approval=await this.current(tenantId,selector.sourceId,allowed);if(!approval||approval.definition.kind!=='coverage_observation'||approval.definition.domainClass!=='health'||
          policyHash(approval.definition.location)!==policyHash(policy.location)||selector.domainClass!=='health'||selector.registryIds.some(id=>!approval.definition.registryIds.includes(id)))continue;
        for(const registryId of selector.registryIds)data.push({version:1 as const,tenantId,policyId:policy.policyId,policyRevision:policy.revision,policyHash:policyHash(policy),sourceId:approval.sourceId,
          sourceRevision:approval.revision,sourceName:approval.definition.name,typeKey:approval.definition.typeKey,registryId,siteId:approval.definition.siteId,monitorRevision:policyHash(approval)});
      }
      const fresh=await this.rows.findOne({_id:row._id}).readConcern('majority').lean().exec();if(policyHash(fresh?.data)!==policyHash(row.data))throw new Error('coverage_monitor_policy_changed');
    }
    const unique=new Map(data.map(value=>[policyHash([value.tenantId,value.sourceId,value.registryId]),value]));return PolicyCoverageMonitorsResultSchema.parse({data:[...unique.values()]});
  }
  async definition(tenantId:string,sourceId:string,allowed:ReadonlySet<string>){return (await this.current(tenantId,sourceId,allowed))?.definition??null;}
  async manage(payload:Envelope){
    const actor=this.actor(payload,'alerts.types.configure'),request=PolicySourceManageRequestSchema.parse(payload.body),registryId=request.registryId;
    const workspace=await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId:actor.tenantId}).lean().exec();
    if(workspace)assertWorkspaceActive(workspace);
    const ids=request.registryIds??[registryId];if(ids.some(id=>!actor.allowed.has(id)))throw new ForbiddenException('response_policy_denied');
    const contexts=await Promise.all(ids.map(id=>this.topology.currentCameraContext(actor.tenantId,id)));
    const camera=contexts.find(value=>value?.registryId===registryId);
    if(!camera||contexts.some(value=>!value||value.siteId!==camera.siteId))throw new ForbiddenException('response_policy_denied');
    const rows=await this.rows.find({tenantId:actor.tenantId,policyId:partition(actor.tenantId),kind:'source-head','data.definition.registryIds':registryId}).limit(101).lean().exec();
    if(rows.length>100)throw new Error('response_policy_unavailable');
    const approvals:PolicySourceApproval[]=[];
    for(const row of rows){const parsed=PolicySourceApprovalSchema.safeParse(row.data);if(!parsed.success)throw new Error('response_policy_unavailable');
      const value=parsed.data;if(value.tenantId!==actor.tenantId||value.definition.registryIds.some(id=>!actor.allowed.has(id)))continue;
      if(await this.topology.sourceLocationContext(actor.tenantId,value.definition.location,value.definition.registryIds,actor.actorId,actor.allowed))approvals.push(value);
    }
    const candidates=await this.types.find({tenantId:actor.tenantId}).sort({_id:1}).limit(1001).lean().exec();
    if(candidates.length>1000)throw new Error('response_policy_unavailable');
    const types=[...new Set(candidates.map(value=>value.key))].flatMap(key=>{
      const selected=selectAlertTypeForScope(candidates.filter(value=>value.key===key),{cameraId:camera.registryId,siteId:camera.siteId,agentId:camera.agentId,zoneId:camera.zoneId,floorId:camera.floorId});
      const allEligible=contexts.every(value=>{if(!value)return false;const match=selectAlertTypeForScope(candidates.filter(row=>row.key===key),{cameraId:value.registryId,siteId:value.siteId,agentId:value.agentId,zoneId:value.zoneId,floorId:value.floorId});return Boolean(match&&match.enabled!==false&&!match.schedule);});
      return allEligible&&selected&&selected.label?.trim()?[{key,label:selected.label.trim()}]:[];
    });
    return PolicySourceManageResultSchema.parse({data:{approvals,types,providerAvailable:this.supports('coverage_observation')}});
  }
  async choices(payload:Envelope){
    const actor=this.actor(payload,'alerts.response_policies.read'),request=PolicySourceChoicesRequestSchema.parse(payload.body).registryId;
    if(!actor.allowed.has(request))throw new ForbiddenException('response_policy_denied');
    const rows=await this.rows.find({tenantId:actor.tenantId,policyId:partition(actor.tenantId),kind:'source-head','data.definition.registryIds':request}).limit(101).lean().exec();
    if(rows.length>100)throw new Error('response_policy_unavailable');const choices=[];
    for(const row of rows){const parsed=PolicySourceApprovalSchema.safeParse(row.data);if(!parsed.success)continue;
      const current=await this.current(actor.tenantId,parsed.data.sourceId,actor.allowed);if(!current)continue;
      if(!await this.topology.sourceLocationContext(actor.tenantId,current.definition.location,current.definition.registryIds,actor.actorId,actor.allowed))continue;
      choices.push({sourceId:current.sourceId,sourceRevision:String(current.revision),name:current.definition.name,kind:current.definition.kind,
        domainClass:current.definition.domainClass,siteId:current.definition.siteId,registryIds:current.definition.registryIds,location:current.definition.location,
        providerAvailable:this.supports(current.definition.kind)});}
    return {data:choices};
  }
}
