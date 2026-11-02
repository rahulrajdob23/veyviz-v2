import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import {
  MeasurementAIPlanCurrentProofSchema,
  MeasurementAIPlanCurrentRequestSchema,
  type MeasurementAIPlanCurrentProof,
} from '@veyviz/contracts/dist/measurement-ai-plan-v1';
import { requireInternalServiceToken, type InternalMessage } from '../internal-auth';
import { refusePlatformScope } from '../platform-command.guard';
import { MeasurementAIPlanService } from './measurement-ai-plan.service';

/** Authenticated owner read only; this proof cannot activate or fence measurement work. */
@Injectable()
export class MeasurementAIPlanRpc {
  constructor(private readonly plans: MeasurementAIPlanService) {}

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
