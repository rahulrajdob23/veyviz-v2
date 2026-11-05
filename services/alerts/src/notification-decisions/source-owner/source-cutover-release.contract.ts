import {z} from 'zod';
import {ref} from '@veyviz/contracts/dist/response-policy-v1';
export const SOURCE_RELEASE_COMMAND='alerts.notification-source.release.v1';
export const SourceReleasePhaseSchema=z.enum(['prepare','baseline','drain','complete']);
export type SourceReleasePhase=z.infer<typeof SourceReleasePhaseSchema>;
export const SourceReleaseRequestSchema=z.object({version:z.literal(1),tenantId:ref,prepareId:ref,permitId:z.string().uuid(),phase:SourceReleasePhaseSchema}).strict();
export const SourceReleasePermitSchema=z.object({version:z.literal(1),tenantId:ref,prepareId:ref,permitId:z.string().uuid(),
  sourceRevision:z.string().regex(/^[a-f0-9]{40}$/),baselineRevision:z.number().int().positive().safe(),expiresAt:z.number().int().positive().safe()}).strict();
