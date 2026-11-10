import {
  MobileApiClient,
  MobileApiResult,
  mobileLocalFailure,
  mobileUnsupported,
} from './mobileApiClient';
import { resolveMobileApiBaseUrl } from './mobileServerEndpoints';
import type { HistoricalOpenRequest, HistoricalControlRequest, HistoricalSourceDiscoveryRequest } from '../../../../libs/contracts/src/recording-historical-session';
import {
  CanonicalAccess,
  CanonicalAlert,
  CanonicalAlertAggregate,
  CanonicalAlertDetail,
  CanonicalCamera,
  CanonicalDashboard,
  CanonicalIncident,
  CanonicalIncidentDetail,
  CanonicalLprVisit,
  CanonicalPin,
  CanonicalPreferences,
  CanonicalRecord,
  CanonicalRecording,
  CanonicalRecordingDetail,
  CanonicalSite,
  CanonicalZone,
  canonicalCameraId,
  canonicalId,
  canonicalRows,
  withCanonicalId,
} from './canonicalModels';
import { CanonicalDeviceLocalState, CanonicalLocalStore } from './canonicalLocalState';

export type AuthSession = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
  sessionId?: string;
  deviceId?: string;
  tenantId?: string;
  principalId?: string;
  authMode?: 'pkce' | 'native-credential';
};

export type MobileStaffResponse = { available: false } | { available: true; state: string; actions: string[] };

export type AuthSessionRefreshContext = {
  refreshToken: string;
  sessionId: string;
  deviceId: string;
  tenantId: string;
  principalId: string;
  authMode?: 'pkce' | 'native-credential';
};

export type MobileDeviceInfo = {
  deviceId: string;
  platform: 'ios' | 'android';
  appVersion: string;
  osVersion?: string;
  pushToken?: string;
};

export type MobileAuthorizationCodeInput = {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  tenantId?: string;
  device: MobileDeviceInfo;
};

export type MobileRefreshInput = {
  tenantId: string;
  refreshToken: string;
  sessionId: string;
  deviceId: string;
  authMode?: 'pkce' | 'native-credential';
};

export type MobileTenantDiscovery = {
  tenants: Array<{ tenantId: string; displayLabel: string }>;
};

export type MobileAuthConfig = {
  tenantId: string;
  issuer: string;
  clientId: string;
  redirectUri: string;
  scopes: string[];
  pkceMethod: 'S256';
};

export type MobileQuery = Record<string, string | number | boolean | undefined | null>;

export type MobileAnalyticsWindow = '24h' | '7d' | '30d';
export type MobileAnalyticsStatus = 'available' | 'partial' | 'unavailable';

export type MobileAnalyticsMetric = {
  label?: string;
  key: string;
  value: number | string;
  unit?: string;
};

export type MobileAnalyticsPoint = {
  key: string | number;
  values: Record<string, number>;
};

export type MobileAnalyticsBucket = {
  label?: string;
  key: string;
  value: number;
  category?: string;
};

export type MobileAnalyticsCamera = {
  id: string;
  name?: string;
  // 'unknown' is what the owner sends whenever it has no recognisable health
  // string for a camera, and it is the only status the captured production
  // tenant reports. It is a fourth state, not a synonym for offline: nothing
  // downstream may count it as a camera that is down.
  status: 'online' | 'offline' | 'degraded' | 'unknown';
  siteId?: string;
  floorId?: string;
  zoneId?: string;
  updatedAt?: string;
};

export type MobileAnalyticsSection = {
  status: MobileAnalyticsStatus;
  reason?: string;
  metrics: MobileAnalyticsMetric[];
  points: MobileAnalyticsPoint[];
  buckets: MobileAnalyticsBucket[];
  cameras: MobileAnalyticsCamera[];
};

export type MobileAnalyticsResponse = {
  generatedAt: string;
  scope: {
    tenantId: string;
    siteId: string | null;
    cameraIds: string[];
    window: MobileAnalyticsWindow;
    from: string;
    to: string;
  };
  sections: {
    overview: MobileAnalyticsSection;
    alerts: MobileAnalyticsSection;
    cameras: MobileAnalyticsSection;
    occupancy: MobileAnalyticsSection;
    lpr: MobileAnalyticsSection;
  };
};

export type MobileOperatorFactQuality = {
  state: 'good' | 'stale' | 'incomplete' | 'unknown';
  inputCoverage?: number;
  reason?: string;
};

export type MobileOperatorFact = {
  responseVersion: 'operator.fact.v1';
  contractVersion: 2;
  tenantId: string;
  metric:
    | 'mall_occupancy_estimate'
    | 'area_people_count'
    | 'entry_crossings'
    | 'exit_crossings'
    | 'dwell_duration'
    | 'queue_depth'
    | 'availability_percent';
  value: number | null;
  status: 'available' | 'unavailable';
  reason?: string;
  unit: 'people' | 'crossings' | 'seconds' | 'percent';
  calculation: 'direct_reading' | 'entry_exit_balance';
  scope: {
    kind: 'mall' | 'site' | 'floor' | 'named_area' | 'boundary';
    id: string;
    label: string;
  };
  observedAt: string | null;
  businessDate: string | null;
  timezone: string | null;
  timePolicyVersion: number | null;
  quality: MobileOperatorFactQuality;
  source: {
    perimeterOrBoundaryIds: string[];
    methodVersion: string;
    exactness: 'direct_observation' | 'exact_post_cutover' | 'sampled_legacy';
  } | null;
};

export type MobileOperatorBoundaryFacts = {
  boundarySetId: string;
  label: string;
  latestActivity: { entries: MobileOperatorFact; exits: MobileOperatorFact };
  businessDayTotals: { entries: MobileOperatorFact; exits: MobileOperatorFact };
  mallOccupancyEstimate: MobileOperatorFact;
};

export type MobileOperatorSiteFactSnapshot = {
  responseVersion: 'operator.site-facts.v1';
  tenantId: string;
  siteId: string;
  siteLabel: string;
  reportingTime:
    | {
        status: 'available';
        ianaTimezone: string;
        businessDayStartsAt: string;
        window: {
          businessDate: string;
          startInclusive: string;
          endExclusive: string;
          timezone: string;
          timePolicyVersion: number;
        };
      }
    | {
        status: 'unavailable';
        ianaTimezone: null;
        businessDayStartsAt: null;
        window: null;
        reason: string;
      };
  areas: MobileOperatorFact[];
  boundaries: MobileOperatorBoundaryFacts[];
};
export type MobileAlertFilters = {
  view?: 'incidents' | 'detections';
  severity?: string;
  status?: string;
  type?: string;
  category?: string;
  search?: string;
  searchTypeAliases?: string[];
  floorId?: string;
  zoneId?: string;
  cameraId?: string;
  from?: number;
  to?: number;
  order?: 'occurredAt_desc' | 'occurredAt_asc';
};

export type MobileIncidentQuery = {
  siteId?: string;
  from?: number;
  to?: number;
  timeBasis?: 'detection_event_time' | 'last_seen';
  status?: 'active' | 'closed';
  page?: number;
  limit?: number;
  severity?: string;
  category?: string;
  search?: string;
  searchTypeAliases?: string[];
  cameraId?: string;
  floorId?: string;
  zoneId?: string;
};

export type MobileAcknowledgeInput = {
  idempotencyKey: string;
  note?: string;
};

export type MobileLiveCameraTarget = {
  resourceId: string;
  agentId: string;
  cameraId: string;
};

export type MobileStreamTokenInput = {
  prepareOnly?: boolean;
  quality?: 'auto' | 'sd' | 'hd';
  ttlSeconds?: number;
};

export type MobileWhepSessionDescriptor = {
  resourceId?: string;
  agentId?: string;
  cameraId: string;
  transport: 'whep';
  variant: 'sd' | 'sd_h264';
  whepEndpoint: string;
  streamToken: string;
  expiresAt?: string;
  expiresInSec?: number;
  // How long the server will stand behind THIS session. `null` in either field
  // means nothing caps it, which is what a direct session gets because it costs
  // no relay bandwidth. Absent entirely when the server is older than the cap.
  //
  // Two statements of the same limit: `expiresAtMs` is a moment on the SERVER's
  // clock, `maxDurationMs` is how long from when it answered. The duration is
  // the one worth having on a handset, whose own clock may be wrong by any
  // amount, and it is optional because the server shipped the moment first.
  viewerLease?: { expiresAtMs: number | null; maxDurationMs?: number | null };
  compatibilityLease?: {
    leaseId: string;
    expiresAt: string;
    renewAfterMs: number;
  };
};

export type MobileSdPreviewTicket = {
  ticket: string;
  expiresInMs: number;
};

export type MobileRecordingExportInput = {
  idempotencyKey: string;
  selectedInterval?: { from: number; to: number };
  format?: 'mp4' | 'zip';
  includeWatermark?: boolean;
};

export type MobileRecordingPlaybackInput = {
  playbackVariant?: 'mp4-proxy';
  ttlSeconds?: number;
};

export type MobileRecordingExportDownloadInput = {
  ttlSeconds?: number;
};

export type MobilePreferencesInput = CanonicalPreferences;
export type MobilePinInput = CanonicalPin;

export type MobileLnprTriageInput = {
  decision:
    | 'denied_entry'
    | 'authorized_once'
    | 'authorized_by_manager'
    | 'false_read'
    | 'escalated'
    | 'resolved';
  note?: string;
  idempotencyKey?: string;
};

export type MobileLnprFilters = {
  limit?: number;
  floorId?: string;
  zoneId?: string;
  cameraId?: string;
  from?: number;
  to?: number;
  disposition?: string;
  search?: string;
  plateText?: string;
  order?: 'occurredAt_desc' | 'occurredAt_asc';
};

export type MobileLnprTriageReceipt = {
  visitId: string;
  status: 'recorded';
  replayed: boolean;
  occurredAt: string;
};

export type MobileNotificationTarget = {
  resourceType: 'alert' | 'camera' | 'recording' | 'lnpr' | 'report-delivery';
  resourceId: string;
};

export type MobileNotificationResolution = {
  notification: MobileNotification;
  target: MobileNotificationTarget | null;
};

export type MobileNotification = {
  replayContextUnavailable?: boolean;
  alertType?: string;
  typeLabel?: string;
  testReplay?: boolean;
  id: string;
  type: 'alert' | 'camera' | 'recording' | 'lnpr' | 'report-delivery';
  tenantId?: string;
  title: string;
  message: string;
  source: string;
  resource: MobileNotificationTarget;
  scope: {
    cameraId: string | null;
    siteId?: string | null;
    floorId?: string | null;
    zoneId?: string | null;
  };
  category: string;
  occurredAt?: string;
  expiresAt?: string;
  severity: string;
  read: boolean;
  readAt?: string | null;
};

export type VeyvizApiPorts = {
  getHistoricalRecordingSources(session: AuthSession, query: HistoricalSourceDiscoveryRequest, signal?: AbortSignal): Promise<MobileApiResult<unknown>>;
  getHistoricalRecordingCapability(session: AuthSession, request: HistoricalOpenRequest, signal?: AbortSignal): Promise<MobileApiResult<unknown>>;
  openHistoricalRecording(session: AuthSession, request: HistoricalOpenRequest, signal?: AbortSignal): Promise<MobileApiResult<unknown>>;
  getHistoricalRecordingSession(session: AuthSession, sessionId: string, signal?: AbortSignal): Promise<MobileApiResult<unknown>>;
  controlHistoricalRecording(session: AuthSession, request: Exclude<HistoricalControlRequest, { action: 'close' }>, signal?: AbortSignal): Promise<MobileApiResult<unknown>>;
  closeHistoricalRecording(session: AuthSession, sessionId: string, signal?: AbortSignal): Promise<MobileApiResult<unknown>>;
  discoverTenants(input: { email: string }): Promise<MobileApiResult<MobileTenantDiscovery>>;
  getAuthConfig(tenantId: string): Promise<MobileApiResult<MobileAuthConfig>>;
  signIn(input: {
    tenantId: string;
    email?: string;
    operatorId?: string;
    password: string;
    device: MobileDeviceInfo;
  }): Promise<MobileApiResult<AuthSession>>;
  exchangeAuthorizationCode(
    input: MobileAuthorizationCodeInput,
  ): Promise<MobileApiResult<AuthSession>>;
  refreshSession(input: MobileRefreshInput): Promise<MobileApiResult<AuthSession>>;
  logout(session: AuthSession): Promise<MobileApiResult<unknown>>;
  logoutAll(session: AuthSession, exceptCurrent?: boolean): Promise<MobileApiResult<unknown>>;
  me(session: AuthSession, signal?: AbortSignal): Promise<MobileApiResult<CanonicalAccess>>;
  getPreferences(session: AuthSession): Promise<MobileApiResult<CanonicalPreferences>>;
  updatePreferences(
    session: AuthSession,
    input: MobilePreferencesInput,
  ): Promise<MobileApiResult<CanonicalPreferences>>;
  listPins(session: AuthSession, query?: MobileQuery): Promise<MobileApiResult<CanonicalPin[]>>;
  upsertPin(session: AuthSession, input: MobilePinInput): Promise<MobileApiResult<CanonicalPin>>;
  deletePin(
    session: AuthSession,
    input: Pick<MobilePinInput, 'targetType' | 'targetId'>,
  ): Promise<MobileApiResult<unknown>>;
  listSites(session: AuthSession, query?: MobileQuery): Promise<MobileApiResult<CanonicalSite[]>>;
  listZones(session: AuthSession): Promise<MobileApiResult<CanonicalZone[]>>;
  selectSite(session: AuthSession, siteId: string): Promise<MobileApiResult<CanonicalPreferences>>;
  getDashboard(session: AuthSession, siteId?: string): Promise<MobileApiResult<CanonicalDashboard>>;
  getAnalytics(
    session: AuthSession,
    siteId: string,
    window: MobileAnalyticsWindow,
    signal?: AbortSignal,
  ): Promise<MobileApiResult<MobileAnalyticsResponse>>;
  getOperatorFacts(
    session: AuthSession,
    siteId: string,
    signal?: AbortSignal,
  ): Promise<MobileApiResult<MobileOperatorSiteFactSnapshot>>;
  getAlerts(
    session: AuthSession,
    siteId?: string,
    page?: number,
    filters?: MobileAlertFilters,
    signal?: AbortSignal,
  ): Promise<MobileApiResult<CanonicalAlert[]>>;
  getAlertAggregate(
    session: AuthSession,
    siteId?: string,
    filters?: MobileAlertFilters,
  ): Promise<MobileApiResult<CanonicalAlertAggregate>>;
  getAlertDetail(
    session: AuthSession,
    alertId: string,
  ): Promise<MobileApiResult<CanonicalAlertDetail>>;
  listIncidents(
    session: AuthSession,
    query: MobileIncidentQuery,
    signal?: AbortSignal,
  ): Promise<MobileApiResult<CanonicalIncident[]>>;
  getIncident(
    session: AuthSession,
    incidentId: string,
    signal?: AbortSignal,
  ): Promise<MobileApiResult<CanonicalIncidentDetail>>;
  getIncidentStaffResponse(session: AuthSession, input: { incidentId: string; siteId: string; cameraId: string; commandId: string }, signal?: AbortSignal): Promise<MobileApiResult<MobileStaffResponse>>;
  acknowledgeAlert(
    session: AuthSession,
    alertId: string,
    input: MobileAcknowledgeInput,
  ): Promise<MobileApiResult<unknown>>;
  getCameras(session: AuthSession, siteId?: string): Promise<MobileApiResult<CanonicalCamera[]>>;
  getLiveGroups(
    session: AuthSession,
    query?: MobileQuery,
  ): Promise<MobileApiResult<CanonicalCamera[]>>;
  getCameraDetail(
    session: AuthSession,
    cameraId: string,
  ): Promise<MobileApiResult<CanonicalCamera>>;
  requestStreamToken(
    session: AuthSession,
    target: string | MobileLiveCameraTarget,
    input?: MobileStreamTokenInput,
  ): Promise<MobileApiResult<MobileWhepSessionDescriptor>>;
  requestSdPreviewTicket(
    session: AuthSession,
    input: { agentId: string; cameraId: string },
  ): Promise<MobileApiResult<MobileSdPreviewTicket>>;
  getLnprVisits(
    session: AuthSession,
    siteId?: string,
    page?: number,
    filters?: MobileLnprFilters,
  ): Promise<MobileApiResult<CanonicalLprVisit[]>>;
  getLnprVisitDetail(
    session: AuthSession,
    visitId: string,
  ): Promise<MobileApiResult<CanonicalLprVisit>>;
  getVehicleHistory(
    session: AuthSession,
    visitId: string,
    query?: MobileQuery,
  ): Promise<MobileApiResult<CanonicalLprVisit[]>>;
  searchVehicleHistoryByPlate(
    session: AuthSession,
    plateText: string,
    query?: MobileLnprFilters & { page?: number; limit?: number; siteId?: string },
  ): Promise<MobileApiResult<CanonicalLprVisit[]>>;
  triageLnprHit(
    session: AuthSession,
    hitId: string,
    input: MobileLnprTriageInput,
  ): Promise<MobileApiResult<MobileLnprTriageReceipt>>;
  getRecordings(
    session: AuthSession,
    siteId?: string,
    page?: number,
    cameraId?: string,
    signal?: AbortSignal,
  ): Promise<MobileApiResult<CanonicalRecording[]>>;
  deleteRecording(session: AuthSession, recordingId: string, idempotencyKey: string): Promise<MobileApiResult<{ deleted: true; status: 'completed'; operationId: string }>>;
  getRecordingDetail(
    session: AuthSession,
    recordingId: string,
  ): Promise<MobileApiResult<CanonicalRecordingDetail>>;
  requestRecordingPlaybackToken(
    session: AuthSession,
    recordingId: string,
    input?: MobileRecordingPlaybackInput,
  ): Promise<MobileApiResult<unknown>>;
  startExport(
    session: AuthSession,
    recordingId: string,
    input: MobileRecordingExportInput,
  ): Promise<MobileApiResult<unknown>>;
  getExportStatus(
    session: AuthSession,
    recordingId: string,
    exportId: string,
  ): Promise<MobileApiResult<unknown>>;
  requestRecordingExportDownloadToken(
    session: AuthSession,
    recordingId: string,
    exportId: string,
    input?: MobileRecordingExportDownloadInput,
  ): Promise<MobileApiResult<unknown>>;
  listNotifications(
    session: AuthSession,
    query?: MobileQuery,
    signal?: AbortSignal,
  ): Promise<MobileApiResult<MobileNotification[]>>;
  markNotificationsRead(
    session: AuthSession,
    notificationIds: string[],
  ): Promise<MobileApiResult<unknown>>;
  markAllNotificationsRead(
    session: AuthSession,
    cutoff?: string,
  ): Promise<MobileApiResult<unknown>>;
  resolveNotification(
    session: AuthSession,
    notificationId: string,
  ): Promise<MobileApiResult<MobileNotificationResolution>>;
  listDevices(session: AuthSession, limit?: number): Promise<MobileApiResult<unknown[]>>;
  registerDevice(session: AuthSession, device: MobileDeviceInfo): Promise<MobileApiResult<unknown>>;
  unregisterDevice(session: AuthSession, deviceId: string): Promise<MobileApiResult<unknown>>;
  listAdminAudit(session: AuthSession, limit?: number): Promise<MobileApiResult<CanonicalRecord[]>>;
};

export type MobileVeyvizApiOptions = {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  requestTimeoutMs?: number;
  maxGetRetries?: number;
  retryBackoffMs?: number;
  sleepImpl?: (delayMs: number) => Promise<void>;
  localStore?: CanonicalLocalStore;
};

const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 50;
// Sentinel lower bound meaning "no time filter" - the alerts list's own
// unfiltered window - used to stop the aggregate endpoint from silently
// defaulting to "since local midnight" when the caller wants all history.
const ALL_TIME_FROM = 0;

export function createMobileVeyvizApi(options: MobileVeyvizApiOptions): VeyvizApiPorts {
  const localState = new CanonicalDeviceLocalState(options.localStore);
  const publicClient = createClient(options);
  const clientFor = (session: AuthSession) =>
    createClient({ ...options, accessToken: session.accessToken });

  const local = async <T>(
    session: AuthSession,
    operation: (tenantId: string, principalId: string) => Promise<T>,
  ): Promise<MobileApiResult<T>> => {
    const tenantId = session.tenantId?.trim();
    const principalId = session.principalId?.trim() || session.sessionId?.trim();
    if (!tenantId || !principalId || principalId.length > 256) {
      return mobileLocalFailure(
        'A tenant- and principal-bound session is required for device-local mobile state.',
      );
    }
    try {
      return { ok: true, data: await operation(tenantId, principalId), meta: {} };
    } catch {
      return mobileLocalFailure('Device-local mobile state could not be persisted.');
    }
  };

  const cameras = async (
    session: AuthSession,
    siteId?: string,
  ): Promise<MobileApiResult<CanonicalCamera[]>> => {
    const registryPage = await mapPagedRows<CanonicalCamera>(
      clientFor(session).request(
        withQuery('/api/mobile/v1/cameras', {
          page: 1,
          limit: MAX_PAGE_LIMIT,
          siteId: clean(siteId),
        }),
      ),
    );
    if (!registryPage.ok) return registryPage;
    const { page, limit, total } = registryPage.meta;
    const ownerState = objectRecord(registryPage.meta.p0State);
    const ownerUnavailable = registryPage.meta.completeness === 'unavailable' ||
      ownerState?.availability === 'denied' || ownerState?.availability === 'unsupported';
    const boundedInventory = page === 1 && Number.isSafeInteger(limit) && Number(limit) >= 1 &&
      Number.isSafeInteger(total) && Number(total) >= 0;
    const inventoryComplete = boundedInventory && Number(total) === registryPage.data.length &&
      Number(total) <= Number(limit) && ownerState?.completeness !== 'partial' && !ownerUnavailable;
    const registryResult = { ...registryPage, meta: { ...registryPage.meta,
      completeness: ownerUnavailable ? 'unavailable' : inventoryComplete ? 'complete'
        : boundedInventory ? 'partial' : 'unknown',
    } };

    // The registry answers what a camera is, never whether it is on right now - its
    // own `status` field is a placeholder ("unknown") for this tenant's five real
    // cameras, captured 2026-07-28. Only `/live/cameras` carries `sourceStatus`,
    // which is what the Live tab reads to say "5 of 5 online" while Home, reading
    // the registry alone, showed a dash for the same cameras at the same moment.
    // A failed or empty live lookup must not turn "we did not check" into a guess:
    // it leaves every registry row exactly as it was, still unknown.
    const liveResult = await mapRows<CanonicalCamera>(
      clientFor(session).request(
        withQuery('/api/mobile/v1/live/cameras', { siteId: clean(siteId) }),
        { cameraHealthVersion: 1, lastFrameVersion: 1 },
      ),
    );
    // A failed live lookup used to return `registryResult` completely unmarked - a
    // caller reading `.ok` sees the same success it would see if every camera's
    // health had genuinely come back unknown for lack of any live cameras, and Home
    // went on to call sites "healthy" on cameras whose health was never actually
    // checked this time. The registry rows are still worth keeping (a name is better
    // than nothing), so this stays a success - but callers that need to know the
    // health join itself did not happen can read `meta.liveStatusUnavailable`.
    if (!liveResult.ok) {
      return { ...registryResult, meta: { ...registryResult.meta, liveStatusUnavailable: true } };
    }

    const liveStatusByCameraId = new Map<string, string>();
    for (const row of liveResult.data) {
      // Two backends answer this same endpoint with two different field names for the
      // identical fact: production nests it as `sourceStatus` (captured 2026-07-28),
      // this repo's own mobile-live.service.ts sends a flat `status`. Reading only the
      // first name silently read every camera as unreachable against this tree's own
      // gateway - records.ts's readCameraHealth already checks both, this join did not.
      const status = row.sourceStatus ?? row.status;
      if (typeof status !== 'string' || !status.trim()) continue;
      const id = canonicalId(row);
      const cameraId = canonicalCameraId(row);
      if (id) liveStatusByCameraId.set(id, status.trim());
      if (cameraId) liveStatusByCameraId.set(cameraId, status.trim());
    }

    return {
      ...registryResult,
      data: registryResult.data.map((row) => {
        const status =
          liveStatusByCameraId.get(canonicalId(row) ?? '') ??
          liveStatusByCameraId.get(canonicalCameraId(row) ?? '');
        // Only the live status is copied on. Name, location and every other
        // registry field are left untouched - this is a health join, not a merge.
        return status ? { ...row, sourceStatus: status } : row;
      }),
    };
  };

  const alerts = (
    session: AuthSession,
    siteId?: string,
    page = 1,
    filters: MobileAlertFilters = {},
    // Given up on halfway through - a new filter, a different site, the screen
    // left. Without it the phone kept paying for a page nobody would ever read;
    // the caller only stopped looking at the answer. Same wiring getAnalytics
    // already uses.
    signal?: AbortSignal,
  ) =>
    mapRows<CanonicalAlert>(
      clientFor(session).request(
        withQuery('/api/mobile/v1/alerts', {
          page: boundedInteger(page, 1, 1, 10_000),
          limit: DEFAULT_PAGE_LIMIT,
          siteId: clean(siteId),
          ...mobileAlertQuery(filters),
        }),
        { signal },
      ),
    );

  return {
    discoverTenants: (input) =>
      publicClient.request<MobileTenantDiscovery>('/api/mobile/v1/auth/config', {
        method: 'POST',
        body: { email: input.email.trim().toLowerCase() },
        retry: false,
      }),
    getAuthConfig: (tenantId) =>
      publicClient.request<MobileAuthConfig>(
        withQuery('/api/mobile/v1/auth/config', {
          tenantId: requireIdentifier(tenantId),
        }),
        { retry: false },
      ),
    signIn: (input) =>
      mapAuthSession(
        publicClient.request<unknown>('/api/mobile/v1/auth/login', {
          method: 'POST',
          body: {
            tenantId: input.tenantId,
            ...(input.email ? { email: input.email.trim().toLowerCase() } : {}),
            ...(input.operatorId ? { operatorId: input.operatorId.trim() } : {}),
            password: input.password,
            device: input.device,
          },
          retry: false,
        }),
      ),
    exchangeAuthorizationCode: (input) =>
      mapAuthSession(
        publicClient.request<unknown>('/api/mobile/v1/auth/login', {
          method: 'POST',
          body: input,
          retry: false,
        }),
      ),
    refreshSession: (input) =>
      mapAuthSession(
        publicClient.request<unknown>('/api/mobile/v1/auth/refresh', {
          method: 'POST',
          body: input,
          retry: false,
        }),
      ),
    logout: (session) =>
      clientFor(session).request('/api/mobile/v1/auth/logout', {
        method: 'POST',
        body: { mode: 'session' },
        retry: false,
      }),
    logoutAll: (session, exceptCurrent = false) =>
      clientFor(session).request('/api/mobile/v1/auth/logout', {
        method: 'POST',
        body: { mode: exceptCurrent ? 'others' : 'all' },
        retry: false,
      }),
    me: (session, signal) => clientFor(session).request<CanonicalAccess>('/api/mobile/v1/me', { signal }),
    getPreferences: (session) =>
      clientFor(session).request<CanonicalPreferences>('/api/mobile/v1/preferences'),
    updatePreferences: (session, input) =>
      clientFor(session).request<CanonicalPreferences>('/api/mobile/v1/preferences', {
        method: 'POST',
        body: {
          mutationId: preferenceMutationId(),
          ...preferenceRevision(input),
          notificationPrefs: preferenceNotificationPatch(input.notificationPrefs),
        },
        retry: false,
      }),
    listPins: (session, query) =>
      local(session, (tenantId, principalId) =>
        localState.pins(
          tenantId,
          principalId,
          isPinType(query?.targetType) ? query.targetType : undefined,
        ),
      ),
    upsertPin: (session, input) =>
      local(session, (tenantId, principalId) => localState.upsertPin(tenantId, principalId, input)),
    deletePin: (session, input) =>
      local(session, (tenantId, principalId) => localState.deletePin(tenantId, principalId, input)),
    listSites: (session) =>
      mapRows<CanonicalSite>(clientFor(session).request<unknown>('/api/mobile/v1/sites')),
    listZones: (session) =>
      mapRows<CanonicalZone>(clientFor(session).request<unknown>('/api/zones')),
    selectSite: (session, siteId) =>
      clientFor(session).request<CanonicalPreferences>('/api/mobile/v1/preferences/site', {
        method: 'POST',
        body: {
          mutationId: preferenceMutationId(),
          siteId: requireIdentifier(siteId),
        },
        retry: false,
      }),
    // The owner-provided snapshot is the bounded dashboard aggregation.
    getDashboard: (session, siteId) =>
      clientFor(session).request<CanonicalDashboard>(
        withQuery('/api/mobile/v1/dashboard', { siteId: clean(siteId) }),
      ),
    getAnalytics: (session, siteId, window, signal) =>
      mapAnalyticsResponse(
        clientFor(session).request<unknown>(
          withQuery('/api/mobile/v1/analytics', {
            siteId: requireIdentifier(siteId),
            window,
          }),
          { signal },
        ),
      ),
    getOperatorFacts: (session, siteId, signal) => {
      const requestedSiteId = requireIdentifier(siteId);
      const requestedTenantId = requireIdentifier(session.tenantId);
      return mapOperatorFactsResponse(
        clientFor(session).request<unknown>(
          withQuery('/api/analytics/operator-facts', { siteId: requestedSiteId }),
          { signal },
        ),
        requestedSiteId,
        requestedTenantId,
      );
    },
    getAlerts: alerts,
    listIncidents: async (session, query, signal) => {
      if ((query.from !== undefined && (!Number.isSafeInteger(query.from) || query.from < 0)) ||
          (query.to !== undefined && (!Number.isSafeInteger(query.to) || query.to < 0)) ||
          (query.from !== undefined && query.to !== undefined && query.to <= query.from)) {
        return mobileLocalFailure('A valid incident detection time window is required.');
      }
      const result = await mapPagedRows<CanonicalAlert>(clientFor(session).request(
        withQuery('/api/alerts', {
          view: 'incidents', projection: 'summary', timeBasis: query.timeBasis,
          page: boundedInteger(query.page, 1, 1, 10_000),
          limit: boundedInteger(query.limit, DEFAULT_PAGE_LIMIT, 1, MAX_PAGE_LIMIT),
          siteId: clean(query.siteId), from: query.from, to: query.to,
          status: query.status, severity: clean(query.severity), category: clean(query.category),
          searchTypeAliases: clean(query.search) ? query.searchTypeAliases?.join(',') : undefined,
          query: clean(query.search), cameraId: clean(query.cameraId), floorId: clean(query.floorId), zoneId: clean(query.zoneId),
        }), { signal },
      ));
      if (!result.ok) return result;
      const data: CanonicalIncident[] = [];
      for (const row of result.data) {
        const incidentId = clean(row.incidentId);
        if (!incidentId) return invalidListResponse<CanonicalIncident>(result.meta);
        data.push({ ...row, id: incidentId, incidentId,
          latestEventId: row.id !== incidentId ? row.id : clean(row.latestEventId),
        } as CanonicalIncident);
      }
      return { ...result, data };
    },
    getIncident: async (session, incidentId, signal) => {
      const id = requireIdentifier(incidentId);
      const result = await clientFor(session).request<unknown>(
        `/api/alerts/incidents/${encodeURIComponent(id)}`, { signal },
      );
      if (!result.ok) return result;
      const row = objectRecord(result.data);
      const events = row && checkedListRows<CanonicalRecord>({ items: row.sourceEvents });
      if (!row || clean(row.id) !== id || !events || events.some((event) => !clean(event.id))) {
        return { ok: false, error: { code: 'MOBILE_INCIDENT_CONTRACT_INVALID',
          message: 'The grouped incident detail could not be verified.', status: 502, retryable: true },
          meta: result.meta };
      }
      return { ...result, data: { ...row, id, incidentId: id, sourceEvents: events } as CanonicalIncidentDetail };
    },
    getIncidentStaffResponse: async (session, input, signal) => {
      const incidentId = requireIdentifier(input.incidentId), siteId = requireIdentifier(input.siteId), cameraId = requireIdentifier(input.cameraId);
      const tenantId = requireIdentifier(session.tenantId), commandId = requireIdentifier(input.commandId);
      const client = clientFor(session);
      const unavailable = (meta: Record<string, unknown>): MobileApiResult<MobileStaffResponse> => ({ ok: true, data: { available: false }, meta });
      const context = await client.request<unknown>('/api/operations-ledger/v2/incidents/task-status', { method: 'POST', body: { incidentId, commandId }, signal });
      if (!context.ok) return context;
      const envelope = objectRecord(context.data);
      if (signal?.aborted) return unavailable(context.meta);
      if (!envelope || (envelope.available !== true && envelope.available !== false)) return unavailable(context.meta);
      if (envelope.available === false) return unavailable(context.meta);
      if (Object.keys(envelope).sort().join(',') !== 'actions,available,eventId,expectedPolicyRevision,registryId,siteId,task,tenantId' ||
          envelope.tenantId !== tenantId || envelope.siteId !== siteId || envelope.registryId !== cameraId || !Array.isArray(envelope.actions) || envelope.actions.length > 6) return unavailable(context.meta);
      const validRef = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200 && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
      const task = objectRecord(envelope.task);
      if (!validRef(envelope.eventId) || !validRef(envelope.expectedPolicyRevision) || !task || Object.keys(task).some(key => !['cycleId','eventVersion','state','assigneeId','backupId','workflowId','policyRevision'].includes(key)) ||
          !validRef(task.cycleId) || !Number.isSafeInteger(task.eventVersion) || Number(task.eventVersion) < 1 || !validRef(task.assigneeId) ||
          (task.backupId !== undefined && (!validRef(task.backupId) || task.backupId === task.assigneeId)) || !validRef(task.workflowId) || !validRef(task.policyRevision)) return unavailable(context.meta);
      const permitted = new Set(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen']);
      const actions: string[] = [];
      for (const item of envelope.actions) {
        const action = objectRecord(item);
        const refs = action && objectRecord(action.evidenceRefs);
        if (!action || Object.keys(action).sort().join(',') !== 'action,evidenceRefs' || typeof action.action !== 'string' || !permitted.has(action.action) || !refs || Object.entries(refs).some(([key,value]) => !['snapshotObjectId','clipObjectId','recordingId'].includes(key) || typeof value !== 'string' || value.length < 1 || value.length > 512 || value.trim() !== value || /[\u0000-\u001f\u007f]/.test(value)) || actions.includes(action.action)) return unavailable(context.meta);
        actions.push(action.action);
      }
      const state = clean(task?.state);
      if (!state || !['assigned', 'accepted', 'attended', 'resolved', 'verified'].includes(state)) return unavailable(context.meta);
      return { ok: true, meta: context.meta, data: { available: true, state, actions } };
    },
    // The list below this rollup sends no from/to, so it is unbounded - all
    // history. The server's own aggregate default (`from` = start of today)
    // would then count a different, narrower window than the rows shown,
    // which is exactly how "0 critical now" and 50 real rows disagreed. Pin
    // `from` to epoch (all time) whenever the caller has not chosen an
    // explicit window, so the rollup always describes the same alerts the
    // list can show - never a same-day slice of them.
    getAlertAggregate: async (session, siteId, filters = {}) => {
      const result = await clientFor(session).request<CanonicalAlertAggregate>(
        withQuery('/api/mobile/v1/alerts/aggregate', {
          page: 1,
          limit: 1,
          siteId: clean(siteId),
          ...mobileAlertQuery({ ...filters, from: filters.from ?? ALL_TIME_FROM }),
        }),
      );
      if (!result.ok || filters.view !== 'incidents') return result;
      const aggregate = objectRecord(result.data);
      const extraCountsValid = aggregate &&
        (aggregate.openTotal === undefined ||
          (Number.isSafeInteger(aggregate.openTotal) && Number(aggregate.openTotal) >= 0 &&
            Number.isSafeInteger(aggregate.total) && Number(aggregate.openTotal) <= Number(aggregate.total))) &&
        (aggregate.detectionTotal === undefined ||
          (Number.isSafeInteger(aggregate.detectionTotal) && Number(aggregate.detectionTotal) >= 0));
      if (aggregate?.completeness === 'unavailable' && extraCountsValid) return result;
      if (
        aggregate?.completeness !== 'complete' ||
        aggregate.metric !== 'grouped_incidents' ||
        aggregate.timeBasis !== 'detection_event_time' ||
        !Number.isSafeInteger(aggregate.total) || Number(aggregate.total) < 0 ||
        !extraCountsValid ||
        !validIsoDate(aggregate.generatedAt) ||
        filters.from === undefined || filters.to === undefined ||
        aggregate.from !== filters.from || aggregate.to !== filters.to
      ) {
        return {
          ok: false,
          error: {
            code: 'MOBILE_ALERT_AGGREGATE_CONTRACT_INVALID',
            message: 'The incident count could not be verified for this time window. Try again.',
            status: 502,
            retryable: true,
          },
          meta: result.meta,
        };
      }
      return result;
    },
    getAlertDetail: (session, alertId) =>
      mapSingle(
        clientFor(session).request(
          `/api/mobile/v1/alerts/${encodeURIComponent(requireIdentifier(alertId))}`,
        ),
        'alert',
        alertId,
      ),
    acknowledgeAlert: (session, alertId, input) =>
      clientFor(session).request(
        `/api/mobile/v1/alerts/${encodeURIComponent(requireIdentifier(alertId))}/acknowledge`,
        { method: 'POST', body: input, retry: false },
      ),
    getCameras: cameras,
    getLiveGroups: (session, query) =>
      mapRows<CanonicalCamera>(
        clientFor(session).request(
          withQuery('/api/mobile/v1/live/cameras', {
            siteId: clean(query?.siteId),
          }),
          { cameraHealthVersion: 1, lastFrameVersion: 1 },
        ),
      ),
    getCameraDetail: async (session, cameraId) => {
      const id = requireIdentifier(cameraId);
      const result = await mapRows<CanonicalCamera>(
        clientFor(session).request(
          withQuery('/api/mobile/v1/cameras', { page: 1, limit: 1, cameraId: id }),
        ),
      );
      if (!result.ok) return result;
      // A camera answers to two identifiers: the registry id and the source camera
      // id the recorder knows it by. The server matches the query against both but
      // projects only the registry one onto the row it sends back, and the Live
      // tree hands screens the source id - so re-checking the returned row against
      // the id we asked for rejected the very camera that had just been found and
      // reported it as a 404. On screen that read "Not available here - this is
      // not switched on for this site", which is neither what the server said nor
      // true, and it is what the owner saw behind the Details button.
      //
      // The fallback is accepted only when the server's own total says one camera
      // matched, so a server that ignored the filter and answered with the whole
      // estate is refused rather than guessed at. The one case this does not
      // cover: a server that both ignores the filter AND has exactly one camera
      // this account may see would return that camera for any id at all. Today's
      // server does apply the filter (mobile-experience matches the query against
      // both identities), so that is a hypothetical regression rather than a live
      // hole - but it is the reason this stays a fallback. The real fix is for the
      // camera projection to carry the source id it was matched on, which is held
      // server work.
      const camera =
        result.data.find((row) => canonicalId(row) === id || canonicalCameraId(row) === id) ??
        (result.meta?.total === 1 ? result.data[0] : undefined);
      return camera ? { ok: true, data: camera, meta: result.meta } : notFound('camera', id);
    },
    requestStreamToken: (session, target, input = {}) => {
      const identity =
        typeof target === 'string'
          ? { cameraId: requireIdentifier(target) }
          : {
              resourceId: requireIdentifier(target.resourceId),
              agentId: requireIdentifier(target.agentId),
              cameraId: requireIdentifier(target.cameraId),
            };
      if (input.quality === 'hd') {
        return Promise.resolve(
          mobileUnsupported('WHEP_HD', 'Native mobile live view supports SD streams only.'),
        );
      }
      return clientFor(session).request<MobileWhepSessionDescriptor>(
        '/api/mobile/v1/live/sessions',
        {
          method: 'POST',
          body: {
            ...identity,
            ...(input.quality ? { quality: input.quality } : {}),
            ...(input.prepareOnly ? { prepareOnly: true } : {}),
          },
          retry: false,
        },
      );
    },
    requestSdPreviewTicket: (session, input) =>
      clientFor(session).request<MobileSdPreviewTicket>('/api/mobile/v1/live/preview-tickets', {
        method: 'POST',
        body: {
          agentId: requireIdentifier(input.agentId),
          cameraId: requireIdentifier(input.cameraId),
        },
        retry: false,
      }),
    getLnprVisits: (session, siteId, page = 1, filters = {}) =>
      mapPagedRows<CanonicalLprVisit>(
        clientFor(session).request('/api/mobile/v1/lpr/visits/search', {
          method: 'POST',
          body: {
            page: boundedInteger(page, 1, 1, 10_000),
            limit: boundedInteger(filters.limit, DEFAULT_PAGE_LIMIT, 1, MAX_PAGE_LIMIT),
            siteId: clean(siteId),
            ...mobileLnprQuery(filters),
          },
          retry: false,
        }),
      ),
    getLnprVisitDetail: (session, visitId) =>
      mapSingle<CanonicalLprVisit>(
        clientFor(session).request(
          `/api/mobile/v1/lpr/visits/${encodeURIComponent(requireIdentifier(visitId))}`,
        ),
        'visit',
        visitId,
      ),
    getVehicleHistory: (session, visitId, query = {}) =>
      mapPagedRows<CanonicalLprVisit>(
        clientFor(session).request(
          `/api/mobile/v1/lpr/visits/${encodeURIComponent(requireIdentifier(visitId))}/history`,
          {
            method: 'POST',
            body: {
              page: boundedInteger(query?.page, 1, 1, 10_000),
              limit: boundedInteger(query?.limit, DEFAULT_PAGE_LIMIT, 1, MAX_PAGE_LIMIT),
              siteId: clean(query?.siteId),
              floorId: clean(query?.floorId),
              zoneId: clean(query?.zoneId),
              cameraId: clean(query?.cameraId),
              from: optionalNonnegativeInteger(query?.from as number | undefined),
              to: optionalNonnegativeInteger(query?.to as number | undefined),
              order: query?.order === 'occurredAt_asc' ? 'occurredAt_asc' : 'occurredAt_desc',
            },
            retry: false,
          },
        ),
      ),
    searchVehicleHistoryByPlate: (session, plateText, query = {}) =>
      mapPagedRows<CanonicalLprVisit>(
        clientFor(session).request('/api/mobile/v1/lpr/plates/history', {
          method: 'POST',
          body: {
            page: boundedInteger(query.page, 1, 1, 10_000),
            limit: boundedInteger(query.limit, DEFAULT_PAGE_LIMIT, 1, MAX_PAGE_LIMIT),
            siteId: clean(query.siteId),
            ...historyLnprQuery(query),
            plateText: requirePlateSearch(plateText),
          },
          retry: false,
        }),
      ),
    triageLnprHit: (session, hitId, input) =>
      clientFor(session).request<MobileLnprTriageReceipt>(
        `/api/mobile/v1/lpr/hits/${encodeURIComponent(requireIdentifier(hitId))}/triage`,
        {
          method: 'POST',
          body: {
            decision: input.decision,
            note: clean(input.note),
            idempotencyKey: requireIdempotencyKey(input.idempotencyKey),
          },
          retry: false,
        },
      ),
    getHistoricalRecordingSources: (session, query, signal) => clientFor(session).request(withQuery('/api/recordings/historical/sources', query), { signal, retry: false }),
    getHistoricalRecordingCapability: (session, request, signal) => clientFor(session).request('/api/recordings/historical/capability', { method: 'POST', body: request, signal, retry: false }),
    openHistoricalRecording: (session, request, signal) => clientFor(session).request('/api/recordings/historical/sessions', { method: 'POST', body: request, signal, retry: false }),
    getHistoricalRecordingSession: (session, sessionId, signal) => clientFor(session).request(`/api/recordings/historical/sessions/${encodeURIComponent(requireIdentifier(sessionId))}`, { signal, retry: false }),
    controlHistoricalRecording: (session, request, signal) => clientFor(session).request('/api/recordings/historical/control', { method: 'POST', body: request, signal, retry: false }),
    closeHistoricalRecording: (session, sessionId, signal) => clientFor(session).request(`/api/recordings/historical/sessions/${encodeURIComponent(requireIdentifier(sessionId))}/close`, { method: 'POST', body: {}, signal, retry: false }),
    getRecordings: async (session, siteId, page = 1, cameraId, signal) => {
      const result = await mapRows<CanonicalRecording>(
        clientFor(session).request(
          withQuery('/api/mobile/v1/recordings', {
            page: boundedInteger(page, 1, 1, 10_000),
            limit: DEFAULT_PAGE_LIMIT,
            siteId: clean(siteId),
            cameraId: clean(cameraId),
          }),
          { signal },
        ),
      );
      return result.ok
        ? { ...result, data: result.data.map(normalizeRecording) }
        : result;
    },
    deleteRecording: (session, recordingId, idempotencyKey) => clientFor(session).request(
      `/api/mobile/v1/recordings/${encodeURIComponent(requireIdentifier(recordingId))}`,
      { method: 'DELETE', idempotencyKey: requireIdempotencyKey(idempotencyKey), retry: false },
    ),
    getRecordingDetail: async (session, recordingId) => {
      const id = requireIdentifier(recordingId);
      const result = await mapSingle<CanonicalRecording>(
        clientFor(session).request(`/api/mobile/v1/recordings/${encodeURIComponent(id)}`),
        'recording',
        id,
      );
      if (!result.ok) return result;
      const encoded = encodeURIComponent(id);
      const recording = normalizeRecording(result.data);
      return {
        ok: true,
        data: {
          recording,
          media: {
            clipPath: `/api/mobile/v1/recordings/${encoded}/clip`,
            thumbnailPath: `/api/mobile/v1/recordings/${encoded}/thumbnail`,
          },
        },
        meta: result.meta,
      };
    },
    requestRecordingPlaybackToken: async (_session, recordingId) => ({
      ok: true,
      data: {
        recordingId: requireIdentifier(recordingId),
        status: 'ready',
        playbackVariant: 'mp4-proxy',
      },
      meta: {},
    }),
    startExport: (session, recordingId, input) =>
      clientFor(session).request(
        `/api/mobile/v1/recordings/${encodeURIComponent(requireIdentifier(recordingId))}/exports`,
        { method: 'POST', body: input, retry: false },
      ),
    getExportStatus: (session, _recordingId, exportId) =>
      clientFor(session).request(
        `/api/mobile/v1/recording-exports/${encodeURIComponent(requireIdentifier(exportId))}`,
      ),
    requestRecordingExportDownloadToken: async () => unsupportedExport(),
    listNotifications: (session, query = {}, signal) =>
      mapNotificationRows(
        clientFor(session).request(
          withQuery('/api/mobile/v1/notifications', {
            cursor: clean(query.cursor),
            limit: boundedInteger(query.limit, 25, 1, 50),
          }),
          { signal },
        ),
      ),
    markNotificationsRead: (session, notificationIds) => {
      const ids = Array.from(new Set(notificationIds.map(requireNotificationId))).slice(0, 100);
      return clientFor(session).request('/api/mobile/v1/notifications/read', {
        method: 'POST',
        body: { notificationIds: ids },
        retry: false,
      });
    },
    markAllNotificationsRead: (session, cutoff) => {
      const normalizedCutoff = clean(cutoff);
      return clientFor(session).request('/api/mobile/v1/notifications/read-all', {
        method: 'POST',
        body: normalizedCutoff ? { cutoff: normalizedCutoff } : {},
        retry: false,
      });
    },
    resolveNotification: (session, notificationId) =>
      clientFor(session).request<MobileNotificationResolution>(
        '/api/mobile/v1/notifications/resolve',
        {
          method: 'POST',
          body: { notificationId: requireNotificationId(notificationId) },
          retry: false,
        },
      ),
    listDevices: (session, limit) =>
      mapRows<CanonicalRecord>(
        clientFor(session).request(
          withQuery('/api/mobile/v1/devices', {
            limit: boundedInteger(limit, 20, 1, 50),
          }),
        ),
        false,
      ),
    registerDevice: (session, device) =>
      clientFor(session).request('/api/mobile/v1/devices', {
        method: 'POST',
        body: device,
        retry: false,
      }),
    unregisterDevice: (session, deviceId) =>
      clientFor(session).request(
        `/api/mobile/v1/devices/${encodeURIComponent(requireIdentifier(deviceId))}/unregister`,
        { method: 'POST', body: {}, retry: false },
      ),
    listAdminAudit: (session, limit) =>
      mapRows<CanonicalRecord>(
        clientFor(session).request(
          withQuery('/api/iam/audit', {
            limit: boundedInteger(limit, DEFAULT_PAGE_LIMIT, 1, MAX_PAGE_LIMIT),
          }),
        ),
        false,
      ),
  };
}

export function createVeyvizApiFromEnv(
  options: Partial<MobileVeyvizApiOptions> = {},
): VeyvizApiPorts {
  return createMobileVeyvizApi({
    // A getter, not a captured string: the ports object is built once per app launch and
    // memoized for the life of the auth controller, so a captured address would keep the
    // app talking to the server it started on after the owner has selected a different one.
    get baseUrl() {
      return resolveMobileApiBaseUrl(options.baseUrl);
    },
    fetchImpl: options.fetchImpl,
    requestTimeoutMs: options.requestTimeoutMs,
    maxGetRetries: options.maxGetRetries,
    retryBackoffMs: options.retryBackoffMs,
    sleepImpl: options.sleepImpl,
    localStore: options.localStore,
  });
}

function createClient(options: MobileVeyvizApiOptions & { accessToken?: string }) {
  return new MobileApiClient({
    // MobileApiClient re-reads options.baseUrl on every request, so keeping it a getter
    // here carries the resolver through to the one unauthenticated client that
    // createMobileVeyvizApi builds once and keeps - which is the client sign-in goes
    // through, and so the one that has to follow a server change.
    get baseUrl() {
      return options.baseUrl;
    },
    accessToken: options.accessToken,
    fetchImpl: options.fetchImpl,
    requestTimeoutMs: options.requestTimeoutMs,
    maxGetRetries: options.maxGetRetries,
    retryBackoffMs: options.retryBackoffMs,
    sleepImpl: options.sleepImpl,
  });
}

async function mapAnalyticsResponse(
  pending: Promise<MobileApiResult<unknown>>,
): Promise<MobileApiResult<MobileAnalyticsResponse>> {
  const result = await pending;
  if (!result.ok) return result;
  const data = parseMobileAnalyticsResponse(result.data);
  if (data) return { ok: true, data, meta: result.meta };
  return {
    ok: false,
    error: {
      code: 'MOBILE_ANALYTICS_CONTRACT_INVALID',
      message: 'The analytics response did not match the approved mobile contract.',
      retryable: true,
      status: 502,
    },
    meta: result.meta,
  };
}

async function mapOperatorFactsResponse(
  pending: Promise<MobileApiResult<unknown>>,
  expectedSiteId: string,
  expectedTenantId?: string,
): Promise<MobileApiResult<MobileOperatorSiteFactSnapshot>> {
  const result = await pending;
  if (!result.ok) return result;
  const data = parseMobileOperatorSiteFactSnapshot(result.data, expectedSiteId, expectedTenantId);
  if (data) return { ok: true, data, meta: result.meta };
  return {
    ok: false,
    error: {
      code: 'MOBILE_OPERATOR_FACTS_CONTRACT_INVALID',
      message: 'The people-count response did not match the approved contract.',
      retryable: true,
      status: 502,
    },
    meta: result.meta,
  };
}

const OPERATOR_FACT_METRIC_UNITS = {
  mall_occupancy_estimate: 'people',
  area_people_count: 'people',
  entry_crossings: 'crossings',
  exit_crossings: 'crossings',
  dwell_duration: 'seconds',
  queue_depth: 'people',
  availability_percent: 'percent',
} as const;

const OPERATOR_FACT_SCOPE_KINDS = new Set(['mall', 'site', 'floor', 'named_area', 'boundary']);
const OPERATOR_FACT_QUALITY_STATES = new Set(['good', 'stale', 'incomplete', 'unknown']);
const OPERATOR_FACT_EXACTNESS = new Set([
  'direct_observation',
  'exact_post_cutover',
  'sampled_legacy',
]);

export function parseMobileOperatorSiteFactSnapshot(
  value: unknown,
  expectedSiteId?: string,
  expectedTenantId?: string,
): MobileOperatorSiteFactSnapshot | undefined {
  const root = objectRecord(value);
  const tenantId = boundedString(root?.tenantId, 256);
  const siteId = boundedString(root?.siteId, 256);
  const siteLabel = boundedString(root?.siteLabel, 256);
  if (
    !root ||
    root.responseVersion !== 'operator.site-facts.v1' ||
    !tenantId ||
    !siteId ||
    !siteLabel ||
    (expectedTenantId !== undefined && tenantId !== expectedTenantId) ||
    (expectedSiteId !== undefined && siteId !== expectedSiteId) ||
    !Array.isArray(root.areas) ||
    root.areas.length > 256 ||
    !Array.isArray(root.boundaries) ||
    root.boundaries.length > 256
  ) {
    return undefined;
  }

  const reportingTime = parseOperatorReportingTime(root.reportingTime);
  const areas = root.areas.map(parseMobileOperatorFact);
  const boundaries = root.boundaries.map(parseOperatorBoundaryFacts);
  if (!reportingTime || areas.some((fact) => !fact) || boundaries.some((item) => !item)) {
    return undefined;
  }
  const parsedAreas = areas as MobileOperatorFact[];
  const parsedBoundaries = boundaries as MobileOperatorBoundaryFacts[];
  if (
    parsedAreas.some(
      (fact) =>
        fact.tenantId !== tenantId ||
        fact.metric !== 'area_people_count' ||
        fact.calculation !== 'direct_reading' ||
        fact.scope.kind !== 'named_area',
    ) ||
    parsedBoundaries.some((boundary) =>
      [
        boundary.latestActivity.entries,
        boundary.latestActivity.exits,
        boundary.businessDayTotals.entries,
        boundary.businessDayTotals.exits,
        boundary.mallOccupancyEstimate,
      ].some((fact) => fact.tenantId !== tenantId),
    )
  ) {
    return undefined;
  }

  return {
    responseVersion: 'operator.site-facts.v1',
    tenantId,
    siteId,
    siteLabel,
    reportingTime,
    areas: parsedAreas,
    boundaries: parsedBoundaries,
  };
}

function parseOperatorReportingTime(
  value: unknown,
): MobileOperatorSiteFactSnapshot['reportingTime'] | undefined {
  const row = objectRecord(value);
  if (!row) return undefined;
  if (row.status === 'unavailable') {
    const reason = boundedString(row.reason, 160);
    return reason &&
      row.ianaTimezone === null &&
      row.businessDayStartsAt === null &&
      row.window === null
      ? {
          status: 'unavailable',
          ianaTimezone: null,
          businessDayStartsAt: null,
          window: null,
          reason,
        }
      : undefined;
  }
  if (row.status !== 'available') return undefined;
  const ianaTimezone = boundedString(row.ianaTimezone, 120);
  const businessDayStartsAt = boundedString(row.businessDayStartsAt, 5);
  const window = objectRecord(row.window);
  const businessDate = boundedString(window?.businessDate, 10);
  const startInclusive = boundedString(window?.startInclusive, 40);
  const endExclusive = boundedString(window?.endExclusive, 40);
  const windowTimezone = boundedString(window?.timezone, 120);
  const timePolicyVersion = window?.timePolicyVersion;
  if (
    !ianaTimezone ||
    !isIanaTimezone(ianaTimezone) ||
    !businessDayStartsAt ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(businessDayStartsAt) ||
    !businessDate ||
    !validBusinessDate(businessDate) ||
    !startInclusive ||
    !endExclusive ||
    !validIsoDate(startInclusive) ||
    !validIsoDate(endExclusive) ||
    Date.parse(startInclusive) >= Date.parse(endExclusive) ||
    windowTimezone !== ianaTimezone ||
    !Number.isSafeInteger(timePolicyVersion) ||
    (timePolicyVersion as number) <= 0
  ) {
    return undefined;
  }
  return {
    status: 'available',
    ianaTimezone,
    businessDayStartsAt,
    window: {
      businessDate,
      startInclusive,
      endExclusive,
      timezone: windowTimezone,
      timePolicyVersion: timePolicyVersion as number,
    },
  };
}

function parseOperatorBoundaryFacts(value: unknown): MobileOperatorBoundaryFacts | undefined {
  const row = objectRecord(value);
  const boundarySetId = boundedString(row?.boundarySetId, 256);
  const label = boundedString(row?.label, 256);
  const latest = parseOperatorFactPair(row?.latestActivity);
  const totals = parseOperatorFactPair(row?.businessDayTotals);
  const estimate = parseMobileOperatorFact(row?.mallOccupancyEstimate);
  if (!boundarySetId || !label || !latest || !totals || !estimate) return undefined;
  if (
    latest.entries.metric !== 'entry_crossings' ||
    latest.exits.metric !== 'exit_crossings' ||
    totals.entries.metric !== 'entry_crossings' ||
    totals.exits.metric !== 'exit_crossings' ||
    estimate.metric !== 'mall_occupancy_estimate' ||
    estimate.calculation !== 'entry_exit_balance' ||
    [latest.entries, latest.exits, totals.entries, totals.exits].some(
      (fact) => fact.scope.kind !== 'boundary' || fact.scope.id !== boundarySetId,
    )
  ) {
    return undefined;
  }
  return {
    boundarySetId,
    label,
    latestActivity: latest,
    businessDayTotals: totals,
    mallOccupancyEstimate: estimate,
  };
}

function parseOperatorFactPair(
  value: unknown,
): { entries: MobileOperatorFact; exits: MobileOperatorFact } | undefined {
  const row = objectRecord(value);
  const entries = parseMobileOperatorFact(row?.entries);
  const exits = parseMobileOperatorFact(row?.exits);
  return entries && exits ? { entries, exits } : undefined;
}

function parseMobileOperatorFact(value: unknown): MobileOperatorFact | undefined {
  const row = objectRecord(value);
  const tenantId = boundedString(row?.tenantId, 256);
  const metric = boundedString(row?.metric, 80) as
    | keyof typeof OPERATOR_FACT_METRIC_UNITS
    | undefined;
  const unit = boundedString(row?.unit, 40) as MobileOperatorFact['unit'] | undefined;
  const calculation = boundedString(row?.calculation, 80) as
    | MobileOperatorFact['calculation']
    | undefined;
  const scopeRow = objectRecord(row?.scope);
  const scopeKind = boundedString(scopeRow?.kind, 40) as
    | MobileOperatorFact['scope']['kind']
    | undefined;
  const scopeId = boundedString(scopeRow?.id, 256);
  const scopeLabel = boundedString(scopeRow?.label, 256);
  const quality = parseOperatorFactQuality(row?.quality);
  if (
    !row ||
    row.responseVersion !== 'operator.fact.v1' ||
    row.contractVersion !== 2 ||
    !tenantId ||
    !metric ||
    !(metric in OPERATOR_FACT_METRIC_UNITS) ||
    !unit ||
    OPERATOR_FACT_METRIC_UNITS[metric] !== unit ||
    !calculation ||
    !['direct_reading', 'entry_exit_balance'].includes(calculation) ||
    !scopeKind ||
    !OPERATOR_FACT_SCOPE_KINDS.has(scopeKind) ||
    !scopeId ||
    !scopeLabel ||
    !quality
  ) {
    return undefined;
  }
  if (
    (metric === 'mall_occupancy_estimate' &&
      (calculation !== 'entry_exit_balance' || !['mall', 'site', 'floor', 'named_area'].includes(scopeKind))) ||
    (metric !== 'mall_occupancy_estimate' && calculation === 'entry_exit_balance') ||
    (metric.endsWith('_crossings') && scopeKind !== 'boundary')
  ) {
    return undefined;
  }

  const status = row.status;
  const rawValue = row.value;
  const observedAt = row.observedAt === null ? null : boundedString(row.observedAt, 40);
  const factBusinessDate = row.businessDate === null ? null : boundedString(row.businessDate, 10);
  const timezone = row.timezone === null ? null : boundedString(row.timezone, 120);
  const timePolicyVersion = row.timePolicyVersion;
  const source = row.source === null ? null : parseOperatorFactSource(row.source);
  const reason = row.reason === undefined ? undefined : boundedString(row.reason, 160);

  if (status === 'available') {
    const wholeCount = unit === 'people' || unit === 'crossings';
    const unconfiguredDirect = metric === 'area_people_count' && factBusinessDate === null && timezone === null && timePolicyVersion === null;
    if (
      !finiteNumber(rawValue) ||
      rawValue < 0 ||
      (wholeCount && !Number.isSafeInteger(rawValue)) ||
      (unit === 'percent' && rawValue > 100) ||
      !observedAt ||
      !validIsoDate(observedAt) ||
      (!unconfiguredDirect && (!factBusinessDate || !validBusinessDate(factBusinessDate) ||
        !timezone || !isIanaTimezone(timezone) || !Number.isSafeInteger(timePolicyVersion) || (timePolicyVersion as number) <= 0)) ||
      !source ||
      quality.state === 'unknown' ||
      (quality.state !== 'good' && !quality.reason)
    ) {
      return undefined;
    }
    return {
      responseVersion: 'operator.fact.v1',
      contractVersion: 2,
      tenantId,
      metric,
      value: rawValue,
      status: 'available',
      unit,
      calculation,
      scope: { kind: scopeKind, id: scopeId, label: scopeLabel },
      observedAt,
      businessDate: factBusinessDate ?? null,
      timezone: timezone ?? null,
      timePolicyVersion: timePolicyVersion === null ? null : timePolicyVersion as number,
      quality,
      source,
    };
  }

  if (
    status !== 'unavailable' ||
    rawValue !== null ||
    !reason ||
    quality.state === 'good' ||
    (observedAt !== null && (!observedAt || !validIsoDate(observedAt))) ||
    (factBusinessDate !== null && (!factBusinessDate || !validBusinessDate(factBusinessDate))) ||
    (timezone !== null && (!timezone || !isIanaTimezone(timezone))) ||
    (timePolicyVersion !== null &&
      (!Number.isSafeInteger(timePolicyVersion) || (timePolicyVersion as number) <= 0)) ||
    (row.source !== null && !source)
  ) {
    return undefined;
  }
  return {
    responseVersion: 'operator.fact.v1',
    contractVersion: 2,
    tenantId,
    metric,
    value: null,
    status: 'unavailable',
    reason,
    unit,
    calculation,
    scope: { kind: scopeKind, id: scopeId, label: scopeLabel },
    observedAt,
    businessDate: factBusinessDate,
    timezone,
    timePolicyVersion: timePolicyVersion === null ? null : (timePolicyVersion as number),
    quality,
    source: source ?? null,
  };
}

function parseOperatorFactQuality(value: unknown): MobileOperatorFactQuality | undefined {
  const row = objectRecord(value);
  const state = boundedString(row?.state, 40) as MobileOperatorFactQuality['state'] | undefined;
  const inputCoverage = row?.inputCoverage;
  const reason = row?.reason === undefined ? undefined : boundedString(row.reason, 160);
  if (
    !state ||
    !OPERATOR_FACT_QUALITY_STATES.has(state) ||
    (inputCoverage !== undefined &&
      (!finiteNumber(inputCoverage) || inputCoverage < 0 || inputCoverage > 100)) ||
    (row?.reason !== undefined && !reason)
  ) {
    return undefined;
  }
  return {
    state,
    ...(inputCoverage !== undefined ? { inputCoverage } : {}),
    ...(reason ? { reason } : {}),
  };
}

function parseOperatorFactSource(
  value: unknown,
): NonNullable<MobileOperatorFact['source']> | undefined {
  const row = objectRecord(value);
  const ids = boundedStringArray(row?.perimeterOrBoundaryIds, 256, 256);
  const methodVersion = boundedString(row?.methodVersion, 160);
  const exactness = boundedString(row?.exactness, 40) as
    | NonNullable<MobileOperatorFact['source']>['exactness']
    | undefined;
  if (
    !ids ||
    ids.length === 0 ||
    new Set(ids).size !== ids.length ||
    !methodVersion ||
    !exactness ||
    !OPERATOR_FACT_EXACTNESS.has(exactness)
  ) {
    return undefined;
  }
  return { perimeterOrBoundaryIds: ids, methodVersion, exactness };
}

function validBusinessDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function isIanaTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format(0);
    return value.length > 0 && !/^[+-]/.test(value);
  } catch {
    return false;
  }
}

export function parseMobileAnalyticsResponse(value: unknown): MobileAnalyticsResponse | undefined {
  const root = objectRecord(value);
  const scope = objectRecord(root?.scope);
  const sections = objectRecord(root?.sections);
  if (!root || !scope || !sections || !validIsoDate(root.generatedAt)) return undefined;
  const tenantId = boundedString(scope.tenantId, 256);
  const siteId = scope.siteId === null ? null : boundedString(scope.siteId, 256);
  const window = scope.window;
  const cameraIds = boundedStringArray(scope.cameraIds, 2_000, 256);
  if (
    !tenantId ||
    siteId === undefined ||
    !isAnalyticsWindow(window) ||
    !cameraIds ||
    !validIsoDate(scope.from) ||
    !validIsoDate(scope.to)
  )
    return undefined;
  // A section the server sent but this build could not parse must not sink
  // the other four - the owner asked for five cards and four still answer.
  // It becomes the same "unavailable" shape the server itself uses for a
  // section it could not build, just with a reason no server ever sends, so
  // the screen's own "could not load" wording (never this key) can find it.
  const overview = parseAnalyticsSection(sections.overview) ?? unreadableAnalyticsSection();
  const alerts = parseAnalyticsSection(sections.alerts) ?? unreadableAnalyticsSection();
  const cameras = parseAnalyticsSection(sections.cameras) ?? unreadableAnalyticsSection();
  const occupancy = parseAnalyticsSection(sections.occupancy) ?? unreadableAnalyticsSection();
  const lpr = parseAnalyticsSection(sections.lpr) ?? unreadableAnalyticsSection();
  return {
    generatedAt: root.generatedAt as string,
    scope: {
      tenantId,
      siteId,
      cameraIds,
      window,
      from: scope.from as string,
      to: scope.to as string,
    },
    sections: { overview, alerts, cameras, occupancy, lpr },
  };
}

function unreadableAnalyticsSection(): MobileAnalyticsSection {
  return {
    status: 'unavailable',
    reason: 'unreadable',
    metrics: [],
    points: [],
    buckets: [],
    cameras: [],
  };
}

function parseAnalyticsSection(value: unknown): MobileAnalyticsSection | undefined {
  const row = objectRecord(value);
  if (!row || !isAnalyticsStatus(row.status)) return undefined;
  const reason = row.reason === undefined ? undefined : boundedString(row.reason, 160);
  if (row.reason !== undefined && !reason) return undefined;
  if (!Array.isArray(row.metrics) || row.metrics.length > 32) return undefined;
  if (!Array.isArray(row.points) || row.points.length > 366) return undefined;
  if (!Array.isArray(row.buckets) || row.buckets.length > 100) return undefined;
  if (!Array.isArray(row.cameras) || row.cameras.length > 100) return undefined;
  const metrics = row.metrics.map(parseAnalyticsMetric);
  const points = row.points.map(parseAnalyticsPoint);
  const buckets = row.buckets.map(parseAnalyticsBucket);
  const cameras = row.cameras.map(parseAnalyticsCamera);
  if ([...metrics, ...points, ...buckets, ...cameras].some((item) => !item)) return undefined;
  return {
    status: row.status,
    ...(reason ? { reason } : {}),
    metrics: metrics as MobileAnalyticsMetric[],
    points: points as MobileAnalyticsPoint[],
    buckets: buckets as MobileAnalyticsBucket[],
    cameras: cameras as MobileAnalyticsCamera[],
  };
}

function parseAnalyticsMetric(value: unknown): MobileAnalyticsMetric | undefined {
  const row = objectRecord(value);
  const key = boundedString(row?.key, 80);
  const metricValue = row?.value;
  const unit = row?.unit === undefined ? undefined : boundedString(row.unit, 40);
  if (!key || (typeof metricValue !== 'string' && !finiteNumber(metricValue))) return undefined;
  if (typeof metricValue === 'string' && !boundedString(metricValue, 160)) return undefined;
  if (row?.unit !== undefined && !unit) return undefined;
  return { key, label: boundedString(row?.label, 240), value: metricValue, ...(unit ? { unit } : {}) };
}

function parseAnalyticsPoint(value: unknown): MobileAnalyticsPoint | undefined {
  const row = objectRecord(value);
  const key = row?.key;
  const values = objectRecord(row?.values);
  if ((typeof key !== 'number' && !boundedString(key, 80)) || !values) return undefined;
  const entries = Object.entries(values);
  if (entries.length > 8 || entries.some(([, item]) => !finiteNumber(item))) return undefined;
  return {
    key: key as string | number,
    values: Object.fromEntries(entries) as Record<string, number>,
  };
}

function parseAnalyticsBucket(value: unknown): MobileAnalyticsBucket | undefined {
  const row = objectRecord(value);
  const key = boundedString(row?.key, 160);
  const bucketValue = row?.value;
  const category = row?.category === undefined ? undefined : boundedString(row.category, 80);
  // Read into a local so the `finiteNumber` predicate narrows the value the return
  // statement uses. Guarding `row?.value` and then returning `row.value as number` was
  // checking one expression and asserting about a different one; the assertion would
  // have survived the guard being deleted.
  if (!key || !finiteNumber(bucketValue) || (row?.category !== undefined && !category))
    return undefined;
  return { key, label: boundedString(row?.label, 240), value: bucketValue, ...(category ? { category } : {}) };
}

function parseAnalyticsCamera(value: unknown): MobileAnalyticsCamera | undefined {
  const row = objectRecord(value);
  const id = boundedString(row?.id, 256);
  const status = row?.status;
  // Rejecting a status the contract allows costs the whole section: one bad
  // camera makes parseAnalyticsSection return undefined, and the Insights
  // Camera card then reads "could not load" for an answer the server sent in
  // full. 'unknown' is on the wire (libs/contracts/src/mobile-v1.ts) and must
  // be admitted here.
  if (!id || !['online', 'offline', 'degraded', 'unknown'].includes(String(status)))
    return undefined;
  const optional = (key: string) =>
    row?.[key] === undefined ? undefined : boundedString(row[key], 256);
  const name = optional('name');
  const siteId = optional('siteId');
  const floorId = optional('floorId');
  const zoneId = optional('zoneId');
  const updatedAt =
    row?.updatedAt === undefined
      ? undefined
      : validIsoDate(row.updatedAt)
        ? (row.updatedAt as string)
        : undefined;
  if (
    (row?.name !== undefined && !name) ||
    (row?.siteId !== undefined && !siteId) ||
    (row?.floorId !== undefined && !floorId) ||
    (row?.zoneId !== undefined && !zoneId) ||
    (row?.updatedAt !== undefined && !updatedAt)
  )
    return undefined;
  return {
    id,
    status: status as MobileAnalyticsCamera['status'],
    ...(name ? { name } : {}),
    ...(siteId ? { siteId } : {}),
    ...(floorId ? { floorId } : {}),
    ...(zoneId ? { zoneId } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function boundedString(value: unknown, maximum: number): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= maximum
    ? value.trim()
    : undefined;
}

function boundedStringArray(value: unknown, maximumItems: number, maximumLength: number) {
  if (!Array.isArray(value) || value.length > maximumItems) return undefined;
  const strings = value.map((item) => boundedString(item, maximumLength));
  return strings.every(Boolean) ? (strings as string[]) : undefined;
}

function validIsoDate(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isAnalyticsStatus(value: unknown): value is MobileAnalyticsStatus {
  return value === 'available' || value === 'partial' || value === 'unavailable';
}

function isAnalyticsWindow(value: unknown): value is MobileAnalyticsWindow {
  return value === '24h' || value === '7d' || value === '30d';
}

// The three auth endpoints were the only place in this client where a wire body was
// given a confident type without ever being checked: `request<AuthSession>` asserts,
// it does not validate. A 200 carrying anything else - an error the gateway shaped
// wrongly, a proxy's own JSON, a truncated body - was therefore accepted as a session,
// stored, and every later call sent `Authorization: Bearer undefined` until the user
// reinstalled. `accessToken` is the one field the rest of the app cannot work without,
// so a body without it is a failed sign-in and must be reported as one.
function parseAuthSession(value: unknown): AuthSession | undefined {
  const root = objectRecord(value);
  if (!root) return undefined;
  // ponytail: 8 KiB ceiling on the two tokens. Keycloak access tokens here are 1-2 KiB,
  // so this is headroom, not a fit - raise it if a tenant's role set ever outgrows it.
  const accessToken = boundedString(root.accessToken, 8192);
  if (!accessToken) return undefined;
  const authMode = root.authMode;
  return {
    accessToken,
    refreshToken: boundedString(root.refreshToken, 8192),
    expiresAt: clean(root.expiresAt),
    sessionId: clean(root.sessionId),
    deviceId: clean(root.deviceId),
    tenantId: clean(root.tenantId),
    principalId: clean(root.principalId),
    authMode: authMode === 'pkce' || authMode === 'native-credential' ? authMode : undefined,
  };
}

async function mapAuthSession(
  pending: Promise<MobileApiResult<unknown>>,
): Promise<MobileApiResult<AuthSession>> {
  const result = await pending;
  if (!result.ok) return result;
  const data = parseAuthSession(result.data);
  if (data) return { ok: true, data, meta: result.meta };
  return {
    ok: false,
    error: {
      code: 'MOBILE_AUTH_CONTRACT_INVALID',
      message: 'The sign-in response did not carry a session.',
      // Not retryable: repeating the same request gets the same unusable body, and a
      // retry loop on the sign-in path is how a bad gateway turns into a lockout.
      retryable: false,
      status: 502,
    },
    meta: result.meta,
  };
}

async function mapRows<T extends CanonicalRecord>(
  pending: Promise<MobileApiResult<unknown>>,
  requireIds = true,
): Promise<MobileApiResult<T[]>> {
  const result = await pending;
  if (!result.ok) return result;
  const rows = checkedListRows<T>(result.data);
  if (!rows) return invalidListResponse(result.meta);
  const data = requireIds
    ? rows.map(withCanonicalId).filter((row): row is T & { id: string } => Boolean(row))
    : rows;
  if (data.length !== rows.length) return invalidListResponse(result.meta);
  return { ok: true, data, meta: result.meta };
}

async function mapPagedRows<T extends CanonicalRecord>(
  pending: Promise<MobileApiResult<unknown>>,
): Promise<MobileApiResult<T[]>> {
  const result = await mapRows<T>(pending);
  if (!result.ok) return result;
  const { page, limit, total } = result.meta;
  const known = Number.isSafeInteger(page) && Number(page) >= 1 &&
    Number.isSafeInteger(limit) && Number(limit) >= 1 &&
    Number.isSafeInteger(total) && Number(total) >= 0;
  const ownerState = objectRecord(result.meta.p0State);
  const unavailable = ownerState?.availability === 'unavailable' || ownerState?.completeness === 'unavailable';
  const hasMore = known && !unavailable ? Number(page) * Number(limit) < Number(total) : undefined;
  return { ...result, meta: { ...result.meta, hasMore,
    completeness: unavailable ? 'unavailable' : known ? (hasMore ? 'partial' : 'complete') : 'unknown' } };
}

function checkedListRows<T extends CanonicalRecord>(value: unknown): T[] | undefined {
  const envelope = objectRecord(value);
  const rawRows = Array.isArray(value)
    ? value
    : ['items', 'rows', 'results', 'visits', 'sessions']
        .map((key) => envelope?.[key]).find(Array.isArray);
  if (!rawRows) return undefined;
  const rows = canonicalRows<T>(value);
  return rows.length === rawRows.length ? rows : undefined;
}

function invalidListResponse<T>(meta: Record<string, unknown>): MobileApiResult<T[]> {
  return {
    ok: false,
    error: {
      code: 'MOBILE_LIST_CONTRACT_INVALID',
      message: 'The mobile list response could not be read. Try again.',
      status: 502,
      retryable: true,
    },
    meta,
  };
}

// P0 recordings carry display fields under location and declare media availability.
function normalizeRecording(row: CanonicalRecording): CanonicalRecording {
  const camera = objectRecord(row.camera);
  const location = objectRecord(row.location);
  const duration = row.durationSeconds;
  return {
    ...row,
    cameraId: clean(row.cameraId) ?? clean(camera?.cameraId) ?? clean(camera?.resourceId),
    cameraName: clean(row.cameraName) ?? clean(location?.cameraName),
    durationSeconds:
      duration == null
        ? recordingDuration(row.startedAt, row.endedAt)
        : finiteNumber(duration) && duration >= 0
          ? duration
          : undefined,
    hasClip:
      row.availability === undefined
        ? row.hasClip === true
        : row.availability === 'available',
  };
}

function recordingDuration(startedAt: unknown, endedAt: unknown): number | undefined {
  const timestamps = [startedAt, endedAt];
  if (
    !timestamps.every(
      (value) =>
        validIsoDate(value) &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) &&
        new Date(value).toISOString().slice(0, 19) === value.slice(0, 19),
    )
  ) return undefined;
  const duration = (Date.parse(endedAt as string) - Date.parse(startedAt as string)) / 1000;
  return duration >= 0 ? duration : undefined;
}

async function mapNotificationRows(
  pending: Promise<MobileApiResult<unknown>>,
): Promise<MobileApiResult<MobileNotification[]>> {
  const result = await pending;
  if (!result.ok) return result;
  const data = checkedListRows<MobileNotification>(result.data);
  if (!data) return invalidListResponse(result.meta);
  if (data.some((row) => !clean(row.id) && !clean(objectRecord(row)?.notificationId))) {
    return invalidListResponse(result.meta);
  }
  const envelope =
    result.data && typeof result.data === 'object' && !Array.isArray(result.data)
      ? (result.data as Record<string, unknown>)
      : {};
  const nextCursor = clean(envelope.nextCursor);
  return {
    ok: true,
    data,
    meta: { ...result.meta, ...(nextCursor ? { nextCursor } : {}) },
  };
}

async function mapSingle<T extends CanonicalRecord>(
  pending: Promise<MobileApiResult<unknown>>,
  resource: string,
  id: string,
): Promise<MobileApiResult<T>> {
  const result = await pending;
  if (!result.ok) return result;
  const row = withCanonicalId(result.data as T);
  return row ? { ok: true, data: row, meta: result.meta } : notFound(resource, id);
}

function mobileAlertQuery(filters: MobileAlertFilters): MobileQuery {
  return {
    view: filters.view,
    severity: clean(filters.severity),
    status: clean(filters.status),
    type: clean(filters.type),
    category: clean(filters.category),
    search: clean(filters.search),
    searchTypeAliases: clean(filters.search) ? filters.searchTypeAliases?.join(',') : undefined,
    floorId: clean(filters.floorId),
    zoneId: clean(filters.zoneId),
    cameraId: clean(filters.cameraId),
    from: optionalNonnegativeInteger(filters.from),
    to: optionalNonnegativeInteger(filters.to),
    order: filters.order,
  };
}

function mobileLnprQuery(filters: MobileLnprFilters): MobileQuery {
  return {
    floorId: clean(filters.floorId),
    zoneId: clean(filters.zoneId),
    cameraId: clean(filters.cameraId),
    from: optionalNonnegativeInteger(filters.from),
    to: optionalNonnegativeInteger(filters.to),
    disposition: clean(filters.disposition),
    search: clean(filters.search),
    plateText: clean(filters.plateText),
    order: filters.order === 'occurredAt_asc' ? 'occurredAt_asc' : 'occurredAt_desc',
  };
}

// /lpr/plates/history is strict over MobileV1LprHistoryShape + plateText: it
// accepts neither `disposition` nor `search`, so a request carrying them is a
// hard 400. The visits search accepts both - one builder cannot feed both
// routes unchanged.
function historyLnprQuery(filters: MobileLnprFilters): MobileQuery {
  const { disposition: _disposition, search: _search, ...history } = mobileLnprQuery(filters);
  return history;
}

function requirePlateSearch(value: string) {
  const normalized = clean(value);
  if (!normalized || normalized.length > 32) {
    throw new Error('A bounded plate search value is required.');
  }
  return normalized;
}

function requireIdempotencyKey(value: string | undefined) {
  const normalized = clean(value);
  if (!normalized || normalized.length < 16 || normalized.length > 128) {
    throw new Error('A durable LNPR triage idempotency key is required.');
  }
  return normalized;
}

function optionalNonnegativeInteger(value?: number) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function withQuery(path: string, query: MobileQuery = {}) {
  const params = Object.entries(query)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
  return params ? `${path}?${params}` : path;
}

function clean(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function requireIdentifier(value: unknown) {
  const normalized = clean(value);
  if (!normalized) throw new Error('A non-empty canonical identifier is required.');
  return normalized;
}

function requireNotificationId(value: string) {
  const normalized = clean(value);
  if (!normalized || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(normalized)) {
    throw new Error('A valid opaque notification identifier is required.');
  }
  return normalized;
}

function boundedInteger(value: unknown, fallback: number, minimum: number, maximum: number) {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed)
    ? Math.min(maximum, Math.max(minimum, Math.floor(parsed)))
    : fallback;
}

function epochMillis(value: unknown) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.floor(value);
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return Math.floor(numeric);
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function preferenceMutationId() {
  return `preference-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function preferenceRevision(input: MobilePreferencesInput) {
  const revision = (input as MobilePreferencesInput & { revision?: unknown }).revision;
  return typeof revision === 'number' && Number.isInteger(revision) && revision >= 0
    ? { expectedRevision: revision }
    : {};
}

function preferenceNotificationPatch(value: Record<string, unknown> | undefined) {
  const source = value ?? {};
  const patch: Record<string, boolean | 'sd'> = {};
  for (const key of [
    'criticalAlerts',
    'systemUpdates',
    'lnprHits',
    'backgroundPush',
    'autoStartLive',
  ]) {
    if (typeof source[key] === 'boolean') patch[key] = source[key] as boolean;
  }
  if (source.defaultCameraQuality === 'sd') patch.defaultCameraQuality = 'sd';
  if (Object.keys(patch).length === 0) {
    throw new Error('At least one supported mobile notification preference is required.');
  }
  return patch;
}

function isPinType(value: unknown): value is CanonicalPin['targetType'] {
  return ['camera', 'site', 'floor', 'zone'].includes(String(value));
}

function notFound<T>(resource: string, id: string): MobileApiResult<T> {
  return {
    ok: false,
    error: {
      code: 'HTTP_404',
      message: `Canonical ${resource} ${id} was not found in the bounded result.`,
      retryable: false,
      status: 404,
    },
    meta: {},
  };
}

function unsupportedOidcExchange(): MobileApiResult<AuthSession> {
  return mobileUnsupported(
    'NATIVE_OIDC_EXCHANGE',
    'Native OIDC authorization-code exchange is not configured.',
  );
}

function unsupportedExport<T>(): MobileApiResult<T> {
  return mobileUnsupported('EXPORT_JOBS', 'Canonical recording export jobs are not available.');
}
