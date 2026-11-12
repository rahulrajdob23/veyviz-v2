import {z} from 'zod';
import {policyHash,ref,ResponseV2SimulatedGrantRefSchema} from './response-policy.contract';
const hash=z.string().regex(/^[a-f0-9]{64}$/),integer=z.number().int().nonnegative().safe();
export const GenericTimerOriginSchema=z.object({version:z.literal(1),tenantId:ref,policyId:ref,policyRevision:integer.positive(),policyHash:hash,caseId:ref,stageId:ref,
 transitionId:ref,timer:z.object({caseVersion:integer,generation:integer,dueAt:integer}).strict(),actionableId:ref,actionableHash:hash,caseHash:hash,
 simulatedGrantRefs:z.array(ResponseV2SimulatedGrantRefSchema).min(1).max(256),digest:hash}).strict().superRefine((value,ctx)=>{
 const {digest,...body}=value;const transitionId=`response-timer:${policyHash([value.tenantId,value.policyId,value.policyRevision,value.caseId,value.timer.caseVersion,value.timer.generation,value.timer.dueAt])}`;
 if(digest!==policyHash(body)||transitionId!==value.transitionId||new Set(value.simulatedGrantRefs.map(ref=>policyHash(ref))).size!==value.simulatedGrantRefs.length||value.simulatedGrantRefs.some(ref=>ref.tenantId!==value.tenantId))ctx.addIssue({code:'custom',message:'invalid generic timer origin'});
});
