import { BadRequestException, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import {
  MeasurementAIPlanCurrentProofSchema,
  MeasurementAIPlanCurrentRequestSchema,
  type MeasurementAIPlanCurrentProof,
} from '@veyviz/contracts/dist/measurement-ai-plan-v1';
import { requireInternalServiceToken, type InternalMessage } from '../internal-auth';
import { refusePlatformScope } from '../platform-command.guard';
import { MeasurementAIPlanService } from './measurement-ai-plan.service';
import { MeasurementPlanIntentService } from './measurement-plan-intent.service';
import { MeasurementPlanIntentReadSchema, MeasurementPlanIntentReadResponseSchema } from '@veyviz/contracts/dist/measurement-plan-control-v1';

/** Authenticated owner read only; this proof cannot activate or fence measurement work. */
@Injectable()
export class MeasurementAIPlanRpc {
  constructor(private readonly plans: MeasurementAIPlanService, @Optional() private readonly intents?: MeasurementPlanIntentService) {}

  async readIntent(input: unknown): Promise<ReturnType<typeof MeasurementPlanIntentReadResponseSchema.parse>> {
    const message = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
    requireInternalServiceToken(message as InternalMessage);
    refusePlatformScope({ tenantId: message.tenantId });
    if (!this.intents) throw new ServiceUnavailableException('Current measurement plan intent is unavailable');
    const { internalToken: _internalToken, ...request } = message;
    const parsed = MeasurementPlanIntentReadSchema.safeParse(request);
    if (!parsed.success) throw new BadRequestException('A strict current measurement intent request is required');
    try {
      const response = MeasurementPlanIntentReadResponseSchema.parse(await this.intents.readIntent(parsed.data));
      if (response.data.fence.tenantId === parsed.data.tenantId && response.data.authorityEventId === parsed.data.authorityEventId) return response;
    } catch { /* Owner errors must not disclose private persistence details. */ }
    throw new ServiceUnavailableException('Current measurement plan intent is unavailable');
  }

  async readCountingTenant(input: InternalMessage & { tenantId?: unknown }) {
    requireInternalServiceToken(input);
    refusePlatformScope({ tenantId: input.tenantId });
    return this.plans.readCountingTenant({ tenantId: input.tenantId });
  }

  async readCurrent(input: unknown): Promise<MeasurementAIPlanCurrentProof> {
    const message = input && typeof input === 'object' && !Array.isArray(input)
      ? input as Record<string, unknown> : {};
    requireInternalServiceToken(message as InternalMessage);
    refusePlatformScope({ tenantId: message.tenantId });
    const { internalToken: _internalToken, ...body } = message;
    const request = MeasurementAIPlanCurrentRequestSchema.safeParse(body);
    if (!request.success) throw new BadRequestException('A strict current AI plan request is required');
    try {
      const proof = MeasurementAIPlanCurrentProofSchema.safeParse(await this.plans.readCurrent(request.data));
      if (proof.success && proof.data.tenantId === request.data.tenantId) return proof.data;
    } catch {
      // Owner failures must not expose private database details or become affirmative proof.
    }
    throw new ServiceUnavailableException('Current AI plan proof is unavailable');
  }
}
