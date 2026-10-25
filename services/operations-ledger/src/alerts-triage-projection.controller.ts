import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { AlertsTriageProjectionService } from './alerts-triage-projection.service';

@Controller()
export class AlertsTriageProjectionController {
  constructor(private readonly projection: AlertsTriageProjectionService) {}

  @MessagePattern({ cmd: 'operations.ledger.alert-triage.project.v1' })
  project(@Payload() payload: unknown) { return this.projection.project(payload); }

  @MessagePattern({ cmd: 'operations.ledger.alert-triage.list.v1' })
  list(@Payload() payload: unknown) { return this.projection.list(payload); }
}
