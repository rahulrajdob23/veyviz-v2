import { Injectable } from '@nestjs/common';
import type { InternalMessage } from '../domains/internal-auth';
import { OperationalTelemetryService } from './operational-telemetry.service';

export type DashboardAuthContext = {
  principalType: 'user' | 'client' | 'device';
  principalIds: string[];
  permissionId: string;
  sourceIp?: string;
};

export type DashboardReadModelMessage = InternalMessage & {
  tenantId: string;
  authContext?: DashboardAuthContext;
};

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
