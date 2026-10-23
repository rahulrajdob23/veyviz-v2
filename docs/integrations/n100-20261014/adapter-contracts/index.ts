// Adapter entry points; source and runtime revision binding are recorded in ../manifest.json.
export {
  AiRuleCountMeasurementSchema,
  AiRuleEvidenceRefsSchema,
} from '../source/libs/shared/src/domain/ai-rule-measurements';
export {
  CameraCalibrationReadinessIngestSchema,
  CameraCalibrationReadinessSchema,
  CameraCalibrationRuleReadinessSchema,
} from '../source/libs/shared/src/domain/camera-calibration';
export {
  AiConnectorAssociationSchema,
  AiAssignmentReadinessSchema,
  AiConfigurationAppliedRequestSchema,
  AiReadinessObservationSchema,
  AiWakeNoticeSchema,
  buildAiWakeTopic,
  validateAiWakeNotice,
} from '../source/libs/contracts/src/ai-wakeup-v1';
export {
  AlertIngestSchema,
  AlertMediaUploadUrlSchema,
} from './media';
export { WatchlistChangesQuerySchema } from './watchlist';
export {
  TopologySyncChangesQuerySchema,
  TopologySyncSnapshotQuerySchema,
} from '../source/services/api-gateway/src/dto/topology-sync.dto';
export {
  ForensicsCallbackSchema as ForensicsGatewayCallbackSchema,
} from './forensics-gateway-callback';
export {
  ForensicsCallbackSchema as ForensicsOwnerCallbackSchema,
  ForensicsSearchSourceSchema,
  ForensicsSearchPersonSchema,
} from '../source/services/forensics/src/services/forensics.types';
export type {
  WatchlistSyncSnapshot,
  WatchlistSyncChangesResponse,
} from '../source/libs/shared/src/types';
