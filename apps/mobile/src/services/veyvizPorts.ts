import { MobileApiClient, MobileApiResult } from './mobileApiClient';

export type AuthSession = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
  sessionId?: string;
  deviceId?: string;
  tenantId?: string;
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
};

export type MobileQuery = Record<string, string | number | boolean | undefined | null>;

export type MobileAcknowledgeInput = {
  idempotencyKey: string;
  note?: string;
};

export type MobileStreamTokenInput = {
  quality?: 'auto' | 'sd' | 'hd';
  ttlSeconds?: number;
};

export type MobileRecordingExportInput = {
  idempotencyKey: string;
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

export type MobilePreferencesInput = {
  selectedSiteId?: string;
  selectedFloorId?: string;
  notificationPrefs?: Record<string, unknown>;
};

export type MobilePinInput = {
  targetType: 'camera' | 'site' | 'floor' | 'zone';
  targetId: string;
  displayOrder?: number;
};

export type MobileLnprTriageInput = {
  decision: string;
  notes?: string;
  approvalNote?: string;
  approvedByName?: string;
  approvedByRole?: string;
  approvalExpiresAt?: string;
};

export type MobileNotificationTarget = {
  resourceType: 'alert' | 'camera' | 'recording' | 'lnpr';
  resourceId: string;
};

export type MobileNotificationResolution = {
  notification: unknown;
  target: MobileNotificationTarget | null;
};

export type VeyvizApiPorts = {
  signIn(input: { organization?: string; email: string; password: string }): Promise<MobileApiResult<AuthSession>>;
  verifyMfa(input: { challengeId: string; code: string }): Promise<MobileApiResult<AuthSession>>;
  exchangeAuthorizationCode(input: MobileAuthorizationCodeInput): Promise<MobileApiResult<AuthSession>>;
  refreshSession(input: MobileRefreshInput): Promise<MobileApiResult<AuthSession>>;
  logout(session: AuthSession): Promise<MobileApiResult<unknown>>;
  logoutAll(session: AuthSession, exceptCurrent?: boolean): Promise<MobileApiResult<unknown>>;
  me(session: AuthSession): Promise<MobileApiResult<unknown>>;
  getPreferences(session: AuthSession): Promise<MobileApiResult<unknown>>;
  updatePreferences(session: AuthSession, input: MobilePreferencesInput): Promise<MobileApiResult<unknown>>;
  listPins(session: AuthSession, query?: MobileQuery): Promise<MobileApiResult<unknown[]>>;
  upsertPin(session: AuthSession, input: MobilePinInput): Promise<MobileApiResult<unknown>>;
  deletePin(session: AuthSession, input: Pick<MobilePinInput, 'targetType' | 'targetId'>): Promise<MobileApiResult<unknown>>;
  listSites(session: AuthSession, query?: MobileQuery): Promise<MobileApiResult<unknown[]>>;
  selectSite(session: AuthSession, siteId: string): Promise<MobileApiResult<unknown>>;
  getDashboard(session: AuthSession): Promise<MobileApiResult<unknown>>;
  getAlerts(session: AuthSession, siteId?: string): Promise<MobileApiResult<unknown[]>>;
  getAlertDetail(session: AuthSession, alertId: string): Promise<MobileApiResult<unknown>>;
  acknowledgeAlert(session: AuthSession, alertId: string, input: MobileAcknowledgeInput): Promise<MobileApiResult<unknown>>;
  getCameras(session: AuthSession, siteId?: string): Promise<MobileApiResult<unknown[]>>;
  getLiveGroups(session: AuthSession, query?: MobileQuery): Promise<MobileApiResult<unknown>>;
  getCameraDetail(session: AuthSession, cameraId: string): Promise<MobileApiResult<unknown>>;
  requestStreamToken(session: AuthSession, cameraId: string, input?: MobileStreamTokenInput): Promise<MobileApiResult<unknown>>;
  getLnprVisits(session: AuthSession, siteId?: string): Promise<MobileApiResult<unknown[]>>;
  getLnprVisitDetail(session: AuthSession, visitId: string): Promise<MobileApiResult<unknown>>;
  getVehicleHistory(session: AuthSession, plate: string, query?: MobileQuery): Promise<MobileApiResult<unknown[]>>;
  triageLnprHit(session: AuthSession, hitId: string, input: MobileLnprTriageInput): Promise<MobileApiResult<unknown>>;
  getRecordings(session: AuthSession, siteId?: string): Promise<MobileApiResult<unknown[]>>;
  getRecordingDetail(session: AuthSession, recordingId: string): Promise<MobileApiResult<unknown>>;
  requestRecordingPlaybackToken(session: AuthSession, recordingId: string, input?: MobileRecordingPlaybackInput): Promise<MobileApiResult<unknown>>;
  startExport(session: AuthSession, recordingId: string, input: MobileRecordingExportInput): Promise<MobileApiResult<unknown>>;
  getExportStatus(session: AuthSession, recordingId: string, exportId: string): Promise<MobileApiResult<unknown>>;
  requestRecordingExportDownloadToken(session: AuthSession, recordingId: string, exportId: string, input?: MobileRecordingExportDownloadInput): Promise<MobileApiResult<unknown>>;
  listNotifications(session: AuthSession, query?: MobileQuery): Promise<MobileApiResult<unknown[]>>;
  markNotificationsRead(session: AuthSession, notificationIds: string[]): Promise<MobileApiResult<unknown>>;
  resolveNotification(session: AuthSession, notificationId: string): Promise<MobileApiResult<MobileNotificationResolution>>;
  listDevices(session: AuthSession, limit?: number): Promise<MobileApiResult<unknown[]>>;
  registerDevice(session: AuthSession, device: MobileDeviceInfo): Promise<MobileApiResult<unknown>>;
  unregisterDevice(session: AuthSession, deviceId: string): Promise<MobileApiResult<unknown>>;
};

export type MobileVeyvizApiOptions = {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  requestTimeoutMs?: number;
  maxGetRetries?: number;
  retryBackoffMs?: number;
  sleepImpl?: (delayMs: number) => Promise<void>;
};

export function createMobileVeyvizApi(options: MobileVeyvizApiOptions): VeyvizApiPorts {
  const anonymousClient = createClient(options);
  const clientFor = (session: AuthSession) =>
    createClient({ ...options, accessToken: session.accessToken });

  return {
    signIn: async () => unsupportedPasswordSignIn(),
    verifyMfa: async () => unsupportedPreviewMfa(),
    exchangeAuthorizationCode: (input) =>
      anonymousClient.request<AuthSession>('/auth/login', {
        method: 'POST',
        body: input,
        retry: false,
      }),
    refreshSession: (input) =>
      anonymousClient.request<AuthSession>('/auth/refresh', {
        method: 'POST',
        body: input,
        retry: false,
      }),
    logout: (session) =>
      clientFor(session).request('/auth/logout', {
        method: 'POST',
        body: {
          tenantId: session.tenantId,
          sessionId: session.sessionId,
          deviceId: session.deviceId,
        },
        retry: false,
      }),
    logoutAll: (session, exceptCurrent = false) =>
      clientFor(session).request('/auth/logout-all', {
        method: 'POST',
        body: { tenantId: session.tenantId, exceptCurrent },
        retry: false,
      }),
    me: (session) => clientFor(session).request('/me'),
    getPreferences: (session) => clientFor(session).request('/preferences', { retry: false }),
    updatePreferences: (session, input) =>
      clientFor(session).request('/preferences', {
        method: 'POST',
        body: input,
        retry: false,
      }),
    listPins: (session, query) =>
      clientFor(session).request<unknown[]>(withQuery('/pins', query), { retry: false }),
    upsertPin: (session, input) =>
      clientFor(session).request('/pins', {
        method: 'POST',
        body: input,
        retry: false,
      }),
    deletePin: (session, input) =>
      clientFor(session).request('/pins/delete', {
        method: 'POST',
        body: input,
        retry: false,
      }),
    listSites: (session, query) =>
      clientFor(session).request<unknown[]>(withQuery('/sites', query)),
    selectSite: (session, siteId) =>
      clientFor(session).request(withQuery('/sites/select', { siteId }), {
        method: 'POST',
        retry: false,
      }),
    getDashboard: (session) => clientFor(session).request('/dashboard'),
    getAlerts: (session, siteId) =>
      clientFor(session).request<unknown[]>(withQuery('/alerts', { siteId })),
    getAlertDetail: (session, alertId) =>
      clientFor(session).request(`/alerts/${encodePathSegment(alertId)}`),
    acknowledgeAlert: (session, alertId, input) =>
      clientFor(session).request(`/alerts/${encodePathSegment(alertId)}/acknowledge`, {
        method: 'POST',
        body: input,
        retry: false,
      }),
    getCameras: (session, siteId) =>
      clientFor(session).request<unknown[]>(withQuery('/cameras', { siteId })),
    getLiveGroups: (session, query) =>
      clientFor(session).request(withQuery('/live/groups', query)),
    getCameraDetail: (session, cameraId) =>
      clientFor(session).request(`/cameras/${encodePathSegment(cameraId)}`),
    requestStreamToken: (session, cameraId, input = {}) =>
      clientFor(session).request(`/cameras/${encodePathSegment(cameraId)}/stream-token`, {
        method: 'POST',
        body: input,
        retry: false,
      }),
    getLnprVisits: (session, siteId) =>
      clientFor(session).request<unknown[]>(withQuery('/lnpr/visits', { siteId })),
    getLnprVisitDetail: (session, visitId) =>
      clientFor(session).request(`/lnpr/visits/${encodePathSegment(visitId)}`),
    getVehicleHistory: (session, plate, query) =>
      clientFor(session).request<unknown[]>('/lnpr/plates/history', {
        method: 'POST',
        body: { plateText: plate, ...query },
        retry: false,
      }),
    triageLnprHit: (session, hitId, input) =>
      clientFor(session).request(`/lnpr/hits/${encodePathSegment(hitId)}/triage`, {
        method: 'POST',
        body: input,
        retry: false,
      }),
    getRecordings: (session, siteId) =>
      clientFor(session).request<unknown[]>(withQuery('/recordings', { siteId })),
    getRecordingDetail: (session, recordingId) =>
      clientFor(session).request(`/recordings/${encodePathSegment(recordingId)}`),
    requestRecordingPlaybackToken: (session, recordingId, input = {}) =>
      clientFor(session).request(`/recordings/${encodePathSegment(recordingId)}/playback-token`, {
        method: 'POST',
        body: {
          playbackVariant: input.playbackVariant ?? 'mp4-proxy',
          ttlSeconds: input.ttlSeconds,
        },
        retry: false,
      }),
    startExport: (session, recordingId, input) =>
      clientFor(session).request(`/recordings/${encodePathSegment(recordingId)}/export`, {
        method: 'POST',
        body: input,
        retry: false,
      }),
    getExportStatus: (session, recordingId, exportId) =>
      clientFor(session).request(
        `/recordings/${encodePathSegment(recordingId)}/exports/${encodePathSegment(exportId)}`,
        { retry: false },
      ),
    requestRecordingExportDownloadToken: (session, recordingId, exportId, input = {}) =>
      clientFor(session).request(
        `/recordings/${encodePathSegment(recordingId)}/exports/${encodePathSegment(exportId)}/download-token`,
        {
          method: 'POST',
          body: { ttlSeconds: input.ttlSeconds },
          retry: false,
        },
      ),
    listNotifications: (session, query) =>
      clientFor(session).request<unknown[]>(withQuery('/notifications', query)),
    markNotificationsRead: (session, notificationIds) =>
      clientFor(session).request('/notifications/read', {
        method: 'POST',
        body: { notificationIds },
        retry: false,
      }),
    resolveNotification: (session, notificationId) =>
      clientFor(session).request('/notifications/resolve', {
        method: 'POST',
        body: { notificationId },
        retry: false,
      }),
    listDevices: (session, limit) =>
      clientFor(session).request<unknown[]>(withQuery('/devices', { limit })),
    registerDevice: (session, device) =>
      clientFor(session).request('/devices/register', {
        method: 'POST',
        body: device,
        retry: false,
      }),
    unregisterDevice: (session, deviceId) =>
      clientFor(session).request(`/devices/${encodePathSegment(deviceId)}`, {
        method: 'DELETE',
        retry: false,
      }),
  };
}

export function createVeyvizApiFromEnv(
  options: Partial<MobileVeyvizApiOptions> = {},
): VeyvizApiPorts {
  return createMobileVeyvizApi({
    baseUrl:
      options.baseUrl ??
      process.env.EXPO_PUBLIC_API_BASE_URL ??
      'http://localhost:3000',
    fetchImpl: options.fetchImpl,
  });
}

/**
 * @deprecated Use createMobileVeyvizApi or createVeyvizApiFromEnv.
 */
export function createUnwiredVeyvizApi(): VeyvizApiPorts {
  return createVeyvizApiFromEnv();
}

function createClient(
  options: MobileVeyvizApiOptions & { accessToken?: string },
) {
  return new MobileApiClient({
    baseUrl: options.baseUrl,
    accessToken: options.accessToken,
    fetchImpl: options.fetchImpl,
    requestTimeoutMs: options.requestTimeoutMs,
    maxGetRetries: options.maxGetRetries,
    retryBackoffMs: options.retryBackoffMs,
    sleepImpl: options.sleepImpl,
  });
}

function withQuery(path: string, query: MobileQuery = {}) {
  const entries = Object.entries(query).filter(
    ([, value]) => value !== undefined && value !== null && value !== '',
  );

  if (!entries.length) {
    return path;
  }

  const params = entries
    .map(([key, value]) => `${encodePathSegment(key)}=${encodePathSegment(String(value))}`)
    .join('&');

  return `${path}?${params}`;
}

function encodePathSegment(value: string) {
  return encodeURIComponent(value.trim());
}

function unsupportedPasswordSignIn(): MobileApiResult<AuthSession> {
  return {
    ok: false,
    error: {
      code: 'MOBILE_ACTION_BACKEND_PENDING',
      message:
        'Native mobile sign-in must use the /api/mobile/v1/auth/login PKCE code exchange flow.',
      retryable: false,
    },
    meta: {},
  };
}

function unsupportedPreviewMfa(): MobileApiResult<AuthSession> {
  return {
    ok: false,
    error: {
      code: 'MOBILE_ACTION_BACKEND_PENDING',
      message:
        'Native mobile MFA must complete inside the approved OIDC/PKCE authorization flow, not through a separate preview-screen API call.',
      retryable: false,
    },
    meta: {},
  };
}
