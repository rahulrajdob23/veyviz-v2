import type { RuleCheckpointV1 } from '@veyviz/contracts/dist/rule-milestone-v1';
import { OriginalEffectsV1Schema } from '@veyviz/contracts/dist/canonical-rule-effect-v1';
import { RuleEpisodeOpenSchema, RuleEpisodeObserveSchema, RuleEpisodeCloseSchema,
  ruleEpisodeHash, ruleEpisodeEventId } from '@veyviz/contracts/dist/rule-episode-v1';
import { measurementPayloadHash, episodeOutboxRow } from './measurement-v2-episode';

export type OriginalRuleIntent = ReturnType<typeof episodeOutboxRow>;

/** Capture the actual legacy intent before any future transport compaction. */
export function buildRuleEffects(checkpoint: RuleCheckpointV1, rows: OriginalRuleIntent[], qualifying: boolean) {
  if (rows.length > 2 || (qualifying && !rows.length)) throw new Error('Original rule effects unavailable');
  const effects = rows.map(row => {
    const operation = row.command.slice('alerts.rule-episode.'.length);
    const payload = operation === 'open' ? RuleEpisodeOpenSchema.parse(row.payload)
      : operation === 'observe' ? RuleEpisodeObserveSchema.parse(row.payload)
      : operation === 'close' ? RuleEpisodeCloseSchema.parse(row.payload) : undefined;
    if (!row.command.startsWith('alerts.rule-episode.') || !payload || row.payloadHash !== measurementPayloadHash(row.payload) ||
      row.tenantId !== checkpoint.tenantId || row.registryId !== checkpoint.registryId ||
      row.ruleId !== checkpoint.ruleId || row.episodeId !== checkpoint.episodeId ||
      payload.tenantId !== checkpoint.tenantId || payload.registryId !== checkpoint.registryId ||
      payload.ruleId !== checkpoint.ruleId || payload.episodeId !== checkpoint.episodeId)
      throw new Error('Original rule effect identity changed');
    if (operation === 'close' ? qualifying || checkpoint.episodeState !== 'closed'
      : !qualifying || checkpoint.episodeState !== 'active') throw new Error('Original rule effect state changed');
    const capturedAt=operation==='open'?'openedAt':operation==='observe'?'occurredAt':'closedAt';
    if(Date.parse(row.payload[capturedAt])!==Date.parse(checkpoint.occurredAt)||
      (operation!=='close'&&!checkpoint.sources.some(source=>source.eventId===payload.sourceEventId)))
      throw new Error('Original rule effect capture changed');
    const content = { version: 1 as const, tenantId: checkpoint.tenantId, registryId: checkpoint.registryId,
      ruleId: checkpoint.ruleId, episodeId: checkpoint.episodeId!, streamGeneration: checkpoint.streamGeneration,
      decisionId: checkpoint.checkpointId, decisionHash: checkpoint.payloadHash, operation,
      legacyPayload: structuredClone(row.payload), legacyPayloadHash: ruleEpisodeHash(payload),
      transportPayloadHash: row.payloadHash,
      ...(operation === 'open' || operation === 'observe'
        ? { detectionId: ruleEpisodeEventId(payload, operation, payload.sourceEventId) } : {}) };
    return { ...content, effectHash: measurementPayloadHash(content) };
  });
  if(new Set(effects.map(effect=>effect.effectHash)).size!==effects.length||
    effects.filter(effect=>effect.operation==='open'||effect.operation==='observe').length!==Number(qualifying))
    throw new Error('Original rule effect membership changed');
  const content = { version: 1 as const, decisionId: checkpoint.checkpointId, decisionHash: checkpoint.payloadHash,
    state: rows.length ? 'captured' as const : 'no_effect' as const, effects };
  return OriginalEffectsV1Schema.parse({ ...content, bundleHash: measurementPayloadHash(content) });
}

export function verifiedRuleEffects(checkpoint: RuleCheckpointV1, raw: unknown, qualifying: boolean) {
  const original = OriginalEffectsV1Schema.parse(raw);
  const reproduced = buildRuleEffects(checkpoint, original.effects.map(effect =>
    episodeOutboxRow(effect.operation, effect.legacyPayload, effect.registryId, 0)), qualifying);
  if (measurementPayloadHash(original) !== measurementPayloadHash(reproduced))
    throw new Error('Original rule effect receipt changed');
  return original;
}
