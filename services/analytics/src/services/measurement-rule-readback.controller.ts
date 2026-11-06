import {Controller} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {InjectConnection} from '@nestjs/mongoose';
import type {Connection} from 'mongoose';
import {z} from 'zod';
import {requireInternalServiceToken} from '../domains/internal-auth';
import {MeasurementRuleReadback} from './measurement-v2-rule-readback';

export const NATIVE_RULE_READ_COMMANDS={checkpoint:'analytics.rule-readback.checkpoint.v1',evidence:'analytics.rule-readback.evidence.v1',
  sources:'analytics.rule-readback.sources.v1',count:'analytics.rule-readback.count-cut.v1',effects:'analytics.rule-readback.effects.v1',milestones:'analytics.rule-readback.milestones.v1'} as const;
const ref=z.string().min(1).max(200),positive=z.number().int().positive().safe();
// Narrower than the underlying readback: an Alerts policy read must name one exact episode.
const scope=z.object({tenantId:ref,registryId:ref,ruleId:ref,episodeId:ref}).strict();
const cut=scope.extend({streamGeneration:positive,throughDecision:positive}).strict();
const page=cut.extend({snapshotToken:z.string().min(1).max(2048),after:z.number().int().nonnegative().safe(),limit:positive.max(100)}).strict();
@Controller()
export class MeasurementRuleReadbackController{
  private readonly owner:MeasurementRuleReadback;
  constructor(@InjectConnection() connection:Connection){this.owner=new MeasurementRuleReadback(connection);}
  private request<S extends z.ZodTypeAny>(raw:unknown,schema:S):z.infer<S>{
    const envelope=z.object({internalToken:z.string().optional()}).passthrough().parse(raw);
    requireInternalServiceToken(envelope,'analytics native rule readback');
    const {internalToken:_token,...request}=envelope;return schema.parse(request);
  }
  @MessagePattern({cmd:'analytics.rule-readback.checkpoint.v1'})
  checkpoint(@Payload() raw:unknown){return this.owner.readCheckpoint(this.request(raw,scope.extend({streamGeneration:positive.optional(),throughDecision:positive.optional()})
    .strict().refine(value=>value.throughDecision===undefined||value.streamGeneration!==undefined)));}
  @MessagePattern({cmd:'analytics.rule-readback.evidence.v1'})
  evidence(@Payload() raw:unknown){return this.owner.readEvidencePage(this.request(raw,page));}
  @MessagePattern({cmd:'analytics.rule-readback.sources.v1'})
  sources(@Payload() raw:unknown){return this.owner.readSources(this.request(raw,cut.extend({checkpointId:ref}).strict()));}
  @MessagePattern({cmd:'analytics.rule-readback.count-cut.v1'})
  count(@Payload() raw:unknown){return this.owner.readCountCut(this.request(raw,page.extend({countCutId:ref}).strict()));}
  @MessagePattern({cmd:'analytics.rule-readback.effects.v1'})
  effects(@Payload() raw:unknown){return this.owner.readEffectsPage(this.request(raw,cut.extend({episodeFirstDecision:positive,afterDecision:z.number().int().nonnegative().safe(),
    limit:positive.max(20),anchorHash:z.string().regex(/^[a-f0-9]{64}$/),countCutId:ref,snapshotToken:z.string().min(1).max(2048).optional()}).strict()));}
  @MessagePattern({cmd:'analytics.rule-readback.milestones.v1'})
  milestones(@Payload() raw:unknown){return this.owner.readMilestones(this.request(raw,page));}
}
