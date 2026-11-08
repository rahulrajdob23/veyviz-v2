import {SourceActionableV1Schema} from '../notification-decisions/notification-decisions.contract';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {PolicyLocationV1Schema} from '@veyviz/contracts/dist/policy-location-v1';
import {visitPublicationSupported} from '@veyviz/contracts/dist/visit-publication-guard-v1';
import type {NotificationRuntime} from '../notification-decisions/notification-runtime';
import {isVisitRuntimeCapability} from '../notification-decisions/visit-runtime-capability';
import {PolicyCoverageMonitorsResultSchema} from '@veyviz/contracts/dist/policy-coverage-observation-v1';
import {ResponsePolicyV1Schema,policyWithdrawalCutoff,type Head} from './response-policy.contract';
import {ConflictException,ForbiddenException} from '@nestjs/common';
import type {Connection,Model,ClientSession} from 'mongoose';
import {PolicySourceApprovalSchema,PolicySourceSaveRequestSchema,PolicySourceChoicesRequestSchema,PolicySourceManageRequestSchema,PolicySourceManageResultSchema,type PolicySourceApproval} from '@veyviz/contracts/dist/response-policy-source-approval-v1';
import {scoreAlertTypeScope,selectAlertTypeForScope} from '@veyviz/shared/dist/domain/alert-type-scope';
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
type GenericEventCapability={supportsAlertType(input:{tenantId:string;registryId:string;siteId:string;typeKey:string}):boolean};
type WatchlistSelectionScope={tenantId:string;registryId:string;occurrenceId:string;receiptHash:string;parentAlertHash:string;typeKey:string;sourceFactId:string};
type CameraContext=NonNullable<Awaited<ReturnType<ResponsePolicyTopologyScope['currentCameraContext']>>>;
type WatchlistSelectorPreflight={selectorId:string;sourceId:string;approval?:PolicySourceApproval;contexts?:CameraContext[]};
type WatchlistPolicyPreflight={policy:ResponsePolicyV1;headData:unknown;membershipData?:unknown;selectors:WatchlistSelectorPreflight[]};
type WatchlistPreflight={scope:WatchlistSelectionScope;catalogHash:string;policies:WatchlistPolicyPreflight[]};

const partition=(tenantId:string)=>`i3-source-approval:${policyHash(tenantId)}`;
const validTypeScope=(scope:AlertTypeEntity['scope'])=>scope===undefined||!!scope&&typeof scope==='object'&&!Array.isArray(scope)&&
  Object.entries(scope).every(([key,value])=>['siteIds','agentIds','floorIds','zoneIds','cameraIds'].includes(key)&&
    Array.isArray(value)&&value.every(item=>ref.safeParse(item).success));
const typeSemanticRevision=(type:AlertTypeEntity)=>policyHash({id:type.id,key:type.key,category:type.category,
  thresholds:type.thresholds,defaultSeverity:type.defaultSeverity,isDefault:type.isDefault,scope:type.scope,schedule:type.schedule,
  alertTags:type.alertTags,enabled:type.enabled,notifications:type.notifications,policyOwner:type.policyOwner});
export class ResponsePolicySourceOwner {
  private visitRuntime?:NotificationRuntime;
  private readonly watchlistPreflights=new WeakMap<object,WatchlistPreflight>();
  bindVisitRuntime(runtime:NotificationRuntime){if(this.visitRuntime&&this.visitRuntime!==runtime)throw new Error('visit_runtime_owner_conflict');this.visitRuntime=runtime;}
  private supports(kind:PolicySourceApproval['definition']['kind']){if(kind!=='visit_state')return this.provider?.supports(kind)===true;const capability=this.visitRuntime?.visitSourceCapability();return isVisitRuntimeCapability(capability)&&capability.supportsVisitSource();}
  private readonly rows:Model<ResponsePolicyRecord<unknown>>;private readonly types:Model<AlertTypeEntity>;private readonly store:MongoResponsePolicyStore;
  constructor(private readonly connection:Connection,private readonly topology:Pick<ResponsePolicyTopologyScope,'currentCameraContext'|'sourceLocationContext'>&Partial<Pick<ResponsePolicyTopologyScope,'bindExternalSources'|'bindCatalogTypes'|'publishedSourceLocationCurrent'>>,private readonly provider?:Provider,private readonly genericEventCapability?:GenericEventCapability){
    this.rows=connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);this.types=connection.model<AlertTypeEntity>(AlertTypeEntity.name);this.store=new MongoResponsePolicyStore(connection);this.topology.bindExternalSources?.(this);this.topology.bindCatalogTypes?.(this);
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
  /** Remote owner reads happen only before the SOURCE transaction. */
  async prepareWatchlistSelection(scope:WatchlistSelectionScope){
    for(const value of [scope.tenantId,scope.registryId,scope.occurrenceId,scope.typeKey,scope.sourceFactId])ref.parse(value);
    if(!/^[a-f0-9]{64}$/.test(scope.receiptHash)||!/^[a-f0-9]{64}$/.test(scope.parentAlertHash))throw new Error('watchlist_selection_unavailable');
    const heads=await this.rows.find({tenantId:scope.tenantId,kind:'head'}).sort({policyId:1}).limit(1001).lean().exec();if(heads.length>1000)throw new Error('watchlist_selection_unavailable');
    const catalogHash=policyHash(heads.map(row=>[row.policyId,row.key,row.data])),policies:WatchlistPolicyPreflight[]=[];
    for(const row of heads){const head=row.data as Head;if(row.key!=='head'||!head||typeof head.enabled!=='boolean'||!Number.isSafeInteger(head.revision))throw new Error('watchlist_selection_unavailable');
      if(!head.enabled||!head.publishedRevision||head.publishedRevision<=policyWithdrawalCutoff(head))continue;
      const raw=await this.rows.findOne({tenantId:scope.tenantId,policyId:row.policyId,kind:'revision',key:String(head.publishedRevision)}).lean().exec();const parsed=ResponsePolicyV1Schema.safeParse(raw?.data);
      if(!parsed.success||parsed.data.tenantId!==scope.tenantId||parsed.data.policyId!==row.policyId||parsed.data.revision!==head.publishedRevision||parsed.data.state!=='published')throw new Error('watchlist_selection_unavailable');
      const policy=parsed.data,selectors=policy.selectors.filter(value=>value.kind==='external_alert'&&value.registryIds.includes(scope.registryId));if(!selectors.length)continue;
      const membership=policy.location.kind==='named_location'?await this.rows.findOne({tenantId:scope.tenantId,policyId:policy.policyId,kind:'i3.location-membership',key:String(policy.revision)}).lean().exec():null;
      const allowed=new Set(policy.selectors.flatMap(value=>value.registryIds));let locationCurrent=false;
      try{if(policy.location.kind==='camera'){const context=await this.topology.currentCameraContext(scope.tenantId,scope.registryId);locationCurrent=!!context&&policy.location.id===context.registryId&&policy.location.siteId===context.siteId&&policy.location.revision===`camera-scope:${ruleEpisodeHash(context)}`;}
        else locationCurrent=await this.topology.publishedSourceLocationCurrent?.(policy,(membership?.data as {location?:unknown}|undefined)?.location)===true;}catch{/* unavailable is held per policy */}
      const selections:WatchlistSelectorPreflight[]=[];
      for(const selector of selectors){let approval:PolicySourceApproval|null=null,contexts:CameraContext[]|undefined;
        try{const current=await this.current(scope.tenantId,selector.sourceId,allowed);if(locationCurrent&&current&&current.definition.kind==='watchlist_match'&&current.definition.typeKey===scope.typeKey&&current.definition.domainClass===selector.domainClass&&current.definition.registryIds.includes(scope.registryId)&&selector.registryIds.every(id=>current.definition.registryIds.includes(id))&&policyHash(current.definition.location)===policyHash(policy.location)){
          const cut=await this.cuts(scope.tenantId,current.definition);if(cut&&cut.scopeHash===current.scopeHash&&cut.typeHash===current.typeHash){const verified=cut.contexts.filter((value):value is CameraContext=>value!==null);if(verified.length===cut.contexts.length){approval=current;contexts=verified;}}}
        }catch{/* unavailable is held for this selector */}
        selections.push({selectorId:selector.id,sourceId:selector.sourceId,...(approval&&contexts?{approval,contexts}:{})});
      }
      policies.push({policy,headData:row.data,...(membership?{membershipData:membership.data}:{}),selectors:selections.sort((a,b)=>a.selectorId.localeCompare(b.selectorId))});
    }
    const capability=Object.freeze({});this.watchlistPreflights.set(capability,structuredClone({scope,catalogHash,policies}));return capability;
  }
  /** Only a capability issued by this owner can append scoped, fail-closed selection evidence. */
  async recordWatchlistSelectionInSession(session:ClientSession,scope:WatchlistSelectionScope,capability:object,catalogHash:string,rawFact:unknown){
    const prepared=this.watchlistPreflights.get(capability),fact=SourceActionableV1Schema.safeParse(rawFact);
    if(!prepared||!session.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient()||policyHash(prepared.scope)!==policyHash(scope)||prepared.catalogHash!==catalogHash||!fact.success||fact.data.id!==scope.sourceFactId||fact.data.tenantId!==scope.tenantId||fact.data.registryId!==scope.registryId||fact.data.eventId!==scope.occurrenceId||fact.data.typeKey!==scope.typeKey||fact.data.origin?.receiptHash!==scope.receiptHash||fact.data.origin?.parentAlertHash!==scope.parentAlertHash)throw new Error('watchlist_selection_unavailable');
    const sourceFactHash=ruleEpisodeHash(fact.data);
    for(const item of prepared.policies){const policy=item.policy,head=await this.rows.findOne({tenantId:scope.tenantId,policyId:policy.policyId,kind:'head',key:'head'}).session(session).lean().exec(),revision=await this.rows.findOne({tenantId:scope.tenantId,policyId:policy.policyId,kind:'revision',key:String(policy.revision)}).session(session).lean().exec();
      let policyCurrent=!!head&&!!revision&&head.data!==undefined&&revision.data!==undefined&&item.headData!==undefined&&policyHash(head.data)===policyHash(item.headData)&&policyHash(revision.data)===policyHash(policy);
      if(policyCurrent&&policy.location.kind==='named_location'){
        const membership=await this.rows.findOne({tenantId:scope.tenantId,policyId:policy.policyId,kind:'i3.location-membership',key:String(policy.revision)}).session(session).lean().exec();
        const data=membership?.data as {tenantId?:unknown;policyId?:unknown;policyRevision?:unknown;policyHash?:unknown;location?:unknown}|undefined,location=PolicyLocationV1Schema.safeParse(data?.location);
        if(!membership||membership.data===undefined||item.membershipData===undefined||policyHash(membership.data)!==policyHash(item.membershipData)||data?.tenantId!==scope.tenantId||data.policyId!==policy.policyId||data.policyRevision!==policy.revision||data.policyHash!==policyHash(policy)||!location.success||!location.data.enabled||location.data.tenantId!==scope.tenantId||location.data.locationId!==policy.location.id||location.data.siteId!==policy.location.siteId||location.data.revisionId!==policy.location.revision||!location.data.members.some(member=>member.registryId===scope.registryId))policyCurrent=false;
        else{const {payloadHash,revisionId,...body}=location.data;if(ruleEpisodeHash(body)!==payloadHash||revisionId!==`policy-location-revision:${payloadHash}`)policyCurrent=false;const fenced=await this.rows.updateOne({_id:membership._id,data:membership.data},{$inc:{fence:1}},{session}).exec();policyCurrent=policyCurrent&&fenced.matchedCount===1;}
      }
      if(policyCurrent&&head){const fenced=await this.rows.updateOne({_id:head._id,data:head.data},{$inc:{fence:1}},{session}).exec();policyCurrent=fenced.matchedCount===1;}
      const selectors:Array<{selectorId:string;sourceId:string;sourceSelection:'eligible'|'unavailable';status:'held';reason:string;approval?:PolicySourceApproval}>=[];
      for(const entry of item.selectors){let current=policyCurrent&&!!entry.approval&&!!entry.contexts;const approval=entry.approval,contexts=entry.contexts;
        if(current&&approval&&contexts){const headRow=await this.rows.findOne({tenantId:scope.tenantId,policyId:partition(scope.tenantId),kind:'source-head',key:approval.approvalId}).session(session).lean().exec(),revisionRow=await this.rows.findOne({tenantId:scope.tenantId,policyId:partition(scope.tenantId),kind:'source-revision',key:approval.sourceId}).session(session).lean().exec();
          current=!!headRow&&!!revisionRow&&headRow.data!==undefined&&revisionRow.data!==undefined&&policyHash(headRow.data)===policyHash(approval)&&policyHash(revisionRow.data)===policyHash(approval)&&policyHash([contexts,approval.definition.location])===approval.scopeHash;
          if(current){const typeRows=await this.types.find({tenantId:scope.tenantId,key:approval.definition.typeKey}).sort({_id:1}).session(session).lean().exec();const selected=contexts.map(camera=>selectAlertTypeForScope(typeRows,{cameraId:camera.registryId,siteId:camera.siteId,agentId:camera.agentId,zoneId:camera.zoneId,floorId:camera.floorId}));
            current=selected.every(type=>!!type&&type.enabled!==false&&!type.schedule)&&policyHash(selected.map(type=>({id:type?.id,key:type?.key,enabled:type?.enabled,scope:type?.scope,policyOwner:type?.policyOwner,policyRevision:type?.policyRevision})))===approval.typeHash;
            if(current){for(const type of selected){const fenced=await this.types.collection.updateOne({_id:type!._id,tenantId:scope.tenantId,key:approval.definition.typeKey,enabled:{$ne:false}},{$inc:{i3SourceApprovalFence:1}},{session});if(fenced.matchedCount!==1){current=false;break;}}}
          }
          if(current&&headRow){const fenced=await this.rows.updateOne({_id:headRow._id,data:headRow.data},{$inc:{fence:1}},{session}).exec();current=fenced.matchedCount===1;}
        }
        selectors.push({selectorId:entry.selectorId,sourceId:entry.sourceId,sourceSelection:current?'eligible':'unavailable',status:'held',reason:current?'external_source_time_unavailable':'watchlist_source_approval_unavailable',...(approval?{approval}: {})});
      }
      const data={version:1,tenantId:scope.tenantId,registryId:scope.registryId,occurrenceId:scope.occurrenceId,sourceFactId:scope.sourceFactId,sourceFactHash,receiptHash:scope.receiptHash,parentAlertHash:scope.parentAlertHash,policyId:policy.policyId,policyRevision:policy.revision,policyHash:policyHash(policy),policySnapshot:policy,selectors};
      const key=policyHash([scope.occurrenceId,policy.policyId,policy.revision]),filter={tenantId:scope.tenantId,policyId:`i4-tenant:${ruleEpisodeHash(scope.tenantId)}`,kind:'i4.watchlist-source-selection',key},existing=await this.rows.findOne(filter).session(session).lean().exec();
      if(existing){if(policyHash(existing.data)!==policyHash(data))throw new ConflictException('watchlist_selection_conflict');}else await this.rows.create([{...filter,data}],{session});
    }
  }

  releaseWatchlistSelection(capability:object){this.watchlistPreflights.delete(capability);}

  async definition(tenantId:string,sourceId:string,allowed:ReadonlySet<string>){return (await this.current(tenantId,sourceId,allowed))?.definition??null;}
  async catalogTypeChoices(payload:Envelope){
    const actor=this.actor(payload,'alerts.response_policies.read'),registryId=PolicySourceChoicesRequestSchema.parse(payload.body).registryId;
    const result=await this.catalogTypesForScope(actor,registryId);
    return {data:result.data};
  }
  private async catalogTypesForScope(actor:{tenantId:string;actorId:string;allowed:ReadonlySet<string>},registryId:string,session?:ClientSession,keys?:ReadonlySet<string>){
    if(!actor.allowed.has(registryId))throw new ForbiddenException('response_policy_denied');
    const camera=await this.topology.currentCameraContext(actor.tenantId,registryId);
    if(!camera||camera.tenantId!==actor.tenantId||camera.registryId!==registryId)throw new ForbiddenException('response_policy_denied');
    const location={kind:'camera' as const,id:registryId,siteId:camera.siteId,revision:`camera-scope:${ruleEpisodeHash(camera)}`};
    if(!await this.topology.sourceLocationContext(actor.tenantId,location,[registryId],actor.actorId,actor.allowed))throw new ForbiddenException('response_policy_denied');
    const query=this.types.find({tenantId:actor.tenantId,...(keys?{key:{$in:[...keys]}}:{})}).sort({_id:1});
    const rows=await (session?query.session(session):query).limit(1001).lean().exec();
    if(rows.length>1000)throw new Error('response_policy_unavailable');
    const context={cameraId:camera.registryId,siteId:camera.siteId,agentId:camera.agentId,zoneId:camera.zoneId,floorId:camera.floorId};
    for(const row of rows)if(row.tenantId!==actor.tenantId||!ref.safeParse(row.key).success||!validTypeScope(row.scope))throw new Error('response_policy_unavailable');
    const selectedTypes:typeof rows=[];
    const data=[...new Set(rows.map(row=>row.key))].sort().flatMap(key=>{
      const candidates=rows.filter(row=>row.key===key),scored=candidates.map(row=>scoreAlertTypeScope(row.scope,context));
      const best=Math.max(...scored);if(best<0)return [];
      if(scored.filter(score=>score===best).length!==1)throw new Error('response_policy_unavailable');
      const selected=selectAlertTypeForScope(candidates,context);
      if(!selected||!selected.label?.trim()||!['operational','suspicious'].includes(selected.category)||
        (selected.enabled!==undefined&&typeof selected.enabled!=='boolean'))throw new Error('response_policy_unavailable');
      const enabled=selected.enabled!==false;
      const available=enabled&&!selected.schedule&&this.genericEventCapability?.supportsAlertType({tenantId:actor.tenantId,registryId,siteId:camera.siteId,typeKey:key})===true;
      const unavailableReason=!enabled?'alert_type_disabled':selected.schedule?'alert_type_schedule_unavailable':available?undefined:'generic_event_receiver_unavailable';
      selectedTypes.push(selected);
      return [{kind:'alert_type' as const,sourceId:key,sourceRevision:typeSemanticRevision(selected),name:selected.label.trim(),
        domainClass:selected.category==='operational'?'operational' as const:'security' as const,siteId:camera.siteId,registryIds:[registryId],enabled,
        providerAvailable:available,...(unavailableReason?{unavailableReason}:{})}];
    });
    const fresh=await this.topology.currentCameraContext(actor.tenantId,registryId);
    if(!fresh||policyHash(fresh)!==policyHash(camera)||!await this.topology.sourceLocationContext(actor.tenantId,location,[registryId],actor.actorId,actor.allowed))throw new ForbiddenException('response_policy_denied');
    return {data,selectedTypes};
  }
  /** Read access retains stale/disabled type meaning; publication requires the exact current configuration. */
  async allowsCatalogTypes(policy:ResponsePolicyV2,allowed:ReadonlySet<string>,requireProvider:boolean,actorId:string,tx?:PolicyTransaction,requireCurrent=requireProvider){
    const selectors=policy.selectors.filter(selector=>selector.kind==='alert_type');
    if(!selectors.length)return true;
    if(!ref.safeParse(actorId).success||selectors.some(selector=>selector.registryIds.some(id=>!allowed.has(id))))return false;
    if(tx&&(!tx.session?.inTransaction()||Reflect.get(tx.session,'client')!==this.connection.getClient()))return false;
    if(tx)await touchActiveAlertsTenant(this.connection,tx.session!,policy.tenantId);
    for(const registryId of [...new Set(selectors.flatMap(selector=>selector.registryIds))]){
      const selected=selectors.filter(selector=>selector.registryIds.includes(registryId));
      const current=await this.catalogTypesForScope({tenantId:policy.tenantId,actorId,allowed},registryId,tx?.session,new Set(selected.map(selector=>selector.sourceId)));
      for(const selector of selected){
        const matches=current.data.filter(type=>type.sourceId===selector.sourceId),type=matches[0];
        if(matches.length!==1||type.siteId!==policy.location.siteId||requireCurrent&&(!type.enabled||type.sourceRevision!==selector.sourceRevision||type.domainClass!==selector.domainClass)||requireProvider&&!type.providerAvailable)return false;
      }
      if(tx)for(const type of current.selectedTypes){
        const touched=await this.types.collection.updateOne({_id:type._id,tenantId:policy.tenantId,key:type.key},{$inc:{i3SourceApprovalFence:1}},{session:tx.session});
        if(touched.matchedCount!==1)return false;
      }
    }
    return true;
  }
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
