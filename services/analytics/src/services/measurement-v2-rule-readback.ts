import type { Connection } from 'mongoose';
import { z } from 'zod';
import { RuleMilestoneV1Schema, RULE_EVIDENCE_GATE } from '@veyviz/contracts/dist/rule-milestone-v1';
import { CanonicalCameraMeasurementFrameV2Schema } from '@veyviz/shared/dist/domain/measurement-v2';
import { measurementPayloadHash } from './measurement-v2-episode';
import { CONFIGURED_EVALUATION_PROTOCOL,verifiedRuleCheckpoint as verifiedCheckpoint } from './measurement-v2-rule-checkpoint';
import { verifiedRuleEffects } from './measurement-v2-rule-effects';

const ref = z.string().min(1).max(200), positive = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const scopeSchema = z.object({ tenantId: ref, registryId: ref, ruleId: ref, episodeId: ref.optional(),
  streamGeneration: positive.optional(), throughDecision: positive.optional() }).strict();
const pageSchema = scopeSchema.extend({ limit: positive.max(100), after: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  snapshotToken: z.string().min(1).max(2048).optional() });
const cursorSchema = z.object({ tenantId: ref, registryId: ref, ruleId: ref, episodeId: ref.optional(), streamGeneration: positive,
  throughDecision: positive, anchorHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const unknown = (reason: string) => ({ data: { quality: { status: 'unknown' as const, reason, continuity: 'sampled_only' as const,
  externalCoverageGate: RULE_EVIDENCE_GATE }, resetRequired: true } });

/** Internal owner ports only. Controllers must bind current caller scope; no endpoint is mounted here. */
export class MeasurementRuleReadback {
  constructor(private readonly connection: Connection) {}
  private model(name: string) { return this.connection.model<Record<string, any>>(name); }

  private async anchor(input: z.infer<typeof scopeSchema>) {
    const scope = { tenantId: input.tenantId, registryId: input.registryId, ruleId: input.ruleId };
    const head = await this.model('MeasurementRuleCheckpoint').findOne(scope).readConcern('majority').maxTimeMS(3000).lean();
    if (!head) return undefined;
    const generation = input.streamGeneration ?? head.streamGeneration;
    if (input.throughDecision !== undefined && input.streamGeneration === undefined) return undefined;
    const row = await this.model('MeasurementRuleDecision').findOne({ ...scope, streamGeneration: generation,
      ...(input.throughDecision !== undefined ? { decisionSequence: input.throughDecision } : {}),
      ...(input.episodeId ? { episodeId: input.episodeId } : {}) }).sort({ decisionSequence: -1 }).readConcern('majority').maxTimeMS(3000).lean();
    if (!row) return undefined;
    const checkpoint = verifiedCheckpoint(row.checkpoint);
    if (checkpoint.tenantId !== input.tenantId || checkpoint.registryId !== input.registryId || checkpoint.ruleId !== input.ruleId ||
      checkpoint.streamGeneration !== generation || checkpoint.decisionThrough !== row.decisionSequence || checkpoint.checkpointId !== row.decisionId || checkpoint.payloadHash !== row.payloadHash ||
      (input.episodeId !== undefined && checkpoint.episodeId !== input.episodeId)) return undefined;
    return { scope, checkpoint, generation };
  }

  async readCheckpoint(request: unknown) {
    const parsed = scopeSchema.safeParse(request); if (!parsed.success) return unknown('invalid_checkpoint_scope');
    try {
      const anchor = await this.anchor(parsed.data); if (!anchor) return unknown('checkpoint_unavailable');
      const { scope, checkpoint, generation } = anchor;
      const retained = await this.model('MeasurementRuleDecision').countDocuments({ ...scope, streamGeneration: generation,
        decisionSequence: { $gt: 0, $lte: checkpoint.decisionThrough } }).readConcern('majority').maxTimeMS(3000);
      if (retained !== checkpoint.decisionThrough) return unknown('decision_history_incomplete');
      const token = cursorSchema.parse({ ...scope, ...(parsed.data.episodeId ? { episodeId: parsed.data.episodeId } : {}),
        streamGeneration: generation, throughDecision: checkpoint.decisionThrough, anchorHash: checkpoint.payloadHash });
      return { data: { checkpoint, throughDecision: checkpoint.decisionThrough, throughOperation: checkpoint.milestoneThrough,
        snapshotToken: Buffer.from(JSON.stringify(token)).toString('base64url'), resetRequired: false,
        quality: { status: 'complete' as const, continuity: 'sampled_only' as const, externalCoverageGate: RULE_EVIDENCE_GATE } } };
    } catch { return unknown('checkpoint_readback_unavailable'); }
  }

  private async pinned(request: z.infer<typeof pageSchema>) {
    if (!request.snapshotToken) return undefined;
    let token: z.infer<typeof cursorSchema>;
    try { token = cursorSchema.parse(JSON.parse(Buffer.from(request.snapshotToken, 'base64url').toString('utf8'))); } catch { return undefined; }
    if (token.tenantId !== request.tenantId || token.registryId !== request.registryId || token.ruleId !== request.ruleId ||
      token.episodeId !== request.episodeId || (request.streamGeneration !== undefined && request.streamGeneration !== token.streamGeneration) ||
      (request.throughDecision !== undefined && request.throughDecision !== token.throughDecision)) return undefined;
    const anchor = await this.anchor({ ...token, throughDecision: token.throughDecision });
    if(!anchor||anchor.checkpoint.payloadHash!==token.anchorHash)return undefined;
    const retained=await this.model('MeasurementRuleDecision').countDocuments({...anchor.scope,streamGeneration:anchor.generation,
      decisionSequence:{$gt:0,$lte:anchor.checkpoint.decisionThrough}}).readConcern('majority').maxTimeMS(3000);
    return retained===anchor.checkpoint.decisionThrough?anchor:undefined;
  }

  async readEvidencePage(request: unknown) {
    const parsed = pageSchema.safeParse(request); if (!parsed.success) return unknown('invalid_evidence_scope');
    try {
      const anchor = await this.pinned(parsed.data); if (!anchor) return unknown('snapshot_anchor_unavailable');
      const after = parsed.data.after ?? 0;
      if (after > anchor.checkpoint.decisionThrough) return unknown('snapshot_cursor_outside_cut');
      const rows = await this.model('MeasurementRuleDecision').find({ ...anchor.scope, streamGeneration: anchor.generation,
        decisionSequence: { $gt: after, $lte: anchor.checkpoint.decisionThrough } }).sort({ decisionSequence: 1 })
        .limit(parsed.data.limit).readConcern('majority').maxTimeMS(3000).lean();
      const items: Record<string, unknown>[] = []; let sequence = after, bytes = 0;
      for (const row of rows) {
        if (row.decisionSequence !== sequence + 1) return unknown('decision_history_incomplete');
        const checkpoint = verifiedCheckpoint(row.checkpoint);
        if (checkpoint.decisionThrough !== row.decisionSequence || checkpoint.streamGeneration !== anchor.generation ||
          checkpoint.tenantId !== anchor.scope.tenantId || checkpoint.registryId !== anchor.scope.registryId || checkpoint.ruleId !== anchor.scope.ruleId ||
          checkpoint.payloadHash !== row.payloadHash) return unknown('decision_identity_unavailable');
        const size = Buffer.byteLength(JSON.stringify(checkpoint)); if (bytes + size > 512 * 1024) break;
        items.push({ decisionId: row.decisionId, sourceEventId: row.sourceEventId, occurredAt: row.occurredAt,
          qualifying: row.qualifying, checkpoint }); bytes += size; sequence = row.decisionSequence;
      }
      const complete = sequence === anchor.checkpoint.decisionThrough;
      if (!items.length && !complete) return unknown('decision_history_incomplete');
      return { data: { items, next: complete ? null : sequence, throughDecision: anchor.checkpoint.decisionThrough,
        snapshotToken: parsed.data.snapshotToken, resetRequired: false,
        quality: { status: complete ? 'complete' as const : 'incomplete' as const, continuity: 'sampled_only' as const,
          externalCoverageGate: RULE_EVIDENCE_GATE } } };
    } catch { return unknown('evidence_readback_unavailable'); }
  }

  async readSources(request: unknown) {
    const parsed = scopeSchema.extend({ checkpointId: ref }).safeParse(request); if (!parsed.success) return unknown('invalid_source_scope');
    try {
      const row = await this.model('MeasurementRuleDecision').findOne({ tenantId: parsed.data.tenantId, registryId: parsed.data.registryId,
        ruleId: parsed.data.ruleId, decisionId: parsed.data.checkpointId,
        ...(parsed.data.episodeId ? { episodeId: parsed.data.episodeId } : {}) }).readConcern('majority').maxTimeMS(3000).lean();
      if (!row) return unknown('source_cut_unavailable');
      const checkpoint = verifiedCheckpoint(row.checkpoint);
      if(checkpoint.payloadHash!==row.payloadHash||checkpoint.tenantId!==parsed.data.tenantId||checkpoint.registryId!==parsed.data.registryId||
        checkpoint.ruleId!==parsed.data.ruleId||(parsed.data.streamGeneration!==undefined&&checkpoint.streamGeneration!==parsed.data.streamGeneration)||
        (parsed.data.throughDecision!==undefined&&checkpoint.decisionThrough!==parsed.data.throughDecision))return unknown('source_cut_unavailable');
      const inputs = await this.model('MeasurementInbox').find({ tenantId: parsed.data.tenantId,
        eventId: { $in: [...new Set(checkpoint.sources.map(source => source.eventId))] } }).readConcern('majority').maxTimeMS(3000).lean();
      const sources = [];
      for (const source of checkpoint.sources) {
        const retained = inputs.find(input => input.eventId === source.eventId && input.payloadHash === source.payloadHash && input.publisherId === source.publisherId);
        const frame = CanonicalCameraMeasurementFrameV2Schema.safeParse(retained?.frame);
        if (!retained || retained.outcome?.result !== 'accepted' || !frame.success || frame.data.registryId !== parsed.data.registryId ||
          measurementPayloadHash({ tenantId: parsed.data.tenantId, publisherId: source.publisherId, body: frame.data }) !== source.payloadHash) return unknown('original_source_unavailable');
        const observation = frame.data.observations.find(item => item.measurementBindingId === source.measurementBindingId &&
          item.bindingRevisionId === source.bindingRevisionId && item.bindingHash === source.bindingHash && item.geometryId === source.geometryId);
        if (!observation) return unknown('original_source_unavailable');
        sources.push({ reference: source, observation });
      }
      return { data: { checkpointId: checkpoint.checkpointId, payloadHash: checkpoint.payloadHash, sources,
        quality: { status: 'complete' as const, continuity: 'sampled_only' as const, externalCoverageGate: RULE_EVIDENCE_GATE } } };
    } catch { return unknown('source_readback_unavailable'); }
  }

  async readEffectsPage(request: unknown) {
    const integer=z.number().int().nonnegative().safe(), hash=z.string().regex(/^[a-f0-9]{64}$/);
    const parsed=scopeSchema.extend({episodeId:ref,streamGeneration:positive,throughDecision:positive,
      episodeFirstDecision:positive,afterDecision:integer,limit:positive.max(20),anchorHash:hash,countCutId:ref,
      snapshotToken:z.string().min(1).max(2048).optional()}).safeParse(request);
    if(!parsed.success)return unknown('invalid_effect_scope');
    try {
      const input=parsed.data;
      const anchor=input.snapshotToken?await this.pinned({...input,after:input.afterDecision}):await this.anchor({
        tenantId:input.tenantId,registryId:input.registryId,ruleId:input.ruleId,episodeId:input.episodeId,
        streamGeneration:input.streamGeneration,throughDecision:input.throughDecision});
      if(!anchor||anchor.checkpoint.payloadHash!==input.anchorHash||anchor.checkpoint.counts.countCutId!==input.countCutId)
        return unknown('effect_anchor_unavailable');
      const scope={...anchor.scope,episodeId:input.episodeId,streamGeneration:anchor.generation};
      const first=await this.model('MeasurementRuleDecision').findOne(scope).sort({decisionSequence:1}).readConcern('majority').maxTimeMS(3000).lean();
      if(!first||first.decisionSequence!==input.episodeFirstDecision||input.afterDecision<first.decisionSequence-1||input.afterDecision>input.throughDecision)
        return unknown('effect_opening_unavailable');
      const opening=verifiedCheckpoint(first.checkpoint),openingEffects=verifiedRuleEffects(opening,first.originalEffects,first.qualifying);
      if(opening.checkpointId!==first.decisionId||opening.payloadHash!==first.payloadHash||opening.decisionThrough!==first.decisionSequence||
        opening.tenantId!==input.tenantId||opening.registryId!==input.registryId||opening.ruleId!==input.ruleId||
        opening.episodeId!==input.episodeId||opening.streamGeneration!==input.streamGeneration||
        opening.milestoneThrough!==1||opening.episodeState!=='active'||!first.qualifying||
        openingEffects.effects.length!==1||openingEffects.effects[0].operation!=='open')return unknown('effect_opening_unavailable');
      const range={...scope,decisionSequence:{$gte:first.decisionSequence,$lte:input.throughDecision}};
      const retained=await this.model('MeasurementRuleDecision').countDocuments(range).readConcern('majority').maxTimeMS(3000);
      const qualified=await this.model('MeasurementRuleDecision').countDocuments({...range,qualifying:true}).readConcern('majority').maxTimeMS(3000);
      if(retained!==input.throughDecision-first.decisionSequence+1||qualified!==anchor.checkpoint.counts.qualifyingDecisionThrough)
        return unknown('effect_membership_incomplete');
      const token=input.snapshotToken??Buffer.from(JSON.stringify(cursorSchema.parse({...anchor.scope,episodeId:input.episodeId,
        streamGeneration:anchor.generation,throughDecision:input.throughDecision,anchorHash:input.anchorHash}))).toString('base64url');
      const rows=await this.model('MeasurementRuleDecision').find({...scope,decisionSequence:{$gt:input.afterDecision,$lte:input.throughDecision}})
        .sort({decisionSequence:1}).limit(input.limit).readConcern('majority').maxTimeMS(3000).lean();
      const items:Record<string,unknown>[]=[];let sequence=input.afterDecision,bytes=0;
      for(const row of rows){
        const checkpoint=verifiedCheckpoint(row.checkpoint);
        if(row.decisionSequence!==sequence+1||checkpoint.checkpointId!==row.decisionId||checkpoint.payloadHash!==row.payloadHash||
          checkpoint.decisionThrough!==row.decisionSequence||checkpoint.tenantId!==input.tenantId||checkpoint.registryId!==input.registryId||
          checkpoint.ruleId!==input.ruleId||checkpoint.episodeId!==input.episodeId||checkpoint.streamGeneration!==input.streamGeneration)
          return unknown('effect_decision_unavailable');
        const originalEffects=verifiedRuleEffects(checkpoint,row.originalEffects,row.qualifying);
        const item={decisionId:row.decisionId,decisionSequence:row.decisionSequence,...(row.sourceEventId?{sourceEventId:row.sourceEventId}:{}),
          qualifying:row.qualifying,checkpoint,originalEffects};
        const size=Buffer.byteLength(JSON.stringify(item));if(bytes+size>500*1024)break;
        items.push(item);bytes+=size;sequence=row.decisionSequence;
      }
      if(!items.length&&sequence<input.throughDecision)return unknown('effect_page_unavailable');
      const complete=sequence===input.throughDecision;
      const data={version:1, ...scope,episodeFirstDecision:first.decisionSequence,afterDecision:input.afterDecision,
        throughDecision:input.throughDecision,snapshotToken:token,anchorHash:input.anchorHash,countCutId:input.countCutId,
        countCutDigest:anchor.checkpoint.counts.countCutDigest,qualifyingDecisionThrough:qualified,items,next:complete?null:sequence,
        quality:{status:complete?'complete':'incomplete'}};
      if(Buffer.byteLength(JSON.stringify(data))>512*1024)return unknown('effect_page_too_large');
      return {data};
    }catch{return unknown('original_effect_readback_unavailable');}
  }

  async readCountCut(request:unknown){
    const parsed=pageSchema.extend({countCutId:ref}).safeParse(request);
    if(!parsed.success||!parsed.data.episodeId)return unknown('invalid_count_cut_scope');
    try{
      const anchor=await this.pinned(parsed.data);
      if(!anchor||anchor.checkpoint.counts.countCutId!==parsed.data.countCutId)return unknown('count_cut_anchor_unavailable');
      if((parsed.data.after??0)>anchor.checkpoint.decisionThrough)return unknown('snapshot_cursor_outside_cut');
      const scope={...anchor.scope,streamGeneration:anchor.generation,episodeId:parsed.data.episodeId,qualifying:true};
      const retained=await this.model('MeasurementRuleDecision').countDocuments({...scope,decisionSequence:{$gt:0,$lte:anchor.checkpoint.decisionThrough}})
        .readConcern('majority').maxTimeMS(3000);
      if(retained!==anchor.checkpoint.counts.qualifyingDecisionThrough)return unknown('exact_count_membership_incomplete');
      const rows=await this.model('MeasurementRuleDecision').find({...scope,decisionSequence:{$gt:parsed.data.after??0,$lte:anchor.checkpoint.decisionThrough}})
        .sort({decisionSequence:1}).limit(parsed.data.limit+1).readConcern('majority').maxTimeMS(3000).lean();
      const items:Record<string,unknown>[]=[];let next=parsed.data.after??0,bytes=0;
      for(const row of rows.slice(0,parsed.data.limit)){
        const checkpoint=verifiedCheckpoint(row.checkpoint);
        if(checkpoint.payloadHash!==row.payloadHash||!row.sourceEventId||checkpoint.episodeId!==parsed.data.episodeId||checkpoint.episodeState!=='active'||
          checkpoint.tenantId!==anchor.scope.tenantId||checkpoint.registryId!==anchor.scope.registryId||checkpoint.ruleId!==anchor.scope.ruleId||
          checkpoint.streamGeneration!==anchor.generation||checkpoint.decisionThrough!==row.decisionSequence)return unknown('exact_count_fact_unavailable');
        const item={decisionId:row.decisionId,decisionSequence:row.decisionSequence,sourceEventId:row.sourceEventId,occurredAt:row.occurredAt,
          sourceRangeRef:checkpoint.checkpointId,sourceSetDigest:measurementPayloadHash(checkpoint.sources),
          ruleRevisionId:checkpoint.ruleRevisionId,ruleHash:checkpoint.ruleHash,geometry:checkpoint.geometry};
        const size=Buffer.byteLength(JSON.stringify(item));if(bytes+size>512*1024)break;
        items.push(item);bytes+=size;next=row.decisionSequence;
      }
      const complete=items.length===rows.length;
      return {data:{items,next:complete?null:next,countCutId:parsed.data.countCutId,countCutDigest:anchor.checkpoint.counts.countCutDigest,
        qualifyingDecisionThrough:retained,throughDecision:anchor.checkpoint.decisionThrough,snapshotToken:parsed.data.snapshotToken,resetRequired:false,
        quality:{status:complete?'complete' as const:'incomplete' as const,continuity:'sampled_only' as const,externalCoverageGate:RULE_EVIDENCE_GATE}}};
    }catch{return unknown('count_cut_readback_unavailable');}
  }

  async readMilestones(request: unknown) {
    const parsed = pageSchema.safeParse(request); if (!parsed.success || !parsed.data.episodeId) return unknown('invalid_milestone_scope');
    try {
      const anchor = await this.pinned(parsed.data); if (!anchor) return unknown('snapshot_anchor_unavailable');
      if((parsed.data.after??0)>anchor.checkpoint.milestoneThrough)return unknown('snapshot_cursor_outside_cut');
      const rows = await this.model('AnalyticsBusinessOutbox').find({ ...anchor.scope, episodeId: parsed.data.episodeId,
        protocol: CONFIGURED_EVALUATION_PROTOCOL, 'payload.streamGeneration': anchor.generation,
        operationSequence: { $gt: parsed.data.after ?? 0, $lte: anchor.checkpoint.milestoneThrough } }).sort({ operationSequence: 1 })
        .limit(parsed.data.limit).readConcern('majority').maxTimeMS(3000).lean();
      const items = []; let through = parsed.data.after ?? 0, bytes = 0;
      for (const row of rows) {
        const item = RuleMilestoneV1Schema.parse(row.payload), { payloadHash, ...content } = item;
        if (item.operationSequence !== through + 1 || item.previousOperationSequence !== through || measurementPayloadHash(content) !== payloadHash ||
          measurementPayloadHash(item) !== row.payloadHash || item.tenantId !== anchor.scope.tenantId || item.registryId !== anchor.scope.registryId ||
          item.ruleId !== anchor.scope.ruleId || item.episodeId !== parsed.data.episodeId || item.streamGeneration !== anchor.generation) return unknown('milestone_history_incomplete');
        const size = Buffer.byteLength(JSON.stringify(item)); if (bytes + size > 512 * 1024) break;
        items.push(item); bytes += size; through = item.operationSequence;
      }
      const complete = through === anchor.checkpoint.milestoneThrough;
      if (!items.length && !complete) return unknown('milestone_history_incomplete');
      return { data: { items, next: complete ? null : through, throughOperation: anchor.checkpoint.milestoneThrough,
        snapshotToken: parsed.data.snapshotToken, resetRequired: false,
        quality: { status: complete ? 'complete' as const : 'incomplete' as const, continuity: 'sampled_only' as const,
          externalCoverageGate: RULE_EVIDENCE_GATE } } };
    } catch { return unknown('milestone_readback_unavailable'); }
  }
}
