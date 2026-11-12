import type {ClientSession,Connection,Model} from 'mongoose';
import {AlertEntity} from '../models/alert.model';
import {AlertTypeEntity} from '../models/alert-type.model';
import {CatalogEventBindingSchema,CATALOG_EVENT_BINDING_KIND,validCatalogEventBinding} from '../notification-decisions/source-owner/catalog-event-binding';
import {SOURCE_FACT_KIND,SourceFactRecordSchema,sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import type {MongoNotificationSourceOwner} from '../notification-decisions/source-owner/notification-source-owner';
import type {SourceActionableReference} from '../notification-decisions/notification-decisions.contract';
import {CaseState,locationKey,policyHash,type PolicyTransaction} from './response-policy.contract';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {GENERIC_EVENT_ADMISSION_KIND,GenericEventAdmissionReceiptSchema,GenericHttpAdmissionSchema,validateGenericHttpAdmission} from './response-policy-v2-generic-admission';
import {ResponsePolicyV2EvidenceOwner,type ResponsePolicyV2EvidenceRequest,type ResponsePolicyV2EvidenceCut} from './response-policy-v2-evidence.owner';
import type {ResponseV2OwnerFact,ResponseV2OwnerContext} from './response-policy-evaluator';
import {selectUniqueCatalogType} from './alert-type-catalog-selection';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {GenericCameraScopeProjection} from './response-policy-v2-generic-camera-authority';
import type {GenericProducerTimeOwner} from './response-policy-v2-producer-time.owner';
import type {GenericObservationCompletenessOwner} from './response-policy-v2-generic-completeness.owner';

type Receipt=ReturnType<typeof GenericEventAdmissionReceiptSchema.parse>;
/** Current authority is a mutation-linked Alerts projection, never a remote snapshot lease. */
export class GenericCameraAuthority {
  constructor(private readonly connection:Connection,private readonly projection:GenericCameraScopeProjection){}
  usesConnection(connection:Connection){return this.connection===connection;}
  async current(session:ClientSession,receipt:Receipt,policy:ResponsePolicyV2){
    if(policy.location.kind!=='camera'||receipt.admission.tenantId!==policy.tenantId||
      receipt.admission.registryId!==policy.location.id)return false;
    try{await this.projection.usePolicyInSession(session,policy.tenantId,policy.location.id,policy.location.siteId,policy.location.revision);return true;}
    catch{return false;}
  }
}
/** Only bounded claims need the actual producer-config owner, including retained historical identity. */
export type GenericAdmissionAuthority=(session:ClientSession,receipt:Receipt,mode:'new'|'retained')=>Promise<boolean>;

/** Owner-internal reader; never mount without a genuine receipt writer and producer-config authority. */
export class ResponsePolicyV2GenericEvidence {
  private readonly rows:Model<ResponsePolicyRecord<unknown>>;
  private readonly alerts:Model<AlertEntity>;
  private readonly types:Model<AlertTypeEntity>;
  private readonly leases=new WeakMap<PolicyTransaction,number>();
  readonly owner:ResponsePolicyV2EvidenceOwner;
  constructor(private readonly connection:Connection,private readonly source:Pick<MongoNotificationSourceOwner,'readCurrentInSession'|'readRetainedGenericInSession'>,
    private readonly cameraAuthority:GenericCameraAuthority,private readonly boundedAuthority:GenericAdmissionAuthority|undefined,
    private readonly leaseMs:number,private readonly clock:()=>number=Date.now,private readonly producerTime?:GenericProducerTimeOwner,
    private readonly completeness?:GenericObservationCompletenessOwner){
    this.rows=connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);this.alerts=connection.model<AlertEntity>(AlertEntity.name);
    this.types=connection.model<AlertTypeEntity>(AlertTypeEntity.name);
    this.owner=new ResponsePolicyV2EvidenceOwner(connection,(tx,request)=>this.read(tx,request),clock,(tx,request,fact)=>this.currentEvent(tx,request,fact));
  }
  usesConnection(connection:Connection){return this.connection===connection&&this.cameraAuthority instanceof GenericCameraAuthority&&this.cameraAuthority.usesConnection(connection);}
  usesCamera(camera:GenericCameraAuthority){return this.cameraAuthority===camera;}
  usesProducerTime(owner:GenericProducerTimeOwner){return this.producerTime===owner&&owner.usesConnection(this.connection);}

  private async authorizeBounded(session:ClientSession,receipt:Receipt,mode:'new'|'retained'){
    const admission=receipt.admission;if(admission.assurance!=='bounded')return false;
    if(this.producerTime){const {contractVersion,configId,configRevision,unit,precisionMs,clockErrorMs,maxFutureSkewMs,maxAdmissionAgeMs}=admission;
      return this.producerTime.matchesRetainedInSession(session,{tenantId:admission.tenantId,registryId:admission.registryId,principalId:admission.principalId},
        {version:contractVersion,configId,configRevision,unit,precisionMs,clockErrorMs,maxFutureSkewMs,maxAdmissionAgeMs});}
    return !!this.boundedAuthority&&await this.boundedAuthority(session,receipt,mode);
  }

  private async currentEvent(tx:PolicyTransaction,request:ResponsePolicyV2EvidenceRequest,metadata:ResponsePolicyV2EvidenceCut['facts'][number]){
    const session=tx.session,eventRef=request.eventRef,policy=request.policy;
    if(request.operation!=='event'||!eventRef||!session?.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient()||metadata.factId!==eventRef)return false;
    const row=await this.rows.findOne({tenantId:policy.tenantId,policyId:sourceControlPolicyId(policy.tenantId),kind:GENERIC_EVENT_ADMISSION_KIND,key:eventRef}).session(session).lean().exec();
    const parsed=GenericEventAdmissionReceiptSchema.safeParse(row?.data);if(!parsed.success)return false;
    const {reference,admission,incidentId}=parsed.data;
    if(reference.kind!=='source_actionable'||reference.id!==eventRef||reference.tenantId!==policy.tenantId||reference.registryId!==metadata.registryId||
      reference.hash!==metadata.payloadHash||incidentId!==metadata.incidentId||admission.tenantId!==policy.tenantId||admission.registryId!==metadata.registryId)return false;
    const fact=await this.source.readCurrentInSession(session,reference as SourceActionableReference);
    return !!fact&&fact.edge==='exact_type'&&!fact.origin&&fact.id===eventRef&&fact.eventId===admission.eventId&&fact.tenantId===policy.tenantId&&fact.registryId===metadata.registryId&&fact.incidentId===metadata.incidentId;
  }

  private async read(tx:PolicyTransaction,request:ResponsePolicyV2EvidenceRequest){
    const session=tx.session,policy=request.policy,now=this.clock();
    if(!session?.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient()||!Number.isSafeInteger(now)||now<0||
      !Number.isSafeInteger(this.leaseMs)||this.leaseMs<=0||!Number.isSafeInteger(now+this.leaseMs))return null;
    let validUntil=this.leases.get(tx);if(validUntil===undefined){validUntil=now+this.leaseMs;this.leases.set(tx,validUntil);}
    if(validUntil<=now)return null;
    const state=await tx.get<CaseState>('case',request.caseId);
    if(!state||state.version!==request.caseVersion||policyHash(state)!==request.caseHash||state.revision!==policy.revision||
      state.locationKey!==locationKey(policy.location)||policy.selectors.some(s=>s.kind!=='alert_type'||!s.sourceRevision))return null;
    const accepted=state.v2?.acceptedFacts??[],ids=new Set(accepted.map(item=>item.id));
    if(accepted.length!==ids.size||accepted.length>256)return null;
    if(request.operation==='event'&&request.eventRef)ids.add(request.eventRef);
    if(ids.size>256)return null;
    const facts:ResponseV2OwnerFact[]=[],metadata:Array<{factId:string;payloadHash:string;incidentId:string;registryId:string}>=[],producerIds=new Set<string>();
    const scope={tenantId:policy.tenantId,policyId:sourceControlPolicyId(policy.tenantId)};
    for(const id of [...ids].sort((a,b)=>a.localeCompare(b))){
      const enrollment=await tx.get<{caseId:string;revision:number;incidentId:string;registryId:string;factId:string;factHash:string;catalogBindingHash:string}>('v2.source-enrollment',id);
      const row=await this.rows.findOne({...scope,kind:GENERIC_EVENT_ADMISSION_KIND,key:id}).session(session).lean().exec();
      const parsed=GenericEventAdmissionReceiptSchema.safeParse(row?.data);if(!enrollment||!parsed.success)return null;
      const receipt=parsed.data,admission=receipt.admission,reference=receipt.reference;
      producerIds.add(admission.principalId);
      if(reference.kind!=='source_actionable'||reference.id!==id||enrollment.factId!==id||enrollment.caseId!==state.id||
        enrollment.revision!==state.revision||enrollment.registryId!==reference.registryId||enrollment.factHash!==reference.hash||
        enrollment.incidentId!==receipt.incidentId||enrollment.catalogBindingHash!==receipt.catalogBindingHash)return null;
      const normalized=validateGenericHttpAdmission({tenantId:admission.tenantId,registryId:admission.registryId,eventId:admission.eventId,
        principalType:admission.principalType,principalId:admission.principalId,inputHash:admission.inputHash,cameraIdentityHash:admission.cameraIdentityHash,occurredAtMs:admission.occurredAtMs,receivedAtMs:admission.receivedAtMs},
        admission.assurance==='bounded'?{version:admission.contractVersion,configId:admission.configId,configRevision:admission.configRevision,unit:admission.unit,
          precisionMs:admission.precisionMs,clockErrorMs:admission.clockErrorMs,maxFutureSkewMs:admission.maxFutureSkewMs,maxAdmissionAgeMs:admission.maxAdmissionAgeMs}:undefined);
      if(!normalized||policyHash(GenericHttpAdmissionSchema.parse(normalized))!==policyHash(admission))return null;
      const prior=accepted.find(item=>item.id===id),mode=prior?'retained':'new';
      const earliest=admission.assurance==='bounded'?admission.lowerAt:admission.occurredAtMs;
      if(prior&&prior.payloadHash!==reference.hash||mode==='new'&&(admission.occurredAtMs>admission.receivedAtMs||
        admission.receivedAtMs-earliest>Math.min(policy.freshnessMs,policy.allowedLatenessMs)||
        admission.assurance==='bounded'&&admission.clockErrorMs>policy.maxClockErrorMs)||!await this.cameraAuthority.current(session,receipt,policy)||
        admission.assurance==='bounded'&&!await this.authorizeBounded(session,receipt,mode))return null;
      const fact=prior?await this.source.readRetainedGenericInSession(session,reference as SourceActionableReference):
        await this.source.readCurrentInSession(session,reference as SourceActionableReference);
      const factRow=await this.rows.findOne({...scope,kind:SOURCE_FACT_KIND,key:id}).session(session).lean().exec();
      const rawBinding=await this.rows.findOne({...scope,kind:CATALOG_EVENT_BINDING_KIND,key:id}).session(session).lean().exec();
      const sourceFact=SourceFactRecordSchema.safeParse(factRow?.data),binding=CatalogEventBindingSchema.safeParse(rawBinding?.data);
      if(!fact||!sourceFact.success||!binding.success||binding.data.digest!==receipt.catalogBindingHash||fact.edge!=='exact_type'||fact.origin||
        fact.eventId!==admission.eventId||fact.incidentId!==receipt.incidentId||fact.occurredAt!==admission.occurredAtMs)return null;
      const alerts=await this.alerts.find({tenantId:policy.tenantId,id:fact.eventId,incidentId:fact.incidentId,cameraId:fact.registryId}).limit(2).session(session).lean().exec();
      if(alerts.length!==1)return null;const alert=alerts[0];
      if(typeof alert.siteId!=='string'||typeof alert.category!=='string'||!Number.isSafeInteger(alert.incidentJournalRevision)||
        !validCatalogEventBinding(binding.data,sourceFact.data,{tenantId:policy.tenantId,registryId:fact.registryId,siteId:alert.siteId,
          eventId:fact.eventId,incidentId:fact.incidentId,typeKey:alert.type,category:alert.category,sourceRevision:alert.incidentJournalRevision!,
          occurredAt:alert.ts,severity:alert.severity,agentId:alert.agentId,floorId:alert.floorId,zoneId:alert.zoneId}))return null;
      const catalogRows=await this.types.find({tenantId:policy.tenantId,key:binding.data.catalogKey}).limit(1001).session(session).lean().exec();
      const selected=selectUniqueCatalogType(catalogRows,policy.tenantId,binding.data.catalogKey,binding.data.selectionContext);
      if(!selected||selected.id!==receipt.catalogId||selected.schedule||
        (selected.category==='operational'?'operational':selected.category==='suspicious'?'security':null)!==binding.data.domainClass)return null;
      const matches=policy.selectors.filter(s=>s.kind==='alert_type'&&s.sourceId===binding.data.catalogKey&&s.sourceRevision===binding.data.catalogSemanticRevision&&
        s.domainClass===binding.data.domainClass&&s.registryIds.includes(fact.registryId));
      if(matches.length!==1||policy.location.siteId!==binding.data.siteId)return null;
      facts.push({id,payloadHash:reference.hash,selectorId:matches[0].id,occurrenceId:fact.eventId,tenantId:fact.tenantId,registryId:fact.registryId,
        locationHash:state.locationKey,sourceId:binding.data.catalogKey,sourceKind:'alert_type',sourceRevision:binding.data.catalogSemanticRevision,
        domainClass:binding.data.domainClass,producerId:admission.principalId,
        onset:admission.assurance==='bounded'?{lower:admission.lowerAt,upper:admission.upperAt}:null,kind:'point'});
      metadata.push({factId:id,payloadHash:reference.hash,incidentId:fact.incidentId,registryId:fact.registryId});
    }
    const completeness:ResponseV2OwnerContext['completeness'][number][]=[];
    if(this.completeness&&this.completeness.usesConnection(this.connection)&&producerIds.size===1){
      const principalId=[...producerIds][0];
      for(const selector of policy.selectors){
        if(selector.kind!=='alert_type'||!selector.sourceRevision||selector.registryIds.length!==1)continue;
        const evidence=await this.completeness.readSelectorInSession(session,{tenantId:policy.tenantId,principalId},
          {id:selector.id,sourceId:selector.sourceId,sourceRevision:selector.sourceRevision,registryId:selector.registryIds[0],scopeHash:state.locationKey},facts.map(fact=>fact.id),now);
        if(evidence){if(evidence.validUntil<=now)return null;validUntil=Math.min(validUntil,evidence.validUntil);completeness.push(evidence.proof);}
      }
    }
    return {context:{tenantId:policy.tenantId,policyId:policy.policyId,policyRevision:policy.revision,policyHash:policyHash(policy),locationHash:state.locationKey,
      sourceRevisions:Object.fromEntries(policy.selectors.map(s=>[s.id,s.sourceRevision!])),facts,completeness,orderProofs:[],retainedFactHashes:new Set(facts.map(f=>f.payloadHash))},
      facts:metadata,validUntil};
  }
}
