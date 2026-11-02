// Immutable owner effect container; consumers also validate the original strict legacy payload.
import {z} from 'zod';
const ref=z.string().min(1).max(200),hash=z.string().regex(/^[a-f0-9]{64}$/),integer=z.number().int().nonnegative().safe();
export const CANONICAL_RULE_EFFECT_V1='analytics.canonical-rule-effect.v1' as const;
// The wire version is numeric1 to match the owned combined parser. This container does not validate legacy payloads.
export const CanonicalRuleEffectV1Schema=z.object({version:z.literal(1),tenantId:ref,registryId:ref,ruleId:ref,episodeId:ref,
  streamGeneration:integer.positive(),decisionId:ref,decisionHash:hash,operation:z.enum(['open','observe','close']),effectHash:hash,
  legacyPayload:z.unknown().optional(),legacyPayloadHash:hash.optional(),transportPayloadHash:hash.optional(),detectionId:ref.optional(),
}).strict();
export type CanonicalRuleEffectV1=z.infer<typeof CanonicalRuleEffectV1Schema>;
export const OriginalEffectsV1Schema=z.object({version:z.literal(1),decisionId:ref,decisionHash:hash,state:z.enum(['captured','no_effect']),
  effects:z.array(CanonicalRuleEffectV1Schema).max(2),bundleHash:hash}).strict();
// MUST combine with unchanged strict RuleEpisodeOpen/Observe/Close schemas and exact ID/hash/time/scope validation
// before identity/effects/ACK, as implemented in measurement-rule-counts.contract.ts:verifyDecision.
// No_effect requires effects=[] and nonqualifying; captured requires actual operations; missing bundle is unavailable.
// Each entry must match its own decision checkpoint scope/generation; close+reopen uses separate old/new decisions.

export type OriginalEffectsV1=z.infer<typeof OriginalEffectsV1Schema>;
