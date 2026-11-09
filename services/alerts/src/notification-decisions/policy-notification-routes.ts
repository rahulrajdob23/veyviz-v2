import {resolutionCurrentInSession} from './policy-resolution-capture';
import type {PolicyNotificationTypes} from './policy-notification-types';
import {responsePolicyOccasion} from './policy-notification-occasions';
import {normalizeRecipientContact} from '@veyviz/shared/dist/domain/notification-recipient';
import {z} from 'zod';
import type {ClientSession,Connection,Model} from 'mongoose';
import {hashDeliveryRecipient} from '@veyviz/shared/dist/domain/delivery-outbox-hash';
import {requireInternalServiceToken,type InternalMessage} from '../domains/internal-auth';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {PolicyFactSchema,policyHash,policyWithdrawalCutoff,type CaseState,type Head,type PolicyFact,type PolicyTransaction,type ResponsePolicyV1} from '../response-policy/response-policy.contract';
import {ResponsePolicySchema,type ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {isV2NativeNoEffectShape} from '../response-policy/response-policy-v2-native-shape';
import {PolicyActionableCapture} from './policy-actionable-capture';
import type {NotificationRoutingService} from '../services/notification-routing.service';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {ActionableFactSchema,ClosedOccurrenceSchema,occurrenceId,reasonDigest,type ClosedOccurrence,type Recipient,type RecipientCut,type RecipientOwner,type NotificationTransaction} from './notification-decisions.contract';
import {PolicyProgressIdentitySchema} from './configured-policy-progress';
import {SOURCE_COMPLETION_KIND,SourceProducerCompletionSchema,sourceControlPolicyId} from './source-owner/notification-source-owner.contract';
import {CatalogEventBindingSchema,CATALOG_EVENT_BINDING_KIND} from './source-owner/catalog-event-binding';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import type {NotificationRecipientAuthority} from './notification-recipient-authority';
import {PolicyNotificationRouteSchema as PolicyRouteDataSchema,PolicyRouteConfigurationSchema,type PolicyNotificationRoute} from '@veyviz/contracts/dist/response-policy-route-v1';
export type {PolicyNotificationRoute} from '@veyviz/contracts/dist/response-policy-route-v1';

const ref=z.string().trim().min(1).max(200),integer=z.number().int().nonnegative().safe();
const unique=(values:string[])=>new Set(values).size===values.length;
export const policyRouteRef=(tenantId:string,policyId:string,stageId:string,recipientId:string)=>`i4-policy-route:${ruleEpisodeHash([tenantId,policyId,stageId,recipientId])}`;
export const PolicyNotificationRouteSchema=PolicyRouteDataSchema.refine(value=>value.routeRef===policyRouteRef(value.tenantId,value.policyId,value.stageId,value.recipientId));
export function policyRouteQuietHoursOpen(route:PolicyNotificationRoute,now:number){
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:route.quietHours.timezone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const value=(type:string)=>parts.find(part=>part.type===type)?.value;
  const day=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(value('weekday')??''),minute=Number(value('hour'))*60+Number(value('minute'));
  if(day<0||!Number.isFinite(minute))return false;
  return !route.quietHours.blocked.some(window=>window.day===day&&minute>=window.startMinute&&minute<window.endMinute);
}
const unavailable=()=>new Error('notification_policy_route_unavailable');
const bodyHash=(cut:ClosedOccurrence)=>ruleEpisodeHash({trigger:cut.trigger,reasonCut:cut.reasonCut,reasons:cut.reasons});
type Proof={until:number;cutHash:string;contextsHash:string;sourceCut?:ClosedOccurrence;sourceRecipients?:RecipientCut;version:{tenantId:string;routingAuthorityRef:string;routingRevision:number}};

/** Separate policy consent owner. SOURCE subscription fields are never read here. */
export class PolicyNotificationRoutes implements RecipientOwner{
  private readonly rows:Model<ResponsePolicyRecord>;private readonly policies:MongoResponsePolicyStore;
  private readonly proofs=new Map<string,Proof>();
  constructor(private readonly connection:Connection,private readonly routing:NotificationRoutingService,private readonly iam:NotificationRecipientAuthority,
    private readonly source:Pick<MongoNotificationSourceOwner,'readCurrentInSession'|'readRetainedGenericInSession'>,private readonly sourceRecipients?:RecipientOwner,private readonly typeDefaults?:PolicyNotificationTypes){
    this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);this.policies=new MongoResponsePolicyStore(connection);
  }
  private routeScope(tenantId:string,routeRef:string){return {tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.policy-route',key:routeRef};}
  /** Internal owner configuration only; no RPC/controller is mounted by this change. */
  async save(payload:InternalMessage&{actorId?:string;actorType?:string;permissionId?:string;allowedCameraIds?:string[]},raw:unknown,expectedRevision:number,expectedRoutingRevision?:number){
    requireInternalServiceToken(payload);const route=PolicyNotificationRouteSchema.parse(raw);
    if(payload.tenantId!==route.tenantId||payload.actorType!=='user'||payload.permissionId!=='alerts.response_policies.configure'||!ref.safeParse(payload.actorId).success||
      !Array.isArray(payload.allowedCameraIds)||route.registryIds.some(id=>!payload.allowedCameraIds!.includes(id))||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||route.revision!==expectedRevision+1)throw unavailable();
    const book=await this.routing.readVersioned(route.tenantId),items=book?.recipients.filter(item=>item.id===route.recipientId)??[];
    if(!book||(route.enabled&&route.consent==='opted_in'&&(items.length!==1||items[0].i4Binding?.principalId!==route.principalId||items[0].i4Binding.consent!=='opted_in')))throw unavailable();
    if(expectedRoutingRevision!==undefined&&book.routingRevision!==expectedRoutingRevision)throw new Error('notification_policy_route_conflict');
    return this.policies.transaction(route.tenantId,route.policyId,async tx=>{
      if(!await this.routing.assertVersionInSession(tx.session!,book))throw unavailable();
      const scope=this.routeScope(route.tenantId,route.routeRef),old=await this.rows.findOne(scope).session(tx.session!).lean().exec();
      if(old?.data?.revision===route.revision&&ruleEpisodeHash(old.data)===ruleEpisodeHash(route)){
        const audit=await tx.get<{actorId:string;routeHash:string}>('i4.policy-route-audit',`${route.routeRef}:${route.revision}`);
        if(audit&&audit.actorId===payload.actorId&&audit.routeHash===ruleEpisodeHash(route))return {routeRef:route.routeRef,revision:route.revision};
      }
      if((old?.data?.revision??0)!==expectedRevision)throw new Error('notification_policy_route_conflict');
      await this.rows.updateOne(scope,{$set:{data:route}},{upsert:true,session:tx.session}).exec();
      await tx.append('i4.policy-route-audit',`${route.routeRef}:${route.revision}`,{actorId:payload.actorId,routeHash:ruleEpisodeHash(route),at:Date.now()});return {routeRef:route.routeRef,revision:route.revision};
    });
  }
  async saveConfiguration(payload:Parameters<PolicyNotificationRoutes['save']>[0],policy:ResponsePolicyV1|ResponsePolicyV2,stageId:string,raw:unknown,expectedRevision:number,expectedRoutingRevision:number){
    const configuration=PolicyRouteConfigurationSchema.parse(raw),book=await this.routing.readVersioned(policy.tenantId);
    if(!book||book.routingRevision!==expectedRoutingRevision)throw new Error('notification_policy_route_conflict');
    const routeRef=policyRouteRef(policy.tenantId,policy.policyId,stageId,configuration.recipientId);
    const targets=book.recipients.filter(item=>item.id===configuration.recipientId),target=targets.length===1?targets[0]:null;
    let principalId=target?.i4Binding?.principalId;
    if((!configuration.enabled||configuration.consent==='opted_out')&&!principalId){
      const row=await this.rows.findOne(this.routeScope(policy.tenantId,routeRef)).readConcern('majority').lean().exec();
      principalId=PolicyNotificationRouteSchema.parse(row?.data).principalId;
    }
    return this.save(payload,{...configuration,version:1,tenantId:policy.tenantId,policyId:policy.policyId,stageId,routeRef,principalId,revision:expectedRevision+1},expectedRevision,expectedRoutingRevision);
  }
  async allows(policy:ResponsePolicyV1|ResponsePolicyV2,allowedCameraIds:ReadonlySet<string>,requireActive=true){
    if(policy.notifications?.mode==='disabled')return true;
    if(policy.notifications){if(!this.typeDefaults)return false;for(const stage of policy.stages)if(!await this.typeDefaults.resolve(policy.tenantId,[...new Set(policy.selectors.flatMap(selector=>selector.registryIds))],policy.notifications.responseTypeKey,stage.severity))return false;
      if(policy.notifications.mode==='alert_type_defaults')return true;}
    const book=await this.routing.readVersioned(policy.tenantId);if(requireActive&&!book)return false;
    for(const stage of policy.stages)for(const routeRef of stage.routeRefs){
      const row=await this.rows.findOne(this.routeScope(policy.tenantId,routeRef)).readConcern('majority').lean().exec(),parsed=PolicyNotificationRouteSchema.safeParse(row?.data);
      if(!parsed.success)return false;const route=parsed.data;
      const items=book?.recipients.filter(item=>item.id===route.recipientId)??[];
      if(route.policyId!==policy.policyId||route.stageId!==stage.id||
        (requireActive&&(!route.enabled||route.consent!=='opted_in'||items.length!==1||items[0].i4Binding?.consent!=='opted_in'||items[0].i4Binding.principalId!==route.principalId))||
        policy.selectors.some(selector=>!route.purposes.includes(selector.domainClass)||selector.registryIds.some(id=>!allowedCameraIds.has(id)||!route.registryIds.includes(id))))return false;
    }
    if(!requireActive)return true;
    const after=await this.routing.readVersioned(policy.tenantId);return !!book&&!!after&&after.routingRevision===book.routingRevision&&after.routingAuthorityRef===book.routingAuthorityRef;
  }
  async configurationChoices(tenantId:string,policyId:string,stageId:string,allowedCameraIds:ReadonlySet<string>){
    const rows=await this.rows.find({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.policy-route','data.policyId':policyId,'data.stageId':stageId}).sort({key:1}).limit(101).lean().exec();
    const book=await this.routing.readVersioned(tenantId);if(!book||rows.length>100||book.recipients.length>100)throw unavailable();
    const recipients=book.recipients.flatMap((item,index)=>{
      if(!item.i4Binding||item.i4Binding.consent!=='opted_in'||/@|https?:\/\/|\s/.test(item.id)||/@|https?:\/\/|\s/.test(item.i4Binding.principalId))return [];
      const label=item.label.trim().slice(0,160),safe=!!label&&!/@|https?:\/\/|[+\d][\d\s().-]{5,}/i.test(label)&&label.toLowerCase()!==item.contact.toLowerCase();
      return [{recipientId:item.id,principalId:item.i4Binding.principalId,label:safe?label:`${item.channel==='email'?'Email':'WhatsApp'} recipient ${index+1}`,channel:item.channel}];
    });
    const routes=rows.flatMap(row=>{const route=PolicyNotificationRouteSchema.parse(row.data);
      if(route.tenantId!==tenantId||route.policyId!==policyId||route.stageId!==stageId||route.routeRef!==row.key||route.registryIds.some(id=>!allowedCameraIds.has(id)))return [];
      const {version:_version,tenantId:_tenant,policyId:_policy,stageId:_stage,principalId:_principal,routeRef,revision,...configuration}=route;
      return [{routeRef,revision,configuration}];
    });
    const after=await this.routing.readVersioned(tenantId);if(!after||after.routingRevision!==book.routingRevision||after.routingAuthorityRef!==book.routingAuthorityRef)throw unavailable();
    return {routingRevision:book.routingRevision,recipients,routes};
  }
  async defaultRecipientLabels(tenantId:string,policy:ResponsePolicyV1|ResponsePolicyV2,stageId:string,defaults:{email:string[];whatsapp:string[]}){
    const current=async()=>this.policies.transaction(tenantId,policy.policyId,async tx=>{
      const head=await tx.get<Head>('head','head'),raw=head&&await tx.get<unknown>('revision',String(head.revision));
      return !!raw&&policyHash(ResponsePolicySchema.parse(raw))===policyHash(policy);
    });
    if(!policy.stages.some(stage=>stage.id===stageId)||!await current())throw unavailable();const book=await this.routing.readVersioned(tenantId);
    if(!book||book.recipients.length>100)throw unavailable();const registryIds=[...new Set(policy.selectors.flatMap(selector=>selector.registryIds))].sort();
    const recipients=[];
    for(const [index,item] of book.recipients.entries()){
      if(item.i4Binding?.consent!=='opted_in')continue;const targets=item.channel==='email'?defaults.email:defaults.whatsapp;
      if(!targets.includes(normalizeRecipientContact(item.channel,item.contact)))continue;
      const status=await this.iam.assessRecipient({tenantId,channel:item.channel,recipientHash:hashDeliveryRecipient(item.channel==='whatsapp'?item.contact.replace(/^whatsapp:/i,'').replace(/^\+/,''):item.contact),
        recipientId:item.id,principalId:item.i4Binding.principalId,routingRevision:book.routingRevision,registryIds});
      if(status==='unavailable')throw unavailable();if(status!=='eligible'||/@|https?:\/\/|\s/.test(item.id))continue;
      const label=item.label.trim().slice(0,160),safe=!!label&&!/@|https?:\/\/|[+\d][\d\s().-]{5,}/i.test(label)&&label.toLowerCase()!==item.contact.toLowerCase();
      recipients.push({recipientId:item.id,label:safe?label:`${item.channel==='email'?'Email':'WhatsApp'} recipient ${index+1}`,channel:item.channel});
    }
    const after=await this.routing.readVersioned(tenantId);if(!after||after.routingRevision!==book.routingRevision||after.routingAuthorityRef!==book.routingAuthorityRef||!await current())throw unavailable();
    return {routingRevision:book.routingRevision,recipients};
  }
  async choices(tenantId:string,policyId:string,stageId:string,allowedCameraIds:ReadonlySet<string>){
    const rows=await this.rows.find({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.policy-route','data.policyId':policyId,'data.stageId':stageId}).sort({key:1}).limit(101).lean().exec();
    if(rows.length>100)throw unavailable();
    const book=await this.routing.readVersioned(tenantId);if(!book)throw unavailable();
    return rows.flatMap(row=>{const parsed=PolicyNotificationRouteSchema.safeParse(row.data);if(!parsed.success)throw unavailable();const route=parsed.data;
      const items=book.recipients.filter(item=>item.id===route.recipientId&&item.i4Binding?.principalId===route.principalId&&item.i4Binding.consent==='opted_in');
      return route.enabled&&route.consent==='opted_in'&&route.registryIds.every(id=>allowedCameraIds.has(id))&&items.length===1?
        [{routeRef:route.routeRef,channel:items[0].channel,revision:route.revision}]:[];
    });
  }
  private async contexts(cut:ClosedOccurrence,session?:ClientSession){
    const contexts=[];
    for(const reason of cut.reasons){
      if(!('actionable' in reason))continue;const fact=ActionableFactSchema.parse(reason.actionable);
      const work=async(tx:PolicyTransaction)=>{
        const current=ActionableFactSchema.parse(await tx.get('actionable',fact.id)),head=await tx.get<Head>('head','head'),state=await tx.get<CaseState>('case',fact.caseId);
        const policy=ResponsePolicySchema.parse(await tx.get('revision',String(fact.policyRevision))),stage=policy.stages.find(stage=>stage.id===fact.stageId);
        if(ruleEpisodeHash(current)!==ruleEpisodeHash(fact)||fact.tenantId!==cut.trigger.tenantId||!head?.enabled||!state||(fact.kind==='resolution'?!await resolutionCurrentInSession(tx,fact,this.connection):state.status!=='active')||
          state.tenantId!==fact.tenantId||state.policyId!==fact.policyId||state.id!==fact.caseId||policy.tenantId!==fact.tenantId||policy.policyId!==fact.policyId||policy.revision!==fact.policyRevision||
          state.revision!==fact.policyRevision||state.revision<=policyWithdrawalCutoff(head)||!stage||
          ruleEpisodeHash(stage.routeRefs)!==ruleEpisodeHash(fact.routeRefs)||!state.stages[fact.stageId])throw unavailable();
        const genericOrigin=policy.schemaVersion==='responsePolicyV2'?await tx.get<{version:number;tenantId:string;policyId:string;policyRevision:number;policyHash:string;caseId:string;stageId:string;causalActionId:string;sourceFactId:string;sourceFactHash:string;actionableHash:string}>('i3.generic-actionable-origin',fact.id):null;
        if(genericOrigin){
          const progress=state.v2,witness=progress?.committedStages[fact.stageId];
          if(policy.schemaVersion!=='responsePolicyV2'||policy.selectors.some(s=>s.kind!=='alert_type')||fact.kind!=='stage'||
            genericOrigin.version!==1||genericOrigin.tenantId!==fact.tenantId||genericOrigin.policyId!==fact.policyId||
            genericOrigin.policyRevision!==policy.revision||genericOrigin.policyHash!==policyHash(policy)||genericOrigin.caseId!==state.id||
            genericOrigin.stageId!==fact.stageId||genericOrigin.causalActionId!==cut.trigger.causalActionId||genericOrigin.actionableHash!==policyHash(fact)||
            !progress||!witness||progress.policyHash!==policyHash(policy)||progress.contestedStages.includes(fact.stageId)||
            ruleEpisodeHash([...new Set(witness.factIds)].sort())!==ruleEpisodeHash([...fact.factIds].sort()))throw unavailable();
          const completionRow=await this.rows.findOne({tenantId:fact.tenantId,policyId:sourceControlPolicyId(fact.tenantId),kind:SOURCE_COMPLETION_KIND,key:genericOrigin.causalActionId}).session(tx.session!).lean().exec();
          const completion=SourceProducerCompletionSchema.parse(completionRow?.data);
          if(!completion.references.some(ref=>ref.kind==='source_actionable'&&ref.id===genericOrigin.sourceFactId&&ref.hash===genericOrigin.sourceFactHash))throw unavailable();
          const purposes:string[]=[];
          for(let i=0;i<witness.factIds.length;i++){
            const enrollment=await tx.get<{registryId:string;factHash:string;caseId:string;revision:number;catalogBindingHash:string}>('v2.source-enrollment',witness.factIds[i]);
            if(!enrollment||enrollment.caseId!==state.id||enrollment.revision!==policy.revision||enrollment.factHash!==witness.factHashes[i]||
              !progress.acceptedFacts.some(item=>item.id===witness.factIds[i]&&item.payloadHash===witness.factHashes[i]))throw unavailable();
            const reference={kind:'source_actionable' as const,contractVersion:'alerts.source-actionable.v1' as const,tenantId:fact.tenantId,registryId:enrollment.registryId,id:witness.factIds[i],hash:enrollment.factHash};
            const source=await this.source.readRetainedGenericInSession(tx.session!,reference);
            const bindingRow=await this.rows.findOne({tenantId:fact.tenantId,policyId:sourceControlPolicyId(fact.tenantId),kind:CATALOG_EVENT_BINDING_KIND,key:reference.id}).session(tx.session!).lean().exec();
            const binding=CatalogEventBindingSchema.safeParse(bindingRow?.data);
            if(!source||!binding.success)throw unavailable();
            const {digest,...bound}=binding.data;
            if(digest!==ruleEpisodeHash(bound)||digest!==enrollment.catalogBindingHash||bound.selectionContextHash!==ruleEpisodeHash(bound.selectionContext)||
              bound.tenantId!==fact.tenantId||bound.registryId!==reference.registryId||bound.selectionContext.cameraId!==reference.registryId||bound.siteId!==bound.selectionContext.siteId||
              bound.sourceFactId!==reference.id||bound.sourceFactHash!==reference.hash||bound.eventId!==source.eventId||bound.incidentId!==source.incidentId||
              bound.catalogKey!==source.typeKey||!policy.selectors.some(selector=>selector.kind==='alert_type'&&selector.sourceId===bound.catalogKey&&
                selector.sourceRevision===bound.catalogSemanticRevision&&selector.domainClass===bound.domainClass&&selector.registryIds.includes(reference.registryId)))throw unavailable();
            purposes.push(bound.domainClass);
          }
          const notification=policy.notifications,occasion=responsePolicyOccasion(policy,state,fact);
          if(!notification||notification.mode==='disabled'||!occasion||!notification.occasions.includes(occasion)){
            if(!notification&&fact.routeRefs.length)throw unavailable();
            return {reasonId:reason.id,fact,routes:[],typeKeys:[],purposes:[],head,state,policy,defaultsHash:null};
          }
          // The configured response type owns delivery; incoming event type only qualifies the witness.
          const selectedType=notification.responseTypeKey,qualifiedPurposes=[...new Set(purposes)].sort();
          if(notification.mode==='alert_type_defaults'){
            if(!this.typeDefaults)throw unavailable();
            const defaults=await this.typeDefaults.resolve(policy.tenantId,fact.registryIds,selectedType,stage.severity,tx.session);
            const book=await this.routing.readVersioned(policy.tenantId);if(!defaults||!book||!await this.routing.assertVersionInSession(tx.session!,book))throw unavailable();
            const routes=book.recipients.flatMap(item=>{
              if(item.i4Binding?.consent!=='opted_in')return [];
              const targets=item.channel==='email'?defaults.email:defaults.whatsapp;
              if(!targets.includes(normalizeRecipientContact(item.channel,item.contact)))return [];
              return [PolicyNotificationRouteSchema.parse({version:1,tenantId:policy.tenantId,policyId:policy.policyId,stageId:stage.id,
                routeRef:policyRouteRef(policy.tenantId,policy.policyId,stage.id,item.id),revision:book.routingRevision,recipientId:item.id,
                principalId:item.i4Binding.principalId,consent:'opted_in',enabled:true,registryIds:fact.registryIds,typeKeys:[selectedType],
                severities:[stage.severity],purposes:qualifiedPurposes,quietHours:{timezone:'UTC',blocked:[]}})];
            });
            return {reasonId:reason.id,fact,routes,typeKeys:[selectedType],purposes:qualifiedPurposes,head,state,policy,defaultsHash:defaults.hash};
          }
          const routes=[];for(const routeRef of fact.routeRefs){const row=await this.rows.findOne(this.routeScope(fact.tenantId,routeRef)).session(tx.session!).lean().exec();
            const route=PolicyNotificationRouteSchema.parse(row?.data);if(route.policyId!==fact.policyId||route.stageId!==fact.stageId)throw unavailable();routes.push(route);}
          return {reasonId:reason.id,fact,routes,typeKeys:[selectedType],purposes:qualifiedPurposes,head,state,policy,defaultsHash:null};
        }
        const parentId=fact.kind==='stage'?fact.id:`response-occurrence:${policyHash([fact.caseId,fact.stageId,null])}`;
        const origin=await tx.get<any>('i4.policy-actionable-origin',parentId),identity=PolicyProgressIdentitySchema.parse(origin?.identity);
        const parent=ActionableFactSchema.parse(await tx.get('actionable',parentId));
        if(identity.tenantId!==fact.tenantId||identity.policyId!==fact.policyId||origin?.parentId!==parentId||origin.parentHash!==ruleEpisodeHash(parent)||parent.kind!=='stage'||parent.caseId!==fact.caseId||parent.stageId!==fact.stageId)throw unavailable();
        const completionRow=await this.rows.findOne({tenantId:fact.tenantId,policyId:sourceControlPolicyId(fact.tenantId),kind:SOURCE_COMPLETION_KIND,key:identity.causalActionId}).session(tx.session!).lean().exec();
        const completion=SourceProducerCompletionSchema.parse(completionRow?.data),types:string[]=[];
        if(completion.tenantId!==fact.tenantId||completion.causalActionId!==identity.causalActionId||ruleEpisodeHash(completion)!==origin.sourceCompletionHash)throw unavailable();
        for(const ref of completion.references){if(ref.kind!=='source_actionable'||ref.tenantId!==fact.tenantId||ref.registryId!==identity.registryId)throw unavailable();
          const source=await this.source.readCurrentInSession(tx.session!,ref);if(!source||source.tenantId!==fact.tenantId||source.registryId!==identity.registryId||source.causalActionId!==identity.causalActionId)throw unavailable();types.push(source.typeKey);}
        const purposes:string[]=[];
        for(const id of fact.factIds){const verified=await tx.get<PolicyFact>('verified-fact',id);if(!verified||verified.tenantId!==fact.tenantId||!fact.registryIds.includes(verified.registryId))throw unavailable();purposes.push(verified.domainClass);}
        if(policy.schemaVersion==='responsePolicyV2'){
          const progress=state.v2,witness=progress?.committedStages[fact.stageId];
          if(!isV2NativeNoEffectShape(policy)||fact.kind!=='stage'||fact.routeRefs.length!==0||!progress||!witness||progress.policyHash!==policyHash(policy)||
            progress.contestedStages.includes(fact.stageId)||ruleEpisodeHash([...new Set(witness.factIds)].sort())!==ruleEpisodeHash([...fact.factIds].sort()))throw unavailable();
          for(let i=0;i<witness.factIds.length;i++){
            const verified=PolicyFactSchema.safeParse(await tx.get('verified-fact',witness.factIds[i]));
            if(!verified.success||verified.data.kind!=='rule'||verified.data.simulation||!verified.data.clockVerified||!verified.data.qualifiedAtOpen||
              policyHash(verified.data)!==witness.factHashes[i]||!progress.acceptedFacts.some(item=>item.id===verified.data.id&&item.payloadHash===witness.factHashes[i]))throw unavailable();
          }
          await new PolicyActionableCapture(this.connection,this.source).verifyRetainedOpening(tx,identity,fact);
          return {reasonId:reason.id,fact,routes:[],typeKeys:[],purposes:[],head,state,policy,defaultsHash:null};
        }
        const notification=policy.notifications,occasion=responsePolicyOccasion(policy,state,fact);
        if(notification&&(notification.mode==='disabled'||!occasion||!notification.occasions.includes(occasion)))
          return {reasonId:reason.id,fact,routes:[],typeKeys:[],purposes:[],head,state,policy,defaultsHash:null};
        if(notification?.mode==='alert_type_defaults'){
          if(!this.typeDefaults)throw unavailable();
          const defaults=await this.typeDefaults.resolve(policy.tenantId,fact.registryIds,notification.responseTypeKey,stage.severity,tx.session);
          const book=await this.routing.readVersioned(policy.tenantId);if(!defaults||!book||!await this.routing.assertVersionInSession(tx.session!,book))throw unavailable();
          const routes=book.recipients.flatMap(item=>{
            if(item.i4Binding?.consent!=='opted_in')return [];
            const targets=item.channel==='email'?defaults.email:defaults.whatsapp;
            if(!targets.includes(normalizeRecipientContact(item.channel,item.contact)))return [];
            return [PolicyNotificationRouteSchema.parse({version:1,tenantId:policy.tenantId,policyId:policy.policyId,stageId:stage.id,
              routeRef:policyRouteRef(policy.tenantId,policy.policyId,stage.id,item.id),revision:book.routingRevision,recipientId:item.id,
              principalId:item.i4Binding.principalId,consent:'opted_in',enabled:true,registryIds:fact.registryIds,typeKeys:[notification.responseTypeKey],
              severities:[stage.severity],purposes:[...new Set(purposes)],quietHours:{timezone:'UTC',blocked:[]}})];
          });
          return {reasonId:reason.id,fact,routes,typeKeys:[notification.responseTypeKey],purposes:[...new Set(purposes)].sort(),head,state,policy,defaultsHash:defaults.hash};
        }
        const routes=[];for(const routeRef of fact.routeRefs){const row=await this.rows.findOne(this.routeScope(fact.tenantId,routeRef)).session(tx.session!).lean().exec();
          const route=PolicyNotificationRouteSchema.parse(row?.data);if(route.policyId!==fact.policyId||route.stageId!==fact.stageId)throw unavailable();routes.push(route);}
        return {reasonId:reason.id,fact,routes,typeKeys:notification?[notification.responseTypeKey]:[...new Set(types)].sort(),purposes:[...new Set(purposes)].sort(),head,state,policy,defaultsHash:null};
      };
      contexts.push(await(session?this.policies.inSession(fact.tenantId,fact.policyId,session,work):this.policies.transaction(fact.tenantId,fact.policyId,work)));
    }
    return contexts;
  }
  async resolve(cut:ClosedOccurrence,now:number):Promise<RecipientCut>{
    if(!cut.reasons.some(reason=>'actionable' in reason)){
      if(!this.sourceRecipients)throw unavailable();return await this.sourceRecipients.resolve(cut,now) as RecipientCut;
    }
    const book=await this.routing.readVersioned(cut.trigger.tenantId);if(!book)throw unavailable();
    const contexts=await this.contexts(cut),currentNow=Math.max(now,Date.now()),until=Math.min(cut.validUntil,currentNow+5000,(Math.floor(currentNow/60000)+1)*60000),recipients:Recipient[]=[];
    for(const item of book.recipients){
      if(item.i4Binding?.consent!=='opted_in')continue;
      const selected=contexts.filter(context=>context.routes.some(route=>route.recipientId===item.id&&route.principalId===item.i4Binding!.principalId&&route.enabled&&route.consent==='opted_in'&&
        context.typeKeys.length>0&&context.typeKeys.every(type=>route.typeKeys.includes(type))&&route.severities.some(severity=>severity===context.fact.severity)&&
        context.purposes.length>0&&context.purposes.every(purpose=>route.purposes.includes(purpose as PolicyNotificationRoute['purposes'][number]))&&
        context.fact.registryIds.every(id=>route.registryIds.includes(id))&&policyRouteQuietHoursOpen(route,Math.max(now,Date.now()))));
      if(!selected.length)continue;
      const registryIds=[...new Set(selected.flatMap(context=>context.fact.registryIds))].sort();
      const permission=await this.iam.assess({tenantId:book.tenantId,channel:item.channel,recipientHash:hashDeliveryRecipient(item.channel==='whatsapp'?item.contact.replace(/^whatsapp:/i,'').replace(/^\+/,''):item.contact),
        i4Reference:{version:1,decisionKey:'0'.repeat(64),recipientId:item.id,principalId:item.i4Binding.principalId,routingRevision:book.routingRevision,registryIds}});
      if(permission==='unavailable')throw unavailable();
      recipients.push({tenantId:book.tenantId,recipientKey:item.id,recipientRef:item.i4Binding.principalId,revision:book.routingRevision,channel:item.channel,
        eligibleReasonIds:selected.map(context=>context.reasonId),allowedRegistryIds:permission==='eligible'?registryIds:[],validUntil:until,authorityRef:book.routingAuthorityRef,
        consent:'opted_in',optOut:false,typeEligible:true,severityEligible:true,purposeEligible:true,watchlistEligible:true,scopeEligible:permission==='eligible',quietHours:'open'});
    }
    const sourceReasons=cut.reasons.filter(reason=>'sourceActionable' in reason);
    let sourceCut:ClosedOccurrence|undefined,sourceRecipients:RecipientCut|undefined;
    if(sourceReasons.length){
      if(!this.sourceRecipients)throw unavailable();
      sourceCut=ClosedOccurrenceSchema.parse({...cut,reasons:sourceReasons,reasonCut:{...cut.reasonCut,expectedCount:sourceReasons.length,reasonDigest:reasonDigest(sourceReasons)}});
      sourceRecipients=await this.sourceRecipients.resolve(sourceCut,now) as RecipientCut;
      for(const recipient of sourceRecipients.recipients){
        if(/@|https?:\/\/|\s/.test(recipient.recipientRef)||/@|https?:\/\/|\s/.test(recipient.recipientKey))throw unavailable();
        const existing=recipients.find(value=>value.recipientKey===recipient.recipientKey&&value.channel===recipient.channel);
        if(!existing){recipients.push(recipient);continue;}
        if(existing.recipientRef!==recipient.recipientRef||existing.revision!==recipient.revision||existing.authorityRef!==recipient.authorityRef)throw unavailable();
        existing.eligibleReasonIds=[...new Set([...existing.eligibleReasonIds,...recipient.eligibleReasonIds])].sort();
        existing.allowedRegistryIds=existing.allowedRegistryIds.filter(id=>recipient.allowedRegistryIds.includes(id));existing.scopeEligible&&=recipient.scopeEligible;
        existing.validUntil=Math.min(existing.validUntil,recipient.validUntil);
      }
    }
    const after=await this.routing.readVersioned(book.tenantId);if(!after||after.routingRevision!==book.routingRevision||after.routingAuthorityRef!==book.routingAuthorityRef)throw unavailable();
    const result:RecipientCut={version:1,tenantId:book.tenantId,occurrenceId:occurrenceId(cut.trigger),ownerRef:book.routingAuthorityRef,revision:book.routingRevision,
      expectedCount:recipients.length,digest:ruleEpisodeHash(recipients),validUntil:until,recipients};
    const proof:Proof={until,cutHash:bodyHash(cut),contextsHash:ruleEpisodeHash(contexts),sourceCut,sourceRecipients,version:book};
    for(const [key,value]of this.proofs)if(value.until<=Date.now())this.proofs.delete(key);
    if(this.proofs.size+recipients.length+1>1024)throw unavailable();
    this.proofs.set(ruleEpisodeHash(result),proof);for(const recipient of recipients)this.proofs.set(ruleEpisodeHash(recipient),proof);return result;
  }
  async current(cut:ClosedOccurrence,recipient:Recipient,now:number){return(await this.resolve(cut,now)).recipients.find(value=>value.recipientKey===recipient.recipientKey&&value.channel===recipient.channel)??null;}
  private async assert(tx:NotificationTransaction,cut:ClosedOccurrence,value:Recipient|RecipientCut){
    const proof=this.proofs.get(ruleEpisodeHash(value));if(!proof||proof.until<=Date.now()||proof.cutHash!==bodyHash(cut))return false;
    const contexts=await this.contexts(cut,tx.session);if(proof.contextsHash!==ruleEpisodeHash(contexts))return false;
    for(const recipient of 'recipients' in value?value.recipients:[value])for(const context of contexts.filter(context=>recipient.eligibleReasonIds.includes(context.reasonId)))
      if(!context.routes.some(route=>route.recipientId===recipient.recipientKey&&route.principalId===recipient.recipientRef&&policyRouteQuietHoursOpen(route,Date.now())))return false;
    if(proof.sourceCut&&proof.sourceRecipients&&!await this.sourceRecipients!.assertResolutionInSession(tx,proof.sourceCut,proof.sourceRecipients))return false;
    return this.routing.assertVersionInSession(tx.session,proof.version);
  }
  assertResolutionInSession(tx:NotificationTransaction,cut:ClosedOccurrence,recipients:RecipientCut){return !cut.reasons.some(reason=>'actionable' in reason)&&this.sourceRecipients?
    this.sourceRecipients.assertResolutionInSession(tx,cut,recipients):this.assert(tx,cut,recipients);}
  assertInSession(tx:NotificationTransaction,cut:ClosedOccurrence,resolved:RecipientCut|undefined,recipient:Recipient){return !cut.reasons.some(reason=>'actionable' in reason)&&this.sourceRecipients?
    this.sourceRecipients.assertInSession(tx,cut,resolved,recipient):this.assert(tx,cut,recipient);}
}
