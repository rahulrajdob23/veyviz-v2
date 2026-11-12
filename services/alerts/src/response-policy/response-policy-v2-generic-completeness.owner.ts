import type {ClientSession,Connection,Model} from 'mongoose';
import type {ResponseV2Completeness} from './response-policy-evaluator';
import type {SourceActionableReference} from '../notification-decisions/notification-decisions.contract';
import {z} from 'zod';
import {GenericObservationCheckpointBodySchema,type GenericObservationCheckpointBody} from '@veyviz/contracts/dist/generic-observation-checkpoint-v1';
import {sourceControlPolicyId,sourceFactId,SOURCE_FACT_KIND,SourceFactRecordSchema} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {CatalogEventBindingSchema,CATALOG_EVENT_BINDING_KIND} from '../notification-decisions/source-owner/catalog-event-binding';
import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import {GENERIC_EVENT_ADMISSION_KIND,GenericEventAdmissionReceiptSchema} from './response-policy-v2-generic-admission';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {policyHash,ref} from './response-policy.contract';
import type {MongoNotificationSourceOwner} from '../notification-decisions/source-owner/notification-source-owner';
import {GenericObservationGrantProjection} from './response-policy-v2-generic-grant-projection';

/** The capability owner must establish current configured, supported detector authority; wire data is not authority. */
export interface GenericObservationCapabilityOwner {
  usesConnection(connection:Connection):boolean;
  assertCurrentInSession(session:ClientSession,scope:{tenantId:string;principalId:string;registryId:string;sourceId:string;sourceRevision:string;capabilityId:string;capabilityRevision:string;correlationDomain:string;epoch:string},now:number):Promise<{origin:'simulated';qualificationHash:string;iamGeneration:number;deviceGeneration:number;maxClockErrorMs:number;maxPrecisionMs:number;maxLatenessMs:number;clockLowerAt:number;clockUpperAt:number;validUntil:number}|null>;
  /** Must prove a bounded clock AFTER the exact arming transaction committed; no request-supplied timestamp. */
  assertEpochActivationInSession(session:ClientSession,scope:{tenantId:string;principalId:string;registryId:string;sourceId:string;sourceRevision:string;capabilityId:string;capabilityRevision:string;correlationDomain:string;epoch:string},armingHash:string,now:number):Promise<{qualificationHash:string;activationHash:string;epochStartUpperAt:number;validUntil:number}|null>;
}
const HEAD='i3.generic-observation-frontier',CHECKPOINT='i3.generic-observation-checkpoint',EPOCH='i3.generic-observation-epoch';
const unavailable=()=>new Error('generic_observation_completeness_unavailable');
const zero='0'.repeat(64);
export const GenericObservationEpochStartSchema=z.object({registryId:ref,sourceId:ref,sourceRevision:z.string().regex(/^[a-f0-9]{64}$/),capabilityId:ref,capabilityRevision:ref,correlationDomain:z.literal('camera'),epoch:ref}).strict();
/** Common SOURCE writer barrier; it remains active even when checkpoint issuance is unavailable. */
export async function guardGenericObservationEventInSession(connection:Connection,session:ClientSession,rawReceipt:unknown,rawBinding:unknown){
    if(!session.inTransaction()||Reflect.get(session,'client')!==connection.getClient())throw unavailable();
    const rows=connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);
    const receipt=GenericEventAdmissionReceiptSchema.parse(rawReceipt),binding=CatalogEventBindingSchema.parse(rawBinding),admission=receipt.admission;
    if(binding.digest!==receipt.catalogBindingHash||binding.sourceFactId!==receipt.reference.id||binding.tenantId!==admission.tenantId||binding.registryId!==admission.registryId)throw unavailable();
    const scope={tenantId:admission.tenantId,policyId:sourceControlPolicyId(admission.tenantId)},key=policyHash([admission.tenantId,admission.registryId,binding.catalogKey,binding.catalogSemanticRevision,'camera']);
    const head=await rows.findOne({...scope,kind:HEAD,key}).session(session).lean().exec();if(!head)return;
    const data=head.data as {tenantId?:unknown;registryId?:unknown;sourceId?:unknown;sourceRevision?:unknown;correlationDomain?:unknown;principalId?:unknown;iamGeneration?:unknown;deviceGeneration?:unknown;state?:unknown;digest?:unknown;watermark?:unknown};
    if(data.tenantId!==admission.tenantId||data.registryId!==admission.registryId||data.sourceId!==binding.catalogKey||data.sourceRevision!==binding.catalogSemanticRevision||
      data.correlationDomain!=='camera'||data.principalId!==admission.principalId||!['arming','active'].includes(String(data.state))||
      typeof data.digest!=='string'||!/^[a-f0-9]{64}$/.test(data.digest))throw unavailable();
    if(!Number.isSafeInteger(data.iamGeneration)||!Number.isSafeInteger(data.deviceGeneration)||Number(data.iamGeneration)<1||Number(data.deviceGeneration)<1)throw unavailable();
    await new GenericObservationGrantProjection(connection).useInSession(session,{tenantId:admission.tenantId,registryId:admission.registryId,clientId:admission.principalId,
      iamGeneration:Number(data.iamGeneration),deviceGeneration:Number(data.deviceGeneration)});
    const changed=await rows.updateOne({_id:head._id,'data.digest':data.digest,'data.state':data.state},{$inc:{fence:1}},{session}).exec();
    if(changed.modifiedCount!==1||admission.assurance!=='bounded'||data.state==='active'&&
      (typeof data.watermark!=='number'||!Number.isSafeInteger(data.watermark)||admission.lowerAt<=data.watermark))throw unavailable();
  }

/** Reject an unsequenced/uncertified source only when its exact camera and type has a retained frontier. */
export async function guardUncertifiedObservationEventInSession(connection:Connection,session:ClientSession,scope:{tenantId:string;registryId:string;sourceId:string}){
  if(!session.inTransaction()||Reflect.get(session,'client')!==connection.getClient()||!ref.safeParse(scope.tenantId).success||
    !ref.safeParse(scope.registryId).success||!ref.safeParse(scope.sourceId).success)throw unavailable();
  const rows=connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);
  const active=await rows.exists({tenantId:scope.tenantId,policyId:sourceControlPolicyId(scope.tenantId),kind:HEAD,
    'data.registryId':scope.registryId,'data.sourceId':scope.sourceId}).session(session);
  if(active)throw unavailable();
}

/** Caller authenticates a machine and enters the common writer transaction; no independent writes. */
export class GenericObservationCompletenessOwner {
  private readonly rows:Model<ResponsePolicyRecord<unknown>>;
  constructor(private readonly connection:Connection,private readonly capability:GenericObservationCapabilityOwner,private readonly grant:GenericObservationGrantProjection,private readonly source:Pick<MongoNotificationSourceOwner,'usesObservationConnection'|'assertObservationWriterInSession'|'readRetainedGenericInSession'>){this.rows=connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);}
  usesConnection(connection:Connection){return this.connection===connection&&this.capability.usesConnection(connection)&&this.grant.usesConnection(connection)&&this.source.usesObservationConnection(connection);}
  private assertSession(session:ClientSession){if(!session.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient()||!this.usesConnection(this.connection))throw unavailable();}
  private key(tenantId:string,body:GenericObservationCheckpointBody){return policyHash([tenantId,body.registryId,body.sourceId,body.sourceRevision,body.correlationDomain]);}
  /** Start is committed before observations; only a genuine capability owner may bind its clock upper bound. */
  async startEpochInSession(session:ClientSession,identity:{tenantId:string;principalId:string},raw:unknown,now:number){
    this.assertSession(session);const body=GenericObservationEpochStartSchema.parse(raw);
    if(!ref.safeParse(identity.tenantId).success||!ref.safeParse(identity.principalId).success||!Number.isSafeInteger(now)||now<0)throw unavailable();
    await touchActiveAlertsTenant(this.connection,session,identity.tenantId);
    const sourceControl=await this.source.assertObservationWriterInSession(session,identity.tenantId);
    const proof=await this.capability.assertCurrentInSession(session,{...identity,...body},now);
    if(!proof||proof.origin!=='simulated'||!/^[a-f0-9]{64}$/.test(proof.qualificationHash)||!Number.isSafeInteger(proof.validUntil)||proof.validUntil<=now)throw unavailable();
    await this.grant.useInSession(session,{tenantId:identity.tenantId,registryId:body.registryId,clientId:identity.principalId,iamGeneration:proof.iamGeneration,deviceGeneration:proof.deviceGeneration});
    const scope={tenantId:identity.tenantId,policyId:sourceControlPolicyId(identity.tenantId)},key=policyHash([identity.tenantId,body.registryId,body.sourceId,body.sourceRevision,body.correlationDomain]);
    const previous=await this.rows.findOne({...scope,kind:HEAD,key}).session(session).lean().exec();
    const data={version:1,tenantId:identity.tenantId,registryId:body.registryId,sourceId:body.sourceId,sourceRevision:body.sourceRevision,
      correlationDomain:body.correlationDomain,principalId:identity.principalId,epoch:body.epoch,capabilityId:body.capabilityId,capabilityRevision:body.capabilityRevision,
      qualificationHash:proof.qualificationHash,iamGeneration:proof.iamGeneration,deviceGeneration:proof.deviceGeneration,sourceControl,state:'arming',lastSequence:0,digest:zero,eventRefs:[]};
    const epochKey=policyHash([key,body.epoch]),retained=await this.rows.findOne({...scope,kind:EPOCH,key:epochKey}).session(session).lean().exec();
    if(retained){if(policyHash(retained.data)!==policyHash(data))throw unavailable();return {status:'duplicate' as const};}
    if(previous)throw unavailable();
    await this.rows.create([{...scope,kind:EPOCH,key:epochKey,data},{...scope,kind:HEAD,key,data,fence:1}],{session,ordered:true});return {status:'started' as const};
  }
  /** The capability owner must independently bind a post-commit clock to the exact arming receipt. */
  async activateEpochInSession(session:ClientSession,identity:{tenantId:string;principalId:string},raw:unknown,now:number){
    this.assertSession(session);const body=GenericObservationEpochStartSchema.parse(raw);await touchActiveAlertsTenant(this.connection,session,identity.tenantId);
    const sourceControl=await this.source.assertObservationWriterInSession(session,identity.tenantId);
    const scope={tenantId:identity.tenantId,policyId:sourceControlPolicyId(identity.tenantId)},key=policyHash([identity.tenantId,body.registryId,body.sourceId,body.sourceRevision,body.correlationDomain]);
    const epoch=await this.rows.findOne({...scope,kind:EPOCH,key:policyHash([key,body.epoch])}).session(session).lean().exec();
    const head=await this.rows.findOne({...scope,kind:HEAD,key}).session(session).lean().exec();
    const initial=epoch?.data as {state?:unknown;principalId?:unknown;qualificationHash?:unknown;iamGeneration?:unknown;deviceGeneration?:unknown;sourceControl?:unknown}|undefined;
    if(!epoch||!head||!initial||initial.state!=='arming'||initial.principalId!==identity.principalId||policyHash(initial.sourceControl)!==policyHash(sourceControl))throw unavailable();
    const currentProof=await this.capability.assertCurrentInSession(session,{...identity,...body},now);
    if(!currentProof||currentProof.origin!=='simulated'||currentProof.qualificationHash!==initial.qualificationHash||currentProof.iamGeneration!==initial.iamGeneration||currentProof.deviceGeneration!==initial.deviceGeneration)throw unavailable();
    await this.grant.useInSession(session,{tenantId:identity.tenantId,registryId:body.registryId,clientId:identity.principalId,iamGeneration:currentProof.iamGeneration,deviceGeneration:currentProof.deviceGeneration});
    const armingHash=policyHash(initial),activation=await this.capability.assertEpochActivationInSession(session,{...identity,...body},armingHash,now);
    if(!activation||activation.qualificationHash!==initial.qualificationHash||!/^[a-f0-9]{64}$/.test(activation.activationHash)||
      !Number.isSafeInteger(activation.epochStartUpperAt)||activation.epochStartUpperAt<1||
      !Number.isSafeInteger(activation.validUntil)||activation.validUntil<=now)throw unavailable();
    const data={...initial,state:'active',armingHash,activationHash:activation.activationHash,epochStartUpperAt:activation.epochStartUpperAt,
      watermark:activation.epochStartUpperAt-1,upperAt:activation.epochStartUpperAt,upperInclusive:true};
    const current=head.data as {state?:unknown;armingHash?:unknown;activationHash?:unknown}|undefined;
    if(current?.state==='active'){if(current.armingHash!==armingHash||current.activationHash!==activation.activationHash)throw unavailable();return {status:'duplicate' as const};}
    if(policyHash(head.data)!==armingHash)throw unavailable();
    const changed=await this.rows.updateOne({_id:head._id,'data.state':'arming'},{$set:{data},$inc:{fence:1}},{session}).exec();
    if(changed.modifiedCount!==1)throw unavailable();return {status:'active' as const};
  }
  async closeEpochInSession(session:ClientSession,identity:{tenantId:string;principalId:string},raw:unknown,now:number){
    this.assertSession(session);const body=GenericObservationEpochStartSchema.parse(raw),scope={tenantId:identity.tenantId,policyId:sourceControlPolicyId(identity.tenantId)},key=policyHash([identity.tenantId,body.registryId,body.sourceId,body.sourceRevision,body.correlationDomain]);
    await touchActiveAlertsTenant(this.connection,session,identity.tenantId);const control=await this.source.assertObservationWriterInSession(session,identity.tenantId),head=await this.rows.findOne({...scope,kind:HEAD,key}).session(session).lean().exec();
    const data=head?.data as {principalId?:unknown;epoch?:unknown;capabilityId?:unknown;capabilityRevision?:unknown;sourceControl?:unknown;state?:unknown}|undefined;
    if(!head){const prior=await this.rows.findOne({...scope,kind:'i3.generic-observation-closure',key:policyHash([key,body.epoch])}).session(session).lean().exec(),stored=prior?.data as Record<string,unknown>|undefined;if(stored&&stored.tenantId===identity.tenantId&&stored.principalId===identity.principalId&&Object.entries(body).every(([name,value])=>stored[name]===value))return {status:'duplicate' as const};throw unavailable();}
    if(!data||data.principalId!==identity.principalId||data.epoch!==body.epoch||data.capabilityId!==body.capabilityId||data.capabilityRevision!==body.capabilityRevision||policyHash(data.sourceControl)!==policyHash(control)||!['arming','active'].includes(String(data.state)))throw unavailable();
    const receipt={version:1,tenantId:identity.tenantId,principalId:identity.principalId,...body,headHash:policyHash(data),closedAt:now};
    await this.rows.create([{...scope,kind:'i3.generic-observation-closure',key:policyHash([key,body.epoch]),data:receipt}],{session,ordered:true});
    const removed=await this.rows.deleteOne({_id:head._id,data:{$eq:data}},{session}).exec();if(removed.deletedCount!==1)throw unavailable();return {status:'closed' as const};
  }
  private async activationFor(session:ClientSession,identity:{tenantId:string;principalId:string},body:GenericObservationCheckpointBody,now:number){
    const scope={tenantId:identity.tenantId,policyId:sourceControlPolicyId(identity.tenantId)},key=this.key(identity.tenantId,body);
    const row=await this.rows.findOne({...scope,kind:EPOCH,key:policyHash([key,body.epoch])}).session(session).lean().exec();
    if(!row)return null;
    const start=GenericObservationEpochStartSchema.parse({registryId:body.registryId,sourceId:body.sourceId,sourceRevision:body.sourceRevision,capabilityId:body.capabilityId,capabilityRevision:body.capabilityRevision,correlationDomain:body.correlationDomain,epoch:body.epoch});
    const activation=await this.capability.assertEpochActivationInSession(session,{...identity,...start},policyHash(row.data),now);
    if(!activation||!/^[a-f0-9]{64}$/.test(activation.activationHash)||!Number.isSafeInteger(activation.epochStartUpperAt)||activation.epochStartUpperAt<1||
      !Number.isSafeInteger(activation.validUntil)||activation.validUntil<=now)return null;
    return {...activation,armingHash:policyHash(row.data)};
  }
  async readSelectorInSession(session:ClientSession,identity:{tenantId:string;principalId:string},selector:{id:string;sourceId:string;sourceRevision:string;registryId:string;scopeHash:string},acceptedFactIds:readonly string[],now:number){
    this.assertSession(session);
    const key=policyHash([identity.tenantId,selector.registryId,selector.sourceId,selector.sourceRevision,'camera']);
    const scope={tenantId:identity.tenantId,policyId:sourceControlPolicyId(identity.tenantId)};
    const head=await this.rows.findOne({...scope,kind:HEAD,key}).session(session).lean().exec(),data=head?.data as {checkpointId?:unknown}|undefined;
    if(typeof data?.checkpointId!=='string'||!ref.safeParse(data.checkpointId).success)return null;
    const row=await this.rows.findOne({...scope,kind:CHECKPOINT,key:policyHash([key,data.checkpointId])}).session(session).lean().exec();
    const body=(row?.data as {body?:unknown}|undefined)?.body;
    return this.readCurrentInSession(session,identity,body,{selectorId:selector.id,scopeHash:selector.scopeHash,acceptedFactIds},now);
  }
  /** Read a single current checkpoint only after matching every retained SOURCE event to the case. */
  async readCurrentInSession(session:ClientSession,identity:{tenantId:string;principalId:string},raw:unknown,input:{selectorId:string;scopeHash:string;acceptedFactIds:readonly string[]},now:number):Promise<{proof:ResponseV2Completeness;validUntil:number}|null>{
    this.assertSession(session);const parsed=GenericObservationCheckpointBodySchema.safeParse(raw),accepted=new Set(input.acceptedFactIds);
    if(!parsed.success||!ref.safeParse(input.selectorId).success||!/^[a-f0-9]{64}$/.test(input.scopeHash)||accepted.size!==input.acceptedFactIds.length||accepted.size>256)return null;
    const body=parsed.data,scope={tenantId:identity.tenantId,policyId:sourceControlPolicyId(identity.tenantId)},key=this.key(identity.tenantId,body);
    await touchActiveAlertsTenant(this.connection,session,identity.tenantId);
    const sourceControl=await this.source.assertObservationWriterInSession(session,identity.tenantId);
    const proof=await this.capability.assertCurrentInSession(session,{...identity,registryId:body.registryId,sourceId:body.sourceId,sourceRevision:body.sourceRevision,
      capabilityId:body.capabilityId,capabilityRevision:body.capabilityRevision,correlationDomain:body.correlationDomain,epoch:body.epoch},now);
    const activation=await this.activationFor(session,identity,body,now);
    if(!proof||proof.origin!=='simulated'||!activation||activation.qualificationHash!==proof.qualificationHash||!/^[a-f0-9]{64}$/.test(proof.qualificationHash)||!Number.isSafeInteger(proof.validUntil)||proof.validUntil<=now||
      activation.epochStartUpperAt>body.lowerAt||!Number.isSafeInteger(proof.maxClockErrorMs)||proof.maxClockErrorMs<0||
      proof.maxClockErrorMs<body.clockErrorMs||!Number.isSafeInteger(proof.maxPrecisionMs)||proof.maxPrecisionMs<1||!Number.isSafeInteger(proof.maxLatenessMs)||proof.maxLatenessMs<0||
      !Number.isSafeInteger(proof.clockLowerAt)||!Number.isSafeInteger(proof.clockUpperAt)||proof.clockLowerAt<0||
      proof.clockUpperAt>=proof.validUntil||body.watermark>proof.clockLowerAt-proof.maxLatenessMs)return null;
    await this.grant.useInSession(session,{tenantId:identity.tenantId,registryId:body.registryId,clientId:identity.principalId,iamGeneration:proof.iamGeneration,deviceGeneration:proof.deviceGeneration});
    const digest=policyHash({version:1,...identity,body,qualificationHash:proof.qualificationHash});
    const row=await this.rows.findOne({...scope,kind:CHECKPOINT,key:policyHash([key,body.checkpointId])}).session(session).lean().exec();
    const head=await this.rows.findOne({...scope,kind:HEAD,key}).session(session).lean().exec();
    const expected={version:1,...identity,body,qualificationHash:proof.qualificationHash,digest};
    const current=head?.data as {state?:unknown;digest?:unknown;sourceControl?:unknown;qualificationHash?:unknown;iamGeneration?:unknown;deviceGeneration?:unknown;epochStartUpperAt?:unknown;armingHash?:unknown;activationHash?:unknown}|undefined;
    if(!row||policyHash(row.data)!==policyHash(expected)||!head||current?.digest!==digest||current.qualificationHash!==proof.qualificationHash||current.iamGeneration!==proof.iamGeneration||current.deviceGeneration!==proof.deviceGeneration||
      current.state!=='active'||current.epochStartUpperAt!==activation.epochStartUpperAt||current.armingHash!==activation.armingHash||current.activationHash!==activation.activationHash||policyHash(current.sourceControl)!==policyHash(sourceControl))return null;
    const fence=await this.rows.updateOne({_id:head._id,'data.digest':digest},{$inc:{fence:1}},{session}).exec();if(fence.modifiedCount!==1)return null;
    const margin=proof.maxClockErrorMs+proof.maxPrecisionMs-1;
    if(!Number.isSafeInteger(margin))return null;
    const lower=Math.max(0,body.lowerAt-margin),upper=body.upperAt+margin;
    if(!Number.isSafeInteger(upper))return null;
    const indexes=await this.rows.collection.indexes();
    if(!indexes.some(index=>index.name==='response_policy_generic_observation_facts_v1'&&JSON.stringify(index.key)===JSON.stringify({tenantId:1,policyId:1,kind:1,'data.fact.registryId':1,'data.fact.typeKey':1,'data.fact.occurredAt':1})&&
      JSON.stringify(index.partialFilterExpression)===JSON.stringify({kind:'i4.source-actionable','data.fact.edge':'exact_type'})&&!index.sparse))return null;
    const records=await this.rows.find({...scope,kind:SOURCE_FACT_KIND,'data.fact.edge':'exact_type','data.fact.registryId':body.registryId,
      'data.fact.typeKey':body.sourceId,'data.fact.occurredAt':{$gte:lower,$lte:upper}}).hint('response_policy_generic_observation_facts_v1').limit(257).session(session).lean().exec();
    if(records.length>256)return null;
    const listed=new Map(body.dispositions.flatMap(item=>item.kind==='event'?[[item.eventId,item.inputHash] as const]:[])),seen=new Set<string>();
    for(const record of records){
      const stored=SourceFactRecordSchema.safeParse(record.data);if(!stored.success)return null;
      const fact=stored.data.fact,factId=sourceFactId(identity.tenantId,body.registryId,fact.eventId,'exact_type');
      if(fact.id!==factId||record.key!==factId||fact.tenantId!==identity.tenantId||fact.registryId!==body.registryId||fact.typeKey!==body.sourceId)return null;
      const admissionRow=await this.rows.findOne({...scope,kind:GENERIC_EVENT_ADMISSION_KIND,key:factId}).session(session).lean().exec();
      const bindingRow=await this.rows.findOne({...scope,kind:CATALOG_EVENT_BINDING_KIND,key:factId}).session(session).lean().exec();
      const admission=GenericEventAdmissionReceiptSchema.safeParse(admissionRow?.data),binding=CatalogEventBindingSchema.safeParse(bindingRow?.data);
      if(!admission.success||!binding.success||admission.data.admission.assurance!=='bounded'||binding.data.catalogSemanticRevision!==body.sourceRevision||
        binding.data.catalogKey!==body.sourceId||binding.data.digest!==admission.data.catalogBindingHash||admission.data.admission.principalId!==identity.principalId||
        admission.data.admission.clockErrorMs>proof.maxClockErrorMs||admission.data.admission.precisionMs>proof.maxPrecisionMs)return null;
      const event=admission.data.admission;
      if(event.upperAt<body.lowerAt||event.lowerAt>body.upperAt)continue;
      if(listed.get(event.eventId)!==event.inputHash||!accepted.has(factId)||seen.has(event.eventId))return null;
      seen.add(event.eventId);
      const retained=await this.source.readRetainedGenericInSession(session,admission.data.reference as SourceActionableReference);
      if(!retained||retained.eventId!==event.eventId||retained.id!==factId||retained.registryId!==body.registryId)return null;
    }
    if(seen.size!==listed.size)return null;
    return {validUntil:Math.min(proof.validUntil,activation.validUntil),proof:{selectorId:input.selectorId,sourceId:body.sourceId,registryId:body.registryId,scopeHash:input.scopeHash,sourceContract:policyHash([body.capabilityId,body.capabilityRevision,proof.qualificationHash]),
      sourceRevision:body.sourceRevision,epoch:body.epoch,checkpointId:body.checkpointId,proofRef:digest,gapFree:true,origin:'simulated',observedNowLowerAt:proof.clockLowerAt,simulatedGrantRef:{tenantId:identity.tenantId,registryId:body.registryId,clientId:identity.principalId,iamGeneration:proof.iamGeneration,deviceGeneration:proof.deviceGeneration,checkpointDigest:digest},clockErrorMs:body.clockErrorMs,
      lower:body.lowerAt,upper:body.upperAt,lowerInclusive:body.lowerInclusive,upperInclusive:body.upperInclusive,watermark:body.watermark}};
  }
  async commitInSession(session:ClientSession,identity:{tenantId:string;principalId:string},raw:unknown,now:number){
    this.assertSession(session);const body=GenericObservationCheckpointBodySchema.parse(raw);
    if(!ref.safeParse(identity.tenantId).success||!ref.safeParse(identity.principalId).success||body.correlationDomain!=='camera'||!Number.isSafeInteger(now)||now<0||body.watermark>now)throw unavailable();
    const indexes=await this.rows.collection.indexes();
    if(!indexes.some(index=>index.name==='response_policy_generic_observation_source_v1'&&
      JSON.stringify(index.key)===JSON.stringify({tenantId:1,kind:1,'data.registryId':1,'data.sourceId':1})&&
      JSON.stringify(index.partialFilterExpression)===JSON.stringify({kind:'i3.generic-observation-frontier'})&&!index.sparse))throw unavailable();
    await touchActiveAlertsTenant(this.connection,session,identity.tenantId);
    const sourceControl=await this.source.assertObservationWriterInSession(session,identity.tenantId);
    const scope={tenantId:identity.tenantId,policyId:sourceControlPolicyId(identity.tenantId)},key=this.key(identity.tenantId,body);
    const saved=await this.rows.findOne({...scope,kind:CHECKPOINT,key:policyHash([key,body.checkpointId])}).session(session).lean().exec();
    if(saved){const data=saved.data as {version?:unknown;tenantId?:unknown;principalId?:unknown;body?:unknown;qualificationHash?:unknown;digest?:unknown};
      if(data.version!==1||data.tenantId!==identity.tenantId||data.principalId!==identity.principalId||policyHash(data.body)!==policyHash(body)||
        typeof data.qualificationHash!=='string'||!/^[a-f0-9]{64}$/.test(data.qualificationHash)||
        data.digest!==policyHash({version:1,...identity,body,qualificationHash:data.qualificationHash}))throw unavailable();
      return {status:'duplicate' as const,digest:data.digest};}
    const proof=await this.capability.assertCurrentInSession(session,{...identity,registryId:body.registryId,sourceId:body.sourceId,sourceRevision:body.sourceRevision,
      capabilityId:body.capabilityId,capabilityRevision:body.capabilityRevision,correlationDomain:body.correlationDomain,epoch:body.epoch},now);
    if(!proof||proof.origin!=='simulated'||!/^[a-f0-9]{64}$/.test(proof.qualificationHash)||!Number.isSafeInteger(proof.maxClockErrorMs)||proof.maxClockErrorMs<0||
      !Number.isSafeInteger(proof.maxPrecisionMs)||proof.maxPrecisionMs<1||!Number.isSafeInteger(proof.maxLatenessMs)||proof.maxLatenessMs<0||!Number.isSafeInteger(proof.validUntil)||proof.validUntil<=now||
      body.clockErrorMs>proof.maxClockErrorMs||!Number.isSafeInteger(proof.clockLowerAt)||!Number.isSafeInteger(proof.clockUpperAt)||proof.clockLowerAt<0||
      proof.clockUpperAt>=proof.validUntil||body.watermark>proof.clockLowerAt-proof.maxLatenessMs)throw unavailable();
    const activation=await this.activationFor(session,identity,body,now);
    if(!activation||activation.qualificationHash!==proof.qualificationHash)throw unavailable();
    await this.grant.useInSession(session,{tenantId:identity.tenantId,registryId:body.registryId,clientId:identity.principalId,iamGeneration:proof.iamGeneration,deviceGeneration:proof.deviceGeneration});
    const digest=policyHash({version:1,...identity,body,qualificationHash:proof.qualificationHash});
    const head=await this.rows.findOne({...scope,kind:HEAD,key}).session(session).lean().exec();
    const previous=head?.data as {state?:unknown;epoch?:unknown;principalId?:unknown;capabilityId?:unknown;capabilityRevision?:unknown;qualificationHash?:unknown;iamGeneration?:unknown;deviceGeneration?:unknown;sourceControl?:unknown;epochStartUpperAt?:unknown;armingHash?:unknown;activationHash?:unknown;lastSequence?:unknown;digest?:unknown;watermark?:unknown;upperAt?:unknown;upperInclusive?:unknown}|undefined;
    if(!previous||previous.state!=='active'||previous.epoch!==body.epoch||previous.principalId!==identity.principalId||previous.capabilityId!==body.capabilityId||
       previous.capabilityRevision!==body.capabilityRevision||previous.qualificationHash!==proof.qualificationHash||previous.iamGeneration!==proof.iamGeneration||previous.deviceGeneration!==proof.deviceGeneration||policyHash(previous.sourceControl)!==policyHash(sourceControl)||previous.epochStartUpperAt!==activation.epochStartUpperAt||previous.armingHash!==activation.armingHash||previous.activationHash!==activation.activationHash||
       previous.lastSequence!==body.firstSequence-1||previous.digest!==body.previousCheckpointHash||typeof previous.watermark!=='number'||body.watermark<previous.watermark||
       typeof previous.upperAt!=='number'||typeof previous.epochStartUpperAt!=='number'||body.lowerAt<previous.epochStartUpperAt||body.lowerAt>previous.upperAt||
       body.lowerAt===previous.upperAt&&previous.upperInclusive!==true&&!body.lowerInclusive)throw unavailable();
    const eventRefs:Array<{eventId:string;factId:string;factHash:string}>=[];
    for(const item of body.dispositions){if(item.kind!=='event')continue;
      const factId=sourceFactId(identity.tenantId,body.registryId,item.eventId,'exact_type');
      const [receiptRow,bindingRow]=[await this.rows.findOne({...scope,kind:GENERIC_EVENT_ADMISSION_KIND,key:factId}).session(session).lean().exec(),
        await this.rows.findOne({...scope,kind:CATALOG_EVENT_BINDING_KIND,key:factId}).session(session).lean().exec()];
      const receipt=GenericEventAdmissionReceiptSchema.safeParse(receiptRow?.data),binding=CatalogEventBindingSchema.safeParse(bindingRow?.data);
      if(!receipt.success||!binding.success||receipt.data.admission.assurance!=='bounded'||receipt.data.admission.principalId!==identity.principalId||
        receipt.data.admission.tenantId!==identity.tenantId||receipt.data.admission.registryId!==body.registryId||receipt.data.admission.eventId!==item.eventId||
        receipt.data.admission.inputHash!==item.inputHash||receipt.data.admission.clockErrorMs>proof.maxClockErrorMs||receipt.data.admission.precisionMs>proof.maxPrecisionMs||receipt.data.admission.lowerAt<body.lowerAt||receipt.data.admission.upperAt>body.upperAt||
        receipt.data.reference.id!==factId||binding.data.digest!==receipt.data.catalogBindingHash||binding.data.catalogKey!==body.sourceId||
        binding.data.catalogSemanticRevision!==body.sourceRevision||binding.data.sourceFactHash!==receipt.data.reference.hash)throw unavailable();
      eventRefs.push({eventId:item.eventId,factId,factHash:receipt.data.reference.hash});
    }
    // The writer-wide late-event barrier and full interval scan are mandatory before this record can issue evidence.
    // Until those owners are composed this record is a retained, non-authoritative candidate only.
    const candidate={version:1,...identity,body,qualificationHash:proof.qualificationHash,digest};
    await this.rows.create([{...scope,kind:CHECKPOINT,key:policyHash([key,body.checkpointId]),data:candidate}],{session,ordered:true});
    const next={version:1,tenantId:identity.tenantId,registryId:body.registryId,sourceId:body.sourceId,sourceRevision:body.sourceRevision,correlationDomain:body.correlationDomain,principalId:identity.principalId,epoch:body.epoch,capabilityId:body.capabilityId,capabilityRevision:body.capabilityRevision,qualificationHash:proof.qualificationHash,iamGeneration:proof.iamGeneration,deviceGeneration:proof.deviceGeneration,sourceControl,state:'active',armingHash:activation.armingHash,activationHash:activation.activationHash,epochStartUpperAt:activation.epochStartUpperAt,lastSequence:body.lastSequence,checkpointId:body.checkpointId,digest,watermark:body.watermark,upperAt:body.upperAt,upperInclusive:body.upperInclusive,eventRefs};
    if(head){const result=await this.rows.updateOne({_id:head._id,'data.digest':previous!.digest},{$set:{data:next},$inc:{fence:1}},{session}).exec();if(result.modifiedCount!==1)throw unavailable();}
    else await this.rows.create([{...scope,kind:HEAD,key,data:next,fence:1}],{session,ordered:true});
    return {status:'candidate' as const,digest};
  }
}
