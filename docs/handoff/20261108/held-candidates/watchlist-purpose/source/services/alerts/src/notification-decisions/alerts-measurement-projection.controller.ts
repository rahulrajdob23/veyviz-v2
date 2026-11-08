import { BadRequestException, Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { z } from 'zod';
import { MeasurementWorkInstallSchema } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { MeasurementPlanControlInstallSchema, MeasurementPlanWorkInstallV2Schema, MeasurementClassificationPurposeInstallSchema } from '@veyviz/contracts/dist/measurement-plan-control-v1';
import { ALERTS_MEASUREMENT_PROJECTION_COMMANDS } from '@veyviz/contracts/dist/runtime-projection-intent-v1';
import { requireInternalServiceToken } from '../domains/internal-auth';
import { AlertsWorkCurrentProjection } from './alerts-work-current-projection';

const carrier = z.object({ internalToken: z.string().optional() }).passthrough();

@Controller()
export class AlertsMeasurementProjectionController {
  constructor(private readonly projection: AlertsWorkCurrentProjection) {}

  private authorized(input: unknown) {
    const parsed = carrier.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid measurement projection carrier');
    requireInternalServiceToken(parsed.data, 'alerts measurement projection');
    const { internalToken: _token, ...request } = parsed.data;
    return request;
  }

  @MessagePattern({ cmd: ALERTS_MEASUREMENT_PROJECTION_COMMANDS.work })
  installWork(@Payload() input: unknown) {
    const parsed = MeasurementWorkInstallSchema.safeParse(this.authorized(input));
    if (!parsed.success) throw new BadRequestException('Invalid measurement work projection');
    return this.projection.installWork(parsed.data);
  }

  @MessagePattern({ cmd: ALERTS_MEASUREMENT_PROJECTION_COMMANDS.planWork })
  installPlanWork(@Payload() input: unknown) {
    const parsed = MeasurementPlanWorkInstallV2Schema.safeParse(this.authorized(input));
    if (!parsed.success) throw new BadRequestException('Invalid commercial work projection');
    return this.projection.installWork(parsed.data);
  }

  @MessagePattern({ cmd: ALERTS_MEASUREMENT_PROJECTION_COMMANDS.plan })
  installPlan(@Payload() input: unknown) {
    const parsed = MeasurementPlanControlInstallSchema.safeParse(this.authorized(input));
    if (!parsed.success) throw new BadRequestException('Invalid measurement plan projection');
    return this.projection.installPlanControl(parsed.data);
  }
  @MessagePattern({ cmd: ALERTS_MEASUREMENT_PROJECTION_COMMANDS.classificationPurpose })
  installClassificationPurpose(@Payload() input: unknown) {
    const parsed = MeasurementClassificationPurposeInstallSchema.safeParse(this.authorized(input));
    if (!parsed.success) throw new BadRequestException('Invalid classification purpose projection');
    return this.projection.installClassificationPurpose(parsed.data);
  }

}
