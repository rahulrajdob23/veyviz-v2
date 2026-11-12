import {ResponseV2SimulatedGrantRefSchema} from '../response-policy/response-policy.contract';
import {z} from 'zod';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';

const ref=z.string().min(1).max(250),hash=z.string().regex(/^[a-f0-9]{64}$/);
const registries=z.array(ref).min(1).max(500).refine(ids=>new Set(ids).size===ids.length&&ids.every((id,index)=>index===0||ids[index-1]<id));
export const GenericProviderOperationSchema=z.object({version:z.literal(2),kind:z.literal('generic_provider'),tenantId:ref,
  operationId:ref,cutHash:hash,registryIds:registries,simulatedGrantRefs:z.array(ResponseV2SimulatedGrantRefSchema).min(1).max(256).optional(),inputHash:hash}).strict();
export type GenericProviderOperation=z.infer<typeof GenericProviderOperationSchema>;
export function genericProviderOperationHash(operation:Omit<GenericProviderOperation,'inputHash'>,binding:unknown){
  return ruleEpisodeHash({...operation,binding});
}
export function genericProviderOperationMatches(operation:GenericProviderOperation,binding:unknown){
  const {inputHash,...identity}=operation;return inputHash===genericProviderOperationHash(identity,binding);
}
