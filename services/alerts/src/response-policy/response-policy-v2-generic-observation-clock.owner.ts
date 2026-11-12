import type {ClientSession,Connection,Model} from 'mongoose';
import {z} from 'zod';
import {businessTransitionClockBound,readKernelClockSample} from '@veyviz/shared/dist/domain/kernel-clock-sample';
import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import {sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import type {MongoNotificationSourceOwner} from '../notification-decisions/source-owner/notification-source-owner';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {policyHash,ref} from './response-policy.contract';
import type {GenericObservationCapabilityOwner} from './response-policy-v2-generic-completeness.owner';

const EPOCH='i3.generic-observation-epoch',HEAD='i3.generic-observation-frontier',CLOCK='i3.generic-observation-epoch-clock';
const unavailable=()=>new Error('generic_observation_clock_unavailable');
const scopeSchema=z.object({tenantId:ref,principalId:ref,registryId:ref,sourceId:ref,sourceRevision:z.string().regex(/^[a-f0-9]{64}$/),capabilityId:ref,capabilityRevision:ref,correlationDomain:z.literal('camera'),epoch:ref}).strict();
type Scope=z.infer<typeof scopeSchema>;
/** Real host clock only. The public caller must independently authenticate and authorize the current producer. */
export class GenericObservationEpochClockOwner {
  private readonly rows:Model<ResponsePolicyRecord<unknown>>;
  constructor(private readonly connection:Connection,private readonly source:Pick<MongoNotificationSourceOwner,'usesObservationConnection'|'assertObservationWriterInSession'>,
    private readonly capability:Pick<GenericObservationCapabilityOwner,'usesConnection'|'assertCurrentInSession'>){this.rows=connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);}
  private keys(scope:Scope){return {tenantId:scope.tenantId,policyId:sourceControlPolicyId(scope.tenantId),key:policyHash([scope.tenantId,scope.registryId,scope.sourceId,scope.sourceRevision,scope.correlationDomain])};}
  /** Must be invoked after startEpoch transaction returned; majority read proves arming precedes the sample. */
  async issueAfterCommittedArming(scope:Scope){
    if(!this.source.usesObservationConnection(this.connection)||!this.capability.usesConnection(this.connection)||
      !scopeSchema.safeParse(scope).success)throw unavailable();
    const key=this.keys(scope),epochKey=policyHash([key.key,scope.epoch]);
    const arming=await this.rows.findOne({...key,kind:EPOCH,key:epochKey}).readConcern('majority').lean().exec();if(!arming)throw unavailable();
    const armingHash=policyHash(arming.data),before=await readKernelClockSample(),occurredAt=Date.now(),after=await readKernelClockSample();
    const bound=before&&after?businessTransitionClockBound(before,after,occurredAt):null;if(!bound)throw unavailable();const validationNow=Date.now();
    const session=await this.connection.startSession();try{return await session.withTransaction(async()=>{
      await touchActiveAlertsTenant(this.connection,session,scope.tenantId);
      const sourceControl=await this.source.assertObservationWriterInSession(session,scope.tenantId);
      const current=await this.rows.findOne({...key,kind:EPOCH,key:epochKey}).session(session).lean().exec();
      const clockKey=policyHash([key.key,scope.epoch,armingHash]);
      const old=await this.rows.findOne({...key,kind:CLOCK,key:clockKey}).session(session).lean().exec();
      if(old){if(!await this.readInSession(session,scope,armingHash,validationNow))throw unavailable();return {status:'retained' as const};}
      const head=await this.rows.findOne({...key,kind:HEAD}).session(session).lean().exec();
      if(!current||policyHash(current.data)!==armingHash||!head||policyHash(head.data)!==armingHash)throw unavailable();
      const proof=await this.capability.assertCurrentInSession(session,scope,validationNow);
      if(!proof||proof.origin!=='simulated'||proof.validUntil<=validationNow)throw unavailable();
      const body={version:1,scope,armingHash,sourceControl,qualificationHash:proof.qualificationHash,occurredAt,before,after,upperAt:bound.upperAt,validUntil:proof.validUntil};
      const record={...body,activationHash:policyHash(body)};
      await this.rows.create([{...key,kind:CLOCK,key:clockKey,data:record}],{session,ordered:true});return {status:'issued' as const};
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});}finally{await session.endSession();}
  }
  async readInSession(session:ClientSession,scope:Scope,armingHash:string,now:number){
    if(!session.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient()||!this.capability.usesConnection(this.connection)||!scopeSchema.safeParse(scope).success||!/^[a-f0-9]{64}$/.test(armingHash)||!Number.isSafeInteger(now)||now<0)throw unavailable();
    const key=this.keys(scope),row=await this.rows.findOne({...key,kind:CLOCK,key:policyHash([key.key,scope.epoch,armingHash])}).session(session).lean().exec();
    const value=row?.data as {version?:unknown;scope?:unknown;armingHash?:unknown;sourceControl?:unknown;qualificationHash?:unknown;occurredAt?:unknown;before?:unknown;after?:unknown;upperAt?:unknown;validUntil?:unknown;activationHash?:unknown}|undefined;
    if(!value||value.version!==1||policyHash(value.scope)!==policyHash(scope)||value.armingHash!==armingHash||typeof value.occurredAt!=='number'||typeof value.validUntil!=='number'||value.validUntil<=now||typeof value.qualificationHash!=='string'||typeof value.activationHash!=='string')return null;
    const {activationHash,...body}=value,bound=businessTransitionClockBound(value.before,value.after,value.occurredAt);
    if(!bound||bound.upperAt!==value.upperAt||policyHash(body)!==activationHash)return null;
    const control=await this.source.assertObservationWriterInSession(session,scope.tenantId),proof=await this.capability.assertCurrentInSession(session,scope,now);
    if(!proof||proof.origin!=='simulated'||proof.qualificationHash!==value.qualificationHash||policyHash(control)!==policyHash(value.sourceControl)||proof.validUntil<value.validUntil)return null;
    return {qualificationHash:value.qualificationHash,activationHash,epochStartUpperAt:bound.upperAt,validUntil:value.validUntil};
  }
}
