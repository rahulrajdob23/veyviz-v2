import type { InternalMessage } from '../auth/internal-auth';

export type LprScopedReadMessage = InternalMessage & {
  tenantId: string;
  cameraId?: string;
  agentId?: string;
  from?: string;
  to?: string;
  page?: string;
  limit?: string;
  allowedCameraIds?: string[];
};

export type LprVisitSessionsMessage = LprScopedReadMessage & {
  plateText?: string;
};

export type LprVisitSessionMessage = InternalMessage & {
  tenantId: string;
  id: string;
  allowedCameraIds?: string[];
};

export type LprVehiclePolicyListMessage = InternalMessage & {
  tenantId: string;
  query?: {
    q?: string;
    mode?: string;
    enabled?: string;
  };
};
