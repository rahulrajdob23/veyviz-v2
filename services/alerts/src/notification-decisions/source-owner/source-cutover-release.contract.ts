import {z} from 'zod';
import {ref} from '@veyviz/contracts/dist/response-policy-v1';
export const SOURCE_RELEASE_COMMAND='alerts.notification-source.release.v1';
export const SourceReleaseWritePhaseSchema=z.enum(['prepare','baseline','drain','complete']);
export type SourceReleaseWritePhase=z.infer<typeof SourceReleaseWritePhaseSchema>;
export const SourceReleasePhaseSchema=z.enum(['prepare','baseline','drain','complete','status']);
export type SourceReleasePhase=z.infer<typeof SourceReleasePhaseSchema>;
export const SourceReleaseRequestSchema=z.object({version:z.literal(1),tenantId:ref,prepareId:ref,permitId:z.string().uuid(),phase:SourceReleasePhaseSchema}).strict();
export const SourceReleasePermitSchema=z.object({version:z.literal(1),tenantId:ref,prepareId:ref,permitId:z.string().uuid(),
  sourceRevision:z.string().regex(/^[a-f0-9]{40}$/),baselineRevision:z.number().int().positive().safe(),expiresAt:z.number().int().positive().safe()}).strict();

export const SourceReleaseStatusSchema=z.discriminatedUnion('status',[
  z.object({status:z.literal('legacy_available')}).strict(),
  z.object({status:z.literal('recovery_held'),reason:z.enum(['workspace_unavailable','control_unavailable','scope_mismatch','pending_paused','pending_unpaused','receipt_unavailable','history_unavailable'])}).strict(),
  z.object({status:z.literal('active'),prepareId:ref,writerGeneration:z.number().int().positive().safe(),throughJournalRevision:z.number().int().nonnegative().safe(),drainReceiptHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
]);
