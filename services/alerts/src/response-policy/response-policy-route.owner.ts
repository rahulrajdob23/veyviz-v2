import type {PolicyNotificationTypes} from '../notification-decisions/policy-notification-types';
import type {ResponsePolicy} from '@veyviz/contracts/dist/response-policy-v2';
import {ForbiddenException} from '@nestjs/common';
import type {z} from 'zod';
import {PolicyRouteChoicesRequestSchema,PolicyRouteChoicesResponseSchema,PolicyRouteSaveRequestSchema,PolicyRouteSaveResponseSchema,PolicyDefaultRecipientsResponseSchema,PolicyLedgerChoicesResponseSchema} from '@veyviz/contracts/dist/response-policy-route-v1';
import {requireInternalServiceToken,type InternalMessage} from '../domains/internal-auth';
import {ref,policyHash,type ResponsePolicyV1} from './response-policy.contract';
import type {ResponsePolicyTopologyScope} from './response-policy.topology-scope';
import type {PolicyNotificationRoutes} from '../notification-decisions/policy-notification-routes';

type Envelope=InternalMessage&{actorId?:string;actorType?:string;permissionId?:string;allowedCameraIds?:string[];body:unknown};
export class ResponsePolicyRouteOwner{
  constructor(private readonly routes:PolicyNotificationRoutes,private readonly topology:ResponsePolicyTopologyScope,private readonly types?:PolicyNotificationTypes){}
  private async context(payload:Envelope,permissionId:'alerts.response_policies.read'|'alerts.response_policies.configure'){
    requireInternalServiceToken(payload);const tenantId=ref.parse(payload.tenantId);
    if(payload.actorType!=='user'||payload.permissionId!==permissionId||!ref.safeParse(payload.actorId).success||!Array.isArray(payload.allowedCameraIds)||payload.allowedCameraIds.length>1000)
      throw new ForbiddenException('response_policy_denied');
    return {tenantId,actorRef:ref.parse(payload.actorId),allowedCameraIds:new Set(payload.allowedCameraIds.map(id=>ref.parse(id)))};
  }
  private async scoped(policy:ResponsePolicy,stageId:string,scope:{tenantId:string;actorRef:string;allowedCameraIds:Set<string>},configure:boolean){
    if(policy.tenantId!==scope.tenantId||!policy.stages.some(stage=>stage.id===stageId))throw new ForbiddenException('response_policy_denied');
    const allowed=policy.schemaVersion==='responsePolicyV1'?
      await this.topology.allows({...policy,stages:policy.stages.map(stage=>({...stage,routeRefs:[]}))},scope.allowedCameraIds,configure,scope.actorRef):
      await this.topology.allowsV2({...policy,stages:policy.stages.map(stage=>({...stage,routeRefs:[]}))},scope.allowedCameraIds,configure,scope.actorRef,undefined,false);
    if(!allowed)throw new ForbiddenException('response_policy_denied');
    const location=policy.location.kind!=='named_location'?null:policy.schemaVersion==='responsePolicyV1'?
      await this.topology.namedLocationSnapshot(policy,scope.actorRef,scope.allowedCameraIds,configure):
      await this.topology.namedLocationSnapshot(policy,scope.actorRef,scope.allowedCameraIds,configure,undefined,false);
    if(policy.location.kind==='named_location'&&!location)throw new ForbiddenException('response_policy_denied');
    const registryIds=[...new Set(policy.selectors.flatMap(selector=>selector.registryIds))].sort(),typeKeys=new Set<string>(),purposes=new Set<ResponsePolicyV1['selectors'][number]['domainClass']>();
    for(const registryId of registryIds){
      const catalog=policy.selectors.some(selector=>selector.registryIds.includes(registryId)&&selector.kind==='rule')?await this.topology.catalog(scope.tenantId,registryId):null;
      for(const selector of policy.selectors.filter(selector=>selector.registryIds.includes(registryId))){
        if(selector.kind==='alert_type'){typeKeys.add(selector.sourceId);purposes.add(selector.domainClass);continue;}
        if(selector.kind==='external_alert'){if(policy.schemaVersion!=='responsePolicyV1')throw new Error('notification_policy_route_unavailable');const approved=await this.topology.currentSourceDefinition(policy,selector.sourceId,scope.allowedCameraIds);
          if(!approved||approved.domainClass!==selector.domainClass)throw new Error('notification_policy_route_unavailable');
          typeKeys.add(approved.typeKey);purposes.add(approved.domainClass);continue;}
        if(selector.kind==='ledger_overdue'){if(selector.domainClass!=='operational'||!['ledger-deadline:acceptance','ledger-deadline:attendance'].includes(selector.sourceId)||!policy.selectors.some(parent=>parent.kind==='rule'&&parent.registryIds.includes(registryId)))throw new Error('notification_policy_route_unavailable');purposes.add('operational');continue;}
        if(selector.kind!=='rule'||!catalog)throw new Error('notification_policy_route_unavailable');
        const matches=catalog.drawings.filter(drawing=>location?location.members.some(member=>member.registryId===registryId&&member.geometryId===drawing.geometryId&&member.geometryRevisionId===drawing.geometryRevisionId&&member.geometryHash===drawing.geometryHash&&member.calibrationVersion===drawing.calibrationVersion):
          drawing.geometryId===policy.location.id&&drawing.geometryRevisionId===policy.location.revision)
          .flatMap(drawing=>drawing.rules.filter(rule=>rule.ruleId===selector.sourceId&&selector.ruleRevisions?.includes(rule.ruleRevisionId)));
        if(matches.length!==1||!matches[0].alertTypeKey||matches[0].predicates.filter(predicate=>predicate.predicateIndex===(selector.predicateIndex??0)&&predicate.predicate.purpose===selector.domainClass).length!==1)
          throw new Error('notification_policy_route_unavailable');
        typeKeys.add(matches[0].alertTypeKey);purposes.add(selector.domainClass);
      }
    }
    if(policy.notifications){if(!this.types)throw new Error('notification_policy_route_unavailable');
      const stage=policy.stages.find(item=>item.id===stageId)!;
      if(!await this.types.resolve(policy.tenantId,registryIds,policy.notifications.responseTypeKey,stage.severity))throw new Error('notification_policy_route_unavailable');
      typeKeys.clear();typeKeys.add(policy.notifications.responseTypeKey);}
    if(!registryIds.length||!typeKeys.size||!purposes.size)throw new Error('notification_policy_route_unavailable');
    return {registryIds,typeKeys:[...typeKeys].sort(),purposes:[...purposes].sort()};
  }
  async choices(payload:Envelope){
    const scope=await this.context(payload,'alerts.response_policies.read'),request=PolicyRouteChoicesRequestSchema.parse(payload.body);
    const selected=await this.scoped(request.policy,request.stageId,scope,false),owned=await this.routes.configurationChoices(scope.tenantId,request.policy.policyId,request.stageId,scope.allowedCameraIds);
    const result=PolicyRouteChoicesResponseSchema.parse({data:{tenantId:scope.tenantId,policyId:request.policy.policyId,stageId:request.stageId,...selected,
      routingRevision:owned.routingRevision,recipients:owned.recipients.map(({principalId:_principal,...recipient})=>recipient),routes:owned.routes},runtimeAvailable:false});
    if(!this.types)return result;
    const severity=request.policy.stages.find(stage=>stage.id===request.stageId)!.severity;
    const notificationTypes=await this.types.choices(scope.tenantId,selected.registryIds,scope.allowedCameraIds,severity);
    return {...result,data:{...result.data,notificationTypes}};
  }
  async ledgerChoices(payload:Envelope){
    const scope=await this.context(payload,'alerts.response_policies.configure'),request=PolicyRouteChoicesRequestSchema.parse(payload.body),policy=request.policy;
    const selected=await this.scoped(policy,request.stageId,scope,false);
    const items:z.infer<typeof PolicyLedgerChoicesResponseSchema>['data']['items']=[];
    if(policy.schemaVersion==='responsePolicyV2'||policy.selectors.length>=8)return PolicyLedgerChoicesResponseSchema.parse({data:{tenantId:scope.tenantId,policyId:policy.policyId,stageId:request.stageId,items}});
    const anchors=[...new Set(policy.selectors.filter(selector=>selector.kind==='rule').flatMap(selector=>selector.registryIds))];
    let probeId='ledger-choice-probe';while(policy.selectors.some(selector=>selector.id===probeId))probeId+='x';
    for(const registryId of anchors){
      if(!scope.allowedCameraIds.has(registryId)||!selected.registryIds.includes(registryId))throw new ForbiddenException('response_policy_denied');
      const catalog=await this.topology.catalog(scope.tenantId,registryId);
      for(const [sourceId,description] of [['ledger-deadline:acceptance','Missed acceptance'],['ledger-deadline:attendance','Missed attendance']] as const){
        if(policy.selectors.some(selector=>selector.kind==='ledger_overdue'&&selector.sourceId===sourceId&&selector.registryIds.includes(registryId)))continue;
        const candidate={...policy,selectors:[...policy.selectors,{id:probeId,kind:'ledger_overdue' as const,sourceId,domainClass:'operational' as const,registryIds:[registryId]}],stages:policy.stages.map(stage=>({...stage,routeRefs:[]}))};
        if(!await this.topology.allows(candidate,scope.allowedCameraIds,false,scope.actorRef))continue;
        const providerAvailable=await this.topology.allows(candidate,scope.allowedCameraIds,true,scope.actorRef);
        items.push({sourceId,registryId,label:`${description} · ${catalog.camera.name}`,providerAvailable});
      }
    }
    return PolicyLedgerChoicesResponseSchema.parse({data:{tenantId:scope.tenantId,policyId:policy.policyId,stageId:request.stageId,items}});
  }
  async defaultRecipients(payload:Envelope){
    const scope=await this.context(payload,'alerts.response_policies.configure'),request=PolicyRouteChoicesRequestSchema.parse(payload.body),policy=request.policy;
    if(policy.notifications?.mode!=='alert_type_defaults'||!this.types)throw new ForbiddenException('response_policy_denied');
    const selected=await this.scoped(policy,request.stageId,scope,true),stage=policy.stages.find(item=>item.id===request.stageId)!;
    const defaults=await this.types.resolve(policy.tenantId,selected.registryIds,policy.notifications.responseTypeKey,stage.severity);if(!defaults)throw new Error('notification_policy_route_unavailable');
    const data=await this.routes.defaultRecipientLabels(scope.tenantId,policy,request.stageId,defaults);
    const after=await this.types.resolve(policy.tenantId,selected.registryIds,policy.notifications.responseTypeKey,stage.severity);
    if(!after||policyHash(defaults)!==policyHash(after)||policyHash(await this.scoped(policy,request.stageId,scope,true))!==policyHash(selected))throw new Error('notification_policy_route_unavailable');
    return PolicyDefaultRecipientsResponseSchema.parse({data:{tenantId:scope.tenantId,policyId:policy.policyId,stageId:stage.id,...data}});
  }
  async save(payload:Envelope){
    const scope=await this.context(payload,'alerts.response_policies.configure'),request=PolicyRouteSaveRequestSchema.parse(payload.body);
    const selected=await this.scoped(request.policy,request.stageId,scope,true),configuration=request.configuration;
    if(JSON.stringify([...configuration.registryIds].sort())!==JSON.stringify(selected.registryIds)||configuration.typeKeys.some(type=>!selected.typeKeys.includes(type))||configuration.purposes.some(purpose=>!selected.purposes.includes(purpose)))
      throw new ForbiddenException('response_policy_denied');
    return PolicyRouteSaveResponseSchema.parse({data:await this.routes.saveConfiguration(payload,request.policy,request.stageId,configuration,request.expectedRevision,request.expectedRoutingRevision),runtimeAvailable:false});
  }
}
