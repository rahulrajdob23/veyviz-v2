import {z} from 'zod';
import type {ClientSession} from 'mongoose';
import {PolicyFactSchema,location,ref,policyHash,type PolicyTransaction,type ResponsePolicyV1} from '../response-policy/response-policy.contract';
import {ActionableReferenceSchema,type SourceActionableReference} from './notification-decisions.contract';

const time=z.number().int().nonnegative().safe();
/** An actual producer must retain and verify these bounds at its observation point, never on notice arrival. */
export const ExternalOwnerEvidenceSchema=z.object({
  input:z.object({fact:PolicyFactSchema,authorityRef:ref,validUntil:time}).strict(),
  source:ActionableReferenceSchema,
  classification:z.object({sourceId:ref,revision:ref,typeKey:ref,domainClass:z.enum(['security','health','operational']),
    registryId:ref,location}).strict(),
  observation:z.object({ownerRef:ref,recordRef:ref,recordHash:z.string().regex(/^[a-f0-9]{64}$/),
    sourceTs:time,receivedAt:time,onsetLowerAt:time,onsetUpperAt:time,confirmedLowerAt:time,confirmedUpperAt:time}).strict(),
}).strict().refine(value=>value.source.kind==='source_actionable'&&value.observation.onsetLowerAt<=value.observation.onsetUpperAt&&
  value.observation.confirmedLowerAt<=value.observation.confirmedUpperAt&&value.observation.onsetUpperAt<=value.observation.confirmedUpperAt);
export type ExternalOwnerEvidence=z.infer<typeof ExternalOwnerEvidenceSchema>;
export type ExternalOwnerRequest={source:SourceActionableReference;sourceSnapshotHash:string;policy:ResponsePolicyV1};
export type ExternalOwnerCapability=Readonly<object>;
type Issued={request:ExternalOwnerRequest;requestHash:string;evidence:ExternalOwnerEvidence;evidenceHash:string};

/** Root supplies the genuine producer reader/lease. No current health producer implements this port yet. */
export class ExternalPolicyEvidenceOwner {
  private readonly issued=new WeakMap<object,Issued>();
  constructor(private readonly readCurrent:(request:ExternalOwnerRequest,session?:ClientSession)=>Promise<unknown>){}
  async prepare(request:ExternalOwnerRequest):Promise<ExternalOwnerCapability|null>{
    const parsed=ExternalOwnerEvidenceSchema.safeParse(await this.readCurrent(structuredClone(request)));
    if(!parsed.success||policyHash(parsed.data.source)!==policyHash(request.source))return null;
    const capability=Object.freeze({});this.issued.set(capability,{request:structuredClone(request),requestHash:policyHash(request),
      evidence:structuredClone(parsed.data),evidenceHash:policyHash(parsed.data)});return capability;
  }
  inspect(capability:ExternalOwnerCapability){const issued=this.issued.get(capability);return issued?structuredClone(issued.evidence):null;}
  async currentInSession(tx:PolicyTransaction,capability:ExternalOwnerCapability,request:ExternalOwnerRequest){
    const issued=this.issued.get(capability);if(!issued||!tx.session?.inTransaction()||issued.requestHash!==policyHash(request))return null;
    const current=ExternalOwnerEvidenceSchema.safeParse(await this.readCurrent(structuredClone(issued.request),tx.session));
    return current.success&&policyHash(current.data)===issued.evidenceHash?structuredClone(current.data):null;
  }
}
