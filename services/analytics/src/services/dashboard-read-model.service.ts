import { Injectable } from '@nestjs/common';
import {
  OperationalTelemetryService,
  type DashboardReadModelMessage,
} from './operational-telemetry.service';

@Injectable()
export class DashboardReadModelService {
  constructor(private readonly telemetry: OperationalTelemetryService) {}

  getSnapshot(payload: DashboardReadModelMessage) {
    return this.telemetry.getDashboardSnapshot(payload);
  }

  getHistory(payload: DashboardReadModelMessage) {
    return this.telemetry.getDashboardHistory(payload);
  }

  events(payload: DashboardReadModelMessage) {
    return this.telemetry.dashboardEvents(payload);
  }
}
