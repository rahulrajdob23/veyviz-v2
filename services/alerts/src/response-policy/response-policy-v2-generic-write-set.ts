import {z} from 'zod';
import {policyHash,ref} from './response-policy.contract';
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const body=z.object({version:z.literal(1),tenantId:ref,registryId:ref,policyId:ref,caseId:ref,revision:z.number().int().positive().safe(),eventRef:ref,eventHash:hash,
  beforeSnapshotHash:hash,beforeCaseSetHash:hash,afterCaseSetHash:hash,beforeCaseHash:hash.nullable(),afterCaseHash:hash,otherCasesHash:hash}).strict();
export const GenericCaseWriteSetSchema=body.extend({digest:hash}).strict().refine(value=>{const {digest,...rest}=value;return digest===policyHash(rest);});
export function genericCaseWriteSet(input:z.input<typeof body>){const value=body.parse(input);return GenericCaseWriteSetSchema.parse({...value,digest:policyHash(value)});}
