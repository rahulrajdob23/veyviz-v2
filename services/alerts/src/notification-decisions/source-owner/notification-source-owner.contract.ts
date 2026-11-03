import {z} from 'zod';
import {ruleEpisodeHash} from '../../dto/rule-episode.dto';
import {SourceActionableV1Schema} from '../notification-decisions.contract';

const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value));
const integer=z.number().int().nonnegative().safe(),hash=z.string().regex(/^[a-f0-9]{64}$/);
export const SourceCaptureInputSchema=z.object({tenantId:ref,eventId:ref,incidentId:ref,groupOpened:z.boolean()}).strict();
export type SourceCaptureInput=z.infer<typeof SourceCaptureInputSchema>;
export const SourceControlSchema=z.object({writerGeneration:integer.positive(),throughJournalRevision:integer,
  legacyAcknowledgedGeneration:integer.positive(),newAcknowledgedGeneration:integer.positive(),status:z.literal('active')}).strict()
  .refine(value=>value.writerGeneration===value.legacyAcknowledgedGeneration&&value.writerGeneration===value.newAcknowledgedGeneration,
    'both genuine writers must acknowledge this exact generation');
export type SourceControl=z.infer<typeof SourceControlSchema>;
export const sourceControlPolicyId=(tenantId:string)=>`i4-tenant:${ruleEpisodeHash(tenantId)}`;
export const SOURCE_CONTROL_KIND='i4.source-control';
export const SOURCE_FACT_KIND='i4.source-actionable';
export const SOURCE_CAPTURE_KIND='i4.source-capture';
export const sourceCausalActionId=(tenantId:string,registryId:string,eventId:string)=>
  `source-action:${ruleEpisodeHash([tenantId,registryId,eventId])}`;
export const sourceFactId=(tenantId:string,registryId:string,eventId:string,edge:'group_open'|'exact_type')=>
  `source-actionable:${ruleEpisodeHash([tenantId,registryId,eventId,edge])}`;
const cutover=z.object({controlRecordId:ref,controlHash:hash,writerGeneration:integer.positive(),throughJournalRevision:integer}).strict();
export const SourceFactRecordSchema=z.object({version:z.literal(1),fact:SourceActionableV1Schema,factHash:hash,cutover}).strict()
  .refine(value=>ruleEpisodeHash(value.fact)===value.factHash&&value.fact.sourceRevision>value.cutover.throughJournalRevision,
    'immutable owner fact must follow its acknowledged cutover');
export type SourceFactRecord=z.infer<typeof SourceFactRecordSchema>;
export const SourceCaptureRecordSchema=z.object({version:z.literal(1),tenantId:ref,eventId:ref,incidentId:ref,registryId:ref,
  sourceRevision:integer.positive(),groupOpened:z.boolean(),causalActionId:ref,factIds:z.array(ref).min(1).max(2),cutover}).strict();
export type SourceCaptureRecord=z.infer<typeof SourceCaptureRecordSchema>;
