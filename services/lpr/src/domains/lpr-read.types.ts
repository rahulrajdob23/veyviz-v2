import type { InternalMessage } from '../auth/internal-auth';

export type LprScopedReadMessage = InternalMessage & {
  tenantId: string;
  cameraId?: string;
  agentId?: string;
  siteId?: string;
  from?: string;
  to?: string;
  page?: string;
  limit?: string;
  allowedCameraIds?: string[];
  allowedWatchlistCameraIds?: string[];
  allowedVisitorLogCameraIds?: string[];
  allowedAlertCameraIds?: string[];
  allowedRecordingCameraIds?: string[];
};

export type LprVisitSessionsMessage = LprScopedReadMessage & {
  plateText?: string;
  search?: string;
  siteId?: string;
  floorId?: string;
  zoneId?: string;
  disposition?: string;
  order?: 'occurredAt_desc' | 'occurredAt_asc';
};

export type LprVisitSessionMessage = InternalMessage & {
  tenantId: string;
  id: string;
  allowedCameraIds?: string[];
  allowedWatchlistCameraIds?: string[];
  allowedVisitorLogCameraIds?: string[];
  allowedAlertCameraIds?: string[];
  allowedRecordingCameraIds?: string[];
};

export type LprVisitSnapshotMediaMessage = LprVisitSessionMessage & {
  kind?: string;
};

export type LprVehiclePolicyListMessage = InternalMessage & {
  tenantId: string;
  query?: {
    q?: string;
    mode?: string;
    enabled?: string;
  };
};
