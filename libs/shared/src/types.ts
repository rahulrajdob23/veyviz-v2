import type { AiRuleCriteria } from './domain/ai-rule-criteria';
import type { ZoneBounds } from './domain/dashboard';
import type { AlertCategory } from './domain/enums';
import type {
  AlertPolicySchedule,
  AlertTypeNotifications,
  AlertTypeScope,
} from './domain/alert-type';
import type {
  CameraCalibrationModel,
  CameraCalibrationRuleIntent,
  CameraCalibrationTombstone,
} from './domain/camera-calibration';

export type UUID = string & { readonly __tag: unique symbol };

export type Pagination = {
  limit: number;
  offset: number;
};

export type CameraStatus = 'online' | 'offline' | 'error' | 'unknown';
export type CameraHealthState =
  | 'idle'
  | 'starting'
  | 'streaming'
  | 'stream_fault'
  | 'offline'
  | 'status_unavailable';
export type LprFlowRole = 'entry' | 'exit' | 'bidirectional';
export type CameraAiRuleIntent = Exclude<CameraCalibrationRuleIntent, 'ignore_region'>;
export type StreamVariant = 'sd' | 'hd' | 'hd_ai' | 'hd_source' | 'hd_hevc';
export type StreamPlaybackCapability = {
  codec?: string;
  ready?: boolean;
  browserPlayable: boolean;
  preferredPlayback?: 'whep' | 'mqtt_jpeg' | 'unavailable';
  fallbackPlayback?: 'mqtt_jpeg' | 'unavailable';
  requiresPlaybackProbe?: boolean;
};

export type Camera = {
  id: string;
  agentId?: string;
  cameraId?: string;
  zoneId?: string;
  name: string;
  site: string;
  status: CameraStatus;
  healthState?: CameraHealthState;
  streamRuntime?: StreamRuntime;
  fps: number;
  alertCount: number;
  streams: {
    sd: string;
    hd: string;
  };
  streamCapabilities?: Partial<Record<StreamVariant, StreamPlaybackCapability>>;
  rtspUrl: string;
  lnprEnabled?: boolean;
  gateControlEnabled?: boolean;
  lprFlowRole?: LprFlowRole;
  enabledAiRuleIntents?: CameraAiRuleIntent[];
};

export type RecordingSegment = {
  id: string;
  cameraId: string;
  cameraName?: string;
  floorId?: string;
  floorName?: string;
  zoneId?: string;
  zoneName?: string;
  start: string; // ISO timestamp
  end: string; // ISO timestamp
  label?: string;
  vaultKey?: string;
  hasMedia?: boolean;
  signedUrl?: string;
  signedUrlExp?: number;
  meta?: Record<string, unknown>;
  alertMarkers?: Array<{
    id: string;
    at: string;
    type: string;
    severity?: string;
  }>;
};

export type AlertSeverity = 'low' | 'medium' | 'high' | 'critical';

export type AlertListItem = {
  presentation?: import('./schemas/alert').AlertEvent['presentation'];
  id: string;
  ts: string;
  cameraId: string;
  cameraName: string;
  siteId?: string;
  floorId?: string;
  floorName?: string;
  zoneId?: string;
  zoneName?: string;
  type: string;
  severity: AlertSeverity;
  category?: AlertCategory;
  payloadShort: string;
  alertTags?: string[];
  snapshotUrl?: string;
  snapshotBucket?: string;
  snapshotObjectKey?: string;
  alertRecordingUrl?: string;
  alertRecordingBucket?: string;
  alertRecordingObjectKey?: string;
  watchlistPersonId?: string;
  payload: Record<string, unknown>;
  deliveryTruth?: {
    state?:
      | 'queued'
      | 'retrying'
      | 'test_mode'
      | 'submitted'
      | 'accepted'
      | 'delivered'
      | 'read'
      | 'failed'
      | 'indeterminate';
    dryRun?: boolean;
  };
};

export type AgentStatus = 'online' | 'offline' | 'error';

export type InventoryAgent = {
  id: string;
  name: string;
  siteId: string;
  lastSeen: string;
  version: string;
  status: AgentStatus;
  capacity?: number;
};

export type StreamPolicyPublication = {
  status: 'pending' | 'published';
  attempts: number;
  nextAttemptAt?: string;
  publishedAt?: string;
  failureCode?:
    | 'downstream_unavailable'
    | 'downstream_denied'
    | 'downstream_rejected'
    | 'downstream_publication_failed';
};

export type StreamPolicy = {
  sdEnabled?: boolean;
  sdCloudEnabled?: boolean;
  sdMode?: 'always' | 'on_demand';
  aiHdEnabled?: boolean;
  /** Absent means cloud delivery. No default is materialized into storage. */
  aiHdDelivery?: 'cloud' | 'direct';
  /**
   * Service-client ids the connector may serve the direct hd_ai feed to. A deny-only
   * narrowing check behind the hub-signed read ticket, never a grant on its own: the
   * connector compares this list against the ticket's subject.
   */
  aiHdAllowedClients?: string[];
  version?: number;
  updatedAt?: number;
  publication?: StreamPolicyPublication;
};

export type StreamRuntime = {
  healthState?: CameraHealthState;
  sdRunning?: boolean;
  aiHdRunning?: boolean;
  viewerHdRunning?: boolean;
  lastAppliedVersion?: number;
  lastPolicyAckAt?: number;
  lastError?: string;
};

export type CameraCapabilityAudit = {
  enabled?: boolean;
  updatedAt?: number;
  updatedBy?: string;
  updatedBySubject?: string;
};

export type CameraFlowRoleAudit = {
  flowRole?: LprFlowRole;
  updatedAt?: number;
  updatedBy?: string;
  updatedBySubject?: string;
};

export type InventoryCamera = {
  id: string;
  name: string;
  agentId: string;
  cameraId: string;
  zoneId?: string;
  site: string;
  streamStatus: 'up' | 'down';
  permitted?: boolean;
  floorLabel?: string;
  zoneLabel?: string;
  streams?: {
    sd?: string;
    hd?: string;
  };
  rtspUrl: string;
  lnprEnabled?: boolean;
  gateControlEnabled?: boolean;
  lprFlowRole?: LprFlowRole;
  enabledAiRuleIntents?: CameraAiRuleIntent[];
  lnprConfig?: CameraCapabilityAudit;
  gateControlConfig?: CameraCapabilityAudit;
  lprFlowRoleConfig?: CameraFlowRoleAudit;
  streamPolicy?: StreamPolicy;
  streamRuntime?: StreamRuntime;
};

export type CameraRegistryItem = InventoryCamera & {
  tenantId?: string;
  permitted: boolean;
};

export type ZoneRegistryItem = {
  id: string;
  floorId: string;
  name: string;
  bounds?: ZoneBounds;
};

export type SiteNode = {
  id: string;
  name: string;
  children?: SiteNode[];
};

export type WatchlistRiskLevel = 'low' | 'medium' | 'high';

export type WatchlistStorageReference = {
  provider: 'gcs';
  bucket: string;
  objectKey: string;
  uri?: string;
};

export type WatchlistAttachment = {
  id: string;
  url: string;
  label?: string;
  uploadedAt: string;
  uploadedBy?: string;
  storage?: WatchlistStorageReference;
  meta?: Record<string, unknown>;
  /**
   * Set by watchlist-service when this photo exists but could not be handed
   * back - signing failed, the object store is switched off, or the stored
   * object key fails its tenant safety check - in which case `url` is blank.
   *
   * It has to be carried per attachment because a blank `url` on its own is
   * byte-identical to "this person has no photo on file", and every screen that
   * renders a face falls back to initials in that case. An operator whose whole
   * job is comparing a face would read a photo-store outage as a record with
   * nothing to compare against, and move on. Optional, so adding it stays
   * additive for every service that already projects this type.
   */
  availability?: 'unavailable';
};

export type WatchlistPersonAlertPolicy = {
  enabled?: boolean;
  alertTypeKey?: string;
  severity?: AlertSeverity;
  recipientMode?: 'inherit' | 'add' | 'replace' | 'mute';
  notifyOnSeverities?: AlertSeverity[];
  scope?: AlertTypeScope;
  schedule?: AlertPolicySchedule;
  alertTags?: string[];
  notifications?: AlertTypeNotifications;
};

export type WatchlistPerson = {
  id: string;
  name: string;
  riskLevel: WatchlistRiskLevel;
  enabled: boolean;
  tags?: string[];
  createdAt: string;
  updatedAt?: string;
  lastSeenAt?: string;
  notes?: string;
  similarityThreshold: number;
  photoCount: number;
  attachments?: WatchlistAttachment[];
  alertPolicy?: WatchlistPersonAlertPolicy;
  matchCount?: number;
};

export type WatchlistMatch = {
  id: string;
  alertId?: string;
  recognitionId?: string;
  alertState?: 'pending' | 'not_required' | 'created';
  alertReason?: string;
  personId: string;
  cameraId: string;
  cameraName: string;
  site: string;
  ts: string;
  similarity: number | null;
  snapshotUrl?: string;
  ackedAt?: string;
  cameraResourceId?: string;
  evidenceState?: 'none' | 'still' | 'clip' | 'still_and_clip';
  matchScore?: number | null;
  thresholdApplied?: number | null;
  thresholdSource?: 'person' | 'global' | 'vendor' | 'unknown';
  decision?: 'matched' | 'below_threshold' | 'indeterminate';
  matchedAt?: string;
  profileRevision?: number;
  matcherVersion?: string;
  handledBy?: string;
};

export type WatchlistSummary = {
  total: number;
  active: number;
  flaggedToday: number;
};

export type WhatsappSubscriber = {
  id: string;
  phoneNumber: string;
  label?: string;
  createdAt: string;
  lastNotifiedAt?: string;
  active: boolean;
};

export type WatchlistAlertPolicy = {
  key: 'watchlist_match';
  alertTypeKey?: string;
  label: string;
  category: AlertCategory;
  enabled: boolean;
  defaultSeverity: AlertSeverity;
  severity?: AlertSeverity;
  description?: string;
  thresholds?: {
    low?: number;
    medium?: number;
    high?: number;
  };
  notifications?: AlertTypeNotifications;
  scope?: AlertTypeScope;
  schedule?: AlertPolicySchedule;
  alertTags?: string[];
  legacyWhatsappSubscribers?: WhatsappSubscriber[];
};

export type WatchlistSyncChange = {
  cursor: string;
  eventId: string;
  type: 'watchlist.person.upsert' | 'watchlist.person.delete' | 'watchlist.policy.upsert';
  personId?: string;
  occurredAt: string;
  schemaVersion?: number;
  entityVersion?: number;
  clientId?: string;
  person?: WatchlistPerson;
  policy?: WatchlistAlertPolicy;
  tombstone?: {
    personId: string;
  };
};

export type WatchlistSyncSnapshot = {
  people: WatchlistPerson[];
  policy?: WatchlistAlertPolicy;
  nextCursor?: string;
};

export type WatchlistSyncChangesResponse = {
  changes: WatchlistSyncChange[];
  nextCursor?: string;
};

export type WatchlistSyncWebhookConfig = {
  clientId: string;
  enabled: boolean;
  webhookUrl?: string;
  signingSecretRef?: string;
  subscribedEvents: Array<
    'watchlist.person.upsert' | 'watchlist.person.delete' | 'watchlist.policy.upsert'
  >;
  replayWindowSeconds: number;
  lastAckedCursor?: string;
  consecutiveFailures?: number;
  nextRetryAt?: string;
  updatedAt?: string;
  lastDeliveredAt?: string;
  signingKeyPreview?: string;
};

export type TopologySyncSite = {
  id: string;
  name: string;
  status?: 'active' | 'archived';
  archivedAt?: string;
  archivedBy?: string;
};

export type TopologySyncZone = {
  id: string;
  floorId: string;
  siteId?: string;
  name: string;
  bounds?: ZoneBounds;
};

export type TopologySyncCamera = {
  id: string;
  cameraId: string;
  agentId: string;
  siteId: string;
  zoneId?: string;
  name: string;
  permitted: boolean;
  labels: string[];
  lnprEnabled?: boolean;
  gateControlEnabled?: boolean;
  lprFlowRole?: LprFlowRole;
  enabledAiRuleIntents?: CameraAiRuleIntent[];
  streamPolicy?: StreamPolicy;
};

export type TopologySyncCameraCalibration = CameraCalibrationModel;

export type TopologySyncEventType =
  | 'topology.site.upsert'
  | 'topology.site.delete'
  | 'topology.zone.upsert'
  | 'topology.zone.delete'
  | 'topology.camera.upsert'
  | 'topology.camera.delete'
  | 'topology.cameraCalibration.upsert'
  | 'topology.cameraCalibration.delete'
  | 'topology.aiRuleCriteria.upsert'
  | 'topology.aiRuleCriteria.delete';

export type TopologySyncEntityType =
  | 'site'
  | 'zone'
  | 'camera'
  | 'cameraCalibration'
  | 'aiRuleCriteria';

export type TopologySyncChange = {
  /** All changes in this publication are returned together; apply them before persisting the cursor. */
  publicationId?: string;
  cursor: string;
  eventId: string;
  type: TopologySyncEventType;
  entityType: TopologySyncEntityType;
  entityId: string;
  occurredAt: string;
  schemaVersion?: number;
  entityVersion?: number;
  payload?:
    | TopologySyncSite
    | TopologySyncZone
    | TopologySyncCamera
    | TopologySyncCameraCalibration
    | AiRuleCriteria;
  tombstone?: { id: string } | CameraCalibrationTombstone;
};

export type TopologySyncSnapshot = {
  sites: TopologySyncSite[];
  zones: TopologySyncZone[];
  cameras: TopologySyncCamera[];
  cameraCalibrations: TopologySyncCameraCalibration[];
  aiRuleCriteria?: AiRuleCriteria[];
  nextCursor?: string;
};

export type TopologySyncChangesResponse = {
  changes: TopologySyncChange[];
  nextCursor?: string;
};

export type AnalyticsCalibrationCorrelation = {
  registryId?: string;
  calibrationVersion?: number;
  topologyCursor?: string;
  lineId?: string;
  lineCalibrationId?: string;
  polygonId?: string;
  polygonCalibrationId?: string;
  matchedPolygonCalibrationIds?: string[];
  primaryPolygonCalibrationId?: string;
  ignoreRegionIds?: string[];
  sourceEventId?: string;
  eventId?: string;
};

export type IntegrationSyncDomain = 'watchlist' | 'topology' | 'forensics';

export type IntegrationSubscriptionConfig = {
  clientId: string;
  domain: IntegrationSyncDomain;
  enabled: boolean;
  webhookUrl?: string;
  processorEndpointUrl?: string;
  signingSecretRef?: string;
  subscribedEvents: string[];
  replayWindowSeconds: number;
  lastAckedCursor?: string;
  consecutiveFailures?: number;
  nextRetryAt?: string;
  lastDeliveredAt?: string;
  lastError?: string;
  deadLetteredAt?: string;
  updatedAt?: string;
};

export type ServiceClientRequestedPurpose =
  | 'alerts_ingest'
  | 'recordings_ingest'
  | 'lpr_recognitions_ingest'
  | 'watchlist_sync'
  | 'watchlist_recognitions_ingest'
  | 'topology_sync'
  | 'calibration_readiness'
  | 'ai_rule_measurements_ingest'
  | 'forensics_callbacks'
  | 'ai_jobs'
  | 'self_cert_rotation';

export type ServiceClientAdminStatus = 'active' | 'bootstrap_blocked';

export type ServiceClientOnboardingState =
  | 'not_onboarded'
  | 'bootstrap_issued'
  | 'certificate_active'
  | 'certificate_revoked'
  | 'certificate_expired';

export type ServiceClientPermissionModel =
  | 'legacy_full_runtime_bundle_v1'
  | 'scoped_runtime_bundle_v2';

export type ServiceClientCertificateStatus = 'active' | 'revoked' | 'expired';

export type ServiceClientCertificateSummary = {
  clientId: string;
  serial: string;
  issuer: string;
  validFrom: string;
  validTo: string;
  fingerprint?: string;
  csrFingerprint?: string;
  publicKeyFingerprint?: string;
  revokedAt?: string;
  status: ServiceClientCertificateStatus;
};

export type ServiceClientRegistryEntry = {
  tenantId: string;
  clientId: string;
  displayName: string;
  description?: string;
  vendor?: string;
  owner?: string;
  contactEmail?: string;
  environment?: string;
  requestedPurposes: ServiceClientRequestedPurpose[];
  requestedCapabilities?: string[];
  adminStatus: ServiceClientAdminStatus;
  createdAt?: string;
  createdBy?: string;
  updatedAt?: string;
  updatedBy?: string;
  lastBootstrapIssuedAt?: string;
  onboardingState: ServiceClientOnboardingState;
  permissionModel: ServiceClientPermissionModel;
  permissionModelLabel?: string;
  permissionModelState?: 'legacy' | 'scoped';
  capabilitiesEnforced?: boolean;
  grantedRuntimePermissions: string[];
  effectiveRuntimePermissions?: string[];
  certificateSummary: ServiceClientCertificateSummary | null;
  watchlistSyncEnabled: boolean;
};

export type ForensicsSearchSource =
  | {
      type: 'recording';
      recordingId: string;
      cameraId?: string;
      zoneId?: string;
      siteId?: string;
    }
  | {
      type: 'approvedUrl';
      url: string;
      label?: string;
      cameraId?: string;
      zoneId?: string;
      siteId?: string;
    };

export type ForensicsSearchFaceReference = {
  attachmentId?: string;
  faceUrl: string;
  faceLabel?: string;
  snapshotUrl?: string;
  uploadedAt?: string;
  uploadedBy?: string;
};

export type ForensicsSearchPersonSummary = {
  personId: string;
  personName: string;
  riskLevel?: WatchlistRiskLevel;
  similarityThreshold: number;
  faceUrl: string;
  faceLabel?: string;
  faceReferences: ForensicsSearchFaceReference[];
};

export type ForensicsSearchTaskCounts = {
  total: number;
  queued: number;
  running: number;
  done: number;
  error: number;
  completed: number;
};

export type ForensicsEvidenceReference = {
  kind: 'face' | 'frame' | 'snippet' | 'recording' | 'sourceSnapshot' | 'rawPayload';
  url: string;
  label?: string;
  personId?: string;
  subjectRef?: string;
  taskId?: string;
  capturedAt?: string;
  cameraId?: string;
  source?: 'watchlist' | 'processor' | 'gateway';
  attachmentId?: string;
};

export type ForensicsProcessorContractStatus = {
  enabled: boolean;
  configured: boolean;
  status: 'enabled' | 'processor_disabled' | 'processor_not_configured';
  submitted?: boolean;
  callbackStatus?: 'queued' | 'running' | 'done' | 'error' | 'not_configured';
  provenance?: 'external_ai_processor';
  message?: string;
};

export type ForensicsCallbackClientSummary = {
  serviceName?: string;
  serviceVersion?: string;
  principalType?: 'user' | 'client' | 'device';
  sub?: string;
  email?: string;
  sid?: string;
  jti?: string;
  requestId?: string;
};

export type ForensicsCallbackHistoryItem = {
  eventId: string;
  dedupeKey?: string;
  taskId: string;
  status: 'queued' | 'running' | 'done' | 'error';
  outcome?: 'accepted' | 'rejected';
  receivedAt: string;
  processedAt?: string;
  processorJobId?: string;
  resultCount?: number;
  evidenceCount?: number;
  faceRefCount?: number;
  callbackClient?: ForensicsCallbackClientSummary;
  requestId?: string;
  errorMessage?: string;
  rejectionReason?: string;
};

export type ForensicsCallbackHistorySummary = {
  total: number;
  latestEventId?: string;
  latestReceivedAt?: string;
  latestStatus?: 'queued' | 'running' | 'done' | 'error';
  hasPartialSuccess?: boolean;
  hasPartialFailure?: boolean;
  items?: ForensicsCallbackHistoryItem[];
};

export type ForensicsTaskProcessorProvenance = {
  jobId?: string;
  submitted?: boolean;
  callbackStatus?: 'queued' | 'running' | 'done' | 'error';
  callbackClient?: ForensicsCallbackClientSummary;
  provenance?: 'external_ai_processor';
};

export type ForensicsSearchRequest = {
  personIds: string[];
  source: ForensicsSearchSource;
};

export type ForensicsCancelRequest = { reason?: string };
export type ForensicsRetryRequest = { retryKey: string };

type ForensicsSubjectIdentity =
  | { personId: string; personName: string; subjectRef?: never }
  | { subjectRef: string; personId?: never; personName?: never };

export type ForensicsResultItem = ForensicsSubjectIdentity & {
  id: string;
  taskId?: string;
  confidence?: number;
  capturedAt?: string;
  cameraId?: string;
  cameraName?: string;
  zoneId?: string;
  siteId?: string;
  frameUrl?: string;
  snippetUrl?: string;
  recordingUrl?: string;
  description?: string;
  evidenceRefs?: ForensicsEvidenceReference[];
  sourceSnapshot?: Record<string, unknown>;
  callbackEventId?: string;
};

export type ForensicsSearchTaskStatus = ForensicsSubjectIdentity & {
  taskId: string;
  status: 'queued' | 'running' | 'done' | 'error';
  internalStatus?: string;
  acceptedAt?: string;
  submittedAt: string;
  startedAt?: string;
  updatedAt?: string;
  completedAt?: string;
  timedOutAt?: string;
  processorJobId?: string;
  processor?: ForensicsTaskProcessorProvenance;
  callbackHistory?: ForensicsCallbackHistorySummary;
  publicStatus?: Record<string, unknown>;
  readStatus?: string;
  error?: string;
  errorDetail?: Record<string, unknown>;
  results?: ForensicsResultItem[];
  evidenceRefs?: ForensicsEvidenceReference[];
  sourceSnapshot?: Record<string, unknown>;
};

export type ForensicsSearchStatus = {
  id: string;
  status: 'queued' | 'running' | 'done' | 'error';
  canRetry?: boolean;
  submittedAt: string;
  createdAt?: string;
  updatedAt?: string;
  requestId?: string;
  completedAt?: string;
  cancellation?: {
    code: 'user_cancelled';
    cancelledAt: string;
    cancelledBy: string;
    reason?: string;
    cancelledTaskCount: number;
  };
  predecessorSearchId?: string;
  source: ForensicsSearchSource & {
    recordingInterval?: { from: string; to: string; basis: 'recordings_owner' };
  };
  requestedBy?: {
    sub: string;
    email?: string;
    principalType?: 'user' | 'client' | 'device';
    sid?: string;
    jti?: string;
  };
  people?: ForensicsSearchPersonSummary[];
  taskCounts?: ForensicsSearchTaskCounts;
  partialFailure?: boolean;
  evidenceRefs?: ForensicsEvidenceReference[];
  processor?: ForensicsProcessorContractStatus;
  callbackHistory?: ForensicsCallbackHistorySummary;
  tasks?: ForensicsSearchTaskStatus[];
  items: ForensicsResultItem[];
  errors: Array<{
    taskId?: string;
    personId?: string;
    message: string;
  }>;
};

export type ForensicsCallbackPayload = {
  searchId: string;
  taskId?: string;
  opId?: string;
  job_id?: string;
  status: 'queued' | 'running' | 'done' | 'error';
  results?: Array<{
    id?: string;
    externalId?: string;
    personId: string;
    personName?: string;
    confidence?: number;
    capturedAt?: string;
    cameraId?: string;
    cameraName?: string;
    zoneId?: string;
    siteId?: string;
    frameUrl?: string;
    snippetUrl?: string;
    description?: string;
  }>;
  error?: string;
  text?: string;
};

// ---------------------------------------------------------------------------
// LNPR (License Number Plate Recognition) payload
// ---------------------------------------------------------------------------

export type LnprWatchlistStatus = 'whitelisted' | 'blacklisted' | 'unknown';

export type LnprAlertPayload = {
  plateText: string;
  confidence: number;
  direction: 'inbound' | 'outbound' | 'unknown';
  bbox: [number, number, number, number];
  snapshotUrl?: string;
  recordingUrl?: string;
  watchlistStatus: LnprWatchlistStatus;
  watchlistLabel?: string;
  vehicleClass?: string;
};

export type LnprEvent = {
  id: string;
  cameraId: string;
  cameraName?: string;
  agentId: string;
  zoneId?: string;
  zoneName?: string;
  ts: string;
  plateText: string;
  confidence: number;
  direction: 'inbound' | 'outbound' | 'unknown';
  bbox: [number, number, number, number];
  watchlistStatus: LnprWatchlistStatus;
  watchlistLabel?: string;
  vehicleClass?: string;
  snapshotUrl?: string;
  recordingUrl?: string;
};

export type LnprRealtimeUpdate = {
  kind: 'lnpr_update';
  cameraId: string;
  cameraName?: string;
  agentId: string;
  zoneId?: string;
  zoneName?: string;
  ts: string;
  detections: Array<Omit<LnprAlertPayload, 'snapshotUrl'>>;
};

export type LnprStats = {
  totalDetections: number;
  uniquePlates: number;
  watchlistHits: number;
  whitelisted: number;
  unknown: number;
  inbound: number;
  outbound: number;
  unknownDirection: number;
  cameraCount: number;
};

export type LprPolicyMode = 'unconfigured' | 'log_only' | 'monitor' | 'restrict' | 'auto_allow';

export type LprVisitStatus = 'inside' | 'exited' | 'open';

export type LprSnapshotTag = 'entry' | 'exit' | 'pass';

export type LprVisitSnapshot = {
  tag: LprSnapshotTag;
  ts: string;
  imageUrl: string;
};

export type LprRecordingRef = {
  source: 'ai-service';
  url: string;
  playable: boolean;
  downloadable: boolean;
  mimeType?: string;
  durationSeconds?: number;
};

export type LprVisitorLogEntry = {
  id: string;
  purpose?: string;
  destination?: string;
  passengerCount?: number;
  expectedDuration?: string;
  contactName?: string;
  contactPhone?: string;
  badgeRef?: string;
  notes?: string;
  createdAt: string;
  createdBy?: string;
  createdBySubject?: string;
};

export type LprVehiclePolicy = {
  id: string;
  plateText: string;
  normalizedPlateText: string;
  mode: Exclude<LprPolicyMode, 'unconfigured'>;
  enabled: boolean;
  alertTypeKey?: string;
  severity?: AlertSeverity;
  notes?: string;
  expiresAt?: string;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
  updatedBy?: string;
};

export type LprPurposeCatalogEntry = {
  id: string;
  label: string;
  enabled: boolean;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
};

export type LprVisitSession = {
  id: string;
  plateText: string;
  normalizedPlateText: string;
  cameraId: string;
  cameraName?: string;
  agentId: string;
  zoneId?: string;
  zoneName?: string;
  entryAt: string;
  exitAt?: string;
  durationSeconds?: number;
  status: LprVisitStatus;
  policyStatus: LprPolicyMode;
  policyId?: string;
  confidence: number;
  direction: 'inbound' | 'outbound' | 'unknown';
  vehicleClass?: string;
  watchlistStatus: LnprWatchlistStatus;
  watchlistLabel?: string;
  entrySnapshot?: LprVisitSnapshot;
  exitSnapshot?: LprVisitSnapshot;
  snapshots: LprVisitSnapshot[];
  recording?: LprRecordingRef;
  visitorLog: LprVisitorLogEntry[];
  createdAt?: string;
  updatedAt?: string;
};

export type LprVisitSessionsResponse = {
  data: LprVisitSession[];
  meta: {
    page: number;
    limit: number;
    total: number;
  };
};

export type LprVisitSummary = {
  totalVisits: number;
  uniqueVehicles: number;
  monitoredHits: number;
  restrictedHits: number;
  averageDwellMinutes: number;
};

// ---------------------------------------------------------------------------
// Unattended Baggage payload
// ---------------------------------------------------------------------------

export type BaggageEventStatus = 'active' | 'cleared' | 'false_alarm' | 'escalated';

export type UnattendedBaggageAlertPayload = {
  itemClass: string;
  confidence: number;
  bbox: [number, number, number, number];
  abandonmentStartMs: number;
  durationSec: number;
  ownerTrackId?: number;
  ownerCropUrl?: string;
  ownerLastSeenCameraId?: string;
  ownerDepartureTimestamp?: number;
  itemCropUrl?: string;
  snapshotUrl?: string;
  separationReplayUrl?: string;
};

export type BaggageEvent = {
  id: string;
  cameraId: string;
  cameraName?: string;
  zoneId?: string;
  zoneName?: string;
  floorId?: string;
  floorName?: string;
  ts: string;
  status: BaggageEventStatus;
  itemClass: string;
  confidence: number;
  durationSec: number;
  abandonmentStartMs: number;
  ownerTrackId?: number;
  ownerCropUrl?: string;
  itemCropUrl?: string;
  ownerLastSeenCameraId?: string;
  ownerLastSeenCameraName?: string;
  separationReplayUrl?: string;
  snapshotUrl?: string;
  resolvedBy?: string;
  resolvedAt?: string;
};
