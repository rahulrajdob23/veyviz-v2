import { BadRequestException, Controller, Inject } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { OperatorFactCurrentRequestSchema } from '@veyviz/contracts/dist/operator-facts';
import { requireInternalServiceToken } from '../domains/internal-auth';
import { OperatorFactSiteReader } from './operator-fact-site-reader';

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
}
