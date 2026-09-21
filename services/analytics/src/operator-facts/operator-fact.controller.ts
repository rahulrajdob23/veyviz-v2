import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
  Controller,
  Inject,
} from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { OperatorFactCurrentRequestSchema } from '@veyviz/contracts/dist/operator-facts';
import { requireInternalServiceToken } from '../domains/internal-auth';
import { OperatorFactSiteReader } from './operator-fact-site-reader';
import type { CorrectionTarget, OccupancyCorrectionInput } from './occupancy-correction.store';
import { OccupancyCorrectionError } from './occupancy-correction.store';

export const OPERATOR_FACT_SITE_READER = Symbol('OPERATOR_FACT_SITE_READER');

type InternalOperatorFactRequest = {
  internalToken?: string;
  tenantId?: string;
  siteId?: string;
  allowedCameraIds?: string[];
};

@Controller()
export class OperatorFactController {
  constructor(
    @Inject(OPERATOR_FACT_SITE_READER)
    private readonly reader: OperatorFactSiteReader,
  ) {}

  // Keep the wire command literal here: the repository command-catalogue scanner treats this
  // decorator as the handler proof and cannot resolve a nested contract constant.
  @MessagePattern({ cmd: 'analytics.operator_facts.current' })
  current(@Payload() payload: InternalOperatorFactRequest) {
    requireInternalServiceToken(payload);
    const parsed = OperatorFactCurrentRequestSchema.safeParse({
      tenantId: payload?.tenantId,
      siteId: payload?.siteId,
      allowedCameraIds: payload?.allowedCameraIds,
    });
    if (!parsed.success) throw new BadRequestException('Invalid operator fact request');
    return this.reader.current(parsed.data);
  }

  @MessagePattern({ cmd: 'analytics.operator_facts.correction_context' })
  async correctionContext(@Payload() payload: CorrectionTarget & { internalToken?: string }) {
    requireInternalServiceToken(payload);
    try {
      return await this.reader.correctionContext(payload);
    } catch (error) {
      this.correctionError(error);
    }
  }

  @MessagePattern({ cmd: 'analytics.operator_facts.correct' })
  async correct(@Payload() payload: OccupancyCorrectionInput & { internalToken?: string }) {
    requireInternalServiceToken(payload);
    const { internalToken: _, ...input } = payload;
    try {
      return await this.reader.correct(input);
    } catch (error) {
      this.correctionError(error);
    }
  }

  private correctionError(error: unknown): never {
    if (error instanceof OccupancyCorrectionError) {
      if (error.code === 'invalid_input') throw new BadRequestException(error.code);
      if (error.code === 'revision_conflict' || error.code === 'correction_conflict')
        throw new ConflictException(error.code);
    }
    if (
      error instanceof Error &&
      (error.message.includes('Forbidden') || error.message.includes('mismatched customer'))
    )
      throw new ForbiddenException('Forbidden correction scope');
    throw new ServiceUnavailableException('Occupancy correction unavailable');
  }
}
