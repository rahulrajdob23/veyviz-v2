import type {ClientSession,Connection,Model} from 'mongoose';
import {GenericCameraAuthorityBlockV1Schema,GenericCameraAuthorityConfirmV1Schema,GenericCameraAuthorityAckV1Schema,
  GenericCameraCanonicalScopeV1Schema,genericCameraSemanticState,type GenericCameraAuthorityBlockV1,type GenericCameraAuthorityConfirmV1} from '@veyviz/contracts/dist/generic-camera-authority-v1';
import {z} from 'zod';
import {policyHash,ref} from './response-policy.contract';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import {GenericProviderOperationSchema,genericProviderOperationMatches} from '../notification-decisions/generic-provider-operation';

const hash=z.string().regex(/^[a-f0-9]{64}$/),generation=z.number().int().positive().safe();
const rowSchema=z.object({version:z.literal(1),tenantId:ref,registryId:ref,generation,commandId:ref,requestHash:hash,cohortDigest:hash,
  state:z.enum(['blocked','confirmed']),canonicalScope:GenericCameraCanonicalScopeV1Schema.nullable(),semanticHash:hash,enabled:z.boolean(),outcome:z.enum(['applied','cancelled']).optional()}).strict()
  .refine(value=>value.state==='confirmed'?value.outcome!==undefined:value.outcome===undefined);
export type GenericCameraBlock=GenericCameraAuthorityBlockV1;
export type GenericCameraConfirmation=GenericCameraAuthorityConfirmV1;
const unavailable=()=>new Error('generic_camera_scope_unavailable');
/** Local owner only: caller authenticates the command and verifies committed-outbox provenance for confirmation. */
export class GenericCameraScopeProjection {
  private readonly rows:Model<ResponsePolicyRecord>;
  constructor(private readonly connection:Connection){this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);}
  private scope(tenantId:string,registryId:string){return {tenantId,policyId:`i3-camera-scope:${policyHash([tenantId,registryId])}`,kind:'i3.generic-camera-scope',key:'head'};}
  private async check(session:ClientSession,tenantId:string){
    if(!session.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient())throw unavailable();
    await touchActiveAlertsTenant(this.connection,session,tenantId);
  }
  private async assertNoExecutingProvider(session:ClientSession,tenantId:string,registryId:string){
    // The same projection row is written by provider admission and block; a transaction retry
    // observes the durable operation before acknowledging a later camera block.
    const pending=await this.rows.find({tenantId,kind:'i4.generic-provider-operation',
      $or:[{'data.state':'open'},{'data.state':'committed','data.status':'reconciliation'}]}).limit(501).maxTimeMS(3000).session(session).lean().exec();
    if(pending.length>500)throw unavailable();
    for(const row of pending){
      const operation=GenericProviderOperationSchema.safeParse(row.data?.operation),binding=row.data?.providerExecution?.binding;
      if(!operation.success||!binding||typeof binding!=='object'||Array.isArray(binding)||operation.data.tenantId!==tenantId||
        operation.data.operationId!==row.key||binding.tenantId!==tenantId||row.data?.providerExecution?.bindingHash!==policyHash(binding)||
        row.data?.providerExecution?.cutHash!==operation.data.cutHash||!genericProviderOperationMatches(operation.data,binding)||
        operation.data.registryIds.includes(registryId))throw unavailable();
    }
  }
  /** All members block atomically; acknowledge only after majority commit. */
  async blockInSession(session:ClientSession,raw:GenericCameraBlock){
    const input=GenericCameraAuthorityBlockV1Schema.parse(raw);await this.check(session,input.tenantId);
    const results:Array<{registryId:string;requestedGeneration:number;generation:number;state:'blocked'|'confirmed';result:'accepted'|'duplicate'|'stale'}>=[];
    for(const member of input.members){
      const identity=this.scope(input.tenantId,member.registryId),existing=await this.rows.findOne(identity).session(session).lean().exec();
      if(existing){
        const parsed=rowSchema.safeParse(existing.data);if(!parsed.success)throw unavailable();const old=parsed.data;
        if(old.tenantId!==input.tenantId||old.registryId!==member.registryId)throw unavailable();
        if(old.generation>member.generation){results.push({registryId:member.registryId,requestedGeneration:member.generation,generation:old.generation,state:old.state,result:'stale'});continue;}
        if(old.generation===member.generation){
          if(old.commandId!==input.commandId||old.requestHash!==input.requestHash||old.cohortDigest!==input.cohortDigest)throw unavailable();
          results.push({registryId:member.registryId,requestedGeneration:member.generation,generation:old.generation,state:old.state,result:'duplicate'});continue;
        }
        await this.assertNoExecutingProvider(session,input.tenantId,member.registryId);
        const {outcome:priorOutcome,...prior}=old;void priorOutcome;
        const data=rowSchema.parse({...prior,generation:member.generation,commandId:input.commandId,requestHash:input.requestHash,cohortDigest:input.cohortDigest,state:'blocked',enabled:false});
        const changed=await this.rows.updateOne({...identity,data:{$eq:existing.data}},{$set:{data},$inc:{fence:1}},{session}).exec();
        if(changed.matchedCount!==1)throw unavailable();
      }else{
        await this.assertNoExecutingProvider(session,input.tenantId,member.registryId);
        await this.rows.create([{...identity,data:{version:1,tenantId:input.tenantId,registryId:member.registryId,generation:member.generation,
          commandId:input.commandId,requestHash:input.requestHash,cohortDigest:input.cohortDigest,state:'blocked',canonicalScope:null,
          semanticHash:policyHash({tenantId:input.tenantId,registryId:member.registryId,enabled:false}),enabled:false},fence:1}],{session});
      }
      results.push({registryId:member.registryId,requestedGeneration:member.generation,generation:member.generation,state:'blocked',result:'accepted'});
    }
    return GenericCameraAuthorityAckV1Schema.parse({version:1,tenantId:input.tenantId,commandId:input.commandId,requestHash:input.requestHash,cohortDigest:input.cohortDigest,members:results});
  }
  /** Only an authenticated committed-outbox confirmation may invoke this method. */
  async confirmInSession(session:ClientSession,raw:GenericCameraConfirmation){
    const input=GenericCameraAuthorityConfirmV1Schema.parse(raw);await this.check(session,input.tenantId);
    const results:Array<{registryId:string;requestedGeneration:number;generation:number;state:'blocked'|'confirmed';result:'accepted'|'duplicate'|'stale'}>=[];
    for(const member of input.members){
      if(member.canonicalScope&&(member.canonicalScope.tenantId!==input.tenantId||member.canonicalScope.registryId!==member.registryId)||
        member.enabled&&!member.canonicalScope||member.semanticHash!==policyHash(genericCameraSemanticState(input.tenantId,member.registryId,member.canonicalScope,member.enabled)))throw unavailable();
      const identity=this.scope(input.tenantId,member.registryId),existing=await this.rows.findOne(identity).session(session).lean().exec();
      const parsed=rowSchema.safeParse(existing?.data);if(!parsed.success)throw unavailable();const old=parsed.data;
      if(old.generation>member.generation){results.push({registryId:member.registryId,requestedGeneration:member.generation,generation:old.generation,state:old.state,result:'stale'});continue;}
      if(old.generation!==member.generation||old.commandId!==input.commandId||old.requestHash!==input.requestHash||old.cohortDigest!==input.cohortDigest)throw unavailable();
      const next=rowSchema.parse({...old,state:'confirmed',canonicalScope:member.canonicalScope,semanticHash:member.semanticHash,enabled:member.enabled,outcome:input.outcome});
      if(old.state==='confirmed'){if(policyHash(old)!==policyHash(next))throw unavailable();}
      else{const changed=await this.rows.updateOne({...identity,data:{$eq:existing!.data}},{$set:{data:next},$inc:{fence:1}},{session}).exec();if(changed.matchedCount!==1)throw unavailable();}
      results.push({registryId:member.registryId,requestedGeneration:member.generation,generation:member.generation,state:'confirmed',result:old.state==='confirmed'?'duplicate':'accepted'});
    }
    return GenericCameraAuthorityAckV1Schema.parse({version:1,tenantId:input.tenantId,commandId:input.commandId,requestHash:input.requestHash,cohortDigest:input.cohortDigest,members:results});
  }
  private async confirmedScope(session:ClientSession,tenantId:string,registryId:string,maxTimeMs?:number){
    if(!session.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient())throw unavailable();
    const identity=this.scope(tenantId,registryId);
    const query=this.rows.findOne(identity).session(session).lean();
    if(maxTimeMs!==undefined)query.maxTimeMS(maxTimeMs);
    const row=await query.exec();
    const parsed=rowSchema.safeParse(row?.data);
    if(!row||!parsed.success||parsed.data.tenantId!==tenantId||parsed.data.registryId!==registryId||
      parsed.data.state!=='confirmed'||!parsed.data.enabled||!parsed.data.canonicalScope||
      parsed.data.semanticHash!==policyHash(genericCameraSemanticState(tenantId,registryId,parsed.data.canonicalScope,parsed.data.enabled)))throw unavailable();
    return {row,identity,scope:parsed.data.canonicalScope};
  }
  async readCurrentScopeInSession(session:ClientSession,tenantId:string,registryId:string){
    return (await this.confirmedScope(session,tenantId,registryId,3000)).scope;
  }
  async currentScopeInSession(session:ClientSession,tenantId:string,registryId:string){
    await this.check(session,tenantId);
    const {row,identity,scope}=await this.confirmedScope(session,tenantId,registryId);
    const changed=await this.rows.updateOne({...identity,_id:row._id,data:{$eq:row.data}},{$inc:{fence:1}},{session}).exec();
    if(changed.modifiedCount!==1)throw unavailable();
    return scope;
  }
  async usePolicyInSession(session:ClientSession,tenantId:string,registryId:string,siteId:string,revision:string){
    await this.check(session,tenantId);const identity=this.scope(tenantId,registryId);
    const row=await this.rows.findOne(identity).session(session).lean().exec(),parsed=rowSchema.safeParse(row?.data);
    if(!parsed.success)throw unavailable();const current=parsed.data;
    if(current.tenantId!==tenantId||current.registryId!==registryId||current.state!=='confirmed'||!current.enabled||!current.canonicalScope||
      current.canonicalScope.siteId!==siteId||current.canonicalScope.tenantId!==tenantId||current.canonicalScope.registryId!==registryId||
      current.semanticHash!==policyHash(genericCameraSemanticState(tenantId,registryId,current.canonicalScope,current.enabled))||revision!==`camera-scope:${policyHash(current.canonicalScope)}`)throw unavailable();
    const changed=await this.rows.updateOne({...identity,data:{$eq:row!.data}},{$inc:{fence:1}},{session}).exec();
    if(changed.matchedCount!==1)throw unavailable();
  }
  /** Fence the current canonical camera without treating an old SOURCE snapshot as current authority. */
  async useCurrentInSession(session:ClientSession,tenantId:string,registryId:string,siteId:string){
    await this.check(session,tenantId);const identity=this.scope(tenantId,registryId);
    const row=await this.rows.findOne(identity).session(session).lean().exec(),parsed=rowSchema.safeParse(row?.data);
    if(!parsed.success)throw unavailable();const current=parsed.data;
    if(current.tenantId!==tenantId||current.registryId!==registryId||current.state!=='confirmed'||!current.enabled||!current.canonicalScope||
      current.canonicalScope.tenantId!==tenantId||current.canonicalScope.registryId!==registryId||current.canonicalScope.siteId!==siteId||
      current.semanticHash!==policyHash(genericCameraSemanticState(tenantId,registryId,current.canonicalScope,current.enabled)))throw unavailable();
    const changed=await this.rows.updateOne({...identity,data:{$eq:row!.data}},{$inc:{fence:1}},{session}).exec();
    if(changed.matchedCount!==1)throw unavailable();
  }
}
