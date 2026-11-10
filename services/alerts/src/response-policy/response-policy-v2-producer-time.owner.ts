import type {ClientSession,Connection,Model} from 'mongoose';
import {z} from 'zod';
import {sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import {policyHash,ref} from './response-policy.contract';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {GenericHttpTimeAssumptionsSchema,type GenericHttpTimeAssumptions} from './response-policy-v2-generic-admission';

const scope=z.object({tenantId:ref,registryId:ref,principalId:ref}).strict();
const revision=scope.extend({version:z.literal(1),revision:z.number().int().positive().safe(),assumptions:GenericHttpTimeAssumptionsSchema}).strict();
const head=scope.extend({version:z.literal(1),revision:z.number().int().positive().safe(),enabled:z.boolean(),revisionHash:z.string().regex(/^[a-f0-9]{64}$/),revisionKey:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
type Scope=z.infer<typeof scope>;
type Revision=z.infer<typeof revision>;
const HEAD='i3.generic-producer-time-head',REVISION='i3.generic-producer-time-revision';

/** Internal owner: authorization of the human configuration action is required by its caller. */
export class GenericProducerTimeOwner {
  private readonly rows:Model<ResponsePolicyRecord<unknown>>;
  constructor(private readonly connection:Connection){this.rows=connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);}
  usesConnection(connection:Connection){return connection===this.connection;}
  private assertSession(session:ClientSession){if(!session.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient())throw new Error('generic_producer_time_unavailable');}
  private keys(value:Scope){const key=policyHash([value.tenantId,value.principalId,value.registryId]);return {tenantId:value.tenantId,policyId:sourceControlPolicyId(value.tenantId),key};}
  private async readRevision(session:ClientSession|null,value:Scope,revisionKey:string,expectedHash:string){
    const key=this.keys(value),row=await this.rows.findOne({...key,kind:REVISION,key:revisionKey}).session(session).lean().exec();
    const parsed=revision.safeParse(row?.data);
    if(!parsed.success||policyHash(parsed.data)!==expectedHash||revisionKey!==policyHash([key.key,parsed.data.assumptions.configId,parsed.data.assumptions.configRevision])||parsed.data.tenantId!==value.tenantId||
      parsed.data.registryId!==value.registryId||parsed.data.principalId!==value.principalId)throw new Error('generic_producer_time_unavailable');
    return parsed.data;
  }
  /** Called only inside an already-authorized current-actor configuration transaction. */
  async writeInSession(session:ClientSession,raw:unknown,expectedRevision:number,rawAssumptions:unknown,enabled:boolean){
    this.assertSession(session);const value=scope.parse(raw),assumptions=GenericHttpTimeAssumptionsSchema.parse(rawAssumptions);
    if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0||expectedRevision>=Number.MAX_SAFE_INTEGER||typeof enabled!=='boolean')throw new Error('generic_producer_time_unavailable');
    await touchActiveAlertsTenant(this.connection,session,value.tenantId);
    const key=this.keys(value),existing=await this.rows.findOne({...key,kind:HEAD}).session(session).lean().exec();
    if(existing){const parsed=head.parse(existing.data);if(parsed.revision!==expectedRevision||parsed.tenantId!==value.tenantId||parsed.registryId!==value.registryId||parsed.principalId!==value.principalId)throw new Error('generic_producer_time_revision_conflict');
      await this.readRevision(session,value,parsed.revisionKey,parsed.revisionHash);}
    else if(expectedRevision!==0)throw new Error('generic_producer_time_revision_conflict');
    const proposed:Revision={version:1,...value,revision:expectedRevision+1,assumptions};
    const revisionKey=policyHash([key.key,assumptions.configId,assumptions.configRevision]);
    const stored=await this.rows.findOne({...key,kind:REVISION,key:revisionKey}).session(session).lean().exec();
    const next=stored?revision.parse(stored.data):proposed;
    if(next.tenantId!==value.tenantId||next.registryId!==value.registryId||next.principalId!==value.principalId||policyHash(next.assumptions)!==policyHash(assumptions))throw new Error('generic_producer_time_revision_conflict');
    if(!stored)await this.rows.create([{...key,kind:REVISION,key:revisionKey,data:next}],{session,ordered:true});
    const nextHead={version:1 as const,...value,revision:expectedRevision+1,enabled,revisionKey,revisionHash:policyHash(next)};
    if(existing){const result=await this.rows.updateOne({...key,kind:HEAD,'data.revision':expectedRevision},{$set:{data:nextHead},$inc:{fence:1}},{session}).exec();if(result.modifiedCount!==1)throw new Error('generic_producer_time_revision_conflict');}
    else await this.rows.create([{...key,kind:HEAD,data:nextHead,fence:1}],{session,ordered:true});
    return nextHead;
  }
  /** Missing configuration is unverified; malformed or conflicting configuration fails closed. */
  async resolveNewInSession(session:ClientSession,raw:unknown):Promise<GenericHttpTimeAssumptions|undefined>{
    this.assertSession(session);const value=scope.parse(raw);await touchActiveAlertsTenant(this.connection,session,value.tenantId);
    const key=this.keys(value),row=await this.rows.findOne({...key,kind:HEAD}).session(session).lean().exec();if(!row)return undefined;
    const parsed=head.parse(row.data);if(parsed.tenantId!==value.tenantId||parsed.registryId!==value.registryId||parsed.principalId!==value.principalId)throw new Error('generic_producer_time_unavailable');
    const fenced=await this.rows.updateOne({...key,kind:HEAD,'data.revision':parsed.revision,'data.revisionHash':parsed.revisionHash,'data.revisionKey':parsed.revisionKey,'data.enabled':parsed.enabled},{$inc:{fence:1}},{session}).exec();
    if(fenced.modifiedCount!==1)throw new Error('generic_producer_time_unavailable');if(!parsed.enabled)return undefined;
    return (await this.readRevision(session,value,parsed.revisionKey,parsed.revisionHash)).assumptions;
  }
  async hasEnabledForCamera(tenantId:string,registryId:string,session?:ClientSession){
    try{ref.parse(tenantId);ref.parse(registryId);if(session){this.assertSession(session);await touchActiveAlertsTenant(this.connection,session,tenantId);}
      const rows=await this.rows.find({tenantId,policyId:sourceControlPolicyId(tenantId),kind:HEAD,'data.registryId':registryId}).limit(65).session(session??null).lean().exec();
      if(rows.length>64)return false;let enabled=false;
      for(const row of rows){const parsed=head.safeParse(row.data);if(!parsed.success||parsed.data.tenantId!==tenantId||parsed.data.registryId!==registryId)return false;
        const value={tenantId,registryId,principalId:parsed.data.principalId},key=this.keys(value);if(row.key!==key.key)return false;
        await this.readRevision(session??null,value,parsed.data.revisionKey,parsed.data.revisionHash);
        if(session){const result=await this.rows.updateOne({...key,kind:HEAD,'data.revision':parsed.data.revision,'data.revisionHash':parsed.data.revisionHash,'data.revisionKey':parsed.data.revisionKey,'data.enabled':parsed.data.enabled},{$inc:{fence:1}},{session}).exec();if(result.modifiedCount!==1)return false;}
        enabled||=parsed.data.enabled;
      }
      return enabled;
    }catch{return false;}
  }
  async readInSession(session:ClientSession,raw:unknown){
    this.assertSession(session);const value=scope.parse(raw);await touchActiveAlertsTenant(this.connection,session,value.tenantId);
    const key=this.keys(value),row=await this.rows.findOne({...key,kind:HEAD}).session(session).lean().exec();if(!row)return null;
    const parsed=head.parse(row.data);if(parsed.tenantId!==value.tenantId||parsed.registryId!==value.registryId||parsed.principalId!==value.principalId)throw new Error('generic_producer_time_unavailable');
    const stored=await this.readRevision(session,value,parsed.revisionKey,parsed.revisionHash);
    return {registryId:value.registryId,clientId:value.principalId,revision:parsed.revision,enabled:parsed.enabled,assumptions:stored.assumptions};
  }
  /** Retained receipts use their immutable revision, never the current profile or a renewed clock. */
  async matchesRetainedInSession(session:ClientSession,raw:unknown,assumptions:GenericHttpTimeAssumptions){
    try{this.assertSession(session);const value=scope.parse(raw),parsed=GenericHttpTimeAssumptionsSchema.parse(assumptions);
      const key=this.keys(value),row=await this.rows.findOne({...key,kind:REVISION,key:policyHash([key.key,parsed.configId,parsed.configRevision])}).session(session).lean().exec(),stored=revision.safeParse(row?.data);
      return stored.success&&stored.data.tenantId===value.tenantId&&stored.data.registryId===value.registryId&&stored.data.principalId===value.principalId&&policyHash(stored.data.assumptions)===policyHash(parsed);
    }catch{return false;}
  }
}
