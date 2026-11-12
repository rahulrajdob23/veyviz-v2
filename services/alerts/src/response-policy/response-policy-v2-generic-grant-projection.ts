import {GenericProviderOperationSchema,genericProviderOperationMatches} from '../notification-decisions/generic-provider-operation';
import type {ClientSession,Connection,Model} from 'mongoose';
import {z} from 'zod';
import {GenericObservationGrantBlockSchema,GenericObservationGrantConfirmSchema,GenericObservationGrantAckSchema,type GenericObservationGrantBlock,type GenericObservationGrantConfirm} from '@veyviz/contracts/dist/generic-observation-grant-v1';
import {sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import {policyHash,ref} from './response-policy.contract';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
const hash=z.string().regex(/^[a-f0-9]{64}$/),generation=z.number().int().positive().safe();
const rowSchema=z.object({version:z.literal(1),tenantId:ref,registryId:ref,clientId:ref,issuer:z.enum(['iam','device_identity']),generation,
  commandId:ref,requestHash:hash,state:z.enum(['blocked','confirmed']),enabled:z.boolean(),authorityHash:hash.optional(),outcome:z.enum(['applied','cancelled']).optional()}).strict()
  .refine(value=>value.state==='blocked'?!value.enabled&&value.authorityHash===undefined&&value.outcome===undefined:value.authorityHash!==undefined&&value.outcome!==undefined);
const unavailable=()=>new Error('generic_observation_grant_unavailable');
/** Local projection only. Controller must verify exact block/terminal outbox in issuing owner first. */
export class GenericObservationGrantProjection {
 private readonly rows:Model<ResponsePolicyRecord<unknown>>;
 constructor(private readonly connection:Connection){this.rows=connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);}
 usesConnection(connection:Connection){return this.connection===connection;}
 private key(value:{tenantId:string;registryId:string;clientId:string;issuer:'iam'|'device_identity'}){return {tenantId:value.tenantId,policyId:sourceControlPolicyId(value.tenantId),kind:'i3.generic-observation-grant',key:policyHash([value.tenantId,value.registryId,value.clientId,value.issuer])};}
 private async fence(session:ClientSession,tenantId:string){if(!session.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient())throw unavailable();await touchActiveAlertsTenant(this.connection,session,tenantId);}
 private async assertNoExecutingProvider(session:ClientSession,input:GenericObservationGrantBlock){
  const pending=await this.rows.find({tenantId:input.tenantId,kind:'i4.generic-provider-operation',$or:[{'data.state':'open'},{'data.state':'committed','data.status':'reconciliation'}]}).limit(501).maxTimeMS(3000).session(session).lean().exec();
  if(pending.length>500)throw unavailable();
  for(const row of pending){const retained=z.object({operation:z.unknown(),providerExecution:z.object({binding:z.unknown(),bindingHash:hash,cutHash:hash}).passthrough()}).passthrough().safeParse(row.data);if(!retained.success)throw unavailable();
   const operation=GenericProviderOperationSchema.safeParse(retained.data.operation),binding=retained.data.providerExecution.binding;
   if(!operation.success||!binding||typeof binding!=='object'||Array.isArray(binding)||operation.data.tenantId!==input.tenantId||operation.data.operationId!==row.key||
     retained.data.providerExecution.bindingHash!==policyHash(binding)||retained.data.providerExecution.cutHash!==operation.data.cutHash||!genericProviderOperationMatches(operation.data,binding))throw unavailable();
   if(operation.data.simulatedGrantRefs?.some(item=>item.tenantId===input.tenantId&&item.registryId===input.registryId&&item.clientId===input.clientId))throw unavailable();
  }
 }
 async blockInSession(session:ClientSession,raw:GenericObservationGrantBlock){
  const input=GenericObservationGrantBlockSchema.parse(raw);await this.fence(session,input.tenantId);await this.assertNoExecutingProvider(session,input);const key=this.key(input),row=await this.rows.findOne(key).session(session).lean().exec();
  if(row){const old=rowSchema.parse(row.data);if(old.tenantId!==input.tenantId||old.registryId!==input.registryId||old.clientId!==input.clientId||old.issuer!==input.issuer)throw unavailable();if(old.generation>input.generation)return GenericObservationGrantAckSchema.parse({...input,state:old.state,currentGeneration:old.generation,result:'stale'});
   if(old.generation===input.generation){if(old.commandId!==input.commandId||old.requestHash!==input.requestHash)throw unavailable();return GenericObservationGrantAckSchema.parse({...input,state:old.state,currentGeneration:old.generation,result:'duplicate'});}
   const changed=await this.rows.updateOne({...key,_id:row._id,data:{$eq:row.data}},{$set:{data:{...input,state:'blocked',enabled:false}},$inc:{fence:1}},{session}).exec();if(changed.modifiedCount!==1)throw unavailable();
  }else await this.rows.create([{...key,data:{...input,state:'blocked',enabled:false},fence:1}],{session,ordered:true});
  return GenericObservationGrantAckSchema.parse({...input,state:'blocked',currentGeneration:input.generation,result:'accepted'});
 }
 async confirmInSession(session:ClientSession,raw:GenericObservationGrantConfirm){
  const input=GenericObservationGrantConfirmSchema.parse(raw);await this.fence(session,input.tenantId);const key=this.key(input),row=await this.rows.findOne(key).session(session).lean().exec(),old=rowSchema.safeParse(row?.data);
  if(!old.success||old.data.tenantId!==input.tenantId||old.data.registryId!==input.registryId||old.data.clientId!==input.clientId||old.data.issuer!==input.issuer||old.data.generation!==input.generation||old.data.commandId!==input.commandId||old.data.requestHash!==input.requestHash)throw unavailable();
  const data=rowSchema.parse({...input,state:'confirmed'}),{enabled:_enabled,authorityHash:_authorityHash,outcome:_outcome,...base}=input;
  if(old.data.state==='confirmed'){if(policyHash(old.data)!==policyHash(data))throw unavailable();return GenericObservationGrantAckSchema.parse({...base,state:'confirmed',currentGeneration:input.generation,result:'duplicate'});}
  const changed=await this.rows.updateOne({...key,_id:row!._id,data:{$eq:row!.data}},{$set:{data},$inc:{fence:1}},{session}).exec();if(changed.modifiedCount!==1)throw unavailable();
  return GenericObservationGrantAckSchema.parse({...base,state:'confirmed',currentGeneration:input.generation,result:'accepted'});
 }
 async readCurrentInSession(session:ClientSession,input:{tenantId:string;registryId:string;clientId:string}){
  await this.fence(session,input.tenantId);const generations:Partial<Record<'iam'|'device_identity',number>>={};
  for(const issuer of ['iam','device_identity'] as const){const key=this.key({...input,issuer}),row=await this.rows.findOne(key).session(session).lean().exec(),parsed=rowSchema.safeParse(row?.data);
   if(!parsed.success||parsed.data.tenantId!==input.tenantId||parsed.data.registryId!==input.registryId||parsed.data.clientId!==input.clientId||parsed.data.issuer!==issuer||parsed.data.state!=='confirmed'||!parsed.data.enabled)throw unavailable();
   const changed=await this.rows.updateOne({...key,_id:row!._id,data:{$eq:row!.data}},{$inc:{fence:1}},{session}).exec();if(changed.modifiedCount!==1)throw unavailable();generations[issuer]=parsed.data.generation;}
  if(!generations.iam||!generations.device_identity)throw unavailable();return {iamGeneration:generations.iam,deviceGeneration:generations.device_identity};
 }
 /** A timer/ingest transaction must consume both current issuer generations. */
 async useInSession(session:ClientSession,input:{tenantId:string;registryId:string;clientId:string;iamGeneration:number;deviceGeneration:number}){
  await this.fence(session,input.tenantId);
  for(const [issuer,expected] of [['iam',input.iamGeneration],['device_identity',input.deviceGeneration]] as const){
   const key=this.key({...input,issuer}),row=await this.rows.findOne(key).session(session).lean().exec(),parsed=rowSchema.safeParse(row?.data);
   if(!parsed.success||parsed.data.tenantId!==input.tenantId||parsed.data.registryId!==input.registryId||parsed.data.clientId!==input.clientId||parsed.data.issuer!==issuer||parsed.data.state!=='confirmed'||!parsed.data.enabled||parsed.data.generation!==expected)throw unavailable();
   const changed=await this.rows.updateOne({...key,_id:row!._id,data:{$eq:row!.data}},{$inc:{fence:1}},{session}).exec();if(changed.modifiedCount!==1)throw unavailable();
  }
 }
}
