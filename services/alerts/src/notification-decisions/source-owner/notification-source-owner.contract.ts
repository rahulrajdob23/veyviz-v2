import {z} from 'zod';
import {ruleEpisodeHash} from '../../dto/rule-episode.dto';
import {SourceActionableV1Schema,ActionableReferenceSchema,WatchlistClassificationOriginSchema} from '../notification-decisions.contract';
const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value));
const integer=z.number().int().nonnegative().safe(),hash=z.string().regex(/^[a-f0-9]{64}$/);
export const SourceCaptureInputSchema=z.object({tenantId:ref,eventId:ref,incidentId:ref,groupOpened:z.boolean()}).strict();
export type SourceCaptureInput=z.infer<typeof SourceCaptureInputSchema>;
export const SourceControlSchema=z.object({version:z.literal(2),writerGeneration:integer.positive(),throughJournalRevision:integer,
  prepareId:ref,drainReceiptHash:hash,status:z.literal('active')}).strict();
export const PendingSourceControlSchema=z.object({version:z.literal(2),writerGeneration:integer.positive(),throughJournalRevision:integer,
  prepareId:ref,scanAfter:z.string().regex(/^[a-f0-9]{24}$/).optional(),scanComplete:z.boolean(),status:z.literal('pending'),
  attemptsPaused:z.literal(true).optional(),legacyAlertCut:z.object({through:z.string().regex(/^[a-f0-9]{24}$/).nullable()}).strict().optional()}).strict();
export const SourceDrainReceiptSchema=z.object({version:z.literal(1),tenantId:ref,prepareId:ref,writerGeneration:integer.positive(),
  throughJournalRevision:integer,quiescedAt:integer}).strict();
export const SOURCE_DRAIN_KIND='i4.cutover-drain';
export const LEGACY_ADMISSION_KIND='i4.legacy-admission';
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
  sourceRevision:integer.positive(),groupOpened:z.boolean(),causalActionId:ref,factIds:z.array(ref).min(1).max(2),cutover,origin:WatchlistClassificationOriginSchema.optional()}).strict().refine(value=>
  !value.origin||!value.groupOpened&&value.factIds.length===1&&value.eventId===value.origin.classificationOccurrenceId&&value.incidentId===value.origin.parentIncidentId&&
  value.sourceRevision===value.origin.parentJournalRevision,'classification capture must bind its exact single occurrence and actual parent');
export type SourceCaptureRecord=z.infer<typeof SourceCaptureRecordSchema>;

// This proves SOURCE completion only; a global cut also needs every configured producer receipt.
export const SOURCE_COMPLETION_KIND='i4.source-producer-completion';
export const SourceProducerCompletionSchema=z.object({version:z.literal(1),producer:z.literal('source'),tenantId:ref,causalActionId:ref,
  captureHash:hash,sourceRevision:integer.positive(),routingAuthorityRef:ref,routingRevision:integer.positive(),controlHash:hash,
  references:z.array(ActionableReferenceSchema).min(1).max(2)}).strict().refine(v=>
    v.references.every(x=>x.kind==='source_actionable'&&x.tenantId===v.tenantId)&&
    new Set(v.references.map(x=>x.id)).size===v.references.length,'source completion references are invalid');
export type SourceProducerCompletion=z.infer<typeof SourceProducerCompletionSchema>;
