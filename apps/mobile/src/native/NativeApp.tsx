import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import type { MobileApiError, MobileApiResult } from '../services/mobileApiClient';
import { getOrCreateMobileDeviceInfo } from '../services/mobileDeviceIdentity';
import { traceMobileLiveLifecycle } from '../services/mobileLiveLifecycleTrace';
import { createAsyncStorageMetadataStorage } from '../services/mobileMetadataCache';
import {
  NativePkceAuthRuntime,
  createExpoPkceAuthorizationClient,
  createExpoPendingAuthorizationStore,
} from '../services/mobilePkceAuthRuntime';
import {
  NativeMobileSessionRuntime,
  createExpoSecureSessionStorage,
} from '../services/mobileSessionRuntime';
import type {
  AuthSession,
  MobileDeviceInfo,
  MobileAlertFilters,
  MobileAnalyticsResponse,
  MobileAnalyticsWindow,
  MobileLnprFilters,
  MobileLiveCameraTarget,
  MobileNotification,
  MobileSdPreviewTicket,
  VeyvizApiPorts,
} from '../services/veyvizPorts';
import { createVeyvizApiFromEnv } from '../services/veyvizPorts';
import type {
  CanonicalAlert,
  CanonicalAlertAggregate,
  CanonicalAlertDetail,
  CanonicalAccess,
  CanonicalCamera,
  CanonicalDashboard,
  CanonicalLprVisit,
  CanonicalRecord,
  CanonicalRecording,
  CanonicalRecordingDetail,
  CanonicalPreferences,
  CanonicalSite,
  CanonicalZone,
} from '../services/canonicalModels';
import { OperationalFilterSheet, OperationalShell, type LivePreviewMode } from './components';
import {
  AlertsScreen,
  AnalyticsScreen,
  AuthScreen,
  CameraDiagnosticsScreen,
  DashboardScreen,
  EvidenceViewerScreen,
  ExportWorkflowScreen,
  FailureStateScreen,
  LiveScreen,
  LnprScreen,
  NotificationsScreen,
  NotificationResolverScreen,
  RecordingsScreen,
  SettingsScreen,
  SiteSelectionScreen,
  TenantDiscoveryScreen,
  VehicleHistoryScreen,
  type AlertQueueItem,
  type AlertSeverity,
  type AlertTimeRange,
  type AnalyticsSection,
  type MobileAnalyticsCapabilities,
  type DashboardFeed,
  type DashboardIncident,
  type DashboardPlateHit,
  type LiveCamera,
  type LiveZone,
  type LnprVisit,
  type PlateDisposition,
  type RecordingCamera,
  type MobileSettingsPreferences,
  type SettingsSection,
  type NotificationRow,
  type NotificationResolverState,
  type NotificationsViewState,
  type SiteSelectionSite,
  type VehicleHistorySighting,
  type CameraDiagnosticValue,
  type CameraDiagnosticsModel,
} from './screens';
import {
  AlertDetailScreen,
  CameraDetailScreen,
  LnprEventDetailScreen,
  RecordingDetailScreen,
  type AlertDetailModel,
  type CameraDetailModel,
  type DetailField,
  type DetailViewState,
  type LnprEventDetailModel,
  type RecordingDetailModel,
} from './screens/details';
import {
  NativeLiveVideoSurface,
  NativeLiveGridPlaybackPool,
  NativeRecordingVideoSurface,
  createNativeMediaCoordinator,
  type NativeMediaActionState,
  type NativeMediaCoordinator,
  type NativeLiveGridPlaybackEvent,
} from './media';
import type { PrivateRecordingVideoSource } from '../services/mobileRecordingPlaybackRuntime';
import { NativeLiveGridStopArbiter } from './media/nativeLiveGridStopArbiter';
import {
  createExpoAlertEvidenceRuntimeFromEnv,
  type AlertEvidenceProgressStage,
  type LocalAlertEvidenceClip,
} from '../services/mobileAlertEvidenceRuntime';
import {
  NativeMobileAlertAcknowledgementRuntime,
  type NativeAlertAcknowledgementResult,
} from '../services/mobileAlertAcknowledgementRuntime';
import {
  NativeMobileLnprTriageRuntime,
  type NativeLnprTriageResult,
} from '../services/mobileLnprTriageRuntime';
import { mapNativeLnprMedia } from '../services/mobileLnprPresentation';
import { reportDeliveryPresentation } from '../services/mobileReportDeliveryPresentation';
import { createMobilePrivateThumbnailCacheFromEnv } from '../services/mobilePrivateThumbnailCache';
import {
  MobileAlertDetailSchema,
  MobileAlertListItemSchema,
  MobileRecordingDetailSchema,
  MobileRecordingSummarySchema,
} from '../../../../libs/contracts/src/mobile-v1-p0';
import {
  alertDetailPresentation,
  alertListPresentation,
  alertThumbnailReference,
  recordingDetailPresentation,
  recordingListPresentation,
  recordingThumbnailReference,
} from './media/mobileMediaPresentationAdapters';
import {
  buildMobileLnprRequest,
  mergeMobileLnprQueryIntent,
  type MobileLnprQueryIntent,
} from './presenters/mobileLnprQueryIntent';
import {
  notificationResolverCanRetry,
  notificationResolverFailureFromError,
} from './presenters/notificationResolverFailure';
import {
  NativeMobileDeviceRegistrationRuntime,
  createOptionalExpoPushTokenProvider,
} from '../services/mobileDeviceRegistrationRuntime';
import {
  NativeNotificationTapRuntime,
  type NativeNotificationNavigationTarget,
  type NativeNotificationTapResult,
} from '../services/mobileNotificationTapRuntime';
import { NativePushCoordinator, useNativePushCoordinator } from './push';
import type { MobilePushProviderCapability } from './screens/SettingsScreen';

type Stage = 'bootstrap' | 'discovery' | 'auth' | 'sites' | 'tabs' | 'session-expired';
type Tab = 'Live' | 'Alerts' | 'Dashboard' | 'LNPR' | 'Recordings';
const ignoreLiveGridRemoteStream = (_streamUrl: string | undefined) => {};
type DiscoveryMode = 'email' | 'organization';

type ApprovedTenant = {
  tenantId: string;
  organization: string;
  label: string;
};

type CoordinatorDependencies = {
  api: VeyvizApiPorts;
  auth: NativePkceAuthRuntime;
  sessions: NativeMobileSessionRuntime;
  secureStorage: ReturnType<typeof createExpoSecureSessionStorage>;
  pushRegistration: NativeMobileDeviceRegistrationRuntime;
};

type OperationalAvailability = {
  dashboard: boolean;
  cameras: boolean;
  alerts: boolean;
  visits: boolean;
  recordings: boolean;
};

type OperationalData = {
  dashboard: CanonicalDashboard;
  scopeSiteId: string;
  availability: OperationalAvailability;
  settled: OperationalAvailability;
  sites: CanonicalSite[];
  zones: CanonicalZone[];
  cameras: CanonicalCamera[];
  alerts: CanonicalAlert[];
  alertResults: CanonicalAlert[];
  alertAggregate?: CanonicalAlertAggregate;
  alertResultState: 'loading' | 'refreshing' | 'ready' | 'partial' | 'unavailable';
  alertResultMessage?: string;
  visits: CanonicalLprVisit[];
  visitResults: CanonicalLprVisit[];
  visitAggregate?: LnprAggregate;
  visitResultState: 'loading' | 'refreshing' | 'ready' | 'partial' | 'unavailable';
  visitResultMessage?: string;
  recordings: CanonicalRecording[];
  pages: Record<PagedOperationalKind, OperationalPage>;
  syncedAt: Date;
  warnings: string[];
};

type PagedOperationalKind = 'alerts' | 'visits' | 'recordings';
type OperationalPage = { page: number; total?: number; hasMore: boolean; loadingMore?: boolean };
type LnprAggregate = {
  total: number;
  byDisposition: Array<{ disposition: string; count: number }>;
  generatedAt?: string;
  completeness: 'complete';
};

type DataLoadState =
  | { status: 'idle' | 'loading' }
  | { status: 'ready'; data: OperationalData }
  | { status: 'offline' | 'error'; message: string };

type DetailKind = 'alert' | 'camera' | 'lnpr' | 'recording';
type DetailRoute = { kind: DetailKind; id: string };
type CameraOperationalIntent = {
  tab: 'Alerts' | 'Recordings';
  cameraResourceId: string;
  siteId?: string;
  from?: string;
  to?: string;
};
type DetailData =
  | { kind: 'alert'; model: AlertDetailModel }
  | { kind: 'camera'; model: CameraDetailModel; diagnostics: CameraDiagnosticsModel }
  | { kind: 'lnpr'; model: LnprEventDetailModel }
  | { kind: 'recording'; model: RecordingDetailModel };

type EvidenceTarget = {
  alertId: string;
  title: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  cameraId?: string;
  recordingIntent?: AlertDetailModel['recordingIntent'];
  location: string;
  occurredAt: string;
  hasPreview: boolean;
  hasClip: boolean;
  timeline: AlertDetailModel['timeline'];
};

function evidenceTargetFromDetail(data: DetailData | null): EvidenceTarget | undefined {
  if (!data) return undefined;
  if (data.kind === 'alert') {
    const alert = data.model;
    return {
      alertId: alert.id,
      title: alert.title,
      severity: alert.severity,
      cameraId: alert.cameraId,
      recordingIntent: alert.recordingIntent,
      location: alert.location,
      occurredAt: alert.occurredAt,
      hasPreview: alert.hasPreview,
      hasClip: alert.hasClip,
      timeline: alert.timeline,
    };
  }
  if (data.kind === 'lnpr') {
    const event = data.model;
    const evidence = event.evidence;
    if (evidence?.state !== 'available' || !evidence.ownerRef) return undefined;
    return {
      alertId: evidence.ownerRef,
      title: `${event.plate} evidence`,
      severity: event.variant === 'critical' ? 'critical' : 'medium',
      cameraId: event.cameraId,
      location: event.location,
      occurredAt: event.fields.find((field) => field.label === 'Detected')?.value ?? '',
      hasPreview: true,
      hasClip: false,
      timeline: [],
    };
  }
  return undefined;
}

type UtilityRoute = 'analytics' | 'notifications' | 'settings';
type AnalyticsLoadState =
  | { status: 'idle' | 'loading' }
  | { status: 'ready'; data: MobileAnalyticsResponse }
  | { status: 'error'; message: string };
type NotificationCenterState = {
  status: 'idle' | NotificationsViewState;
  rows: NotificationRow[];
  nextCursor?: string;
  message?: string;
  loadingMore: boolean;
};
type NotificationResolverRoute = {
  notificationId: string;
  state: NotificationResolverState;
  notification?: NotificationRow;
  target?: NativeNotificationNavigationTarget;
  message?: string;
};
type ExportFlow = {
  recordingId: string;
  recordingTitle: string;
  cameraLabel: string;
  status: 'setup' | 'queued' | 'running' | 'monitoring_paused' | 'downloaded' | 'shared' | 'failed';
  progressPercent: number;
  message?: string;
  fileName?: string;
  pollStartedAtMs?: number;
  pollAttempts: number;
};
type VehicleHistoryRoute = {
  sourceRoute: DetailRoute;
  plate: string;
  rows: CanonicalLprVisit[];
  state:
    | 'loading'
    | 'refreshing'
    | 'ready'
    | 'partial'
    | 'empty'
    | 'unavailable'
    | 'offline'
    | 'denied'
    | 'error';
  message?: string;
  page: number;
  total?: number;
  hasMore: boolean;
  loadingMore: boolean;
};

type ActiveLiveSurface = {
  resourceId: string;
  cameraId: string;
  cameraLabel: string;
  locationLabel: string;
  statusLabel: string;
  qualityLabel: string;
  sessionState: 'connecting' | 'live' | 'recovering' | 'unavailable';
};

const APP_VERSION = process.env.EXPO_PUBLIC_APP_VERSION?.trim() || '0.1.0';
const PUSH_AVAILABLE =
  process.env.EXPO_PUBLIC_MOBILE_PUSH_ENABLED === 'true' &&
  Boolean(process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim());
const EXPORT_POLL_INTERVAL_MS = 2_500;
const EXPORT_POLL_MAX_DURATION_MS = 10 * 60 * 1000;
const EXPORT_POLL_MAX_ATTEMPTS = Math.ceil(EXPORT_POLL_MAX_DURATION_MS / EXPORT_POLL_INTERVAL_MS);

export function NativeApp() {
  const dependenciesRef = useRef<CoordinatorDependencies | null>(null);
  if (!dependenciesRef.current) {
    const secureStorage = createExpoSecureSessionStorage();
    const localStorage = createAsyncStorageMetadataStorage();
    const api = createVeyvizApiFromEnv({ localStore: localStorage });
    const sessions = new NativeMobileSessionRuntime({
      api,
      secureStorage,
      cacheStorage: localStorage,
    });
    const pendingAuthorizationStore = createExpoPendingAuthorizationStore();
    dependenciesRef.current = {
      api,
      auth: new NativePkceAuthRuntime({
        api,
        sessionRuntime: sessions,
        pendingAuthorizationStore,
        authorizationClient: createExpoPkceAuthorizationClient({ pendingAuthorizationStore }),
      }),
      secureStorage,
      sessions,
      pushRegistration: new NativeMobileDeviceRegistrationRuntime({
        api,
        secureStorage,
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
        appVersion: APP_VERSION,
        osVersion: String(Platform.Version),
        pushTokenProvider: createOptionalExpoPushTokenProvider(),
      }),
    };
  }
  const dependencies = dependenciesRef.current;

  const [stage, setStage] = useState<Stage>('bootstrap');
  const [discoveryMode, setDiscoveryMode] = useState<DiscoveryMode>('email');
  const [discoveryValue, setDiscoveryValue] = useState('');
  const [discoveredTenants, setDiscoveredTenants] = useState<ApprovedTenant[]>([]);
  const [selectedDiscoveredTenantId, setSelectedDiscoveredTenantId] = useState<string | null>(null);
  const [tenant, setTenant] = useState<ApprovedTenant | null>(null);
  const [operatorId, setOperatorId] = useState('');
  const [authorizationKey, setAuthorizationKey] = useState('');
  const [session, setSession] = useState<AuthSession | null>(null);
  const [sites, setSites] = useState<CanonicalSite[]>([]);
  const [selectedSiteId, setSelectedSiteId] = useState<string | null>(null);
  const [pendingSiteId, setPendingSiteId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('Dashboard');
  const [dataState, setDataState] = useState<DataLoadState>({ status: 'idle' });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [lnprSearch, setLnprSearch] = useState('');
  const [lnprDispositionFilter, setLnprDispositionFilter] = useState<'all' | PlateDisposition>(
    'all',
  );
  const [lnprOrder, setLnprOrder] = useState<'occurredAt_desc' | 'occurredAt_asc'>(
    'occurredAt_desc',
  );
  const [lnprFilterIntent, setLnprFilterIntent] = useState<MobileLnprQueryIntent>({
    page: 1,
    pageSize: 50,
    order: 'occurredAt_desc',
  });
  const [alertSeverityFilter, setAlertSeverityFilter] = useState<'all' | AlertSeverity>('all');
  const [alertSearch, setAlertSearch] = useState('');
  const [alertStatusFilter, setAlertStatusFilter] = useState('all');
  const [alertCategoryFilter, setAlertCategoryFilter] = useState('all');
  const [alertZoneFilter, setAlertZoneFilter] = useState('all');
  const [alertCameraFilter, setAlertCameraFilter] = useState('all');
  const [alertTimeRange, setAlertTimeRange] = useState<AlertTimeRange>('today');
  const [alertOrder, setAlertOrder] = useState<'occurredAt_desc' | 'occurredAt_asc'>(
    'occurredAt_desc',
  );
  const [recordingSearch, setRecordingSearch] = useState('');
  const [recordingCameraResourceId, setRecordingCameraResourceId] = useState<string>();
  const [recordingFilter, setRecordingFilter] = useState('All');
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [detailRoute, setDetailRoute] = useState<DetailRoute | null>(null);
  const [detailState, setDetailState] = useState<DetailViewState>({ status: 'loading' });
  const [detailData, setDetailData] = useState<DetailData | null>(null);
  const [vehicleHistory, setVehicleHistory] = useState<VehicleHistoryRoute | null>(null);
  const [cameraDiagnosticsOpen, setCameraDiagnosticsOpen] = useState(false);
  const [utilityRoute, setUtilityRoute] = useState<UtilityRoute | null>(null);
  const [analyticsSection, setAnalyticsSection] = useState<AnalyticsSection>('Overview');
  const [analyticsWindow, setAnalyticsWindow] = useState<MobileAnalyticsWindow>('24h');
  const [analyticsState, setAnalyticsState] = useState<AnalyticsLoadState>({ status: 'idle' });
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('home');
  const [pendingNavigationTarget, setPendingNavigationTarget] =
    useState<NativeNotificationNavigationTarget | null>(null);
  const [notificationCenter, setNotificationCenter] = useState<NotificationCenterState>({
    status: 'idle',
    rows: [],
    loadingMore: false,
  });
  const [notificationResolver, setNotificationResolver] =
    useState<NotificationResolverRoute | null>(null);
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [evidenceTarget, setEvidenceTarget] = useState<EvidenceTarget | null>(null);
  const [evidencePreviewUri, setEvidencePreviewUri] = useState<string | undefined>();
  const [evidencePreviewState, setEvidencePreviewState] = useState<
    'idle' | 'authorizing' | 'loading' | 'ready' | 'unavailable' | 'error'
  >('idle');
  const [evidenceClipSource, setEvidenceClipSource] = useState<
    LocalAlertEvidenceClip['source'] | undefined
  >();
  const [evidenceClipState, setEvidenceClipState] = useState<
    'idle' | 'authorizing' | 'loading' | 'ready' | 'unavailable' | 'error'
  >('idle');
  const [evidenceClipError, setEvidenceClipError] = useState<string | undefined>();
  const evidenceRequestRef = useRef(0);
  const [exportFlow, setExportFlow] = useState<ExportFlow | null>(null);
  const [preferences, setPreferences] = useState<CanonicalPreferences>({});
  const [access, setAccess] = useState<CanonicalAccess | null>(null);
  const [tenantExpanded, setTenantExpanded] = useState(true);
  const [northExpanded, setNorthExpanded] = useState(true);
  const [westExpanded, setWestExpanded] = useState(true);
  const [remoteStreamUrl, setRemoteStreamUrl] = useState<string | undefined>();
  const [activeLiveSurface, setActiveLiveSurface] = useState<ActiveLiveSurface | null>(null);
  const [livePreviewMode, setLivePreviewMode] = useState<LivePreviewMode>('live');
  const [recordingPlaybackSource, setRecordingPlaybackSource] =
    useState<PrivateRecordingVideoSource>();
  const liveGridLifecycleGenerationRef = useRef(0);
  const liveGridShutdownRef = useRef<Promise<void>>(Promise.resolve());
  const visibleLiveGridCamerasRef = useRef<readonly LiveCamera[]>([]);
  const liveGridVisibilityFrozenRef = useRef(false);
  const liveGridRestartRequiredRef = useRef(false);
  const [appIsActive, setAppIsActive] = useState(AppState.currentState === 'active');
  const [privateThumbnailUris, setPrivateThumbnailUris] = useState<Record<string, string>>({});
  const alertFilterStateRef = useRef({
    severity: alertSeverityFilter,
    status: alertStatusFilter,
    category: alertCategoryFilter,
    zoneId: alertZoneFilter === 'all' ? undefined : alertZoneFilter,
    cameraId: alertCameraFilter === 'all' ? undefined : alertCameraFilter,
    search: alertSearch,
    timeRange: alertTimeRange,
    order: alertOrder,
  });
  alertFilterStateRef.current = {
    severity: alertSeverityFilter,
    status: alertStatusFilter,
    category: alertCategoryFilter,
    zoneId: alertZoneFilter === 'all' ? undefined : alertZoneFilter,
    cameraId: alertCameraFilter === 'all' ? undefined : alertCameraFilter,
    search: alertSearch,
    timeRange: alertTimeRange,
    order: alertOrder,
  };
  const alertActiveQueryRef = useRef<MobileAlertFilters>({ order: 'occurredAt_desc' });
  const lnprFilterStateRef = useRef<MobileLnprQueryIntent>(lnprFilterIntent);
  lnprFilterStateRef.current = mergeMobileLnprQueryIntent(lnprFilterIntent, {
    siteId: selectedSiteId ?? undefined,
    status: lnprDispositionFilter === 'all' ? undefined : lnprDispositionFilter,
    search: lnprSearch,
    order: lnprOrder,
  });
  const lnprActiveQueryRef = useRef<MobileLnprFilters>({ order: 'occurredAt_desc' });
  const authRequestInFlightRef = useRef(false);
  const authRequestGenerationRef = useRef(0);
  const discoveryRequestGenerationRef = useRef(0);
  const tabHistoryRef = useRef<Tab[]>([]);
  const detailRequestRef = useRef(0);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const detailReturnUtilityRef = useRef<UtilityRoute | null>(null);
  const detailReturnRouteRef = useRef<DetailRoute | null>(null);
  const liveSurfaceRequestRef = useRef(0);
  const lnprRequestRef = useRef(0);
  const preferenceMutationGenerationRef = useRef(0);
  const preferenceMutationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const accessRef = useRef(access);
  accessRef.current = access;
  const detailRouteRef = useRef<DetailRoute | null>(null);
  const mediaRef = useRef<NativeMediaCoordinator | null>(null);
  const thumbnailCacheRef = useRef<ReturnType<
    typeof createMobilePrivateThumbnailCacheFromEnv
  > | null>(null);
  if (!thumbnailCacheRef.current)
    thumbnailCacheRef.current = createMobilePrivateThumbnailCacheFromEnv();
  const thumbnailCache = thumbnailCacheRef.current;
  const activeLiveSurfaceRef = useRef<ActiveLiveSurface | null>(null);
  activeLiveSurfaceRef.current = activeLiveSurface;
  const appIsActiveRef = useRef(appIsActive);
  appIsActiveRef.current = appIsActive;
  const liveRecoveryAttemptsRef = useRef(0);
  const startFullscreenLiveRef = useRef<((identity: string) => Promise<void>) | null>(null);
  const pausedLiveSurfaceRef = useRef<ActiveLiveSurface | null>(null);
  const liveGridPoolRef = useRef<NativeLiveGridPlaybackPool | null>(null);
  const [liveGridPlaybackEvents, setLiveGridPlaybackEvents] = useState<
    Readonly<Record<string, NativeLiveGridPlaybackEvent>>
  >({});
  const evidenceRef = useRef<ReturnType<typeof createExpoAlertEvidenceRuntimeFromEnv> | null>(null);
  const [liveGridRemoteStreams, setLiveGridRemoteStreams] = useState<
    Readonly<Record<string, string>>
  >({});
  const liveGridRemoteStreamsRef = useRef(liveGridRemoteStreams);
  liveGridRemoteStreamsRef.current = liveGridRemoteStreams;
  const liveGridStopArbiterRef = useRef<NativeLiveGridStopArbiter | null>(null);
  if (!liveGridStopArbiterRef.current)
    liveGridStopArbiterRef.current = new NativeLiveGridStopArbiter();
  const liveGridStopArbiter = liveGridStopArbiterRef.current;
  const exportPollingRef = useRef(false);
  const exportRequestRef = useRef(0);
  const loadingMoreRef = useRef<PagedOperationalKind | null>(null);
  const alertAcknowledgementRef = useRef<NativeMobileAlertAcknowledgementRuntime | null>(null);
  if (!alertAcknowledgementRef.current) {
    alertAcknowledgementRef.current = new NativeMobileAlertAcknowledgementRuntime({
      api: dependencies.api,
      secureStorage: dependencies.secureStorage,
    });
  }
  const alertAcknowledgements = alertAcknowledgementRef.current;
  const lnprTriageRef = useRef<NativeMobileLnprTriageRuntime | null>(null);
  if (!lnprTriageRef.current) {
    lnprTriageRef.current = new NativeMobileLnprTriageRuntime({
      api: dependencies.api,
      secureStorage: dependencies.secureStorage,
    });
  }
  const lnprTriage = lnprTriageRef.current;
  const activeSessionRef = useRef<AuthSession | null>(session);
  activeSessionRef.current = session;
  const sessionExpiryInvalidationRef = useRef<Promise<void> | null>(null);
  const selectedSiteRef = useRef<string | null>(selectedSiteId);
  selectedSiteRef.current = selectedSiteId;
  const siteSelectionReturnRef = useRef<'settings' | 'tabs' | null>(null);
  const siteRequestRef = useRef(0);
  const operationalRequestRef = useRef(0);
  const analyticsRequestRef = useRef(0);
  const analyticsAbortRef = useRef<AbortController | null>(null);
  const alertQueryRequestRef = useRef(0);
  const lnprQueryRequestRef = useRef(0);
  const notificationRequestRef = useRef(0);
  const notificationResolveRequestRef = useRef(0);
  const pendingNavigationOriginRef = useRef<UtilityRoute | null>(null);
  const notificationTapRef = useRef<NativeNotificationTapRuntime | null>(null);
  if (!notificationTapRef.current) {
    notificationTapRef.current = new NativeNotificationTapRuntime({
      api: dependencies.api,
      sessionRuntime: dependencies.sessions,
      currentSiteId: () => selectedSiteRef.current,
    });
  }
  const notificationTap = notificationTapRef.current;
  const pushRef = useRef<NativePushCoordinator | null>(null);
  if (!pushRef.current) {
    pushRef.current = new NativePushCoordinator({
      enabled: PUSH_AVAILABLE,
      deviceRegistrationRuntime: dependencies.pushRegistration,
      notificationTapRuntime: notificationTap,
      onNavigate: setPendingNavigationTarget,
      onForegroundNotification: (event) => {
        setNotice(event.title || 'A new notification arrived.');
        void loadNotifications('refresh');
        const currentSession = activeSessionRef.current;
        const currentSiteId = selectedSiteRef.current;
        if (currentSession && currentSiteId) {
          void loadOperationalData(currentSession, currentSiteId);
        }
      },
      onTapResult: handleNotificationTapResult,
    });
  }
  const push = useNativePushCoordinator(pushRef.current);

  useEffect(() => {
    void Linking.getInitialURL().then((url) => {
      if (!url) return;
      pendingNavigationOriginRef.current = null;
      void push.handleIntent(url, 'cold');
    });
    const subscription = Linking.addEventListener('url', ({ url }) => {
      pendingNavigationOriginRef.current = null;
      void push.handleIntent(url, 'warm');
    });
    return () => {
      subscription.remove();
    };
  }, [push]);

  useEffect(() => {
    if (!pendingNavigationTarget || !session) return;
    const target = pendingNavigationTarget;
    const returnUtility = pendingNavigationOriginRef.current;
    pendingNavigationOriginRef.current = null;
    setPendingNavigationTarget(null);
    setFilterSheetOpen(false);
    closeExportFlow();
    setUtilityRoute(null);
    closeDetail();
    void inspectResource(target.resourceType, target.resourceId, returnUtility ?? undefined);
  }, [pendingNavigationTarget, session?.accessToken]);
  startFullscreenLiveRef.current = startFullscreenLive;
  if (!mediaRef.current) {
    mediaRef.current = createNativeMediaCoordinator({
      api: dependencies.api,
      sessions: dependencies.sessions,
      secureStorage: dependencies.secureStorage,
      onRemoteStreamUrl: setRemoteStreamUrl,
      onRecordingPlaybackSource: setRecordingPlaybackSource,
      onLiveStage: (stage) => {
        if (stage === 'playing') liveRecoveryAttemptsRef.current = 0;
        setActiveLiveSurface((current) =>
          current
            ? {
                ...current,
                sessionState:
                  stage === 'playing' ? 'live' : stage === 'stopped' ? 'unavailable' : 'connecting',
              }
            : current,
        );
      },
      onLiveCompatibilityLeaseRenewal: (event) => {
        const current = activeLiveSurfaceRef.current;
        traceMobileLiveLifecycle('fullscreen_compatibility_lease', {
          lifecycleSource: 'fullscreen_whep',
          canonicalCameraResourceId: current?.resourceId,
          shortCameraId: current?.cameraId,
          playbackCurrent: current?.sessionState,
          reason: event.reason ?? event.outcome,
          retryCount: event.attempt,
        });
      },
      onLiveStopReason: (reason) => {
        const current = activeLiveSurfaceRef.current;
        if (!current || !appIsActiveRef.current) return;
        const retryable = !['permission_denied', 'camera_source_unavailable'].includes(reason);
        if (!retryable || liveRecoveryAttemptsRef.current >= 3) {
          setActiveLiveSurface({
            ...current,
            sessionState: 'unavailable',
            statusLabel: titleCase(reason),
          });
          return;
        }
        liveRecoveryAttemptsRef.current += 1;
        setActiveLiveSurface({
          ...current,
          sessionState: 'recovering',
          statusLabel: 'Reconnecting',
        });
        setTimeout(
          () => {
            const restart = startFullscreenLiveRef.current;
            if (
              restart &&
              appIsActiveRef.current &&
              activeLiveSurfaceRef.current?.resourceId === current.resourceId
            )
              void restart(current.resourceId);
          },
          Math.min(3000, 500 * liveRecoveryAttemptsRef.current),
        );
      },
    });
  }
  const media = mediaRef.current;
  if (!liveGridPoolRef.current) {
    liveGridPoolRef.current = new NativeLiveGridPlaybackPool({
      api: dependencies.api,
      sessions: dependencies.sessions,
      maxSessions: 6,
      onEvent: (event) => {
        setLiveGridPlaybackEvents((current) => ({ ...current, [event.cameraResourceId]: event }));
        console.info('mobile_live_grid_state', {
          cameraResourceId: event.cameraResourceId,
          state: event.state,
          previousState: event.previousState,
          reason: event.reason,
          stage: event.stage,
          attempt: event.attempt,
          elapsedMs: event.elapsedMs,
          timestamp: event.timestamp,
          remoteStreamAttached: event.remoteStreamAttached,
        });
      },
    });
  }
  const liveGridPool = liveGridPoolRef.current;
  if (!evidenceRef.current) evidenceRef.current = createExpoAlertEvidenceRuntimeFromEnv();
  const evidenceMedia = evidenceRef.current;
  const requestLivePreviewTicket = useCallback(
    (camera: LiveCamera): Promise<MobileApiResult<MobileSdPreviewTicket>> => {
      if (!session || !camera.agentId?.trim()) {
        return Promise.resolve({
          ok: false,
          error: {
            code: 'MOBILE_VALIDATION_FAILED',
            message: 'The authorized camera preview identity is unavailable.',
            retryable: false,
          },
          meta: {},
        });
      }
      return dependencies.api.requestSdPreviewTicket(session, {
        agentId: camera.agentId,
        cameraId: camera.cameraId,
      });
    },
    [dependencies.api, session],
  );
  const startLiveGridPreview = useCallback(
    (
      camera: LiveCamera,
      onRemoteStreamUrl: (streamUrl: string | undefined) => void,
      ownerId?: string,
    ) => {
      const owner = ownerId || `legacy-live-owner:${camera.id}`;
      if (owner.startsWith('live-card-')) {
        if (!liveGridSurfaceActiveRef.current) {
          liveGridVisibilityFrozenRef.current = true;
        }
        const currentVisibleCameras = visibleLiveGridCamerasRef.current;
        const existingIndex = currentVisibleCameras.findIndex((item) => item.id === camera.id);
        visibleLiveGridCamerasRef.current =
          existingIndex >= 0
            ? currentVisibleCameras.map((item, index) => (index === existingIndex ? camera : item))
            : [...currentVisibleCameras, camera];
        traceMobileLiveLifecycle('visible_camera_ownership_acquired', {
          lifecycleSource: 'live_card_start',
          activeTab: 'Live',
          appActive: appIsActiveRef.current,
          surfaceActive: liveGridSurfaceActiveRef.current,
          visibleCameraCount: visibleLiveGridCamerasRef.current.length,
          visibilityFrozen: liveGridVisibilityFrozenRef.current,
        });
      }
      liveGridStopArbiter.claim(camera.id, owner);
      const retained = liveGridRemoteStreamsRef.current[camera.id];
      if (retained) {
        onRemoteStreamUrl(retained);
        return Promise.resolve({
          ok: true as const,
          data: { cameraId: camera.cameraId, status: 'connected' as const },
          meta: {},
        });
      }
      return liveGridPool.start(
        { resourceId: camera.id, cameraId: camera.cameraId, agentId: camera.agentId },
        (next) => {
          setLiveGridRemoteStreams((current) => {
            if (next) return { ...current, [camera.id]: next };
            if (!(camera.id in current)) return current;
            const remaining = { ...current };
            delete remaining[camera.id];
            return remaining;
          });
          onRemoteStreamUrl(next);
        },
      );
    },
    [liveGridPool, liveGridStopArbiter],
  );
  const stopLiveGridPreview = useCallback(
    (camera: LiveCamera, ownerId?: string) => {
      const owner = ownerId || `legacy-live-owner:${camera.id}`;
      if (owner.startsWith('live-card-') && !liveGridVisibilityFrozenRef.current) {
        visibleLiveGridCamerasRef.current = visibleLiveGridCamerasRef.current.filter(
          (item) => item.id !== camera.id,
        );
      }
      liveGridStopArbiter.schedule(camera.id, owner, async () => {
        setLiveGridRemoteStreams((current) => {
          if (!(camera.id in current)) return current;
          const remaining = { ...current };
          delete remaining[camera.id];
          return remaining;
        });
        await liveGridPool.stop({
          resourceId: camera.id,
          cameraId: camera.cameraId,
          agentId: camera.agentId,
        });
      });
    },
    [liveGridPool, liveGridStopArbiter],
  );

  const stopAllLiveGrid = useCallback(async () => {
    traceMobileLiveLifecycle('live_shutdown_started', {
      lifecycleSource: 'native_app',
      activeTab: activeTabRef.current,
      appActive: appIsActiveRef.current,
      shutdownState: 'started',
    });
    liveGridStopArbiter.cancelAll();
    setLiveGridRemoteStreams({});
    await liveGridPool.stopAll();
    traceMobileLiveLifecycle('live_shutdown_completed', {
      lifecycleSource: 'native_app',
      activeTab: activeTabRef.current,
      appActive: appIsActiveRef.current,
      shutdownState: 'completed',
    });
  }, [liveGridPool, liveGridStopArbiter]);
  const changeLivePreviewMode = useCallback(
    (mode: LivePreviewMode) => {
      if (mode === 'off') {
        visibleLiveGridCamerasRef.current = [];
        liveGridVisibilityFrozenRef.current = false;
      }
      setLivePreviewMode(mode);
      if (mode !== 'live') void stopAllLiveGrid();
    },
    [stopAllLiveGrid],
  );
  const liveGridSurfaceActive =
    stage === 'tabs' &&
    (activeTab === 'Live' || activeTab === 'Dashboard') &&
    !utilityRoute &&
    !detailRoute &&
    !activeLiveSurface &&
    appIsActive;
  const liveGridSurfaceActiveRef = useRef(false);
  useEffect(() => {
    const wasActive = liveGridSurfaceActiveRef.current;
    liveGridSurfaceActiveRef.current = liveGridSurfaceActive;
    traceMobileLiveLifecycle('live_surface_active_changed', {
      lifecycleSource: 'react_surface',
      activeTab,
      appActive: appIsActive,
      surfaceActive: liveGridSurfaceActive,
    });
    if (wasActive && !liveGridSurfaceActive) {
      const generation = ++liveGridLifecycleGenerationRef.current;
      liveGridRestartRequiredRef.current = true;
      liveGridVisibilityFrozenRef.current = true;
      liveGridShutdownRef.current = stopAllLiveGrid().then(() => void 0);
      traceMobileLiveLifecycle('lifecycle_epoch_started', {
        lifecycleSource: 'surface_shutdown',
        lifecycleEpoch: generation,
        activeTab,
        surfaceActive: false,
      });
    } else if (!wasActive && liveGridSurfaceActive) {
      liveGridRestartRequiredRef.current = false;

      const generation = ++liveGridLifecycleGenerationRef.current;
      void liveGridShutdownRef.current.then(() => {
        if (
          generation !== liveGridLifecycleGenerationRef.current ||
          !liveGridSurfaceActiveRef.current
        )
          return;
        traceMobileLiveLifecycle('visible_camera_restart_requested', {
          lifecycleSource: 'surface_foreground',
          lifecycleEpoch: generation,
          activeTab: 'Live',
          appActive: true,
          surfaceActive: true,
        });
        const retainedVisibleCameras = visibleLiveGridCamerasRef.current;
        for (const camera of retainedVisibleCameras) {
          if (
            generation !== liveGridLifecycleGenerationRef.current ||
            !liveGridSurfaceActiveRef.current
          )
            return;
          traceMobileLiveLifecycle('visible_camera_restart_started', {
            lifecycleSource: 'surface_foreground',
            lifecycleEpoch: generation,
            canonicalCameraResourceId: camera.id,
          });
          void startLiveGridPreview(
            camera,
            ignoreLiveGridRemoteStream,
            `live-lifecycle-coordinator:${camera.id}`,
          ).then((result) => {
            if (
              generation !== liveGridLifecycleGenerationRef.current ||
              !liveGridSurfaceActiveRef.current
            )
              return;
            traceMobileLiveLifecycle('visible_camera_restart_completed', {
              lifecycleSource: 'surface_foreground',
              lifecycleEpoch: generation,
              canonicalCameraResourceId: camera.id,
              reason: result.ok ? 'accepted' : result.error.code,
            });
          });
        }
        liveGridVisibilityFrozenRef.current = false;
      });
    }
  }, [liveGridSurfaceActive, startLiveGridPreview, stopAllLiveGrid]);
  useEffect(() => {
    let active = true;
    setLiveGridRemoteStreams({});
    void Promise.allSettled([
      media.clearSession(),
      liveGridPool.stopAll(),
      evidenceMedia.clear(),
      thumbnailCache.clear(),
    ])
      .then(() => dependencies.sessions.bootstrapForLaunch())
      .then(async (result) => {
        if (!active) return;
        if (result.status !== 'authenticated') {
          if (result.status === 'error' && result.session && result.error.retryable) {
            activeSessionRef.current = result.session;
            setSession(result.session);
            setTenant(tenantFromSession(result.session));
            setNotice('Connection unavailable. Restoring authorized offline metadata.');
            await loadSites(result.session, active);
            return;
          }
          setError(result.status === 'error' ? result.error.message : null);
          setStage('discovery');
          return;
        }
        activeSessionRef.current = result.session;
        setSession(result.session);
        setTenant(tenantFromSession(result.session));
        await loadSites(result.session, active);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const nextIsActive = nextState === 'active';
      if (!nextIsActive) liveGridVisibilityFrozenRef.current = true;
      appIsActiveRef.current = nextIsActive;
      traceMobileLiveLifecycle(`appstate_${nextState}`, {
        lifecycleSource: 'react_native_appstate',
        activeTab,
        appActive: nextIsActive,
        surfaceActive: liveGridSurfaceActiveRef.current,
      });
      setAppIsActive(nextIsActive);
      if (nextState !== 'active') {
        setAuthorizationKey('');
        if (authRequestInFlightRef.current) {
          authRequestGenerationRef.current += 1;
          authRequestInFlightRef.current = false;
          setBusy(false);
        }
      }
      if (isMediaAppState(nextState)) {
        void media.handleAppStateChange(nextState);
        void thumbnailCache.handleAppStateChange(nextState);
        if (nextState !== 'active') setPrivateThumbnailUris({});
        if (nextState === 'active') {
          void evidenceMedia.cleanupExpired();
        } else {
          resetEvidenceUi();
          releaseEvidenceAfterUnmount();
        }
        if (nextState !== 'active') {
          pausedLiveSurfaceRef.current = activeLiveSurfaceRef.current;
          liveSurfaceRequestRef.current += 1;
          setRemoteStreamUrl(undefined);
          setActiveLiveSurface(null);
        } else {
          const pausedSurface = pausedLiveSurfaceRef.current;
          pausedLiveSurfaceRef.current = null;
          if (pausedSurface) void startFullscreenLive(pausedSurface.resourceId);
        }
      }
      if (nextState !== 'active' || !session) return;
      void resumeForeground(session);
    });
    return () => subscription.remove();
  }, [session]);

  useEffect(() => {
    if (!session || dataState.status !== 'ready') return;
    let cancelled = false;
    const references = [
      ...dataState.data.alertResults.flatMap((row) => {
        const parsed = MobileAlertListItemSchema.safeParse(row.mobileP0);
        const reference = parsed.success ? alertThumbnailReference(parsed.data) : undefined;
        return reference ? [reference] : [];
      }),
      ...dataState.data.recordings.flatMap((row) => {
        const parsed = MobileRecordingSummarySchema.safeParse(row.mobileP0);
        const reference = parsed.success ? recordingThumbnailReference(parsed.data) : undefined;
        return reference ? [reference] : [];
      }),
    ];
    void Promise.all(
      references.map(async (reference) => {
        const result = await thumbnailCache.load({ session, reference });
        return result.ok
          ? ([reference.owner + ':' + reference.resourceId, result.data.uri] as const)
          : undefined;
      }),
    ).then((loaded) => {
      if (cancelled) return;
      setPrivateThumbnailUris(
        Object.fromEntries(loaded.filter(Boolean) as Array<readonly [string, string]>),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [session?.accessToken, dataState]);
  useEffect(() => {
    if (!session || stage !== 'tabs') return;
    void loadNotifications('initial', session);
  }, [stage, session?.tenantId, session?.principalId, session?.sessionId]);

  useEffect(() => {
    if (utilityRoute !== 'analytics' || !session || !selectedSiteId || stage !== 'tabs') return;
    void loadAnalytics(session, selectedSiteId, analyticsWindow);
    return () => cancelAnalyticsRequest();
  }, [utilityRoute, session?.sessionId, selectedSiteId, analyticsWindow, stage]);
  useEffect(() => {
    setLivePreviewMode(settingsPreferencesFrom(preferences).autoStartLive ? 'live' : 'off');
  }, [preferences.notificationPrefs]);

  useEffect(() => {
    if (!session || !selectedSiteId || stage !== 'tabs') return;
    const timer = setTimeout(
      () => void loadAlertResults('reset', session, selectedSiteId),
      alertSearch.trim() ? 350 : 0,
    );
    return () => clearTimeout(timer);
  }, [
    alertCameraFilter,
    alertCategoryFilter,
    alertOrder,
    alertSearch,
    alertSeverityFilter,
    alertStatusFilter,
    alertTimeRange,
    alertZoneFilter,
  ]);

  useEffect(() => {
    if (!session || !selectedSiteId || stage !== 'tabs') return;
    const timer = setTimeout(
      () => void loadLnprResults('reset', session, selectedSiteId),
      lnprSearch.trim() ? 350 : 0,
    );
    return () => clearTimeout(timer);
  }, [lnprDispositionFilter, lnprOrder, lnprSearch, lnprFilterIntent]);

  useEffect(() => {
    if (!session?.expiresAt) return;
    const expiresAt = Date.parse(session.expiresAt);
    if (!Number.isFinite(expiresAt)) return;
    const delay = Math.max(0, expiresAt - Date.now() - 60_000);
    const timer = setTimeout(() => void refreshActiveSession(session), delay);
    return () => clearTimeout(timer);
  }, [session?.accessToken, session?.expiresAt]);

  useEffect(() => {
    if (!session) return;
    const pushOptIn = settingsPreferencesFrom(preferences).backgroundPush;
    void push.authenticate(session, { pushOptIn }).then((result) => {
      if (result && !result.ok) setError(result.error.message);
    });
  }, [session?.accessToken, preferences.notificationPrefs]);

  useEffect(
    () => () => {
      void media.clearSession();
      void stopAllLiveGrid();
      void evidenceMedia.clear();
      void thumbnailCache.clear();
    },
    [],
  );

  useEffect(() => {
    if (
      !appIsActive ||
      !exportFlow ||
      (exportFlow.status !== 'queued' && exportFlow.status !== 'running')
    )
      return;
    const timer = setTimeout(() => void refreshExportFlow(), EXPORT_POLL_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [appIsActive, exportFlow?.recordingId, exportFlow?.status, exportFlow?.pollAttempts]);

  async function refreshActiveSession(currentSession: AuthSession) {
    const result = await dependencies.sessions.bootstrapForForeground();
    if (result.status === 'authenticated') {
      if (activeSessionRef.current?.sessionId !== currentSession.sessionId) return;
      const accessResult = await dependencies.api.me(result.session);
      if (activeSessionRef.current?.sessionId !== currentSession.sessionId) return;
      if (!accessResult.ok) {
        await invalidateProtectedOperationalState();
        if (isAuthorizationError(accessResult.error)) {
          await purgeMutationAuthority(currentSession);
          activeSessionRef.current = null;
          setSession(null);
          resetTenantScopedUiState();
          setError('Your access changed or expired. Sign in again.');
          await dependencies.sessions.clearLocalState();
          setStage('discovery');
        } else {
          const message = 'Your current access could not be revalidated. Reconnect and retry.';
          setError(message);
          setDataState({ status: 'error', message });
        }
        return;
      }
      const accessChanged =
        accessRef.current !== null &&
        accessFingerprint(accessRef.current) !== accessFingerprint(accessResult.data);
      activeSessionRef.current = result.session;
      setSession(result.session);
      accessRef.current = accessResult.data;
      setAccess(accessResult.data);
      if (accessChanged) {
        await invalidateProtectedOperationalState();
        setNotice('Your access changed. Authorized sites and data were refreshed.');
        await loadSites(result.session);
        return;
      }
      if (selectedSiteRef.current) {
        await loadOperationalData(result.session, selectedSiteRef.current);
      }
      return;
    }
    if (result.status === 'error' && result.error.retryable) {
      setNotice('Connection unavailable. Your secure session will retry automatically.');
      return;
    }
    if (activeSessionRef.current?.sessionId !== currentSession.sessionId) return;
    await purgeMutationAuthority(currentSession);
    activeSessionRef.current = null;
    setSession(null);
    resetTenantScopedUiState();
    setError(result.status === 'error' ? result.error.message : null);
    await Promise.all([media.clearSession(), stopAllLiveGrid(), evidenceMedia.clear()]);
    setStage('discovery');
  }

  async function resumeForeground(currentSession: AuthSession) {
    await refreshActiveSession(currentSession);
    const refreshed = activeSessionRef.current;
    if (!refreshed || refreshed.sessionId !== currentSession.sessionId) return;
    await loadNotifications('refresh', refreshed);
  }

  async function loadSites(currentSession: AuthSession, stillActive = true) {
    const requestId = ++siteRequestRef.current;
    setBusy(true);
    setError(null);
    try {
      const [siteResult, preferenceResult, accessResult] = await Promise.all([
        dependencies.api.listSites(currentSession),
        dependencies.api.getPreferences(currentSession),
        dependencies.api.me(currentSession),
      ]);
      if (!stillActive || requestId !== siteRequestRef.current) return;
      if (siteResult.ok) {
        await dependencies.sessions.cacheMetadata('/sites', siteResult.data);
        setSites(siteResult.data);
        if (preferenceResult.ok) {
          preferencesRef.current = preferenceResult.data;
          setPreferences(preferenceResult.data);
        }
        if (accessResult.ok) {
          accessRef.current = accessResult.data;
          setAccess(accessResult.data);
        }
        const persisted = preferenceResult.ok ? preferenceResult.data.selectedSiteId : undefined;
        const validPersisted = siteResult.data.some((site) => site.id === persisted)
          ? (persisted ?? null)
          : null;
        selectedSiteRef.current = validPersisted;
        setSelectedSiteId(validPersisted);
        setPendingSiteId(validPersisted);
        setStage('sites');
        if (siteResult.data.length === 0) setNotice('No authorized sites were returned.');
        return;
      }

      const cached = isOfflineError(siteResult.error)
        ? await dependencies.sessions.readCachedMetadata<CanonicalSite[]>('/sites')
        : null;
      if (!stillActive || requestId !== siteRequestRef.current) return;
      if (cached?.data?.length) {
        setSites(cached.data);
        setStage('sites');
        setNotice(`Offline: showing site metadata saved ${formatTimestamp(cached.cachedAt)}.`);
        return;
      }
      setError(siteResult.error.message);
      setStage('sites');
    } catch (caught) {
      if (!stillActive || requestId !== siteRequestRef.current) return;
      setError(errorMessage(caught));
      setStage('sites');
    } finally {
      if (stillActive && requestId === siteRequestRef.current) setBusy(false);
    }
  }

  async function approveDiscovery() {
    if (busy) return;
    const value = discoveryValue.trim();
    setError(null);
    setNotice(null);
    if (!value) {
      setError(
        discoveryMode === 'email' ? 'Enter your work email.' : 'Enter an organization code.',
      );
      return;
    }

    if (discoveryMode === 'organization') {
      if (!validOrganizationCode(value)) {
        setError(
          'Organization codes may contain letters, numbers, dots, underscores, and hyphens.',
        );
        return;
      }
      setTenant({ tenantId: value, organization: value, label: value });
      setStage('auth');
      return;
    }

    if (!validWorkEmail(value)) {
      setError(
        'Enter a valid work email. To sign in with an operator ID such as admin, use organization code first.',
      );
      return;
    }

    if (discoveredTenants.length > 1) {
      const approved = discoveredTenants.find(
        (candidate) => candidate.tenantId === selectedDiscoveredTenantId,
      );
      if (!approved) {
        setError('Choose an authorized workspace to continue.');
        return;
      }
      setTenant(approved);
      setOperatorId(value);
      setStage('auth');
      return;
    }

    const requestId = ++discoveryRequestGenerationRef.current;
    setBusy(true);
    try {
      const result = await dependencies.api.discoverTenants({ email: value });
      if (requestId !== discoveryRequestGenerationRef.current) return;
      if (!result.ok) {
        setError(discoveryErrorMessage(result.error));
        return;
      }
      const approved = tenantsFromDiscovery(result.data);
      if (approved.length === 0) {
        setError('No approved tenant was returned for this account.');
        return;
      }
      if (approved.length > 1) {
        setDiscoveredTenants(approved);
        setSelectedDiscoveredTenantId(null);
        setNotice('Choose an authorized workspace to continue.');
        return;
      }
      setTenant(approved[0]);
      setOperatorId(value);
      setStage('auth');
    } catch (caught) {
      if (requestId === discoveryRequestGenerationRef.current) setError(errorMessage(caught));
    } finally {
      if (requestId === discoveryRequestGenerationRef.current) setBusy(false);
    }
  }

  async function signInWithCredentials() {
    if (authRequestInFlightRef.current) return;
    if (!tenant) {
      setStage('discovery');
      return;
    }
    const identifier = operatorId.trim();
    const password = authorizationKey;
    if (!identifier || !password) {
      setError('Operator ID or email and password are required.');
      return;
    }
    authRequestInFlightRef.current = true;
    const requestId = ++authRequestGenerationRef.current;
    setAuthorizationKey('');
    setBusy(true);
    setError(null);
    try {
      const device = await currentDeviceInfo(dependencies.secureStorage);
      if (requestId !== authRequestGenerationRef.current) return;
      const result = await dependencies.api.signIn({
        tenantId: tenant.tenantId,
        ...(identifier.includes('@') ? { email: identifier } : { operatorId: identifier }),
        password,
        device,
      });
      if (requestId !== authRequestGenerationRef.current) return;
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      const access = await dependencies.api.me(result.data);
      if (!access.ok) throw new Error(access.error.message);
      if (!result.data.principalId || !access.data.principalIds.includes(result.data.principalId)) {
        throw new Error('The authenticated principal did not match current server authority.');
      }
      if (requestId !== authRequestGenerationRef.current) return;
      await acceptAuthenticatedSession(result.data, true);
    } catch (caught) {
      if (requestId === authRequestGenerationRef.current) {
        try {
          await dependencies.sessions.clearLocalState();
        } catch {
          // Preserve the generic sign-in error when local cleanup is already complete.
        }
        setError(errorMessage(caught));
      }
    } finally {
      if (requestId === authRequestGenerationRef.current) {
        authRequestInFlightRef.current = false;
        setBusy(false);
      }
    }
  }

  async function signInWithSso() {
    if (authRequestInFlightRef.current) return;
    if (!tenant) {
      setStage('discovery');
      return;
    }
    authRequestInFlightRef.current = true;
    const requestId = ++authRequestGenerationRef.current;
    setBusy(true);
    setError(null);
    try {
      const [device, configResult] = await Promise.all([
        currentDeviceInfo(dependencies.secureStorage),
        dependencies.api.getAuthConfig(tenant.tenantId),
      ]);
      if (requestId !== authRequestGenerationRef.current) return;
      if (!configResult.ok) {
        setError(configResult.error.message);
        return;
      }
      const config = configResult.data;
      if (config.tenantId.toLowerCase() !== tenant.tenantId.toLowerCase()) {
        setError('The authorization configuration did not match the approved tenant.');
        return;
      }
      const result = await dependencies.auth.startLogin({
        issuer: config.issuer,
        clientId: config.clientId,
        redirectUri: config.redirectUri,
        tenantId: tenant.tenantId,
        scopes: config.scopes,
        device,
      });
      if (requestId !== authRequestGenerationRef.current) return;
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      await acceptAuthenticatedSession(result.data);
    } catch (caught) {
      if (requestId === authRequestGenerationRef.current) setError(errorMessage(caught));
    } finally {
      if (requestId === authRequestGenerationRef.current) {
        authRequestInFlightRef.current = false;
        setBusy(false);
      }
    }
  }

  async function acceptAuthenticatedSession(received: AuthSession, persistSession = false) {
    // A failed authority check must never leave an older authenticated scope active.
    if (!tenant || !received.accessToken?.trim()) {
      await dependencies.sessions.clearLocalState();
      throw new Error('The authentication response did not contain a usable access token.');
    }
    const responseTenantId = received.tenantId?.trim();
    if (responseTenantId && responseTenantId.toLowerCase() !== tenant.tenantId.toLowerCase()) {
      await dependencies.sessions.clearLocalState();
      throw new Error('The authentication response did not match the approved tenant.');
    }
    if (
      !received.deviceId?.trim() ||
      !received.sessionId?.trim() ||
      !received.principalId?.trim()
    ) {
      await dependencies.sessions.clearLocalState();
      throw new Error(
        'The authenticated session did not contain complete device and principal authority.',
      );
    }
    const previousSession = activeSessionRef.current;
    if (previousSession && !sameSessionScope(previousSession, received)) {
      await purgeMutationAuthority(previousSession);
    }
    if (persistSession) await dependencies.sessions.saveSession(received);
    activeSessionRef.current = received;
    setSession(received);
    await loadSites(received);
  }

  function changeWorkspaceFromAuth() {
    cancelPendingAuthRequest();
    setTenant(null);
    setOperatorId('');
    setSelectedDiscoveredTenantId(null);
    setError(null);
    setNotice(null);
    setStage('discovery');
    setAuthorizationKey('');
  }

  function cancelPendingAuthUi() {
    authRequestGenerationRef.current += 1;
    authRequestInFlightRef.current = false;
    setBusy(false);
    setAuthorizationKey('');
  }

  function cancelPendingAuthRequest() {
    cancelPendingAuthUi();
    void dependencies.auth.cancelPendingLogin();
  }

  async function enterSelectedSite() {
    if (!session || !pendingSiteId) return;
    const currentSession = session;
    const requestedSiteId = pendingSiteId;
    if (!sites.some((site) => site.id === pendingSiteId)) {
      setError('Select an authorized site before entering the dashboard.');
      return;
    }
    setBusy(true);
    setError(null);
    const result = await dependencies.api.selectSite(currentSession, requestedSiteId);
    if (
      !sameSessionScope(activeSessionRef.current, currentSession) ||
      pendingSiteId !== requestedSiteId
    ) {
      setBusy(false);
      return;
    }
    if (!result.ok) {
      if (await handleTerminalSessionError(result.error, currentSession)) return;
      setBusy(false);
      setError(result.error.message);
      return;
    }
    if (selectedSiteRef.current && selectedSiteRef.current !== requestedSiteId) {
      await invalidateProtectedOperationalState();
      if (!sameSessionScope(activeSessionRef.current, currentSession)) return;
    }
    siteSelectionReturnRef.current = null;
    selectedSiteRef.current = requestedSiteId;
    setSelectedSiteId(requestedSiteId);
    tabHistoryRef.current = [];
    pendingNavigationOriginRef.current = null;
    setActiveTab('Dashboard');
    setStage('tabs');
    setBusy(false);
    await loadOperationalData(currentSession, requestedSiteId);
  }

  function cancelAnalyticsRequest() {
    analyticsRequestRef.current += 1;
    analyticsAbortRef.current?.abort();
    analyticsAbortRef.current = null;
  }

  async function loadAnalytics(
    currentSession = activeSessionRef.current,
    siteId = selectedSiteRef.current,
    window = analyticsWindow,
  ) {
    if (!currentSession || !siteId) return false;
    cancelAnalyticsRequest();
    const requestId = analyticsRequestRef.current;
    const controller = new AbortController();
    analyticsAbortRef.current = controller;
    setAnalyticsState({ status: 'loading' });
    try {
      const result = await dependencies.api.getAnalytics(
        currentSession,
        siteId,
        window,
        controller.signal,
      );
      if (
        requestId !== analyticsRequestRef.current ||
        controller.signal.aborted ||
        !sameSessionScope(activeSessionRef.current, currentSession) ||
        selectedSiteRef.current !== siteId
      )
        return false;
      if (!result.ok) {
        if (await handleTerminalSessionError(result.error, currentSession)) return false;
        setAnalyticsState({ status: 'error', message: analyticsErrorMessage(result.error) });
        return false;
      }
      if (
        result.data.scope.siteId !== siteId ||
        (currentSession.tenantId && result.data.scope.tenantId !== currentSession.tenantId)
      ) {
        setAnalyticsState({
          status: 'error',
          message: 'The analytics response did not match the selected authorized scope.',
        });
        return false;
      }
      setAnalyticsState({ status: 'ready', data: result.data });
      return true;
    } catch (caught) {
      if (controller.signal.aborted || requestId !== analyticsRequestRef.current) return false;
      setAnalyticsState({ status: 'error', message: errorMessage(caught) });
      return false;
    } finally {
      if (analyticsAbortRef.current === controller) analyticsAbortRef.current = null;
    }
  }

  function closeAnalytics() {
    cancelAnalyticsRequest();
    setUtilityRoute(null);
  }
  async function loadOperationalData(currentSession = session, siteId = selectedSiteId) {
    if (!currentSession || !siteId) return false;
    const requestId = ++operationalRequestRef.current;
    const alertRequestId = ++alertQueryRequestRef.current;
    const lnprRequestId = ++lnprQueryRequestRef.current;
    const isCurrent = () =>
      requestId === operationalRequestRef.current &&
      sameSessionScope(activeSessionRef.current, currentSession) &&
      selectedSiteRef.current === siteId;
    const initial: OperationalData = {
      dashboard: {},
      scopeSiteId: siteId,
      availability: {
        dashboard: false,
        cameras: false,
        alerts: false,
        visits: false,
        recordings: false,
      },
      settled: {
        dashboard: false,
        cameras: false,
        alerts: false,
        visits: false,
        recordings: false,
      },
      sites,
      zones: [],
      cameras: [],
      alerts: [],
      alertResults: [],
      alertResultState: 'loading',
      visits: [],
      visitResults: [],
      visitResultState: 'loading',
      recordings: [],
      pages: {
        alerts: { page: 1, hasMore: false },
        visits: { page: 1, hasMore: false },
        recordings: { page: 1, hasMore: false },
      },
      syncedAt: new Date(),
      warnings: [],
    };
    setDataState({ status: 'ready', data: initial });
    setError(null);
    const alertFilters = buildAlertFilters(alertFilterStateRef.current, Date.now());
    alertActiveQueryRef.current = alertFilters;
    const lnprRequest = buildMobileLnprRequest(
      mergeMobileLnprQueryIntent(lnprFilterStateRef.current, { siteId }),
    );
    const lnprFilters = lnprRequest.filters;
    lnprActiveQueryRef.current = lnprFilters;

    const update = (apply: (data: OperationalData) => OperationalData) => {
      if (!isCurrent()) return;
      setDataState((current) =>
        current.status === 'ready' && current.data.scopeSiteId === siteId
          ? { status: 'ready', data: apply(current.data) }
          : current,
      );
    };
    const warning = (message: string) =>
      update((data) => ({
        ...data,
        warnings: Array.from(new Set([...data.warnings, message])),
      }));
    const settle = (key: keyof OperationalAvailability) =>
      update((data) => ({
        ...data,
        settled: { ...data.settled, [key]: true },
      }));
    const capture = async <T,>(
      operation: Promise<MobileApiResult<T>>,
    ): Promise<MobileApiResult<T>> => {
      try {
        const result = await operation;
        if (!result.ok && isSessionExpiredError(result.error)) {
          await invalidateExpiredSession(currentSession);
        }
        return result;
      } catch (caught) {
        return {
          ok: false,
          error: {
            code: 'MOBILE_UPSTREAM_UNAVAILABLE',
            message: errorMessage(caught),
            retryable: true,
          },
          meta: {},
        };
      }
    };

    const dashboardPromise = capture(dependencies.api.getDashboard(currentSession, siteId)).then(
      (result) => {
        if (result.ok) {
          update((data) => ({
            ...data,
            dashboard: result.data,
            availability: { ...data.availability, dashboard: true },
            syncedAt: new Date(),
            warnings: Array.from(
              new Set([...data.warnings, ...stringArrayField(result.meta, 'warnings')]),
            ),
          }));
        } else warning(result.error.message);
        settle('dashboard');
        return result;
      },
    );
    const zonesPromise = capture(dependencies.api.listZones(currentSession)).then((result) => {
      if (result.ok) update((data) => ({ ...data, zones: result.data, syncedAt: new Date() }));
      else warning(result.error.message);
      return result;
    });
    const camerasPromise = capture(dependencies.api.getLiveGroups(currentSession, { siteId })).then(
      (result) => {
        if (result.ok) {
          update((data) => ({
            ...data,
            cameras: result.data,
            availability: { ...data.availability, cameras: true },
            syncedAt: new Date(),
          }));
        } else warning(result.error.message);
        settle('cameras');
        return result;
      },
    );
    const alertsPromise = Promise.all([
      capture(dependencies.api.getAlerts(currentSession, siteId)),
      capture(dependencies.api.getAlerts(currentSession, siteId, 1, alertFilters)),
      capture(dependencies.api.getAlertAggregate(currentSession, siteId, alertFilters)),
    ]).then(([baseline, result, aggregate]) => {
      if (alertRequestId !== alertQueryRequestRef.current) return baseline;
      if (baseline.ok || result.ok) {
        update((data) => ({
          ...data,
          alerts: baseline.ok ? baseline.data : [],
          alertResults: result.ok ? result.data : [],
          alertAggregate: aggregate.ok ? aggregate.data : undefined,
          alertResultState: result.ok ? (aggregate.ok ? 'ready' : 'partial') : 'unavailable',
          alertResultMessage: result.ok
            ? aggregate.ok
              ? undefined
              : 'Complete alert totals are unavailable.'
            : result.error.message,
          availability: { ...data.availability, alerts: baseline.ok },
          pages: {
            ...data.pages,
            alerts: result.ok
              ? operationalPage(result, result.data.length)
              : { page: 1, hasMore: false },
          },
          syncedAt: new Date(),
        }));
      } else {
        update((data) => ({
          ...data,
          alertAggregate: aggregate.ok ? aggregate.data : undefined,
          alertResultState: 'unavailable',
          alertResultMessage: result.error.message,
        }));
        warning(result.error.message);
      }
      if (!baseline.ok) warning(baseline.error.message);
      if (!aggregate.ok) warning(aggregate.error.message);
      settle('alerts');
      return baseline;
    });
    const visitsPromise = Promise.all([
      capture(dependencies.api.getLnprVisits(currentSession, siteId)),
      capture(
        dependencies.api.getLnprVisits(
          currentSession,
          lnprRequest.siteId,
          lnprRequest.page,
          lnprFilters,
        ),
      ),
    ]).then(([baseline, result]) => {
      if (lnprRequestId !== lnprQueryRequestRef.current) return baseline;
      if (baseline.ok || result.ok) {
        const aggregate = result.ok ? lnprAggregateFromMeta(result.meta) : undefined;
        update((data) => ({
          ...data,
          visits: baseline.ok ? baseline.data : [],
          visitResults: result.ok ? result.data : [],
          visitAggregate: aggregate,
          visitResultState: result.ok ? (aggregate ? 'ready' : 'partial') : 'unavailable',
          visitResultMessage: result.ok
            ? aggregate
              ? undefined
              : 'Complete vehicle-event totals are unavailable.'
            : result.error.message,
          availability: { ...data.availability, visits: baseline.ok },
          pages: {
            ...data.pages,
            visits: result.ok
              ? operationalPage(result, result.data.length)
              : { page: 1, hasMore: false },
          },
          syncedAt: new Date(),
        }));
      } else {
        warning(result.error.message);
      }
      if (!baseline.ok) warning(baseline.error.message);
      settle('visits');
      return baseline;
    });
    const recordingsPromise = capture(dependencies.api.getRecordings(currentSession, siteId)).then(
      (result) => {
        if (result.ok) {
          update((data) => ({
            ...data,
            recordings: result.data,
            availability: { ...data.availability, recordings: true },
            pages: { ...data.pages, recordings: operationalPage(result, result.data.length) },
            syncedAt: new Date(),
          }));
        } else warning(result.error.message);
        settle('recordings');
        return result;
      },
    );

    const [dashboard, zones, cameras, alerts, visits, recordings] = await Promise.all([
      dashboardPromise,
      zonesPromise,
      camerasPromise,
      alertsPromise,
      visitsPromise,
      recordingsPromise,
    ]);
    if (!isCurrent()) return false;
    const results = [dashboard, zones, cameras, alerts, visits, recordings];
    const failures = results.filter((result) => !result.ok).map((result) => result.error);
    if (failures.length === results.length) {
      const offline = failures.every(isOfflineError);
      setDataState({
        status: offline ? 'offline' : 'error',
        message: offline
          ? 'Operational data is unavailable offline. Reconnect and retry.'
          : failures[0]?.message || 'Operational data could not be loaded.',
      });
      return false;
    }

    const mediaBinding = await media.bindOperationalState({
      cameraIds: cameras.ok ? cameras.data.map((camera) => camera.id) : [],
      recordingIds: recordings.ok ? recordings.data.map((recording) => recording.id) : [],
    });
    if (!isCurrent()) return false;
    if (!mediaBinding.ok) warning('Private media actions are unavailable for this view.');
    return true;
  }

  async function loadAlertResults(
    mode: 'reset' | 'refresh' = 'refresh',
    currentSession = session,
    siteId = selectedSiteId,
  ) {
    if (!currentSession || !siteId) return;
    const requestId = ++alertQueryRequestRef.current;
    const filters = buildAlertFilters(alertFilterStateRef.current, Date.now());
    alertActiveQueryRef.current = filters;
    setDataState((current) =>
      current.status === 'ready'
        ? {
            status: 'ready',
            data: {
              ...current.data,
              alertResults: mode === 'reset' ? [] : current.data.alertResults,
              alertAggregate: mode === 'reset' ? undefined : current.data.alertAggregate,
              alertResultState: mode === 'reset' ? 'loading' : 'refreshing',
              alertResultMessage: undefined,
              pages: { ...current.data.pages, alerts: { page: 1, hasMore: false } },
            },
          }
        : current,
    );
    try {
      const [result, aggregate] = await Promise.all([
        dependencies.api.getAlerts(currentSession, siteId, 1, filters),
        dependencies.api.getAlertAggregate(currentSession, siteId, filters),
      ]);
      if (
        requestId !== alertQueryRequestRef.current ||
        !sameSessionScope(activeSessionRef.current, currentSession) ||
        selectedSiteRef.current !== siteId
      )
        return;
      if (!result.ok && (await handleTerminalSessionError(result.error, currentSession))) return;
      if (!aggregate.ok && (await handleTerminalSessionError(aggregate.error, currentSession)))
        return;
      setDataState((current) => {
        if (current.status !== 'ready' || current.data.scopeSiteId !== siteId) return current;
        if (!result.ok) {
          return {
            status: 'ready',
            data: {
              ...current.data,
              alertResults: [],
              alertAggregate: aggregate.ok ? aggregate.data : undefined,
              alertResultState: 'unavailable',
              alertResultMessage: result.error.message,
              settled: { ...current.data.settled, alerts: true },
            },
          };
        }
        return {
          status: 'ready',
          data: {
            ...current.data,
            alertResults: result.data,
            alertAggregate: aggregate.ok ? aggregate.data : undefined,
            alertResultState: aggregate.ok ? 'ready' : 'partial',
            alertResultMessage: aggregate.ok ? undefined : 'Complete alert totals are unavailable.',
            settled: { ...current.data.settled, alerts: true },
            pages: { ...current.data.pages, alerts: operationalPage(result, result.data.length) },
            syncedAt: new Date(),
          },
        };
      });
    } catch (caught) {
      if (requestId !== alertQueryRequestRef.current) return;
      setDataState((current) =>
        current.status === 'ready'
          ? {
              status: 'ready',
              data: {
                ...current.data,
                alertResults: [],
                alertResultState: 'unavailable',
                alertResultMessage: errorMessage(caught),
                settled: { ...current.data.settled, alerts: true },
              },
            }
          : current,
      );
    }
  }

  async function loadLnprResults(
    mode: 'reset' | 'refresh' = 'refresh',
    currentSession = session,
    siteId = selectedSiteId,
  ) {
    if (!currentSession || !siteId) return;
    const requestId = ++lnprQueryRequestRef.current;
    const request = buildMobileLnprRequest(
      mergeMobileLnprQueryIntent(lnprFilterStateRef.current, { siteId, page: 1 }),
    );
    const filters = request.filters;
    lnprActiveQueryRef.current = filters;
    setDataState((current) =>
      current.status === 'ready'
        ? {
            status: 'ready',
            data: {
              ...current.data,
              visitResults: mode === 'reset' ? [] : current.data.visitResults,
              visitAggregate: mode === 'reset' ? undefined : current.data.visitAggregate,
              visitResultState: mode === 'reset' ? 'loading' : 'refreshing',
              visitResultMessage: undefined,
              pages: { ...current.data.pages, visits: { page: 1, hasMore: false } },
            },
          }
        : current,
    );
    try {
      const result = await dependencies.api.getLnprVisits(
        currentSession,
        request.siteId,
        request.page,
        request.filters,
      );
      if (
        requestId !== lnprQueryRequestRef.current ||
        !sameSessionScope(activeSessionRef.current, currentSession) ||
        selectedSiteRef.current !== siteId
      )
        return;
      if (!result.ok && (await handleTerminalSessionError(result.error, currentSession))) return;
      setDataState((current) => {
        if (current.status !== 'ready' || current.data.scopeSiteId !== siteId) return current;
        if (!result.ok) {
          return {
            status: 'ready',
            data: {
              ...current.data,
              visitResults: [],
              visitAggregate: undefined,
              visitResultState: 'unavailable',
              visitResultMessage: result.error.message,
              settled: { ...current.data.settled, visits: true },
            },
          };
        }
        const aggregate = lnprAggregateFromMeta(result.meta);
        return {
          status: 'ready',
          data: {
            ...current.data,
            visitResults: result.data,
            visitAggregate: aggregate,
            visitResultState: aggregate ? 'ready' : 'partial',
            visitResultMessage: aggregate
              ? undefined
              : 'Complete vehicle-event totals are unavailable.',
            settled: { ...current.data.settled, visits: true },
            pages: { ...current.data.pages, visits: operationalPage(result, result.data.length) },
            syncedAt: new Date(),
          },
        };
      });
    } catch (caught) {
      if (requestId !== lnprQueryRequestRef.current) return;
      setDataState((current) =>
        current.status === 'ready'
          ? {
              status: 'ready',
              data: {
                ...current.data,
                visitResults: [],
                visitAggregate: undefined,
                visitResultState: 'unavailable',
                visitResultMessage: errorMessage(caught),
                settled: { ...current.data.settled, visits: true },
              },
            }
          : current,
      );
    }
  }

  async function loadMoreOperational(kind: PagedOperationalKind) {
    if (
      !session ||
      !selectedSiteId ||
      dataState.status !== 'ready' ||
      loadingMoreRef.current ||
      !dataState.data.pages[kind].hasMore
    )
      return;
    const currentSession = session;
    const currentSiteId = selectedSiteId;
    const requestId =
      kind === 'alerts' ? alertQueryRequestRef.current : operationalRequestRef.current;
    const nextPage = dataState.data.pages[kind].page + 1;
    loadingMoreRef.current = kind;
    setDataState((current) =>
      current.status === 'ready'
        ? {
            status: 'ready',
            data: {
              ...current.data,
              pages: {
                ...current.data.pages,
                [kind]: { ...current.data.pages[kind], loadingMore: true },
              },
            },
          }
        : current,
    );
    setError(null);
    try {
      const result =
        kind === 'alerts'
          ? await dependencies.api.getAlerts(
              currentSession,
              currentSiteId,
              nextPage,
              alertActiveQueryRef.current,
            )
          : kind === 'visits'
            ? await dependencies.api.getLnprVisits(
                currentSession,
                currentSiteId,
                nextPage,
                lnprActiveQueryRef.current,
              )
            : await dependencies.api.getRecordings(currentSession, currentSiteId, nextPage);
      if (
        requestId !==
          (kind === 'alerts' ? alertQueryRequestRef.current : operationalRequestRef.current) ||
        !sameSessionScope(activeSessionRef.current, currentSession) ||
        selectedSiteRef.current !== currentSiteId
      )
        return;
      if (!result.ok) {
        if (await handleTerminalSessionError(result.error, currentSession)) return;
        setError(result.error.message);
        return;
      }
      setDataState((current) => {
        if (current.status !== 'ready') return current;
        if (kind === 'alerts') {
          const alerts = mergeCanonicalRows(current.data.alertResults, result.data);
          return {
            status: 'ready',
            data: {
              ...current.data,
              alertResults: alerts,
              pages: { ...current.data.pages, alerts: operationalPage(result, alerts.length) },
            },
          };
        }
        if (kind === 'visits') {
          const visits = mergeCanonicalRows(current.data.visitResults, result.data);
          return {
            status: 'ready',
            data: {
              ...current.data,
              visitResults: visits,
              visitAggregate: lnprAggregateFromMeta(result.meta) ?? current.data.visitAggregate,
              pages: { ...current.data.pages, visits: operationalPage(result, visits.length) },
            },
          };
        }
        const recordings = mergeCanonicalRows(current.data.recordings, result.data);
        return {
          status: 'ready',
          data: {
            ...current.data,
            recordings,
            pages: {
              ...current.data.pages,
              recordings: operationalPage(result, recordings.length),
            },
          },
        };
      });
    } catch (caught) {
      if (
        requestId !==
          (kind === 'alerts' ? alertQueryRequestRef.current : operationalRequestRef.current) ||
        !sameSessionScope(activeSessionRef.current, currentSession) ||
        selectedSiteRef.current !== currentSiteId
      )
        return;
      setError(errorMessage(caught));
    } finally {
      loadingMoreRef.current = null;
      setDataState((current) =>
        current.status === 'ready'
          ? {
              status: 'ready',
              data: {
                ...current.data,
                pages: {
                  ...current.data.pages,
                  [kind]: { ...current.data.pages[kind], loadingMore: false },
                },
              },
            }
          : current,
      );
    }
  }

  function resetEvidenceUi() {
    evidenceRequestRef.current += 1;
    setEvidenceOpen(false);
    setEvidenceTarget(null);
    setEvidencePreviewUri(undefined);
    setEvidencePreviewState('idle');
    setEvidenceClipSource(undefined);
    setEvidenceClipState('idle');
    setEvidenceClipError(undefined);
  }

  function releaseEvidenceAfterUnmount() {
    setTimeout(() => void evidenceMedia.handleNavigationAway(), 0);
  }

  async function unmountAndClearEvidence() {
    resetEvidenceUi();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await evidenceMedia.handleNavigationAway();
  }

  async function purgeMutationAuthority(currentSession: AuthSession) {
    const tenantId = currentSession.tenantId?.trim();
    const principalId = currentSession.principalId?.trim();
    if (!tenantId || !principalId) {
      await Promise.allSettled([
        alertAcknowledgements.purgeAllAuthorities(),
        lnprTriage.purgeAllAuthorities(),
      ]);
      return;
    }
    await Promise.allSettled([
      alertAcknowledgements.purgeAuthority({ tenantId, principalId }),
      lnprTriage.purgeAuthority({ tenantId, principalId }),
    ]);
  }

  function resetTenantScopedUiState() {
    siteRequestRef.current += 1;
    operationalRequestRef.current += 1;
    cancelAnalyticsRequest();
    lnprQueryRequestRef.current += 1;
    notificationRequestRef.current += 1;
    notificationResolveRequestRef.current += 1;
    detailRequestRef.current += 1;
    lnprRequestRef.current += 1;
    preferenceMutationGenerationRef.current += 1;
    preferencesRef.current = {};
    accessRef.current = null;
    detailRouteRef.current = null;
    detailReturnUtilityRef.current = null;
    detailReturnRouteRef.current = null;
    liveSurfaceRequestRef.current += 1;
    exportRequestRef.current += 1;
    exportPollingRef.current = false;
    authRequestGenerationRef.current += 1;
    discoveryRequestGenerationRef.current += 1;
    loadingMoreRef.current = null;
    tabHistoryRef.current = [];
    pendingNavigationOriginRef.current = null;
    siteSelectionReturnRef.current = null;
    void notificationTap.clearDeferredTap();
    setPendingNavigationTarget(null);
    setNotificationCenter({ status: 'idle', rows: [], loadingMore: false });
    setNotificationResolver(null);
    setTenant(null);
    setOperatorId('');
    setDiscoveryValue('');
    setDiscoveredTenants([]);
    setSelectedDiscoveredTenantId(null);
    setSites([]);
    selectedSiteRef.current = null;
    setSelectedSiteId(null);
    setPendingSiteId(null);
    setActiveTab('Dashboard');
    setDataState({ status: 'idle' });
    setAnalyticsWindow('24h');
    setAnalyticsState({ status: 'idle' });
    setSearchQuery('');
    setLnprSearch('');
    setLnprDispositionFilter('all');
    setLnprFilterIntent({ page: 1, pageSize: 50, order: 'occurredAt_desc' });
    setAlertSeverityFilter('all');
    setAlertStatusFilter('all');
    setAlertCategoryFilter('all');
    setAlertZoneFilter('all');
    setAlertCameraFilter('all');
    setAlertTimeRange('today');
    setAlertOrder('occurredAt_desc');
    setRecordingSearch('');
    setRecordingCameraResourceId(undefined);
    setRecordingFilter('All');
    setFilterSheetOpen(false);
    setDetailRoute(null);
    setVehicleHistory(null);
    setDetailData(null);
    setDetailState({ status: 'loading' });
    setCameraDiagnosticsOpen(false);
    setUtilityRoute(null);
    setSettingsSection('home');
    resetEvidenceUi();
    setExportFlow(null);
    setPreferences({});
    setAccess(null);
    setRemoteStreamUrl(undefined);
    setActiveLiveSurface(null);
    setLivePreviewMode('live');
    setRecordingPlaybackSource(undefined);
  }

  async function invalidateExpiredSession(currentSession: AuthSession) {
    if (!sameSessionScope(activeSessionRef.current, currentSession)) {
      await sessionExpiryInvalidationRef.current;
      return;
    }
    // Revoke in-memory authority before any asynchronous device or media cleanup.
    activeSessionRef.current = null;
    await purgeMutationAuthority(currentSession);
    resetTenantScopedUiState();
    setSession(null);
    setNotice(null);
    setError(null);
    setBusy(false);
    setStage('session-expired');

    const cleanup = (async () => {
      await dependencies.sessions.clearLocalAuthorityForLogout();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      await Promise.allSettled([media.clearSession(), stopAllLiveGrid(), evidenceMedia.clear()]);
    })();
    sessionExpiryInvalidationRef.current = cleanup;
    try {
      await cleanup;
    } finally {
      if (sessionExpiryInvalidationRef.current === cleanup) {
        sessionExpiryInvalidationRef.current = null;
      }
    }
  }

  async function handleTerminalSessionError(failure: MobileApiError, currentSession: AuthSession) {
    if (!isSessionExpiredError(failure)) return false;
    await invalidateExpiredSession(currentSession);
    return true;
  }

  async function logout() {
    cancelPendingAuthUi();
    if (session) await purgeMutationAuthority(session);
    const authority = await dependencies.sessions.clearLocalAuthorityForLogout();
    const sessionToRevoke = authority.session ?? session;
    resetTenantScopedUiState();
    activeSessionRef.current = null;
    setSession(null);
    setNotice(null);
    setError(null);
    setStage('discovery');
    setBusy(false);
    setRemoteStreamUrl(undefined);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await Promise.allSettled([media.clearSession(), stopAllLiveGrid(), evidenceMedia.clear()]);
    await Promise.allSettled([
      sessionToRevoke ? push.logout(sessionToRevoke) : Promise.resolve(),
      dependencies.sessions.revokeCapturedSession(sessionToRevoke),
    ]);
  }

  async function changeAuthorizedSite() {
    if (!session) return;
    const currentSession = session;
    setBusy(true);
    setError(null);
    try {
      siteSelectionReturnRef.current = selectedSiteRef.current ? 'settings' : null;
      setPendingSiteId(selectedSiteRef.current);
      setSettingsSection('home');
      setUtilityRoute(null);
      setStage('sites');
      await loadSites(currentSession);
    } finally {
      if (sameSessionScope(activeSessionRef.current, currentSession)) setBusy(false);
    }
  }

  async function invalidateProtectedOperationalState() {
    operationalRequestRef.current += 1;
    cancelAnalyticsRequest();
    detailRequestRef.current += 1;
    lnprRequestRef.current += 1;
    exportRequestRef.current += 1;
    preferenceMutationGenerationRef.current += 1;
    loadingMoreRef.current = null;
    detailRouteRef.current = null;
    detailReturnRouteRef.current = null;
    liveSurfaceRequestRef.current += 1;
    setDataState({ status: 'idle' });
    setDetailRoute(null);
    setDetailData(null);
    setDetailState({ status: 'loading' });
    setCameraDiagnosticsOpen(false);
    setUtilityRoute(null);
    resetEvidenceUi();
    setExportFlow(null);
    setRemoteStreamUrl(undefined);
    setActiveLiveSurface(null);
    setRecordingPlaybackSource(undefined);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await Promise.allSettled([media.clearSession(), stopAllLiveGrid(), evidenceMedia.clear()]);
  }

  async function openProductPage(path: string) {
    try {
      const baseUrl = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
      if (!baseUrl) throw new Error('missing mobile API base URL');
      const url = new URL(path, baseUrl);
      if (url.protocol !== 'https:') throw new Error('public product links require HTTPS');
      await Linking.openURL(url.toString());
    } catch {
      setError('The secure product page could not be opened on this device.');
    }
  }

  async function acknowledgeAlert(alert: AlertQueueItem) {
    if (!session) return;
    const currentSession = session;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const result = await alertAcknowledgements.acknowledge(currentSession, alert.id);
      if (!(await handleAlertAcknowledgementResult(result, currentSession))) return;
      await loadOperationalData(currentSession, selectedSiteRef.current);
    } finally {
      if (sameSessionScope(activeSessionRef.current, currentSession)) setBusy(false);
    }
  }

  function confirmAlertAcknowledgement(alert: AlertQueueItem) {
    if (busy) return;
    Alert.alert(
      'Acknowledge alert?',
      `Confirm that ${alert.title} has been reviewed. This action is recorded.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Acknowledge', onPress: () => void acknowledgeAlert(alert) },
      ],
    );
  }

  function confirmDetailAlertAcknowledgement(route: DetailRoute) {
    if (busy || route.kind !== 'alert') return;
    Alert.alert(
      'Acknowledge alert?',
      'Confirm that this alert has been reviewed. This action is recorded.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Acknowledge', onPress: () => void acknowledgeDetailAlert(route) },
      ],
    );
  }

  async function handleAlertAcknowledgementResult(
    result: NativeAlertAcknowledgementResult,
    currentSession: AuthSession,
    route?: DetailRoute,
  ) {
    if (result.status === 'unauthorized') {
      await invalidateExpiredSession(currentSession);
      return false;
    }
    if (result.status === 'forbidden') {
      setError('You no longer have permission to acknowledge this alert.');
      return false;
    }
    if (result.status === 'retryable-error') {
      setError('The acknowledgement could not be confirmed. Retry safely when connected.');
      return false;
    }
    if (result.status === 'rejected') {
      setError('The alert changed before acknowledgement. Refresh its current state and retry.');
      return false;
    }
    if (result.status === 'local-error') {
      const message =
        result.reason === 'namespace-full'
          ? 'Too many acknowledgements await confirmation on this device. Reconnect before acknowledging more.'
          : 'Protected acknowledgement state is unavailable on this device. No alert change was sent.';
      setError(message);
      return false;
    }
    if (result.status === 'pending-confirmation') {
      setNotice('Acknowledgement submitted. Confirming the authoritative alert state...');
      const confirmed = await confirmAcknowledgementFromDetail(currentSession, result.alertId);
      if (!confirmed) {
        setNotice('Acknowledgement submitted; authoritative confirmation is still pending.');
        return false;
      }
    } else {
      setNotice('Alert acknowledged.');
    }
    return !route || sameDetailRoute(detailRouteRef.current, route);
  }

  async function confirmAcknowledgementFromDetail(currentSession: AuthSession, alertId: string) {
    const detail = await dependencies.api.getAlertDetail(currentSession, alertId);
    if (!sameSessionScope(activeSessionRef.current, currentSession)) return false;
    if (!detail.ok) {
      if (await handleTerminalSessionError(detail.error, currentSession)) return false;
      if (detail.error.status === 403) {
        setError('The alert was submitted, but you no longer have access to its current state.');
      }
      return false;
    }
    const authority = alertAcknowledgementAuthority(currentSession);
    if (!authority) return false;
    const confirmation = await alertAcknowledgements.confirmTerminalReceipt(
      authority,
      alertId,
      detail.data,
    );
    if (confirmation.status === 'acknowledged') {
      setNotice('Alert acknowledged.');
      return true;
    }
    if (confirmation.status === 'local-error') {
      setError('The alert is current, but its protected retry state could not be cleared.');
    }
    return false;
  }

  async function inspectResource(
    kind: DetailKind,
    id: string,
    returnUtility: UtilityRoute | null = null,
    returnDetail: DetailRoute | null = null,
  ) {
    const normalizedId = id.trim();
    if (!session || !normalizedId) return;
    const route = { kind, id: normalizedId };
    if (returnDetail) {
      detailReturnRouteRef.current = returnDetail;
    } else {
      detailReturnRouteRef.current = null;
      detailReturnUtilityRef.current = returnUtility;
    }
    detailRouteRef.current = route;
    setDetailRoute(route);
    setCameraDiagnosticsOpen(false);
    setNotice(null);
    setError(null);
    await loadDetail(route, session);
  }

  async function loadDetail(route: DetailRoute, currentSession = session) {
    if (!currentSession) return;
    const requestId = ++detailRequestRef.current;
    setDetailData(null);
    setDetailState({ status: 'loading', message: `Loading ${titleCase(route.kind)} detail` });
    const readers = {
      alert: () => dependencies.api.getAlertDetail(currentSession, route.id),
      camera: () => dependencies.api.getCameraDetail(currentSession, route.id),
      lnpr: () => dependencies.api.getLnprVisitDetail(currentSession, route.id),
      recording: () => dependencies.api.getRecordingDetail(currentSession, route.id),
    };
    try {
      const result = await readers[route.kind]();
      if (
        requestId !== detailRequestRef.current ||
        !sameSessionScope(activeSessionRef.current, currentSession) ||
        !sameDetailRoute(detailRouteRef.current, route)
      )
        return;
      if (!result.ok) {
        if (await handleTerminalSessionError(result.error, currentSession)) return;
        setDetailState(detailStateFromError(result.error));
        return;
      }

      if (route.kind === 'alert') {
        const authority = alertAcknowledgementAuthority(currentSession);
        if (authority) {
          const confirmation = await alertAcknowledgements.confirmTerminalReceipt(
            authority,
            route.id,
            result.data,
          );
          if (confirmation.status === 'local-error') {
            setError('The alert is current, but its protected retry state could not be cleared.');
          }
        }
      }

      const alertP0 =
        route.kind === 'alert'
          ? MobileAlertDetailSchema.safeParse((result.data as CanonicalAlertDetail).p0)
          : undefined;
      const recordingP0 =
        route.kind === 'recording'
          ? MobileRecordingDetailSchema.safeParse((result.data as CanonicalRecordingDetail).p0)
          : undefined;
      let detailThumbnailUri: string | undefined;
      if (alertP0?.success) {
        const reference = alertThumbnailReference(alertP0.data);
        if (reference) {
          const loaded = await thumbnailCache.load({ session: currentSession, reference });
          if (loaded.ok) detailThumbnailUri = loaded.data.uri;
        }
      } else if (recordingP0?.success) {
        const reference = recordingThumbnailReference(recordingP0.data);
        if (reference) {
          const loaded = await thumbnailCache.load({ session: currentSession, reference });
          if (loaded.ok) detailThumbnailUri = loaded.data.uri;
        }
      }
      const cameraNames = cameraNameMap(dataState);
      const authorizedAlerts =
        dataState.status === 'ready' && dataState.data.availability.alerts
          ? dataState.data.alerts
          : undefined;
      const model =
        route.kind === 'alert'
          ? {
              kind: 'alert' as const,
              model: alertP0?.success
                ? alertDetailPresentation(alertP0.data, detailThumbnailUri)
                : mapAlertDetail(result.data as CanonicalAlertDetail, cameraNames),
            }
          : route.kind === 'camera'
            ? mapCameraDetailData(result.data as CanonicalCamera, authorizedAlerts)
            : route.kind === 'lnpr'
              ? {
                  kind: 'lnpr' as const,
                  model: mapLnprDetail(result.data as CanonicalLprVisit, cameraNames),
                }
              : {
                  kind: 'recording' as const,
                  model: recordingP0?.success
                    ? recordingDetailPresentation(recordingP0.data, detailThumbnailUri)
                    : mapRecordingDetail(result.data as CanonicalRecordingDetail, cameraNames),
                };
      setDetailData(model);
      setDetailState({ status: 'ready' });
    } catch (caught) {
      if (
        requestId !== detailRequestRef.current ||
        !sameSessionScope(activeSessionRef.current, currentSession) ||
        !sameDetailRoute(detailRouteRef.current, route)
      )
        return;
      setDetailState({ status: 'error', message: errorMessage(caught) });
    }
  }

  function closeDetail() {
    const returnRoute = detailReturnRouteRef.current;
    const returnUtility = detailReturnUtilityRef.current;
    detailReturnRouteRef.current = null;
    if (!returnRoute) detailReturnUtilityRef.current = null;
    detailRequestRef.current += 1;
    lnprRequestRef.current += 1;
    detailRouteRef.current = null;
    void media.handleNavigationAway();
    liveSurfaceRequestRef.current += 1;
    setRemoteStreamUrl(undefined);
    setActiveLiveSurface(null);
    setCameraDiagnosticsOpen(false);
    resetEvidenceUi();
    releaseEvidenceAfterUnmount();
    setExportFlow(null);
    setDetailData(null);
    setDetailState({ status: 'loading' });
    setBusy(false);
    setError(null);
    if (returnRoute) {
      detailRouteRef.current = returnRoute;
      setDetailRoute(returnRoute);
      void loadDetail(returnRoute);
      return;
    }
    setDetailRoute(null);
    if (returnUtility) setUtilityRoute(returnUtility);
  }

  async function acknowledgeDetailAlert(route: DetailRoute) {
    if (!session || route.kind !== 'alert') return;
    const currentSession = session;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const result = await alertAcknowledgements.acknowledge(currentSession, route.id);
      if (!(await handleAlertAcknowledgementResult(result, currentSession, route))) return;
      await Promise.all([
        loadDetail(route, currentSession),
        loadOperationalData(currentSession, selectedSiteId),
      ]);
    } finally {
      if (sameSessionScope(activeSessionRef.current, currentSession)) setBusy(false);
    }
  }

  async function loadLnprHistory(route: DetailRoute, mode: 'open' | 'refresh' | 'more' = 'open') {
    const currentSession = session;
    const currentDetail = detailData;
    if (!currentSession || route.kind !== 'lnpr' || currentDetail?.kind !== 'lnpr') return;
    const prior = vehicleHistory?.sourceRoute.id === route.id ? vehicleHistory : null;
    if (mode === 'more' && (!prior?.hasMore || prior.loadingMore)) return;
    const page = mode === 'more' && prior ? prior.page + 1 : 1;
    const requestId = ++lnprRequestRef.current;
    setError(null);
    setVehicleHistory({
      sourceRoute: route,
      plate: currentDetail.model.plate,
      rows: mode === 'more' && prior ? prior.rows : mode === 'refresh' && prior ? prior.rows : [],
      state: mode === 'refresh' ? 'refreshing' : mode === 'more' && prior ? prior.state : 'loading',
      message: undefined,
      page: mode === 'more' && prior ? prior.page : 1,
      total: prior?.total,
      hasMore: prior?.hasMore ?? false,
      loadingMore: mode === 'more',
    });
    try {
      const result = await dependencies.api.getVehicleHistory(
        currentSession,
        currentDetail.model.id,
        { page, limit: 50, siteId: selectedSiteRef.current ?? undefined },
      );
      if (
        requestId !== lnprRequestRef.current ||
        !sameSessionScope(activeSessionRef.current, currentSession) ||
        !sameDetailRoute(detailRouteRef.current, route)
      )
        return;
      if (!result.ok) {
        if (await handleTerminalSessionError(result.error, currentSession)) return;
        const denied = result.error.status === 403;
        const offline = result.error.retryable;
        setVehicleHistory((current) =>
          current?.sourceRoute.id === route.id
            ? {
                ...current,
                state: denied ? 'denied' : offline ? 'offline' : 'error',
                message: denied
                  ? 'Your current role cannot view this vehicle history.'
                  : result.error.message,
                loadingMore: false,
              }
            : current,
        );
        return;
      }
      const totalValue = numberField(result.meta, 'total');
      const total = totalValue === undefined ? undefined : Math.max(0, Math.floor(totalValue));
      setVehicleHistory((current) => {
        if (!current || current.sourceRoute.id !== route.id) return current;
        const rows = mode === 'more' ? mergeCanonicalRows(current.rows, result.data) : result.data;
        return {
          ...current,
          rows,
          state: rows.length > 0 ? 'ready' : 'empty',
          page,
          total,
          hasMore: total === undefined ? result.data.length >= 50 : rows.length < total,
          loadingMore: false,
        };
      });
    } finally {
      if (requestId === lnprRequestRef.current) {
        setVehicleHistory((current) =>
          current?.sourceRoute.id === route.id ? { ...current, loadingMore: false } : current,
        );
      }
    }
  }

  async function escalateLnprVisit(route: DetailRoute) {
    const currentSession = session;
    if (!currentSession || route.kind !== 'lnpr') return;
    const requestId = ++lnprRequestRef.current;
    setBusy(true);
    setError(null);
    try {
      const result = await lnprTriage.triage(currentSession, route.id, {
        decision: 'escalated',
        note: 'Escalated from Veyviz mobile',
      });
      if (
        requestId !== lnprRequestRef.current ||
        !sameSessionScope(activeSessionRef.current, currentSession) ||
        !sameDetailRoute(detailRouteRef.current, route)
      )
        return;
      if (result.status === 'unauthorized') {
        await invalidateExpiredSession(currentSession);
        return;
      }
      if (result.status === 'forbidden') {
        setError('You no longer have permission to escalate this vehicle event.');
        return;
      }
      if (result.status === 'retryable-error') {
        setError('The escalation could not be confirmed. Retry safely when connected.');
        return;
      }
      if (result.status === 'rejected') {
        setError(
          'This vehicle event changed before escalation. Refresh and review its current state.',
        );
        return;
      }
      if (result.status === 'local-error') {
        setError(
          result.reason === 'namespace-full'
            ? 'Too many vehicle decisions await confirmation on this device.'
            : 'Protected decision state is unavailable. No escalation was sent.',
        );
        return;
      }
      if (result.status !== 'recorded') {
        setError('The escalation did not reach a confirmed state. Refresh and retry safely.');
        return;
      }
      setNotice(result.replayed ? 'Existing escalation confirmed.' : 'Vehicle event escalated.');
      await Promise.all([
        loadDetail(route, currentSession),
        loadOperationalData(currentSession, selectedSiteRef.current),
      ]);
    } finally {
      if (requestId === lnprRequestRef.current) setBusy(false);
    }
  }

  function confirmEscalateLnprVisit(route: DetailRoute) {
    if (busy || route.kind !== 'lnpr') return;
    Alert.alert(
      'Escalate vehicle event?',
      'This records an operator decision and creates one authoritative escalation intent.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Escalate', style: 'destructive', onPress: () => void escalateLnprVisit(route) },
      ],
    );
  }

  function navigateFromDetail(intent: CameraOperationalIntent) {
    closeDetail();
    navigateToOperationalTab(intent.tab);
    if (intent.tab === 'Recordings') {
      setRecordingSearch('');
      setRecordingCameraResourceId(intent.cameraResourceId);
    }
    if (intent.tab === 'Alerts') setAlertCameraFilter(intent.cameraResourceId);
  }

  function navigateToOperationalTab(tab: Tab) {
    if (tab === 'Live') setError(null);
    if (tab !== activeTab) tabHistoryRef.current.push(activeTab);
    const previewSurfaceHandoff =
      (activeTab === 'Dashboard' && tab === 'Live') ||
      (activeTab === 'Live' && tab === 'Dashboard');
    if (previewSurfaceHandoff) {
      const handoffOwner = `preview-surface-handoff:${activeTab}->${tab}`;
      liveGridStopArbiter.handoff(handoffOwner, (cameraResourceId) =>
        liveGridPool.stopByResourceId(cameraResourceId),
      );
      traceMobileLiveLifecycle('preview_surface_handoff_started', {
        lifecycleSource: `tab_navigation:${activeTab}->${tab}`,
        activeTab: tab,
      });
    }
    setActiveTab(tab);
  }

  function selectOperationalTab(tab: Tab) {
    setUtilityRoute(null);
    setNotice(null);
    navigateToOperationalTab(tab);
  }

  function confirmSiteSelectionExit() {
    const returnRoute = siteSelectionReturnRef.current;
    if (returnRoute && selectedSiteRef.current) {
      siteSelectionReturnRef.current = null;
      setPendingSiteId(selectedSiteRef.current);
      setStage('tabs');
      setSettingsSection('home');
      setUtilityRoute(returnRoute === 'settings' ? 'settings' : null);
      setError(null);
      return;
    }
    Alert.alert('Sign out?', 'Leaving site selection will securely sign out of this workspace.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void logout() },
    ]);
  }

  async function runMediaAction(action: () => Promise<MobileApiResult<NativeMediaActionState>>) {
    const currentSession = activeSessionRef.current;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await action();
      if (!result.ok) {
        if (currentSession && (await handleTerminalSessionError(result.error, currentSession)))
          return;
        setError(result.error.message);
        return;
      }
      setNotice(result.data.message);
    } catch {
      setError('The detail action could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  async function startFullscreenLive(identity: string) {
    const currentSession = activeSessionRef.current;
    if (!currentSession) return;
    const target = requireLiveCameraTarget(dataState, identity);
    const surface = liveSurfaceIdentity(dataState, identity, target);
    const requestId = ++liveSurfaceRequestRef.current;
    setError(null);
    setNotice(null);
    setRemoteStreamUrl(undefined);
    setActiveLiveSurface({ ...surface, sessionState: 'connecting' });
    setBusy(true);
    try {
      // Each native playback owner has a distinct compatibility lease. Keep the
      // grid owner alive until fullscreen renders its first frame so H265
      // cameras do not cold-start the H264 transcoder during the handoff.
      const result = await media.startLive(
        target,
        `mobile-fullscreen:${surface.cameraId}:${requestId}`,
      );
      if (
        requestId !== liveSurfaceRequestRef.current ||
        !sameSessionScope(activeSessionRef.current, currentSession)
      )
        return;
      if (!result.ok) {
        if (await handleTerminalSessionError(result.error, currentSession)) return;
        setRemoteStreamUrl(undefined);
        setActiveLiveSurface(null);
        setError(result.error.message);
        return;
      }
      setActiveLiveSurface((current) =>
        current?.resourceId === surface.resourceId ? { ...current, sessionState: 'live' } : current,
      );
      await stopAllLiveGrid();
      setNotice(result.data.message);
    } catch {
      if (
        requestId === liveSurfaceRequestRef.current &&
        sameSessionScope(activeSessionRef.current, currentSession)
      ) {
        setRemoteStreamUrl(undefined);
        setActiveLiveSurface(null);
        setError('The secure live session could not be started.');
      }
    } finally {
      if (requestId === liveSurfaceRequestRef.current) setBusy(false);
    }
  }

  function closeFullscreenLive(showNotice = true) {
    pausedLiveSurfaceRef.current = null;
    liveRecoveryAttemptsRef.current = 0;
    liveSurfaceRequestRef.current += 1;
    void media.handleNavigationAway();
    setRemoteStreamUrl(undefined);
    setActiveLiveSurface(null);
    if (showNotice) setNotice('Live session closed.');
  }

  function openActiveLiveHistory() {
    const surface = activeLiveSurface;
    if (!surface) return;
    setNotice(null);
    if (detailRoute) {
      navigateFromDetail({
        tab: 'Recordings',
        cameraResourceId: surface.resourceId,
        siteId: selectedSiteRef.current ?? undefined,
      });
      closeFullscreenLive(false);
      return;
    }
    setRecordingSearch('');
    setRecordingCameraResourceId(surface.resourceId);
    navigateToOperationalTab('Recordings');
    closeFullscreenLive(false);
  }

  async function openSettings() {
    const currentSession = session;
    setSettingsSection('home');
    setUtilityRoute('settings');
    setError(null);
    if (!currentSession) return;
    const result = await dependencies.api.me(currentSession);
    if (!sameSessionScope(activeSessionRef.current, currentSession)) return;
    if (result.ok) {
      setAccess(result.data);
    } else {
      if (isAuthorizationError(result.error)) {
        await invalidateExpiredSession(currentSession);
        return;
      }
      setError(result.error.message);
    }
  }

  async function persistSettings(next: MobileSettingsPreferences) {
    const currentSession = session;
    if (!currentSession) return;
    const generation = preferenceMutationGenerationRef.current;
    setBusy(true);
    setError(null);
    const operation = preferenceMutationQueueRef.current.then(async () => {
      if (
        generation !== preferenceMutationGenerationRef.current ||
        !sameSessionScope(activeSessionRef.current, currentSession)
      )
        return;
      const basePreferences = preferencesRef.current;
      const currentPushOptIn = settingsPreferencesFrom(basePreferences).backgroundPush;
      if (next.backgroundPush !== currentPushOptIn) {
        const registration = await push.authenticate(currentSession, {
          pushOptIn: next.backgroundPush,
        });
        if (
          generation !== preferenceMutationGenerationRef.current ||
          !sameSessionScope(activeSessionRef.current, currentSession)
        )
          return;
        if (!registration || !registration.ok) {
          setError(
            registration?.error.message ||
              'Background push permission or device registration was not granted.',
          );
          return;
        }
      }
      const result = await dependencies.api.updatePreferences(currentSession, {
        ...basePreferences,
        notificationPrefs: {
          ...record(basePreferences.notificationPrefs),
          ...next,
        },
      });
      if (
        generation !== preferenceMutationGenerationRef.current ||
        !sameSessionScope(activeSessionRef.current, currentSession)
      )
        return;
      if (result.ok) {
        preferencesRef.current = result.data;
        setPreferences(result.data);
        setNotice('Preferences saved for this workspace on this device.');
      } else {
        if (next.backgroundPush !== currentPushOptIn) {
          await push.authenticate(currentSession, { pushOptIn: currentPushOptIn });
        }
        if (
          generation === preferenceMutationGenerationRef.current &&
          sameSessionScope(activeSessionRef.current, currentSession)
        )
          setError(result.error.message);
      }
    });
    preferenceMutationQueueRef.current = operation.catch(() => {});
    try {
      await operation;
    } catch (caught) {
      if (
        generation === preferenceMutationGenerationRef.current &&
        sameSessionScope(activeSessionRef.current, currentSession)
      )
        setError(errorMessage(caught));
    } finally {
      if (
        generation === preferenceMutationGenerationRef.current &&
        sameSessionScope(activeSessionRef.current, currentSession)
      )
        setBusy(false);
    }
  }
  async function clearLocalCache() {
    siteRequestRef.current += 1;
    setBusy(true);
    setError(null);
    try {
      await Promise.all([
        dependencies.sessions.clearCachedMetadata(),
        evidenceMedia.clear(),
        media.handleNavigationAway(),
      ]);
      setNotice('Workspace site metadata and protected temporary media were cleared.');
    } catch (caught) {
      setError(`Local cache could not be fully cleared. ${errorMessage(caught)}`);
    } finally {
      setBusy(false);
    }
  }

  async function signOutOtherSessions() {
    const currentSession = session;
    if (!currentSession) return;
    setBusy(true);
    setError(null);
    try {
      const result = await dependencies.api.logoutAll(currentSession, true);
      if (!sameSessionScope(activeSessionRef.current, currentSession)) return;
      if (result.ok) {
        setNotice('Other sessions were signed out.');
        return;
      }
      if (await handleTerminalSessionError(result.error, currentSession)) return;
      setError(result.error.message);
    } catch (caught) {
      if (sameSessionScope(activeSessionRef.current, currentSession)) {
        setError(errorMessage(caught));
      }
    } finally {
      if (sameSessionScope(activeSessionRef.current, currentSession)) setBusy(false);
    }
  }

  async function signOutAllSessions() {
    const currentSession = session;
    if (!currentSession) return;
    setBusy(true);
    setError(null);
    cancelPendingAuthUi();
    await purgeMutationAuthority(currentSession);
    const authority = await dependencies.sessions.clearLocalAuthorityForLogout();
    const sessionToRevoke = authority.session ?? currentSession;
    resetTenantScopedUiState();
    activeSessionRef.current = null;
    setSession(null);
    setNotice(null);
    setError(null);
    setStage('discovery');
    setBusy(false);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const outcomes = await Promise.allSettled([
      media.clearSession(),
      stopAllLiveGrid(),
      evidenceMedia.clear(),
      push.logout(sessionToRevoke),
      dependencies.api.logoutAll(sessionToRevoke, false),
    ]);
    const remoteRevocation = outcomes[4];
    if (
      remoteRevocation.status === 'rejected' ||
      (remoteRevocation.status === 'fulfilled' && !remoteRevocation.value.ok)
    ) {
      setError(
        'Signed out securely on this device. Revocation of other sessions is still pending; sign in and retry when connected.',
      );
    }
  }

  async function loadNotifications(
    mode: 'initial' | 'refresh' | 'more' = 'initial',
    expectedSession: AuthSession | null = activeSessionRef.current,
  ) {
    if (!expectedSession) return;
    const cursor = mode === 'more' ? notificationCenter.nextCursor : undefined;
    if (mode === 'more' && !cursor) return;
    const requestId = ++notificationRequestRef.current;
    setNotificationCenter((current) => ({
      ...current,
      status:
        current.rows.length === 0 && mode !== 'more'
          ? 'loading'
          : mode === 'more'
            ? current.status
            : 'refreshing',
      loadingMore: mode === 'more',
      message: undefined,
    }));
    try {
      const result = await dependencies.api.listNotifications(expectedSession, {
        cursor,
        limit: 25,
      });
      if (
        requestId !== notificationRequestRef.current ||
        !sameSessionScope(activeSessionRef.current, expectedSession)
      )
        return;
      if (!result.ok) {
        if (await handleTerminalSessionError(result.error, expectedSession)) return;
        setNotificationCenter((current) => ({
          ...current,
          status:
            current.rows.length > 0 ? 'partial' : result.error.retryable ? 'offline' : 'error',
          loadingMore: false,
          message: result.error.message,
        }));
        return;
      }
      const rows = mapMobileNotifications(result.data);
      const nextCursor = stringField(result.meta, 'nextCursor');
      setNotificationCenter((current) => ({
        status: 'ready',
        rows: mode === 'more' ? mergeNotificationRows(current.rows, rows) : rows,
        nextCursor,
        loadingMore: false,
      }));
    } catch (caught) {
      if (
        requestId !== notificationRequestRef.current ||
        !sameSessionScope(activeSessionRef.current, expectedSession)
      )
        return;
      setNotificationCenter((current) => ({
        ...current,
        status: current.rows.length > 0 ? 'partial' : 'error',
        loadingMore: false,
        message: errorMessage(caught),
      }));
    }
  }

  function openNotificationCenter() {
    setUtilityRoute('notifications');
    void loadNotifications(notificationCenter.rows.length > 0 ? 'refresh' : 'initial');
  }

  async function markNotificationIdsRead(ids: readonly string[]) {
    const currentSession = activeSessionRef.current;
    const normalized = Array.from(new Set(ids.filter(Boolean))).slice(0, 100);
    if (!currentSession || normalized.length === 0) return false;
    try {
      const result = await dependencies.api.markNotificationsRead(currentSession, normalized);
      if (!sameSessionScope(activeSessionRef.current, currentSession)) return false;
      if (!result.ok) {
        if (await handleTerminalSessionError(result.error, currentSession)) return false;
        setNotificationCenter((current) => ({
          ...current,
          status: current.rows.length > 0 ? 'partial' : 'error',
          message: result.error.message,
        }));
        return false;
      }
      const readIds = new Set(normalized);
      setNotificationCenter((current) => ({
        ...current,
        rows: current.rows.map((row) => (readIds.has(row.id) ? { ...row, read: true } : row)),
      }));
      return true;
    } catch (caught) {
      if (sameSessionScope(activeSessionRef.current, currentSession))
        setError(errorMessage(caught));
      return false;
    }
  }

  async function markAllNotificationsRead() {
    const currentSession = activeSessionRef.current;
    if (!currentSession) return;
    const cutoff = new Date().toISOString();
    const requestId = ++notificationRequestRef.current;
    setNotificationCenter((current) => ({
      ...current,
      status: current.rows.length > 0 ? 'refreshing' : 'loading',
      loadingMore: false,
      message: undefined,
    }));
    try {
      const result = await dependencies.api.markAllNotificationsRead(currentSession, cutoff);
      if (
        requestId !== notificationRequestRef.current ||
        !sameSessionScope(activeSessionRef.current, currentSession)
      )
        return;
      if (!result.ok) {
        if (await handleTerminalSessionError(result.error, currentSession)) return;
        setNotificationCenter((current) => ({
          ...current,
          status: current.rows.length > 0 ? 'partial' : 'error',
          loadingMore: false,
          message: result.error.message,
        }));
        return;
      }
      await loadNotifications('refresh', currentSession);
    } catch (caught) {
      if (
        requestId === notificationRequestRef.current &&
        sameSessionScope(activeSessionRef.current, currentSession)
      ) {
        setNotificationCenter((current) => ({
          ...current,
          status: current.rows.length > 0 ? 'partial' : 'error',
          loadingMore: false,
          message: errorMessage(caught),
        }));
      }
    }
  }

  function handleNotificationTapResult(result: NativeNotificationTapResult) {
    if (result.status === 'deferred') {
      setNotificationResolver({
        notificationId: result.notificationId,
        state: 'deferred-auth',
      });
      return;
    }
    if (result.status === 'site-switch-required') {
      setNotificationResolver({
        notificationId: result.notificationId,
        state: 'site-switch-required',
        target: result.target,
        message:
          'This notification belongs to another authorized site. Confirm the site change to continue.',
      });
      return;
    }
    if (result.status === 'ignored') {
      if (result.reason === 'cross-tenant-target') {
        setNotificationResolver((current) => ({
          notificationId: current?.notificationId ?? 'protected-notification',
          notification: current?.notification,
          state: 'wrong-tenant',
          message: 'This notification belongs to a different workspace.',
        }));
      }
      return;
    }
    if (result.status === 'error') {
      setNotificationResolver({
        notificationId: result.notificationId,
        state: notificationResolverStateFromError(result.error),
        message: result.error.message,
      });
      return;
    }
    if (result.status === 'resolved') {
      setNotificationResolver(null);
      void markNotificationIdsRead([result.notificationId]);
      return;
    }
    if (result.status === 'informational') {
      setNotificationResolver(null);
      setNotice('The current report delivery status is shown in notification history.');
      void markNotificationIdsRead([result.notificationId]);
    }
  }

  function cancelNotificationResolution() {
    notificationResolveRequestRef.current += 1;
    pendingNavigationOriginRef.current = null;
    void notificationTap.clearDeferredTap();
    setNotificationResolver(null);
  }

  function retryNotificationResolution() {
    if (!notificationResolver) return;
    void push.handleIntent({ notificationId: notificationResolver.notificationId }, 'warm');
  }

  async function confirmNotificationSiteSwitch() {
    const current = notificationResolver;
    const currentSession = activeSessionRef.current;
    const targetSiteId = current?.target?.siteId?.trim();
    if (!current || current.state !== 'site-switch-required' || !currentSession || !targetSiteId) {
      setNotificationResolver((route) =>
        route
          ? {
              ...route,
              state: 'unavailable',
              message: 'The authorized destination is unavailable.',
            }
          : null,
      );
      return;
    }
    if (!sites.some((site) => site.id === targetSiteId)) {
      void notificationTap.clearDeferredTap();
      setNotificationResolver({
        ...current,
        state: 'denied',
        message: 'Your current account is not authorized for the notification site.',
      });
      return;
    }
    setBusy(true);
    setNotificationResolver({ ...current, state: 'resolving' });
    try {
      const selection = await dependencies.api.selectSite(currentSession, targetSiteId);
      if (!sameSessionScope(activeSessionRef.current, currentSession)) return;
      if (!selection.ok) {
        setNotificationResolver({
          ...current,
          state: notificationResolverStateFromError(selection.error),
          message: selection.error.message,
        });
        return;
      }
      await invalidateProtectedOperationalState();
      if (!sameSessionScope(activeSessionRef.current, currentSession)) return;
      selectedSiteRef.current = targetSiteId;
      setSelectedSiteId(targetSiteId);
      setPendingSiteId(targetSiteId);
      tabHistoryRef.current = [];
      setActiveTab('Dashboard');
      setStage('tabs');
      const loaded = await loadOperationalData(currentSession, targetSiteId);
      if (!loaded) {
        setNotificationResolver({
          ...current,
          state: 'retryable-error',
          message: 'The site changed, but its operational data could not be loaded. Retry safely.',
        });
        return;
      }
      await push.resumeAfterSiteSwitch(currentSession, targetSiteId);
    } catch (caught) {
      if (sameSessionScope(activeSessionRef.current, currentSession)) {
        setNotificationResolver({
          ...current,
          state: 'retryable-error',
          message: errorMessage(caught),
        });
      }
    } finally {
      if (sameSessionScope(activeSessionRef.current, currentSession)) setBusy(false);
    }
  }

  async function openNotification(notification: NotificationRow) {
    setNotificationResolver({ notificationId: notification.id, notification, state: 'resolving' });
    pendingNavigationOriginRef.current = 'notifications';
    await push.handleIntent({ notificationId: notification.id }, 'warm');
  }

  async function runEvidenceAction(action: 'download' | 'share') {
    if (!session || detailData?.kind !== 'alert') return;
    const currentSession = session;
    const alertId = detailData.model.id;
    const requestId = detailRequestRef.current;
    setBusy(true);
    setError(null);
    try {
      const result = await evidenceMedia[action]({
        session: currentSession,
        alertId,
      });
      if (
        requestId !== detailRequestRef.current ||
        !sameSessionScope(activeSessionRef.current, currentSession) ||
        detailData?.kind !== 'alert' ||
        detailData.model.id !== alertId
      )
        return;
      if (result.ok) {
        setNotice(
          result.data.status === 'downloaded'
            ? 'Evidence downloaded to protected temporary storage.'
            : result.data.status === 'shared'
              ? 'Evidence was handed to the device share sheet.'
              : 'Evidence download is unavailable on this device.',
        );
      } else {
        if (await handleTerminalSessionError(result.error, currentSession)) return;
        setError(
          result.error.status === 403
            ? 'You no longer have permission to use this alert evidence.'
            : result.error.message,
        );
      }
    } finally {
      if (requestId === detailRequestRef.current) setBusy(false);
    }
  }

  async function openEvidenceViewer() {
    if (!session) return;
    const target = evidenceTargetFromDetail(detailData);
    if (!target) return;
    const currentSession = session;
    const requestId = ++evidenceRequestRef.current;
    setEvidenceOpen(true);
    setEvidenceTarget(target);
    setEvidencePreviewUri(undefined);
    setEvidencePreviewState(target.hasPreview ? 'authorizing' : 'unavailable');
    setEvidenceClipSource(undefined);
    setEvidenceClipState('idle');
    setEvidenceClipError(undefined);
    if (!target.hasPreview) return;
    setBusy(true);
    try {
      const result = await evidenceMedia.loadPreview({
        session: currentSession,
        alertId: target.alertId,
        onProgress: (stage) => setEvidencePreviewState(evidenceStateFromProgress(stage)),
      });
      if (
        requestId !== evidenceRequestRef.current ||
        !sameSessionScope(activeSessionRef.current, currentSession)
      )
        return;
      if (result.ok) {
        setEvidencePreviewUri(result.data.uri);
        setEvidencePreviewState('ready');
      } else {
        if (await handleTerminalSessionError(result.error, currentSession)) return;
        setEvidencePreviewState(
          result.error.status === 403 || result.error.status === 404 ? 'unavailable' : 'error',
        );
        setError(
          result.error.status === 403
            ? 'You no longer have permission to view this alert evidence.'
            : result.error.message,
        );
      }
    } finally {
      if (requestId === evidenceRequestRef.current) setBusy(false);
    }
  }

  async function playEvidenceClip() {
    if (!session || !evidenceTarget?.hasClip) return;
    const currentSession = session;
    const target = evidenceTarget;
    const requestId = ++evidenceRequestRef.current;
    setEvidenceClipSource(undefined);
    setEvidenceClipState('authorizing');
    setEvidenceClipError(undefined);
    setBusy(true);
    setError(null);
    try {
      const result = await evidenceMedia.prepareClipPlayback({
        session: currentSession,
        alertId: target.alertId,
        onProgress: (stage) => setEvidenceClipState(evidenceStateFromProgress(stage)),
      });
      if (
        requestId !== evidenceRequestRef.current ||
        !sameSessionScope(activeSessionRef.current, currentSession) ||
        !evidenceOpen
      )
        return;
      if (result.ok) {
        setEvidenceClipSource(result.data.source);
        setEvidenceClipState('ready');
        return;
      }
      if (await handleTerminalSessionError(result.error, currentSession)) return;
      const denied = result.error.status === 403;
      const unavailable = denied || result.error.status === 404;
      setEvidenceClipState(unavailable ? 'unavailable' : 'error');
      setEvidenceClipError(
        denied
          ? 'You no longer have permission to play this alert evidence.'
          : result.error.message,
      );
    } finally {
      if (requestId === evidenceRequestRef.current) setBusy(false);
    }
  }

  function handleEvidencePlaybackError(message: string) {
    setEvidenceClipSource(undefined);
    setEvidenceClipState('error');
    setEvidenceClipError(message);
    releaseEvidenceAfterUnmount();
  }

  function closeEvidenceViewer() {
    void unmountAndClearEvidence();
  }

  async function openEvidenceLive(cameraId: string) {
    await unmountAndClearEvidence();
    await startFullscreenLive(cameraId);
  }

  function openExportFlow() {
    if (detailRoute?.kind !== 'recording' || detailData?.kind !== 'recording') return;
    setExportFlow({
      recordingId: detailRoute.id,
      recordingTitle: detailData.model.title,
      cameraLabel: detailData.model.cameraLabel,
      status: 'setup',
      progressPercent: 0,
      pollAttempts: 0,
    });
  }

  async function initiateExportFlow() {
    if (!exportFlow) return;
    const current = {
      ...exportFlow,
      status: 'queued' as const,
      pollStartedAtMs: Date.now(),
      pollAttempts: 0,
    };
    setExportFlow(current);
    await refreshExportFlow(true, current);
  }

  async function refreshExportFlow(showBusy = false, flow = exportFlow) {
    const currentSession = session;
    let current = flow;
    if (!currentSession || !current || exportPollingRef.current) return;
    let pollStartedAtMs = current.pollStartedAtMs ?? Date.now();
    if (
      current.pollAttempts >= EXPORT_POLL_MAX_ATTEMPTS ||
      Date.now() - pollStartedAtMs >= EXPORT_POLL_MAX_DURATION_MS
    ) {
      if (showBusy) {
        pollStartedAtMs = Date.now();
        current = { ...current, pollStartedAtMs, pollAttempts: 0 };
      } else {
        setExportFlow({
          ...current,
          status: 'monitoring_paused',
          message:
            'Automatic status checks paused. The server export may still be running; check again to re-authorize its current state.',
        });
        return;
      }
    }
    exportPollingRef.current = true;
    const requestId = ++exportRequestRef.current;
    if (showBusy) setBusy(true);
    try {
      const result = await media.exportOrDownloadRecording(current.recordingId);
      if (
        requestId !== exportRequestRef.current ||
        !sameSessionScope(activeSessionRef.current, currentSession)
      )
        return;
      if (result.ok) {
        const action = result.data;
        const status: ExportFlow['status'] =
          action.status === 'downloaded'
            ? 'downloaded'
            : action.status === 'shared'
              ? 'shared'
              : action.status === 'exporting'
                ? action.phase === 'running'
                  ? 'running'
                  : 'queued'
                : current.status;
        setExportFlow({
          ...current,
          status,
          pollStartedAtMs,
          pollAttempts: current.pollAttempts + 1,
          progressPercent: action.progressPercent ?? current.progressPercent,
          message: action.message,
          fileName: action.fileName ?? current.fileName,
        });
      } else {
        if (await handleTerminalSessionError(result.error, currentSession)) return;
        const status: ExportFlow['status'] = result.error.retryable
          ? 'monitoring_paused'
          : 'failed';
        setExportFlow({ ...current, status, message: result.error.message });
        if (!result.error.retryable) setError(result.error.message);
      }
    } catch {
      if (
        requestId === exportRequestRef.current &&
        sameSessionScope(activeSessionRef.current, currentSession)
      ) {
        const message =
          'Status monitoring paused because the export service could not be reached. The server job was not cancelled.';
        setExportFlow({ ...current, status: 'monitoring_paused', message });
      }
    } finally {
      if (
        showBusy &&
        requestId === exportRequestRef.current &&
        sameSessionScope(activeSessionRef.current, currentSession)
      )
        setBusy(false);
      if (requestId === exportRequestRef.current) exportPollingRef.current = false;
    }
  }

  function closeExportFlow() {
    exportRequestRef.current += 1;
    exportPollingRef.current = false;
    setBusy(false);
    setExportFlow(null);
  }

  async function shareExportFlow() {
    const currentSession = session;
    const currentFlow = exportFlow;
    if (!currentSession || !currentFlow) return;
    const requestId = ++exportRequestRef.current;
    setBusy(true);
    try {
      const result = await media.shareRecording(currentFlow.recordingId);
      if (
        requestId !== exportRequestRef.current ||
        !sameSessionScope(activeSessionRef.current, currentSession)
      )
        return;
      if (result.ok) {
        setExportFlow({
          ...currentFlow,
          status: result.data.status === 'shared' ? 'shared' : currentFlow.status,
          message: result.data.message,
          fileName: result.data.fileName ?? currentFlow.fileName,
        });
        setNotice(result.data.message);
      } else {
        if (await handleTerminalSessionError(result.error, currentSession)) return;
        setError(result.error.message);
      }
    } finally {
      if (requestId === exportRequestRef.current) setBusy(false);
    }
  }
  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (remoteStreamUrl) {
        closeFullscreenLive();
        return true;
      }
      if (recordingPlaybackSource) {
        void media.handleNavigationAway();
        setRecordingPlaybackSource(undefined);
        setNotice('Recording playback closed.');
        return true;
      }
      if (filterSheetOpen) {
        setFilterSheetOpen(false);
        return true;
      }
      if (notificationResolver) {
        cancelNotificationResolution();
        return true;
      }
      if (evidenceOpen) {
        closeEvidenceViewer();
        return true;
      }
      if (exportFlow && session) {
        closeExportFlow();
        return true;
      }
      if (cameraDiagnosticsOpen) {
        setCameraDiagnosticsOpen(false);
        setError(null);
        return true;
      }
      if (vehicleHistory) {
        setVehicleHistory(null);
        setError(null);
        return true;
      }
      if (detailRoute) {
        closeDetail();
        return true;
      }
      if (utilityRoute === 'settings' && settingsSection !== 'home') {
        setSettingsSection('home');
        return true;
      }
      if (utilityRoute) {
        setUtilityRoute(null);
        return true;
      }
      if (stage === 'auth' && authRequestInFlightRef.current) {
        setNotice('Authentication is in progress.');
        return true;
      }
      if (stage === 'auth') {
        cancelPendingAuthRequest();
        setTenant(null);
        setStage('discovery');
        return true;
      }
      if (stage === 'session-expired') {
        setStage('discovery');
        return true;
      }
      if (stage === 'sites') {
        confirmSiteSelectionExit();
        return true;
      }
      if (stage === 'discovery' && discoveryMode === 'organization') {
        discoveryRequestGenerationRef.current += 1;
        setBusy(false);
        setDiscoveryMode('email');
        setDiscoveryValue('');
        setDiscoveredTenants([]);
        setSelectedDiscoveredTenantId(null);
        setError(null);
        setNotice(null);
        return true;
      }
      if (stage === 'tabs' && (activeTab !== 'Dashboard' || tabHistoryRef.current.length > 0)) {
        setActiveTab(tabHistoryRef.current.pop() ?? 'Dashboard');
        return true;
      }

      // Android may exit only from a true root: discovery or the Dashboard tab.
      return false;
    });

    return () => subscription.remove();
  }, [
    activeTab,
    cameraDiagnosticsOpen,
    detailRoute,
    discoveryMode,
    evidenceOpen,
    exportFlow,
    filterSheetOpen,
    notificationResolver,
    recordingPlaybackSource,
    remoteStreamUrl,
    settingsSection,
    stage,
    utilityRoute,
    vehicleHistory,
  ]);

  if (stage === 'bootstrap') {
    return <NativeStateView title="Restoring secure session" loading />;
  }

  if (stage === 'session-expired') {
    return (
      <FailureStateScreen
        kind="session-expired"
        primaryAction={{
          label: 'Sign in again',
          intent: 'sign-in',
          onPress: () => setStage('discovery'),
        }}
      />
    );
  }

  if (stage === 'discovery') {
    return (
      <ScreenWithNotice
        notice={
          discoveryMode === 'organization'
            ? 'Organization code mode: enter the code in the workspace field, then continue.'
            : notice
        }
      >
        <TenantDiscoveryScreen
          email={discoveryValue}
          errorMessage={error}
          mode={discoveryMode}
          onEmailChange={(value) => {
            discoveryRequestGenerationRef.current += 1;
            setBusy(false);
            setDiscoveryValue(value);
            setDiscoveredTenants([]);
            setSelectedDiscoveredTenantId(null);
            setError(null);
            setNotice(null);
          }}
          onContinue={() => void approveDiscovery()}
          onPrivacy={() => void openProductPage('/en/legal/docs?document=privacy_policy')}
          onSelectWorkspace={setSelectedDiscoveredTenantId}
          onTerms={() => void openProductPage('/en/legal/docs?document=terms_and_conditions')}
          onUseOrganizationCode={() => {
            discoveryRequestGenerationRef.current += 1;
            setBusy(false);
            setDiscoveryMode((current) => (current === 'email' ? 'organization' : 'email'));
            setDiscoveryValue('');
            setDiscoveredTenants([]);
            setSelectedDiscoveredTenantId(null);
            setError(null);
          }}
          selectedWorkspaceId={selectedDiscoveredTenantId}
          submitting={busy}
          workspaces={discoveredTenants.map(({ tenantId, label }) => ({ tenantId, label }))}
        />
        {busy ? <BusyOverlay /> : null}
      </ScreenWithNotice>
    );
  }

  if (stage === 'auth') {
    return (
      <ScreenWithNotice error={error} notice={tenant ? `Workspace: ${tenant.label}` : notice}>
        <AuthScreen
          authorizationKey={authorizationKey}
          onBack={changeWorkspaceFromAuth}
          onAuthorizationKeyChange={setAuthorizationKey}
          onOperatorIdChange={setOperatorId}
          onSignIn={() => void signInWithCredentials()}
          operatorId={operatorId}
          onTerms={() => void openProductPage('/en/legal/docs?document=terms_and_conditions')}
          onPrivacy={() => void openProductPage('/en/legal/docs?document=privacy_policy')}
          submitting={busy}
        />
      </ScreenWithNotice>
    );
  }

  if (stage === 'sites') {
    if (busy && sites.length === 0)
      return <NativeStateView title="Loading authorized sites" loading />;
    if (error && sites.length === 0) {
      return (
        <NativeStateView
          actionLabel="Retry"
          message={error}
          onAction={() => session && void loadSites(session)}
          onSecondaryAction={() => void logout()}
          secondaryActionLabel="Log out"
          title="Sites unavailable"
        />
      );
    }
    return (
      <ScreenWithNotice error={error} notice={siteSelectionNotice(sites, notice)}>
        <SiteSelectionScreen
          northCampusExpanded={northExpanded}
          onBack={confirmSiteSelectionExit}
          onEnterDashboard={() => void enterSelectedSite()}
          onHelp={() => setNotice('Select an authorized site, then enter the dashboard.')}
          onNorthCampusExpandedChange={setNorthExpanded}
          onSearchQueryChange={setSearchQuery}
          onSelectSite={setPendingSiteId}
          onTenantExpandedChange={setTenantExpanded}
          onWestRimExpandedChange={setWestExpanded}
          organizationName="Authorized Sites"
          searchQuery={searchQuery}
          selectedSiteId={pendingSiteId}
          sites={mapSiteSelectionSites(sites)}
          tenantExpanded={tenantExpanded}
          tenantName={tenant?.label}
          westRimExpanded={westExpanded}
        />
        {busy ? <BusyOverlay /> : null}
      </ScreenWithNotice>
    );
  }

  if (notificationResolver && session) {
    return (
      <ScreenWithNotice error={error} notice={notice}>
        <NotificationResolverScreen
          message={notificationResolver.message}
          notification={notificationResolver.notification}
          onCancel={cancelNotificationResolution}
          onRetry={
            notificationResolverCanRetry(notificationResolver.state)
              ? retryNotificationResolution
              : undefined
          }
          onSwitchSite={
            notificationResolver.state === 'site-switch-required'
              ? () => void confirmNotificationSiteSwitch()
              : undefined
          }
          state={notificationResolver.state}
        />
      </ScreenWithNotice>
    );
  }

  if (exportFlow) {
    return (
      <ScreenWithNotice error={error} notice={notice}>
        <ExportWorkflowScreen
          busy={busy}
          cameraLabel={exportFlow.cameraLabel}
          fileName={exportFlow.fileName}
          message={exportFlow.message}
          onBack={closeExportFlow}
          onDownloadAgain={() => void refreshExportFlow(true)}
          onInitiate={() => void initiateExportFlow()}
          onRefresh={() => void refreshExportFlow(true)}
          onShare={() => void shareExportFlow()}
          progressPercent={exportFlow.progressPercent}
          recordingId={exportFlow.recordingId}
          recordingTitle={exportFlow.recordingTitle}
          status={exportFlow.status}
        />
        {busy ? <BusyOverlay /> : null}
      </ScreenWithNotice>
    );
  }

  if (evidenceOpen && evidenceTarget) {
    const alert = evidenceTarget;
    return (
      <ScreenWithNotice error={error} notice={notice}>
        <EvidenceViewerScreen
          busy={busy}
          evidence={{
            alertId: alert.alertId,
            cameraId: alert.cameraId,
            hasClip: alert.hasClip,
            hasPreview: alert.hasPreview,
            location: alert.location,
            occurredAt: alert.occurredAt,
            severity: alert.severity,
            timeline: alert.timeline,
            title: alert.title,
          }}
          onBack={() => {
            closeEvidenceViewer();
          }}
          clipErrorMessage={evidenceClipError}
          clipSource={evidenceClipSource}
          clipState={evidenceClipState}
          onDownload={alert.hasClip ? () => void runEvidenceAction('download') : undefined}
          onPlayClip={alert.hasClip ? () => void playEvidenceClip() : undefined}
          onPlaybackError={handleEvidencePlaybackError}
          onShare={alert.hasClip ? () => void runEvidenceAction('share') : undefined}
          onOpenLive={
            alert.cameraId ? () => void openEvidenceLive(alert.cameraId as string) : undefined
          }
          onOpenRecordings={
            alert.recordingIntent
              ? () =>
                  navigateFromDetail({
                    tab: 'Recordings',
                    cameraResourceId: alert.recordingIntent!.cameraResourceId,
                    siteId: selectedSiteRef.current ?? undefined,
                    from: alert.recordingIntent!.from,
                    to: alert.recordingIntent!.to,
                  })
              : undefined
          }
          previewState={evidencePreviewState}
          previewUri={evidencePreviewUri}
        />
        {activeLiveSurface ? (
          <NativeLiveVideoSurface
            cameraLabel={activeLiveSurface?.cameraLabel}
            locationLabel={activeLiveSurface?.locationLabel}
            onClose={closeFullscreenLive}
            onOpenHistory={activeLiveSurface ? openActiveLiveHistory : undefined}
            qualityLabel={activeLiveSurface?.qualityLabel}
            sessionState={activeLiveSurface?.sessionState ?? 'connecting'}
            statusLabel={activeLiveSurface?.statusLabel}
            streamUrl={remoteStreamUrl}
          />
        ) : null}
        {busy ? <BusyOverlay /> : null}
      </ScreenWithNotice>
    );
  }

  if (vehicleHistory && detailRoute?.kind === 'lnpr') {
    const historyRoute = vehicleHistory.sourceRoute;
    const sightings = mapVehicleHistorySightings(vehicleHistory.rows, cameraNameMap(dataState));
    return (
      <ScreenWithNotice error={error} notice={notice}>
        <VehicleHistoryScreen
          hasMore={vehicleHistory.hasMore}
          loadingMore={vehicleHistory.loadingMore}
          onBack={() => {
            setVehicleHistory(null);
            setError(null);
          }}
          onLoadMore={
            vehicleHistory.hasMore ? () => void loadLnprHistory(historyRoute, 'more') : undefined
          }
          onOpenSighting={(sighting) => {
            setVehicleHistory(null);
            void inspectResource('lnpr', sighting.id, null, historyRoute);
          }}
          onRefresh={() => void loadLnprHistory(historyRoute, 'refresh')}
          onRetry={() => void loadLnprHistory(historyRoute, 'refresh')}
          plate={vehicleHistory.plate}
          resultState={vehicleHistory.state}
          scopeLabel={
            sites.find((site) => site.id === selectedSiteId)?.name ||
            selectedSiteId ||
            'Selected site'
          }
          sightings={sightings}
          stateMessage={vehicleHistory.message}
          totalCount={vehicleHistory.total}
        />
      </ScreenWithNotice>
    );
  }

  if (detailRoute) {
    return (
      <ScreenWithNotice error={error} notice={notice}>
        {cameraDiagnosticsOpen && detailRoute.kind === 'camera' ? (
          <CameraDiagnosticsScreen
            diagnostics={detailData?.kind === 'camera' ? detailData.diagnostics : undefined}
            onBack={() => {
              setCameraDiagnosticsOpen(false);
              setError(null);
            }}
            onRetry={() => void loadDetail(detailRoute)}
            refreshing={busy}
            state={detailState}
          />
        ) : (
          renderDetailRoute({
            route: detailRoute,
            state: detailState,
            data: detailData,
            onBack: closeDetail,
            onRetry: () => void loadDetail(detailRoute),
            onAcknowledgeAlert: hasAccessPermission(access, 'alerts.alerts.write')
              ? () => confirmDetailAlertAcknowledgement(detailRoute)
              : undefined,
            onReviewEvidence: () => void openEvidenceViewer(),
            onNavigate: navigateFromDetail,
            onOpenCameraAlert: (alertId) => {
              if (detailRoute.kind !== 'camera') return;
              void inspectResource('alert', alertId, null, detailRoute);
            },
            onOpenLive: () => {
              if (detailRoute.kind !== 'camera') return;
              void startFullscreenLive(detailRoute.id);
            },
            onPlayRecording: () => {
              if (detailRoute.kind !== 'recording') return;
              void runMediaAction(() => media.prepareRecordingPlayback(detailRoute.id));
            },
            onExportRecording: hasAccessPermission(access, 'recording.signed_urls.export')
              ? () => {
                  if (detailRoute.kind !== 'recording') return;
                  openExportFlow();
                }
              : undefined,
            onLoadLnprHistory: () => void loadLnprHistory(detailRoute),
            onEscalateLnpr:
              detailRoute.kind === 'lnpr' && hasAccessPermission(access, 'lpr.visits.annotate')
                ? () => confirmEscalateLnprVisit(detailRoute)
                : undefined,
            onOpenLnprLive: () => {
              if (
                detailRoute.kind !== 'lnpr' ||
                detailData?.kind !== 'lnpr' ||
                !detailData.model.cameraId
              )
                return;
              void startFullscreenLive(detailData.model.cameraId);
            },
          })
        )}
        {activeLiveSurface ? (
          <NativeLiveVideoSurface
            cameraLabel={activeLiveSurface?.cameraLabel}
            locationLabel={activeLiveSurface?.locationLabel}
            onClose={closeFullscreenLive}
            onOpenHistory={activeLiveSurface ? openActiveLiveHistory : undefined}
            qualityLabel={activeLiveSurface?.qualityLabel}
            sessionState={activeLiveSurface?.sessionState ?? 'connecting'}
            statusLabel={activeLiveSurface?.statusLabel}
            streamUrl={remoteStreamUrl}
          />
        ) : null}
        {recordingPlaybackSource && detailRoute.kind === 'recording' ? (
          <NativeRecordingVideoSurface
            onClose={() => {
              void media.handleNavigationAway();
              setRecordingPlaybackSource(undefined);
              setNotice('Recording playback closed.');
            }}
            onPlaybackError={(message) => {
              void media.handleNavigationAway();
              setRecordingPlaybackSource(undefined);
              setError(message);
            }}
            source={recordingPlaybackSource}
          />
        ) : null}
        {busy ? <BusyOverlay /> : null}
      </ScreenWithNotice>
    );
  }

  if (dataState.status === 'idle' || dataState.status === 'loading') {
    return <NativeStateView title="Loading operational data" loading />;
  }
  if (dataState.status === 'offline' || dataState.status === 'error') {
    return (
      <NativeStateView
        actionLabel="Retry"
        message={dataState.message}
        onAction={() => void loadOperationalData()}
        onSecondaryAction={() => void logout()}
        secondaryActionLabel="Log out"
        title={dataState.status === 'offline' ? 'Offline' : 'Unable to load data'}
      />
    );
  }
  if (dataState.status !== 'ready') {
    return <NativeStateView title="Loading operational data" loading />;
  }

  const data = dataState.data;
  const selectedSite = sites.find((site) => site.id === selectedSiteId);
  const scopeLabel = selectedSite?.name || selectedSite?.id || 'Selected site';
  const tabNotice = data.warnings.length
    ? `Some data is unavailable: ${data.warnings.join(' ')}`
    : notice;
  if (utilityRoute) {
    const utilityContent =
      utilityRoute === 'analytics' ? (
        <AnalyticsScreen
          {...mapAnalytics(data)}
          analytics={analyticsState.status === 'ready' ? analyticsState.data : undefined}
          loadMessage={analyticsState.status === 'error' ? analyticsState.message : undefined}
          loadState={analyticsState.status === 'idle' ? 'loading' : analyticsState.status}
          section={analyticsSection}
          window={analyticsWindow}
          onBack={closeAnalytics}
          onSectionChange={setAnalyticsSection}
          onWindowChange={setAnalyticsWindow}
          mobileCapabilities={analyticsCapabilitiesFrom(
            analyticsState.status === 'ready' ? analyticsState.data : undefined,
          )}
          onRetry={() => void loadAnalytics()}
          onCameraPress={(id) => {
            closeAnalytics();
            void inspectResource('camera', id, 'analytics');
          }}
          onVisitPress={(id) => {
            closeAnalytics();
            void inspectResource('lnpr', id, 'analytics');
          }}
          scopeLabel={scopeLabel}
          notificationUnreadCount={notificationCenter.rows.filter((row) => !row.read).length}
          onOpenNotifications={openNotificationCenter}
          onChangeScope={() => {
            closeAnalytics();
            void media.clearSession();
            void stopAllLiveGrid();
            siteSelectionReturnRef.current = selectedSiteRef.current ? 'tabs' : null;
            setPendingSiteId(selectedSiteRef.current);
            setStage('sites');
          }}
          onTabPress={selectOperationalTab}
        />
      ) : utilityRoute === 'notifications' ? (
        <NotificationsScreen
          hasMore={Boolean(notificationCenter.nextCursor)}
          loadingMore={notificationCenter.loadingMore}
          notifications={notificationCenter.rows}
          onBack={() => {
            notificationRequestRef.current += 1;
            setUtilityRoute(null);
          }}
          onLoadMore={() => void loadNotifications('more')}
          onMarkAllRead={() => void markAllNotificationsRead()}
          onNotificationPress={(notification) => void openNotification(notification)}
          onRefresh={() => void loadNotifications('refresh')}
          onRetry={() => void loadNotifications('refresh')}
          scopeLabel={scopeLabel}
          state={notificationCenter.status === 'idle' ? 'loading' : notificationCenter.status}
          stateMessage={notificationCenter.message}
        />
      ) : (
        <SettingsScreen
          busy={busy}
          section={settingsSection}
          onSectionChange={setSettingsSection}
          deviceLabel={`Current ${Platform.OS === 'ios' ? 'iOS' : 'Android'} device`}
          onBack={() => setUtilityRoute(null)}
          onOpenNotificationHistory={openNotificationCenter}
          onChangeSite={() => void changeAuthorizedSite()}
          onClearCache={() => void clearLocalCache()}
          onPrivacy={() => void openProductPage('/en/legal/docs?document=privacy_policy')}
          onSignOut={() => void logout()}
          onSignOutAll={() => void signOutAllSessions()}
          onSignOutOthers={() => void signOutOtherSessions()}
          onUpdatePreferences={(next) => void persistSettings(next)}
          appVersionLabel={APP_VERSION}
          liveAutoplayPreferenceAvailable
          permissionCount={effectivePermissionCount(access)}
          preferences={settingsPreferencesFrom(preferences)}
          principalType={access?.principalType ?? 'authenticated user'}
          pushAvailable={false}
          pushProviderCapability={mobilePushProviderCapability(data)}
          roles={access?.roles ?? []}
          siteLabel={scopeLabel}
          tenantLabel={tenant?.label || session?.tenantId || 'Current workspace'}
        />
      );
    return (
      <View style={styles.app}>
        <ScreenWithNotice error={error} notice={tabNotice}>
          {utilityContent}
        </ScreenWithNotice>
        {busy ? <BusyOverlay /> : null}
      </View>
    );
  }
  const tabContent = renderTab({
    activeTab,
    data,
    privateThumbnailUris,
    scopeLabel,
    lnprSearch,
    lnprDispositionFilter,
    lnprOrder,
    lnprFilterIntent,
    recordingSearch,
    recordingFilter,
    recordingCameraResourceId,
    alertSeverityFilter,
    alertSearch,
    alertStatusFilter,
    alertCategoryFilter,
    alertTimeRange,
    alertOrder,
    onTabPress: selectOperationalTab,
    onLnprSearch: setLnprSearch,
    onLnprDispositionFilter: setLnprDispositionFilter,
    onLnprOrder: setLnprOrder,
    onRefreshLnpr: () => void loadLnprResults('refresh'),
    onOpenLnprFilters: (intent) => {
      setLnprFilterIntent(intent);
      setFilterSheetOpen(true);
    },
    onOpenLnprAnalytics: () => {
      setAnalyticsSection('LNPR');
      setUtilityRoute('analytics');
    },
    onRecordingSearch: setRecordingSearch,
    onRecordingFilter: setRecordingFilter,
    onAlertSeverityFilter: (severity) => {
      setAlertSeverityFilter((current) => (current === severity ? 'all' : severity));
    },
    onAlertSearch: setAlertSearch,
    onAlertStatusFilter: setAlertStatusFilter,
    onAlertCategoryFilter: setAlertCategoryFilter,
    onAlertTimeRange: setAlertTimeRange,
    onAlertOrder: setAlertOrder,
    onRefreshAlerts: () => void loadAlertResults('refresh'),
    onAcknowledgeAlert: hasAccessPermission(access, 'alerts.alerts.write')
      ? confirmAlertAcknowledgement
      : undefined,
    onInspect: (kind, id) => void inspectResource(kind, id),
    onStartLive: (cameraId) => void startFullscreenLive(cameraId),
    onRequestLivePreviewTicket: requestLivePreviewTicket,
    onStartLiveGridPreview: startLiveGridPreview,
    onStopLiveGridPreview: stopLiveGridPreview,
    livePreviewEnabled: appIsActive && !activeLiveSurface,
    liveGridPlaybackEvents,
    livePreviewMode,
    liveGridRemoteStreams,
    onLivePreviewModeChange: changeLivePreviewMode,
    onOpenAnalytics: (section: AnalyticsSection = 'Overview') => {
      setAnalyticsSection(section);
      setUtilityRoute('analytics');
    },
    onReload: () => void loadOperationalData(),
    onLoadMore: (kind) => void loadMoreOperational(kind),
  });

  return (
    <OperationalShell
      onChangeScope={() => {
        closeDetail();
        void media.clearSession();
        void stopAllLiveGrid();
        siteSelectionReturnRef.current = selectedSiteRef.current ? 'tabs' : null;
        setPendingSiteId(selectedSiteRef.current);
        setStage('sites');
      }}
      onLogOut={() => void logout()}
      onOpenAnalytics={() => {
        setAnalyticsSection('Overview');
        setUtilityRoute('analytics');
      }}
      notificationUnreadCount={notificationCenter.rows.filter((row) => !row.read).length}
      onOpenNotifications={openNotificationCenter}
      onOpenSettings={() => void openSettings()}
      onOpenFilters={
        activeTab === 'Alerts' || activeTab === 'LNPR' || activeTab === 'Recordings'
          ? () => setFilterSheetOpen(true)
          : undefined
      }
      onSelect={selectOperationalTab}
      scopeLabel={scopeLabel}
      selectedTab={activeTab}
    >
      <ScreenWithNotice error={error} notice={tabNotice}>
        {tabContent}
      </ScreenWithNotice>
      {busy ? <BusyOverlay /> : null}
      {activeTab === 'Alerts' ? (
        <OperationalFilterSheet
          onApplyValues={(values) => {
            setAlertSeverityFilter(
              values.severity === 'all' ? 'all' : (values.severity as AlertSeverity),
            );
            setAlertStatusFilter(values.status ?? 'all');
            setAlertCategoryFilter(values.category ?? 'all');
            setAlertTimeRange((values.timeRange ?? 'today') as AlertTimeRange);
            setAlertZoneFilter(values.zone ?? 'all');
            setAlertCameraFilter(values.camera ?? 'all');
          }}
          onClose={() => setFilterSheetOpen(false)}
          sections={[
            {
              key: 'severity',
              label: 'Severity',
              options: [
                { key: 'all', label: 'All alerts', icon: 'select-all' },
                { key: 'critical', label: 'Critical', icon: 'error', tone: 'critical' },
                { key: 'high', label: 'High', icon: 'warning-amber', tone: 'warning' },
                { key: 'medium', label: 'Medium', icon: 'info-outline', tone: 'primary' },
              ],
            },
            {
              key: 'status',
              label: 'Status',
              options: [
                { key: 'all', label: 'Any status', icon: 'select-all' },
                { key: 'new,open', label: 'Active', tone: 'critical' },
                {
                  key: 'acknowledged',
                  label: 'Acknowledged',
                  tone: 'warning',
                },
                { key: 'resolved', label: 'Resolved', tone: 'primary' },
              ],
            },
            {
              key: 'timeRange',
              label: 'Time range',
              options: [
                { key: 'all', label: 'All available', icon: 'all-inclusive' },
                { key: '24h', label: 'Last 24h' },
                { key: '7d', label: 'Last 7 Days' },
                { key: 'custom', label: 'Custom Range...', disabled: true },
              ],
            },
            {
              key: 'zone',
              label: 'Site / Zone',
              options: [
                { key: 'all', label: scopeLabel, icon: 'domain' },
                ...data.zones.map((zone) => ({
                  key: zone.id,
                  label: stringField(zone, 'name', 'label') || zone.id,
                  icon: 'location-on',
                })),
              ],
            },
            {
              key: 'camera',
              label: 'Camera source',
              options: [
                { key: 'all', label: 'All cameras', icon: 'select-all' },
                ...data.cameras.map((camera) => ({
                  key: camera.id,
                  label: camera.name || camera.id,
                  icon: 'videocam',
                })),
              ],
            },
          ]}
          selectedValues={{
            severity: alertSeverityFilter,
            status: alertStatusFilter,
            category: alertCategoryFilter,
            timeRange: alertTimeRange,
            zone: alertZoneFilter,
            camera: alertCameraFilter,
          }}
          title="Filter"
          variant="alert"
          visible={filterSheetOpen}
        />
      ) : activeTab === 'LNPR' ? (
        <OperationalFilterSheet
          onApplyValues={(values) => {
            const now = Date.now();
            const from =
              values.timeRange === '24h'
                ? now - 86_400_000
                : values.timeRange === '7d'
                  ? now - 604_800_000
                  : undefined;
            const status = values.status === 'all' ? undefined : values.status;
            const order = values.order === 'occurredAt_asc' ? 'occurredAt_asc' : 'occurredAt_desc';
            setLnprDispositionFilter(status ? (status as PlateDisposition) : 'all');
            setLnprOrder(order);
            setLnprFilterIntent((current) =>
              mergeMobileLnprQueryIntent(current, {
                siteId: selectedSiteId ?? undefined,
                floorId: values.floor === 'all' ? undefined : values.floor,
                zoneId: values.zone === 'all' ? undefined : values.zone,
                cameraResourceId: values.camera === 'all' ? undefined : values.camera,
                status,
                from,
                to: from === undefined ? undefined : now,
                search: lnprSearch,
                order,
              }),
            );
          }}
          onClose={() => setFilterSheetOpen(false)}
          sections={[
            {
              key: 'site',
              label: 'Site',
              options: [{ key: selectedSiteId ?? 'all', label: scopeLabel, icon: 'domain' }],
            },
            {
              key: 'floor',
              label: 'Floor',
              options: [
                { key: 'all', label: 'All floors', icon: 'select-all' },
                ...uniqueCameraFilterOptions(data.cameras, 'floorId'),
              ],
            },
            {
              key: 'zone',
              label: 'Zone',
              options: [
                { key: 'all', label: 'All zones', icon: 'select-all' },
                ...data.zones.map((zone) => ({
                  key: zone.id,
                  label: stringField(zone, 'name', 'label') || zone.id,
                  icon: 'location-on',
                })),
              ],
            },
            {
              key: 'camera',
              label: 'Camera',
              options: [
                { key: 'all', label: 'All cameras', icon: 'select-all' },
                ...data.cameras.map((camera) => ({
                  key: camera.id,
                  label: camera.name || camera.id,
                  icon: 'videocam',
                })),
              ],
            },
            {
              key: 'status',
              label: 'Status',
              options: [
                { key: 'all', label: 'All visits' },
                { key: 'watchlist', label: 'Watchlist', tone: 'warning' },
                { key: 'restricted', label: 'Restricted', tone: 'critical' },
                { key: 'logged', label: 'Logged' },
              ],
            },
            {
              key: 'timeRange',
              label: 'Time range',
              options: [
                { key: 'all', label: 'All available' },
                { key: '24h', label: 'Last 24 hours' },
                { key: '7d', label: 'Last 7 days' },
              ],
            },
            {
              key: 'order',
              label: 'Order',
              options: [
                { key: 'occurredAt_desc', label: 'Newest first' },
                { key: 'occurredAt_asc', label: 'Oldest first' },
              ],
            },
          ]}
          selectedValues={{
            site: selectedSiteId ?? 'all',
            floor: lnprFilterIntent.floorId ?? 'all',
            zone: lnprFilterIntent.zoneId ?? 'all',
            camera: lnprFilterIntent.cameraResourceId ?? 'all',
            status: lnprFilterIntent.status ?? 'all',
            timeRange: lnprFilterIntent.from
              ? Date.now() - lnprFilterIntent.from > 172_800_000
                ? '7d'
                : '24h'
              : 'all',
            order: lnprFilterIntent.order ?? 'occurredAt_desc',
          }}
          title="Filter plate visits"
          visible={filterSheetOpen}
        />
      ) : activeTab === 'Recordings' ? (
        <OperationalFilterSheet
          onApply={setRecordingFilter}
          onClose={() => setFilterSheetOpen(false)}
          options={[
            { key: 'All', label: 'All recordings', icon: 'select-all' },
            { key: 'Available', label: 'Available', icon: 'play-circle' },
            { key: 'Partial', label: 'Partial', icon: 'warning', tone: 'warning' },
            { key: 'Unavailable', label: 'Unavailable', icon: 'videocam-off', tone: 'critical' },
          ]}
          sectionLabel="Recording state"
          selectedKey={recordingFilter}
          title="Filter recordings"
          visible={filterSheetOpen}
        />
      ) : null}
      {activeLiveSurface ? (
        <NativeLiveVideoSurface
          cameraLabel={activeLiveSurface?.cameraLabel}
          locationLabel={activeLiveSurface?.locationLabel}
          onClose={closeFullscreenLive}
          onOpenHistory={activeLiveSurface ? openActiveLiveHistory : undefined}
          qualityLabel={activeLiveSurface?.qualityLabel}
          sessionState={activeLiveSurface?.sessionState ?? 'connecting'}
          statusLabel={activeLiveSurface?.statusLabel}
          streamUrl={remoteStreamUrl}
        />
      ) : null}
    </OperationalShell>
  );
}

function renderDetailRoute(input: {
  route: DetailRoute;
  state: DetailViewState;
  data: DetailData | null;
  onBack: () => void;
  onRetry: () => void;
  onAcknowledgeAlert?: () => void;
  onReviewEvidence: () => void;
  onNavigate: (intent: CameraOperationalIntent) => void;
  onOpenCameraAlert: (alertId: string) => void;
  onOpenLive: () => void;
  onPlayRecording: () => void;
  onExportRecording?: () => void;
  onLoadLnprHistory: () => void;
  onEscalateLnpr?: () => void;
  onOpenLnprLive: () => void;
}) {
  if (input.route.kind === 'alert') {
    const alert = input.data?.kind === 'alert' ? input.data.model : undefined;
    return (
      <AlertDetailScreen
        alert={alert}
        onAcknowledge={alert && !alert.completed ? input.onAcknowledgeAlert : undefined}
        onBack={input.onBack}
        onReviewEvidence={alert?.hasPreview || alert?.hasClip ? input.onReviewEvidence : undefined}
        onRetry={input.onRetry}
        state={input.state}
      />
    );
  }
  if (input.route.kind === 'camera') {
    const camera = input.data?.kind === 'camera' ? input.data.model : undefined;
    return (
      <CameraDetailScreen
        camera={camera}
        onBack={input.onBack}
        onOpenLive={input.onOpenLive}
        onRecentAlertPress={input.onOpenCameraAlert}
        onRetry={input.onRetry}
        onViewAlerts={
          camera
            ? () => input.onNavigate({ tab: 'Alerts', cameraResourceId: camera.id })
            : undefined
        }
        onViewRecordings={
          camera
            ? () => input.onNavigate({ tab: 'Recordings', cameraResourceId: camera.id })
            : undefined
        }
        state={input.state}
      />
    );
  }
  if (input.route.kind === 'lnpr') {
    const event = input.data?.kind === 'lnpr' ? input.data.model : undefined;
    return (
      <LnprEventDetailScreen
        event={event}
        onBack={input.onBack}
        onFlag={input.onEscalateLnpr}
        onHistory={input.onLoadLnprHistory}
        onLive={event?.cameraId ? input.onOpenLnprLive : undefined}
        onReviewEvidence={
          event?.evidence?.state === 'available' && event.evidence.ownerRef
            ? input.onReviewEvidence
            : undefined
        }
        onRetry={input.onRetry}
        state={input.state}
      />
    );
  }

  const recording = input.data?.kind === 'recording' ? input.data.model : undefined;
  return (
    <RecordingDetailScreen
      onBack={input.onBack}
      onExport={input.onExportRecording}
      onPlay={input.onPlayRecording}
      onRetry={input.onRetry}
      recording={recording}
      state={input.state}
    />
  );
}

function renderTab(input: {
  activeTab: Tab;
  data: OperationalData;
  privateThumbnailUris: Record<string, string>;
  scopeLabel: string;
  lnprSearch: string;
  lnprDispositionFilter: 'all' | PlateDisposition;
  lnprOrder: 'occurredAt_desc' | 'occurredAt_asc';
  lnprFilterIntent: MobileLnprQueryIntent;
  recordingSearch: string;
  recordingFilter: string;
  recordingCameraResourceId?: string;
  alertSeverityFilter: 'all' | AlertSeverity;
  alertSearch: string;
  alertStatusFilter: string;
  alertCategoryFilter: string;
  alertTimeRange: AlertTimeRange;
  alertOrder: 'occurredAt_desc' | 'occurredAt_asc';
  onTabPress: (tab: Tab) => void;
  onLnprSearch: (value: string) => void;
  onLnprDispositionFilter: (value: 'all' | PlateDisposition) => void;
  onLnprOrder: (value: 'occurredAt_desc' | 'occurredAt_asc') => void;
  onRefreshLnpr: () => void;
  onOpenLnprFilters: (intent: MobileLnprQueryIntent) => void;
  onOpenLnprAnalytics: () => void;
  onRecordingSearch: (value: string) => void;
  onRecordingFilter: (value: string) => void;
  onAlertSeverityFilter: (severity: AlertSeverity) => void;
  onAlertSearch: (value: string) => void;
  onAlertStatusFilter: (value: string) => void;
  onAlertCategoryFilter: (value: string) => void;
  onAlertTimeRange: (value: AlertTimeRange) => void;
  onAlertOrder: (value: 'occurredAt_desc' | 'occurredAt_asc') => void;
  onRefreshAlerts: () => void;
  onAcknowledgeAlert?: (alert: AlertQueueItem) => void;
  onInspect: (kind: 'alert' | 'camera' | 'lnpr' | 'recording', id: string) => void;
  onStartLive: (cameraId: string) => void;
  onRequestLivePreviewTicket: (
    camera: LiveCamera,
  ) => Promise<MobileApiResult<MobileSdPreviewTicket>>;
  onStartLiveGridPreview: (
    camera: LiveCamera,
    onRemoteStreamUrl: (streamUrl: string | undefined) => void,
    ownerId?: string,
  ) => Promise<MobileApiResult<{ cameraId: string; status: 'connected' }>>;
  onStopLiveGridPreview: (camera: LiveCamera, ownerId?: string) => Promise<void> | void;
  livePreviewEnabled: boolean;
  liveGridPlaybackEvents: Readonly<Record<string, NativeLiveGridPlaybackEvent>>;
  livePreviewMode: LivePreviewMode;
  liveGridRemoteStreams: Readonly<Record<string, string>>;
  onLivePreviewModeChange: (mode: LivePreviewMode) => void;
  onOpenAnalytics: (section?: AnalyticsSection) => void;
  onReload: () => void;
  onLoadMore: (kind: PagedOperationalKind) => void;
}) {
  const tabPress = (tab: string) => {
    if (isTab(tab)) input.onTabPress(tab);
  };
  const cameraNames = new Map(
    input.data.cameras.map((camera) => [camera.id, camera.name || camera.id]),
  );
  const sectionFallback = (key: keyof OperationalAvailability, label: string) => {
    if (!input.data.settled[key]) {
      return <NativeStateView title={`Loading ${label}`} loading />;
    }
    if (!input.data.availability[key]) {
      return (
        <NativeStateView
          actionLabel="Retry"
          message={`${label} could not be loaded for the current authorized scope.`}
          onAction={input.onReload}
          title={`${titleCase(label)} unavailable`}
        />
      );
    }
    return null;
  };
  if (input.activeTab === 'Live') {
    const fallback = sectionFallback('cameras', 'live cameras');
    if (fallback) return fallback;
    const zones = mapLiveZones(input.data.cameras, input.data.zones);
    return (
      <LiveScreen
        apiBaseUrl={process.env.EXPO_PUBLIC_API_BASE_URL}
        embedded
        onCameraPress={(camera) => input.onStartLive(camera.id)}
        onRequestPreviewTicket={input.onRequestLivePreviewTicket}
        onRetryCamera={() => input.onReload()}
        onStartStreamPreview={input.onStartLiveGridPreview}
        onStopStreamPreview={input.onStopLiveGridPreview}
        onTabPress={tabPress}
        previewEnabled={input.livePreviewEnabled}
        playbackEvents={input.liveGridPlaybackEvents}
        previewMode={input.livePreviewMode}
        remoteStreamUrls={input.liveGridRemoteStreams}
        onPreviewModeChange={input.onLivePreviewModeChange}
        scopeLabel={input.scopeLabel}
        zones={zones}
      />
    );
  }
  if (input.activeTab === 'Alerts') {
    if (!input.data.settled.alerts) return <NativeStateView title="Loading alerts" loading />;
    const alerts = input.data.alertResults.map((alert) =>
      mapAlert(alert, cameraNames, input.privateThumbnailUris),
    );
    const severities: AlertSeverity[] = ['critical', 'high', 'medium'];
    const aggregate = input.data.alertAggregate;
    return (
      <AlertsScreen
        embedded
        alerts={alerts}
        counts={severities.map((severity) => ({
          severity,
          label: titleCase(severity),
          count: aggregate?.bySeverity.find((bucket) => bucket.severity.toLowerCase() === severity)
            ?.count,
        }))}
        totalCount={aggregate?.total}
        lastSyncLabel={`Synced ${formatTimestamp(input.data.syncedAt)}`}
        resultState={input.data.alertResultState}
        stateMessage={input.data.alertResultMessage}
        loadingMore={input.data.pages.alerts.loadingMore}
        searchValue={input.alertSearch}
        statusValue={input.alertStatusFilter}
        categoryValue={input.alertCategoryFilter}
        categoryOptions={(aggregate?.byCategory ?? []).map((bucket) => ({
          key: bucket.category,
          label: titleCase(bucket.category),
          count: bucket.count,
        }))}
        timeRange={input.alertTimeRange}
        order={input.alertOrder}
        onSearchChange={input.onAlertSearch}
        onStatusChange={input.onAlertStatusFilter}
        onCategoryChange={input.onAlertCategoryFilter}
        onTimeRangeChange={input.onAlertTimeRange}
        onOrderChange={input.onAlertOrder}
        onRefresh={input.onRefreshAlerts}
        onAlertAction={input.onAcknowledgeAlert}
        onLoadMore={input.data.pages.alerts.hasMore ? () => input.onLoadMore('alerts') : undefined}
        onAlertPress={(alert) => input.onInspect('alert', alert.id)}
        onSeverityPress={input.onAlertSeverityFilter}
        selectedSeverity={
          input.alertSeverityFilter === 'all' ? undefined : input.alertSeverityFilter
        }
        onTabPress={tabPress}
        scopeLabel={input.scopeLabel}
      />
    );
  }
  if (input.activeTab === 'LNPR') {
    const fallback = sectionFallback('visits', 'LNPR visits');
    if (fallback) return fallback;
    const visits = input.data.visitResults.map((visit) => mapLnprVisit(visit, cameraNames));
    const aggregate = input.data.visitAggregate;
    return (
      <LnprScreen
        embedded
        loadingMore={input.data.pages.visits.loadingMore}
        filterIntent={input.lnprFilterIntent}
        onAnalyticsPress={input.onOpenLnprAnalytics}
        onFilterPress={input.onOpenLnprFilters}
        onDispositionChange={input.onLnprDispositionFilter}
        onLoadMore={input.data.pages.visits.hasMore ? () => input.onLoadMore('visits') : undefined}
        onOrderChange={input.onLnprOrder}
        onPrimaryAction={(visit) => input.onInspect('lnpr', visit.id)}
        onRefresh={input.onRefreshLnpr}
        onSearchChange={input.onLnprSearch}
        onTabPress={tabPress}
        onVisitPress={(visit) => input.onInspect('lnpr', visit.id)}
        order={input.lnprOrder}
        resultState={input.data.visitResultState}
        selectedDisposition={input.lnprDispositionFilter}
        scopeLabel={input.scopeLabel}
        searchValue={input.lnprSearch}
        stateMessage={input.data.visitResultMessage}
        totalCount={aggregate?.total}
        totalDetectionsLabel={String(visits.length).concat(' vehicle events loaded')}
        visits={visits}
      />
    );
  }
  if (input.activeTab === 'Recordings') {
    const fallback = sectionFallback('recordings', 'recordings');
    if (fallback) return fallback;
    const recordings = input.data.recordings
      .map((recording) => mapRecording(recording, cameraNames, input.privateThumbnailUris))
      .filter((recording) => {
        const matchesSearch =
          !input.recordingSearch ||
          [
            recording.cameraLabel,
            recording.locationLabel,
            recording.status,
            recording.detailLabel,
          ].some((value) => value.toLowerCase().includes(input.recordingSearch.toLowerCase()));
        const matchesFilter =
          input.recordingFilter === 'All' ||
          recording.status === input.recordingFilter.toLowerCase();
        const source = input.data.recordings.find((row) => row.id === recording.id);
        const matchesCamera =
          !input.recordingCameraResourceId ||
          Boolean(
            source &&
              [source.cameraId, stringField(source, 'cameraResourceId')].includes(
                input.recordingCameraResourceId,
              ),
          );
        return matchesSearch && matchesFilter && matchesCamera;
      });
    return (
      <RecordingsScreen
        embedded
        breadcrumb={[input.scopeLabel]}
        emptyMessage="No recordings matched the current scope."
        filters={['All', 'Available', 'Partial', 'Unavailable']}
        onClearFilters={() => {
          input.onRecordingFilter('All');
          input.onRecordingSearch('');
        }}
        onFilterPress={input.onRecordingFilter}
        onRecordingPress={(recording) => input.onInspect('recording', recording.id)}
        onLoadMore={
          input.data.pages.recordings.hasMore ? () => input.onLoadMore('recordings') : undefined
        }
        onRetry={input.onReload}
        onSearchChange={input.onRecordingSearch}
        onTabPress={tabPress}
        recordings={recordings}
        scopeLabel={input.scopeLabel}
        searchValue={input.recordingSearch}
        selectedFilter={input.recordingFilter}
      />
    );
  }

  if (
    !input.data.settled.dashboard &&
    !input.data.settled.cameras &&
    !input.data.settled.alerts &&
    !input.data.settled.visits
  ) {
    return <NativeStateView title="Loading dashboard" loading />;
  }
  const dashboard = mapDashboard(input.data, cameraNames);
  return (
    <DashboardScreen
      {...dashboard}
      embedded
      lastSyncLabel={`Synced ${formatTimestamp(input.data.syncedAt)}`}
      onAcknowledgeCritical={
        dashboard.criticalAlertId && input.onAcknowledgeAlert
          ? () => {
              const alert = input.data.alerts.find((row) => row.id === dashboard.criticalAlertId);
              if (alert) input.onAcknowledgeAlert?.(mapAlert(alert, cameraNames));
            }
          : undefined
      }
      onAnalyticsAlerts={() => input.onOpenAnalytics('Alerts')}
      onAnalyticsCameras={() => input.onOpenAnalytics('Cameras')}
      onAnalyticsLnpr={() => input.onOpenAnalytics('LNPR')}
      onAnalyticsOccupancy={() => input.onOpenAnalytics('Occupancy')}
      onAnalyticsOverview={() => input.onOpenAnalytics('Overview')}
      onFeedPress={(feed) => input.onStartLive(feed.id)}
      onIncidentPress={(incident) => input.onInspect('alert', incident.id)}
      onPlatePress={(hit) => input.onInspect('lnpr', hit.id)}
      onReviewCritical={
        dashboard.criticalAlertId
          ? () => input.onInspect('alert', dashboard.criticalAlertId as string)
          : undefined
      }
      onStartFeedPreview={(feed, onRemoteStreamUrl) =>
        input.onStartLiveGridPreview(
          {
            id: feed.id,
            cameraId: feed.cameraId,
            agentId: feed.agentId,
            label: feed.cameraLabel,
            status: feed.online ? 'live' : 'offline',
          },
          onRemoteStreamUrl,
          `dashboard-card:${feed.id}`,
        )
      }
      onStopFeedPreview={(feed) =>
        input.onStopLiveGridPreview(
          {
            id: feed.id,
            cameraId: feed.cameraId,
            agentId: feed.agentId,
            label: feed.cameraLabel,
            status: feed.online ? 'live' : 'offline',
          },
          `dashboard-card:${feed.id}`,
        )
      }
      onTabPress={input.onTabPress}
      onViewAllFeeds={() => input.onTabPress('Live')}
      previewEnabled={input.livePreviewEnabled && input.livePreviewMode === 'live'}
      scopeLabel={input.scopeLabel}
    />
  );
}

function mapSiteSelectionSites(sites: CanonicalSite[]): SiteSelectionSite[] {
  return sites.map((site) => ({
    id: site.id,
    name: site.name,
    organizationName:
      stringField(site, 'organizationName', 'groupName', 'groupId') || 'Authorized Sites',
    subtitle: stringField(site, 'subtitle', 'description'),
    buildingName: stringField(site, 'buildingName', 'building'),
    status: stringField(site, 'status'),
  }));
}

function accessFingerprint(access: CanonicalAccess): string {
  const normalize = (values: readonly string[]) =>
    values
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean)
      .sort();
  return JSON.stringify({
    principalType: access.principalType,
    principalIds: normalize(access.principalIds),
    roles: normalize(access.roles),
    permissions: normalize(access.permissions),
    scopedPermissions: normalize(access.scopedPermissions),
    accessRevision: access.accessRevision?.trim() || undefined,
  });
}

function isAuthorizationError(error: MobileApiError): boolean {
  return (
    error.status === 401 ||
    error.status === 403 ||
    /unauthori[sz]ed|permission|forbidden|denied|expired/i.test(error.code)
  );
}

function isSessionExpiredError(error: MobileApiError): boolean {
  return (
    error.status === 401 ||
    /unauthenticated|unauthori[sz]ed|invalid[_-]?token|session[_-]?(expired|revoked)/i.test(
      error.code,
    )
  );
}

function detailStateFromError(error: MobileApiError): DetailViewState {
  if (
    error.status === 401 ||
    error.status === 403 ||
    /permission|forbidden|denied/i.test(error.code)
  ) {
    return {
      status: 'denied',
      message: 'This item is outside your current tenant, role, or camera scope.',
    };
  }
  if (error.status === 404 || /not.?found/i.test(error.code)) {
    return { status: 'empty' };
  }
  if (isOfflineError(error)) {
    return {
      status: 'offline',
      message: 'Reconnect to load this detail from the mobile API.',
    };
  }
  return {
    status: 'error',
    message: 'The mobile API could not load this detail.',
  };
}

function isMediaAppState(value: string): value is 'active' | 'background' | 'inactive' {
  return value === 'active' || value === 'background' || value === 'inactive';
}

function evidenceStateFromProgress(stage: AlertEvidenceProgressStage) {
  return stage === 'authorizing'
    ? ('authorizing' as const)
    : stage === 'ready'
      ? ('ready' as const)
      : ('loading' as const);
}

function requireLiveCameraTarget(state: DataLoadState, identity: string): MobileLiveCameraTarget {
  const normalized = identity.trim().toLowerCase();
  const camera =
    state.status === 'ready'
      ? state.data.cameras.find((row) =>
          [row.id, row.cameraId]
            .filter((value): value is string => typeof value === 'string')
            .some((value) => value.trim().toLowerCase() === normalized),
        )
      : undefined;
  const resourceId = camera?.id?.trim();
  const cameraId = camera?.cameraId?.trim();
  const agentId = camera ? stringField(camera, 'agentId') : undefined;
  if (!resourceId || !cameraId || !agentId) {
    return { resourceId: '', cameraId: '', agentId: '' };
  }
  return { resourceId, cameraId, agentId };
}

function liveSurfaceIdentity(
  state: DataLoadState,
  identity: string,
  target: MobileLiveCameraTarget,
): Omit<ActiveLiveSurface, 'sessionState'> {
  const normalized = identity.trim().toLowerCase();
  const camera =
    state.status === 'ready'
      ? state.data.cameras.find((row) =>
          [row.id, row.cameraId]
            .filter((value): value is string => typeof value === 'string')
            .some((value) => value.trim().toLowerCase() === normalized),
        )
      : undefined;
  return {
    resourceId: target.resourceId || camera?.id || identity,
    cameraId: target.cameraId || camera?.cameraId || identity,
    cameraLabel: camera?.name || camera?.id || identity,
    locationLabel: camera
      ? [
          stringField(camera, 'siteName'),
          stringField(camera, 'floorName'),
          stringField(camera, 'zoneName'),
        ]
          .filter(Boolean)
          .join(' / ') || 'Selected site'
      : 'Authorized camera',
    statusLabel: camera
      ? titleCase(stringField(camera, 'status', 'state') || cameraStatus(camera))
      : 'Connecting',
    qualityLabel: 'SD',
  };
}

function cameraNameMap(state: DataLoadState) {
  return new Map(
    state.status === 'ready'
      ? state.data.cameras.map((camera) => [camera.id, camera.name || camera.id] as const)
      : [],
  );
}

function mapAlertDetail(
  detail: CanonicalAlertDetail,
  cameraNames: Map<string, string>,
): AlertDetailModel {
  const alert = detail.alert;
  const cameraId = stringField(alert, 'cameraId');
  const severity = alertSeverity(stringField(alert, 'severity', 'level'));
  const status = stringField(alert, 'status', 'state') || 'open';
  const occurredAt = stringField(alert, 'occurredAt', 'timestamp', 'createdAt');
  const acknowledgement = record(alert.acknowledgement);
  const acknowledgedAt =
    stringField(alert, 'acknowledgedAt') || stringField(acknowledgement, 'acknowledgedAt');
  const completed = isCompletedAlertStatus(status);
  return {
    id: alert.id,
    title: stringField(alert, 'title', 'name', 'type', 'typeKey') || 'Untitled alert',
    location:
      stringField(alert, 'cameraName', 'zoneId', 'siteId') ||
      (cameraId ? cameraNames.get(cameraId) : undefined) ||
      cameraId ||
      'Unknown location',
    severity,
    statusLabel: titleCase(status),
    completed,
    cameraId,
    occurredAt: occurredAt ? formatTimestamp(occurredAt) : 'Time unavailable',
    hasPreview: Boolean(detail.evidence.previewPath),
    hasClip: Boolean(detail.evidence.clipPath && detail.evidence.downloadPath),
    fields: detailFields([
      ['Camera ID', cameraId],
      ['Site ID', stringField(alert, 'siteId')],
      ['Zone ID', stringField(alert, 'zoneId')],
      ['Occurred', occurredAt ? formatTimestamp(occurredAt) : undefined],
      ['Status', titleCase(status)],
      ['Acknowledged', acknowledgedAt ? formatTimestamp(acknowledgedAt) : undefined],
    ]),
    timeline: [
      ...(occurredAt
        ? [
            {
              id: `${alert.id}-occurred`,
              timestamp: formatTimestamp(occurredAt),
              title: 'Alert occurred',
              description: titleCase(status),
            },
          ]
        : []),
      ...(acknowledgedAt
        ? [
            {
              id: `${alert.id}-acknowledged`,
              timestamp: formatTimestamp(acknowledgedAt),
              title: 'Alert acknowledged',
              description: 'Operator acknowledgement recorded',
            },
          ]
        : []),
    ],
  };
}

function mapCameraDetailData(
  camera: CanonicalCamera,
  authorizedAlerts?: CanonicalAlert[],
): Extract<DetailData, { kind: 'camera' }> {
  const model = mapCameraDetail(camera, authorizedAlerts);
  return {
    kind: 'camera',
    model,
    diagnostics: mapCameraDiagnostics(camera, model),
  };
}

function mapCameraDetail(
  camera: CanonicalCamera,
  authorizedAlerts?: CanonicalAlert[],
): CameraDetailModel {
  const identity = record(camera.identity);
  const state = record(camera.state);
  const location = record(camera.location);
  const capabilities = record(camera.capabilities);
  const registration = stringField(state, 'registration') || 'unknown';
  const agentConnection = stringField(state, 'agentConnection') || 'unknown';
  const sourceAvailability = stringField(state, 'sourceAvailability') || 'unknown';
  const playback = stringField(state, 'playback') || 'unavailable';
  const status: CameraDetailModel['status'] =
    playback === 'playing' ||
    (agentConnection === 'connected' && sourceAvailability === 'available')
      ? 'online'
      : sourceAvailability === 'unavailable' ||
          agentConnection === 'disconnected' ||
          playback === 'offline'
        ? 'offline'
        : registration === 'unregistered'
          ? 'unavailable'
          : 'unknown';
  const statusLabel =
    status === 'online'
      ? 'Available for live'
      : status === 'offline'
        ? 'Camera offline'
        : status === 'unavailable'
          ? 'Camera unavailable'
          : 'Status unknown';
  const resourceId = stringField(identity, 'resourceId') || camera.id;
  const transportId = stringField(identity, 'cameraId') || camera.cameraId;
  const cameraIdentities = new Set(
    [resourceId, transportId]
      .filter((value): value is string => Boolean(value?.trim()))
      .map((value) => value.trim().toLowerCase()),
  );
  const recentAlerts = authorizedAlerts
    ?.filter((alert) => {
      const alertCameraId = stringField(alert, 'cameraId');
      return Boolean(alertCameraId && cameraIdentities.has(alertCameraId.toLowerCase()));
    })
    .sort(
      (left, right) =>
        (Date.parse(stringField(right, 'occurredAt', 'timestamp', 'createdAt') || '') || 0) -
          (Date.parse(stringField(left, 'occurredAt', 'timestamp', 'createdAt') || '') || 0) ||
        left.id.localeCompare(right.id),
    )
    .slice(0, 5)
    .map((alert) => {
      const severity = alertSeverity(stringField(alert, 'severity', 'level'));
      const alertStatus = titleCase(stringField(alert, 'status', 'state') || 'open');
      const summary = stringField(alert, 'summary', 'description', 'message', 'typeKey');
      return {
        id: alert.id,
        title: stringField(alert, 'title', 'name', 'type', 'typeKey') || 'Untitled alert',
        timestamp: formatTimestamp(stringField(alert, 'occurredAt', 'timestamp', 'createdAt')),
        summary: summary ? `${alertStatus} · ${summary}` : alertStatus,
        tone:
          severity === 'critical'
            ? ('critical' as const)
            : severity === 'high'
              ? ('warning' as const)
              : ('primary' as const),
      };
    });
  const cameraName = stringField(location, 'cameraName') || camera.name || 'Camera';
  const locationLabel =
    [
      stringField(location, 'siteName'),
      stringField(location, 'floorName'),
      stringField(location, 'zoneName'),
    ]
      .filter(Boolean)
      .join(' / ') || 'Selected site';
  const healthSummary = detailFields([
    ['Registration', titleCase(registration)],
    ['Agent connection', titleCase(agentConnection)],
    ['Camera source', titleCase(sourceAvailability)],
    ['Playback', titleCase(playback)],
    [
      'Storage',
      stringField(state, 'storageHealth')
        ? titleCase(stringField(state, 'storageHealth') as string)
        : undefined,
    ],
  ]);
  return {
    id: resourceId,
    name: cameraName,
    location: locationLabel,
    status,
    statusLabel,
    qualityLabel: Boolean(capabilities.qualitySelection)
      ? stringField(camera, 'qualityLabel', 'streamProfile', 'quality')
      : undefined,
    recentAlerts,
    healthSummary,
  };
}
function mapCameraDiagnostics(
  camera: CanonicalCamera,
  model: CameraDetailModel,
): CameraDiagnosticsModel {
  const rawStatus = stringField(camera, 'status', 'state');
  const frameRate = numberField(camera, 'frameRate', 'fps');
  const bitrateKbps = numberField(camera, 'bitrateKbps');
  const width = numberField(camera, 'width', 'resolutionWidth');
  const height = numberField(camera, 'height', 'resolutionHeight');
  const retentionDays = numberField(camera, 'retentionDays');
  const recentErrorRows = arrayField(camera, 'recentErrors', 'errors');
  const statusTone =
    model.status === 'online'
      ? ('success' as const)
      : model.status === 'unknown'
        ? ('warning' as const)
        : ('critical' as const);
  return {
    cameraId: camera.id,
    cameraLabel: model.name,
    locationLabel: model.location,
    statusLabel: rawStatus ? titleCase(rawStatus) : titleCase(model.status),
    statusTone,
    qualityLabel: stringField(camera, 'qualityLabel', 'streamProfile', 'quality', 'variant'),
    firmwareVersion: stringField(camera, 'firmwareVersion', 'firmware'),
    connection: diagnosticValues([
      {
        label: 'Camera status',
        value: rawStatus ? titleCase(rawStatus) : undefined,
        tone: statusTone,
      },
      { label: 'Agent ID', value: stringField(camera, 'agentId', 'agent') },
      {
        label: 'Last seen',
        value: optionalTimestamp(stringField(camera, 'lastSeenAt', 'lastHeartbeatAt', 'updatedAt')),
      },
      { label: 'Transport', value: stringField(camera, 'transport', 'connectionType') },
    ]),
    stream: diagnosticValues([
      { label: 'Transport camera ID', value: camera.cameraId },
      { label: 'Codec', value: stringField(camera, 'codec', 'videoCodec') },
      {
        label: 'Resolution',
        value:
          stringField(camera, 'resolution') ||
          (width !== undefined && height !== undefined ? `${width} × ${height}` : undefined),
      },
      { label: 'Frame rate', value: frameRate === undefined ? undefined : `${frameRate} fps` },
      {
        label: 'Bitrate',
        value: bitrateKbps === undefined ? undefined : `${Math.round(bitrateKbps)} kbps`,
      },
      {
        label: 'Profile',
        value: stringField(camera, 'streamProfile', 'quality', 'variant'),
      },
    ]),
    storage: diagnosticValues([
      { label: 'Storage status', value: stringField(camera, 'storageStatus', 'recordingStatus') },
      {
        label: 'Retention',
        value: retentionDays === undefined ? undefined : `${Math.max(0, retentionDays)} days`,
      },
    ]),
    recentErrors:
      recentErrorRows === undefined
        ? undefined
        : recentErrorRows
            .map((value, index) => {
              const row = record(value);
              const message = stringField(row, 'message', 'description', 'error');
              if (!message) return undefined;
              return {
                id: stringField(row, 'id', 'errorId') || `camera-error-${index}`,
                code: stringField(row, 'code', 'type'),
                message,
                occurredAt: optionalTimestamp(
                  stringField(row, 'occurredAt', 'timestamp', 'createdAt'),
                ),
              };
            })
            .filter((value): value is NonNullable<typeof value> => Boolean(value)),
  };
}

function diagnosticValues(values: readonly CameraDiagnosticValue[]) {
  const available = values.filter((value) => Boolean(value.value?.trim()));
  return available.length > 0 ? available : undefined;
}

function mapLnprDetail(
  visit: CanonicalLprVisit,
  cameraNames: Map<string, string>,
): LnprEventDetailModel {
  const cameraId = stringField(visit, 'cameraId');
  const vehicle = record(visit.vehicle);
  const disposition = lnprDisposition(visit);
  const status = stringField(visit, 'status', 'decision') || disposition;
  const confidence = numberField(visit, 'confidence');
  const media = mapNativeLnprMedia(visit);
  const evidence = media.evidence;
  return {
    id: visit.id,
    cameraId,
    plate: visit.plateText || 'UNKNOWN',
    statusLabel:
      disposition === 'restricted'
        ? 'Restricted entry'
        : disposition === 'watchlist'
          ? 'Watchlist match'
          : titleCase(status),
    statusMessage: [
      disposition === 'restricted'
        ? 'Entry is restricted. Review the authoritative event before recording an operator decision.'
        : disposition === 'watchlist'
          ? 'This vehicle matched a monitored policy. Review its evidence and recent history.'
          : 'Vehicle event recorded for the current authorized scope.',
      `Evidence: ${evidence.message}`,
    ]
      .filter(Boolean)
      .join(' '),
    location: (cameraId && cameraNames.get(cameraId)) || cameraId || 'Unknown camera',
    fields: detailFields([
      ['Camera', (cameraId && cameraNames.get(cameraId)) || cameraId],
      ['Site', stringField(visit, 'siteId')],
      ['Floor', stringField(visit, 'floorId')],
      ['Zone', stringField(visit, 'zoneId')],
      ['Detected', optionalTimestamp(stringField(visit, 'occurredAt', 'firstSeenAt'))],
      ['Last seen', optionalTimestamp(stringField(visit, 'lastSeenAt'))],
      ['Direction', stringField(visit, 'direction')],
      [
        'Confidence',
        confidence === undefined ? undefined : String(Math.round(confidence)).concat('%'),
      ],
      [
        'Vehicle',
        [stringField(vehicle, 'color'), stringField(vehicle, 'make'), stringField(vehicle, 'model')]
          .filter(Boolean)
          .join(' ') || undefined,
      ],
    ]),
    evidence,
    captures: media.captures.map((capture) => ({
      id: capture.id,
      label: capture.label,
      timestamp: capture.occurredAt ? formatTimestamp(capture.occurredAt) : 'Time unavailable',
      imageAccessibilityLabel: capture.accessibilityLabel,
      metadata: capture.metadata,
    })),
  };
}

function mapVehicleHistorySightings(
  visits: CanonicalLprVisit[],
  cameraNames: Map<string, string>,
): VehicleHistorySighting[] {
  return visits.map((visit) => {
    const cameraId = visit.cameraId;
    const location =
      (cameraId && cameraNames.get(cameraId)) ||
      stringField(visit, 'siteId', 'floorId', 'zoneId') ||
      cameraId ||
      'Authorized site';
    return {
      id: visit.id,
      location,
      cameraLabel: (cameraId && cameraNames.get(cameraId)) || cameraId,
      timestamp: formatTimestamp(stringField(visit, 'occurredAt', 'firstSeenAt')),
      directionLabel: stringField(visit, 'direction'),
      dispositionLabel: titleCase(lnprDisposition(visit)),
    };
  });
}

function mapRecordingDetail(
  detail: CanonicalRecordingDetail,
  cameraNames: Map<string, string>,
): RecordingDetailModel {
  const recording = detail.recording;
  const cameraId = stringField(recording, 'cameraId');
  const cameraLabel =
    stringField(recording, 'cameraName') ||
    (cameraId ? cameraNames.get(cameraId) : undefined) ||
    cameraId ||
    'Unknown camera';
  const rawStatus = (stringField(recording, 'status') || 'available').toLowerCase();
  const status =
    rawStatus.includes('available') || rawStatus.includes('ready') ? 'available' : 'unavailable';
  const startedAt = stringField(recording, 'startedAt', 'startTime', 'createdAt');
  const endedAt = stringField(recording, 'endedAt', 'endTime');
  const duration = numberField(recording, 'durationSeconds', 'duration');
  return {
    id: recording.id,
    title: startedAt ? `${cameraLabel} recording` : 'Camera recording',
    cameraLabel,
    location: stringField(recording, 'siteId', 'zoneId') || 'Selected site',
    status,
    fields: detailFields([
      ['Started', optionalTimestamp(startedAt)],
      ['Ended', optionalTimestamp(endedAt)],
      ['Duration', duration === undefined ? undefined : `${Math.max(0, Math.round(duration))} sec`],
    ]),
    timeline: [
      ...(startedAt
        ? [
            {
              id: `${recording.id}-start`,
              timestamp: formatTimestamp(startedAt),
              title: 'Recording started',
            },
          ]
        : []),
      ...(endedAt
        ? [
            {
              id: `${recording.id}-end`,
              timestamp: formatTimestamp(endedAt),
              title: 'Recording ended',
            },
          ]
        : []),
    ],
  };
}

function detailFields(rows: Array<readonly [string, string | undefined]>): DetailField[] {
  return rows
    .filter((row): row is readonly [string, string] => Boolean(row[1]))
    .map(([label, value]) => ({ label, value }));
}

function mapLiveZones(cameras: CanonicalCamera[], zones: CanonicalZone[]): LiveZone[] {
  const zoneRows = new Map(zones.map((zone) => [zone.id, zone]));
  const groups = new Map<string, LiveCamera[]>();
  for (const camera of cameras) {
    const zoneId = camera.zoneId || 'unassigned';
    const rows = groups.get(zoneId) ?? [];
    rows.push({
      id: camera.id,
      cameraId: cameraPlaybackId(camera),
      agentId: camera.agentId || stringField(camera, 'agentId', 'agent'),
      displayOrder: numberField(camera, 'displayOrder', 'order'),
      label: camera.name || camera.id,
      status: cameraStatus(camera),
    });
    groups.set(zoneId, rows);
  }
  return Array.from(groups.entries()).map(([id, rows]) => {
    const zone = zoneRows.get(id);
    return {
      id,
      displayOrder: zone ? numberField(zone, 'displayOrder', 'order') : undefined,
      floorId: zone ? stringField(zone, 'floorId', 'floor', 'levelId') : undefined,
      floorLabel: zone ? stringField(zone, 'floorName', 'levelName', 'floorLabel') : undefined,
      title: zone?.name || (id === 'unassigned' ? 'Unassigned zone' : id),
      statusLabel: rows.some((row) => row.status === 'offline')
        ? `${rows.filter((row) => row.status === 'offline').length} OFFLINE`
        : `${rows.length} ONLINE`,
      cameras: rows,
    };
  });
}

function isCompletedAlertStatus(value: string) {
  return ['ack', 'acknowledged', 'closed', 'resolved'].includes(value.trim().toLowerCase());
}

function alertAcknowledgementAuthority(session: AuthSession) {
  const tenantId = session.tenantId?.trim();
  const principalId = session.principalId?.trim();
  return tenantId && principalId ? { tenantId, principalId } : undefined;
}

function mapAlert(
  alert: CanonicalAlert,
  cameraNames: Map<string, string>,
  thumbnailUris: Record<string, string> = {},
): AlertQueueItem {
  const p0 = MobileAlertListItemSchema.safeParse(alert.mobileP0);
  if (p0.success) return alertListPresentation(p0.data, thumbnailUris['alerts:' + p0.data.alertId]);
  const severity = alertSeverity(stringField(alert, 'severity', 'level'));
  const status = stringField(alert, 'status', 'state') || 'open';
  const cameraId = stringField(alert, 'cameraId');
  return {
    id: alert.id,
    title: stringField(alert, 'title', 'name', 'type', 'typeKey') || 'Untitled alert',
    location:
      stringField(alert, 'cameraName', 'zoneId', 'siteId') ||
      (cameraId ? cameraNames.get(cameraId) : undefined) ||
      'Unknown location',
    timestamp: formatTimestamp(stringField(alert, 'occurredAt', 'timestamp', 'createdAt')),
    severity,
    statusLabel: titleCase(status),
    actionLabel: isCompletedAlertStatus(status) ? 'Acknowledged' : 'Acknowledge',
  };
}

function mapLnprVisit(visit: CanonicalLprVisit, cameraNames: Map<string, string>): LnprVisit {
  const status =
    stringField(visit, 'policyStatus', 'watchlistStatus', 'status', 'decision', 'severity') ||
    'logged';
  const disposition = lnprDisposition(visit);
  const cameraId = stringField(visit, 'cameraId');
  return {
    id: visit.id,
    plate: stringField(visit, 'plateText', 'plate', 'licensePlate') || 'UNKNOWN',
    disposition,
    statusLabel: titleCase(status),
    cameraLabel: (cameraId && cameraNames.get(cameraId)) || cameraId || 'Unknown camera',
    vehicleLabel:
      stringField(visit, 'vehicleLabel', 'vehicleType') || 'Vehicle details unavailable',
    entryTime: formatTimestamp(
      stringField(visit, 'firstSeenAt', 'entryAt', 'startedAt', 'createdAt'),
    ),
    exitTime: optionalTimestamp(stringField(visit, 'lastSeenAt', 'exitAt', 'endedAt', 'updatedAt')),
  };
}

function lnprDisposition(visit: CanonicalLprVisit): PlateDisposition {
  const policy = stringField(visit, 'policyStatus', 'status', 'decision', 'severity') || '';
  const watchlist = stringField(visit, 'watchlistStatus') || '';
  if (visit.restrictEntry === true || /restrict|deny|blocked|critical/i.test(policy))
    return 'restricted';
  if (
    visit.alertOnDetection === true ||
    /watch|match|hit|listed/i.test(watchlist) ||
    /watch/i.test(policy)
  )
    return 'watchlist';
  return 'logged';
}

function sameDetailRoute(left: DetailRoute | null, right: DetailRoute) {
  return Boolean(left && left.kind === right.kind && left.id === right.id);
}

function mapRecording(
  recording: CanonicalRecording,
  cameraNames: Map<string, string>,
  thumbnailUris: Record<string, string> = {},
): RecordingCamera {
  const p0 = MobileRecordingSummarySchema.safeParse(recording.mobileP0);
  if (p0.success)
    return recordingListPresentation(p0.data, thumbnailUris['recordings:' + p0.data.recordingId]);
  const cameraId = stringField(recording, 'cameraId');
  const statusValue = (stringField(recording, 'status') || 'unavailable').toLowerCase();
  const status =
    statusValue.includes('partial') || statusValue.includes('processing')
      ? 'partial'
      : statusValue.includes('available') ||
          statusValue.includes('recording') ||
          statusValue.includes('ready')
        ? 'available'
        : 'unavailable';
  const duration = numberField(recording, 'durationSeconds', 'duration');
  return {
    id: recording.id,
    cameraLabel:
      stringField(recording, 'cameraName') ||
      (cameraId && cameraNames.get(cameraId)) ||
      cameraId ||
      'Unknown camera',
    locationLabel: stringField(recording, 'siteId', 'zoneId') || 'Selected site',
    status,
    timestampLabel: formatTimestamp(stringField(recording, 'startedAt', 'startTime', 'createdAt')),
    detailLabel:
      duration === undefined ? titleCase(statusValue) : `${Math.max(0, Math.round(duration))} sec`,
  };
}

function mapDashboard(data: OperationalData, cameraNames: Map<string, string>) {
  const dashboardCameras = record(data.dashboard.cameras);
  const dashboardScope = record(data.dashboard.scope);
  const dashboardHealth = record(data.dashboard.health);
  const dashboardSections = record(data.dashboard.sections);
  const dashboardMatchesSite = stringField(dashboardScope, 'siteId') === data.scopeSiteId;
  const cameraDataKnown = data.availability.cameras;
  const derivedOnline = cameraDataKnown
    ? data.cameras.filter((camera) => cameraStatus(camera) === 'live').length
    : 0;
  const derivedOffline = cameraDataKnown
    ? data.cameras.filter((camera) => cameraStatus(camera) === 'offline').length
    : 0;
  const derivedNeedsAttention = cameraDataKnown
    ? data.cameras.filter((camera) => cameraStatus(camera) !== 'live').length
    : 0;
  const snapshotOnline = numberField(dashboardCameras, 'online');
  const snapshotOffline = numberField(dashboardCameras, 'offline');
  const snapshotTotal =
    snapshotOnline === undefined || snapshotOffline === undefined
      ? undefined
      : snapshotOnline + snapshotOffline;
  const aggregateCameraStatus = stringField(dashboardSections, 'cameras');
  const useAggregateHealth = Boolean(
    dashboardMatchesSite &&
      aggregateCameraStatus === 'available' &&
      snapshotTotal !== undefined &&
      (data.cameras.length === 0 || snapshotTotal > data.cameras.length),
  );
  const online = useAggregateHealth ? (snapshotOnline ?? 0) : derivedOnline;
  const offline = useAggregateHealth ? (snapshotOffline ?? 0) : derivedOffline;
  const needsAttention = useAggregateHealth
    ? (numberField(dashboardCameras, 'needsAttention') ?? offline)
    : derivedNeedsAttention;
  const requiredOwners: readonly (keyof OperationalAvailability)[] = [
    'dashboard',
    'cameras',
    'alerts',
    'visits',
    'recordings',
  ];
  const ownerDataComplete = requiredOwners.every(
    (owner) => data.settled[owner] && data.availability[owner],
  );
  const healthComplete = ownerDataComplete && cameraDataKnown && data.cameras.length > 0;
  const ownerHealth = stringField(dashboardHealth, 'status')?.toLowerCase();
  const ownerReportsDegraded = Boolean(
    ownerHealth && !['ok', 'healthy', 'optimal'].includes(ownerHealth),
  );
  const systemHealthLabel = !healthComplete
    ? 'UNKNOWN'
    : ownerReportsDegraded || needsAttention > 0
      ? 'DEGRADED'
      : 'OPTIMAL';
  const activeAlerts = data.availability.alerts ? data.alerts.filter(isActiveAlert) : [];
  const critical = activeAlerts.filter(
    (alert) => alertSeverity(stringField(alert, 'severity')) === 'critical',
  );
  const firstCritical = critical[0];
  const feeds: DashboardFeed[] = cameraDataKnown
    ? data.cameras
        .map((camera) => {
          const thumbnailUri = safeHttpsUri(camera, 'thumbnailUrl', 'snapshotUrl', 'previewUrl');
          return {
            id: camera.id,
            cameraId: cameraPlaybackId(camera),
            agentId: camera.agentId || stringField(camera, 'agentId', 'agent'),
            cameraLabel: camera.name || camera.id,
            thumbnailUri,
            online: cameraStatus(camera) === 'live',
          };
        })
        .slice(0, 4)
    : [];
  const incidents: DashboardIncident[] = activeAlerts.slice(0, 5).map((alert) => ({
    id: alert.id,
    title: stringField(alert, 'title', 'name', 'type', 'typeKey') || 'Untitled alert',
    location:
      stringField(alert, 'cameraName', 'siteId') ||
      (alert.cameraId ? cameraNames.get(alert.cameraId) : undefined) ||
      'Unknown location',
    elapsedLabel: formatTimestamp(stringField(alert, 'occurredAt', 'createdAt')),
  }));
  const plateHits: DashboardPlateHit[] = data.availability.visits
    ? data.visits.slice(0, 5).map((visit) => ({
        id: visit.id,
        plate: visit.plateText || 'UNKNOWN',
        ageLabel: formatTimestamp(stringField(visit, 'firstSeenAt', 'createdAt')),
        disposition: lnprDisposition(visit) === 'watchlist' ? 'watchlist' : 'match',
      }))
    : [];
  return {
    systemHealthLabel,
    criticalAlertCount: critical.length,
    criticalAlertId: firstCritical?.id,
    criticalTitle: firstCritical
      ? stringField(firstCritical, 'title', 'name', 'type') || 'Critical alert'
      : undefined,
    criticalSummary: firstCritical
      ? stringField(firstCritical, 'cameraName', 'siteId') || 'Review required'
      : undefined,
    criticalTimestamp: firstCritical
      ? formatTimestamp(stringField(firstCritical, 'occurredAt', 'createdAt'))
      : undefined,
    metrics: [
      {
        label: cameraDataKnown ? 'Online cams' : 'Camera status',
        value: cameraDataKnown ? online : '—',
        tone: cameraDataKnown && needsAttention === 0 ? ('success' as const) : ('neutral' as const),
      },
      {
        label: cameraDataKnown ? 'Needs attention' : 'Unavailable',
        value: cameraDataKnown ? needsAttention : '—',
        tone: cameraDataKnown && needsAttention > 0 ? ('warning' as const) : ('neutral' as const),
      },
      {
        label: data.availability.alerts ? 'Incidents' : 'Alerts unavailable',
        value: data.availability.alerts
          ? dashboardMatchesSite
            ? (numberField(data.dashboard, 'activeAlerts') ?? activeAlerts.length)
            : activeAlerts.length
          : '—',
        tone: activeAlerts.length > 0 ? ('warning' as const) : ('neutral' as const),
      },
    ],
    feeds,
    feedCount: cameraDataKnown
      ? (numberField(dashboardCameras, 'total') ??
        Math.max(data.cameras.length, snapshotTotal ?? 0))
      : 0,
    feedReturnedCount: cameraDataKnown
      ? (numberField(dashboardCameras, 'returned') ?? data.cameras.length)
      : 0,
    incidentCount: data.availability.alerts
      ? (numberField(record(data.dashboard.alerts), 'total') ?? activeAlerts.length)
      : 0,
    incidents,
    plateHits,
  };
}
function cameraPlaybackId(camera: CanonicalCamera) {
  return stringField(camera, 'cameraId') || camera.id;
}

function isActiveAlert(alert: CanonicalAlert) {
  const status = stringField(alert, 'status', 'state') || 'open';
  return !isCompletedAlertStatus(status);
}

function mapAnalytics(data: OperationalData) {
  const activeAlerts = data.availability.alerts
    ? data.alerts.filter(
        (alert) => !isCompletedAlertStatus(stringField(alert, 'status', 'state') || 'open'),
      )
    : [];
  const alertCounts = {
    critical: activeAlerts.filter(
      (alert) => alertSeverity(stringField(alert, 'severity', 'level')) === 'critical',
    ).length,
    high: activeAlerts.filter(
      (alert) => alertSeverity(stringField(alert, 'severity', 'level')) === 'high',
    ).length,
    medium: activeAlerts.filter(
      (alert) => alertSeverity(stringField(alert, 'severity', 'level')) === 'medium',
    ).length,
  };
  const alertsByCamera = new Map<string, number>();
  if (data.availability.alerts) {
    for (const alert of data.alerts) {
      const cameraId = stringField(alert, 'cameraId');
      if (cameraId) alertsByCamera.set(cameraId, (alertsByCamera.get(cameraId) ?? 0) + 1);
    }
  }
  return {
    availability: {
      alerts: data.availability.alerts,
      cameras: data.availability.cameras,
      visits: data.availability.visits,
    },
    metrics: [
      {
        label: 'Alerts loaded',
        value: data.availability.alerts ? String(data.alerts.length) : '—',
        detail: data.availability.alerts
          ? `${activeAlerts.length} active in the current bounded result`
          : 'Alerts unavailable',
        tone: alertCounts.critical ? ('critical' as const) : ('primary' as const),
      },
      {
        label: 'Cameras loaded',
        value: data.availability.cameras ? String(data.cameras.length) : '—',
        detail: data.availability.cameras
          ? 'Current site camera result; open Camera Analytics for status'
          : 'Camera status unavailable',
        tone: 'primary' as const,
      },
      {
        label: 'LNPR visits loaded',
        value: data.availability.visits ? String(data.visits.length) : '—',
        detail: data.availability.visits
          ? 'Current bounded result; not an all-visits total'
          : 'LNPR unavailable',
        tone: 'primary' as const,
      },
    ],
    alertCounts,
    cameras: data.availability.cameras
      ? data.cameras.map((camera) => ({
          id: camera.id,
          label: camera.name || camera.id,
          alertCount: data.availability.alerts ? (alertsByCamera.get(camera.id) ?? 0) : 0,
          online: cameraStatus(camera) === 'live',
        }))
      : [],
    visits: data.availability.visits
      ? data.visits.map((visit) => ({
          id: visit.id,
          plate: stringField(visit, 'plateText', 'plate', 'licensePlate') || 'UNKNOWN',
          status: titleCase(stringField(visit, 'status', 'decision', 'severity') || 'logged'),
          timestamp: formatTimestamp(stringField(visit, 'firstSeenAt', 'entryAt', 'createdAt')),
        }))
      : [],
    occupancy: undefined,
  };
}
function analyticsErrorMessage(error: MobileApiError) {
  if (error.status === 403 || /DENIED|FORBIDDEN|PERMISSION/i.test(error.code)) {
    return 'Your current role is not authorized to read analytics for this site.';
  }
  if (error.status === 404 || /DISABLED|NOT_FOUND/i.test(error.code)) {
    return 'Analytics is not enabled for this tenant or site.';
  }
  if (error.code === 'MOBILE_ANALYTICS_CONTRACT_INVALID') return error.message;
  return error.retryable
    ? 'Analytics is temporarily unavailable. Check the connection and retry.'
    : error.message;
}
function mapMobileNotifications(notifications: readonly MobileNotification[]): NotificationRow[] {
  return notifications
    .map((notification): NotificationRow | null => {
      const id = notification.id?.trim();
      const targetId = notification.resource?.resourceId?.trim();
      const target = notification.resource?.resourceType;
      if (
        !id ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(id) ||
        !target ||
        !['alert', 'camera', 'recording', 'lnpr', 'report-delivery'].includes(target) ||
        !targetId
      )
        return null;
      const occurredAt = notification.occurredAt?.trim();
      const severity = notification.severity?.trim().toLowerCase() || 'routine';
      const reportDelivery = target === 'report-delivery';
      const reportPresentation = reportDelivery
        ? reportDeliveryPresentation(notification)
        : undefined;
      return {
        id,
        target,
        targetId,
        title: reportPresentation
          ? reportPresentation.title
          : notification.title?.trim() || 'Alert requires review',
        message: reportPresentation
          ? reportPresentation.message
          : notification.message?.trim() ||
            'Open the notification to verify current access and review the alert.',
        source: notification.source?.trim() || 'Current workspace',
        timestamp: relativeTime(occurredAt),
        occurredAt,
        category: reportDelivery
          ? 'report'
          : severity === 'critical' || severity === 'high'
            ? 'critical'
            : target === 'lnpr'
              ? 'lnpr'
              : notification.category?.trim().toLowerCase() === 'system'
                ? 'system'
                : 'routine',
        read: notification.read === true,
      };
    })
    .filter((notification): notification is NotificationRow => Boolean(notification))
    .sort((left, right) => notificationTimestamp(right) - notificationTimestamp(left));
}

function mergeNotificationRows(
  current: readonly NotificationRow[],
  incoming: readonly NotificationRow[],
) {
  const byId = new Map(current.map((row) => [row.id, row]));
  for (const row of incoming) byId.set(row.id, row);
  return Array.from(byId.values()).sort(
    (left, right) => notificationTimestamp(right) - notificationTimestamp(left),
  );
}

function notificationTimestamp(notification: NotificationRow) {
  const parsed = Date.parse(notification.occurredAt || '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function notificationResolverStateFromError(
  error: MobileApiError,
): Exclude<NotificationResolverState, 'resolving' | 'deferred-auth'> {
  return notificationResolverFailureFromError(error).state;
}

function analyticsCapabilitiesFrom(
  analytics?: MobileAnalyticsResponse,
): MobileAnalyticsCapabilities {
  const available = (
    section: MobileAnalyticsResponse['sections'][keyof MobileAnalyticsResponse['sections']],
  ) => section.status !== 'unavailable';
  return {
    overview: Boolean(analytics && available(analytics.sections.overview)),
    alerts: Boolean(analytics && available(analytics.sections.alerts)),
    cameras: Boolean(analytics && available(analytics.sections.cameras)),
    occupancy: Boolean(analytics && available(analytics.sections.occupancy)),
    lnpr: Boolean(analytics && available(analytics.sections.lpr)),
  };
}

function mobilePushProviderCapability(data: OperationalData): MobilePushProviderCapability {
  if (!PUSH_AVAILABLE) return { status: 'unconfigured' };
  const dashboardCapability = record(data.dashboard.capabilities).push;
  const cameraCapabilities = data.cameras
    .map((camera) => record(camera.capabilities).push)
    .filter((value) => typeof value === 'boolean');
  const enabled = dashboardCapability === true || cameraCapabilities.includes(true);
  const declared = typeof dashboardCapability === 'boolean' || cameraCapabilities.length > 0;
  return enabled
    ? { status: 'available', provider: 'firebase' }
    : { status: declared ? 'disabled' : 'unavailable' };
}

function uniqueCameraFilterOptions(cameras: readonly CanonicalCamera[], field: 'floorId') {
  const ids = new Set(
    cameras
      .map((camera) => stringField(camera, field))
      .filter((value): value is string => Boolean(value)),
  );
  return Array.from(ids)
    .sort()
    .map((id) => ({ key: id, label: id, icon: 'layers' }));
}

function settingsPreferencesFrom(preferences: CanonicalPreferences): MobileSettingsPreferences {
  const row = record(preferences.notificationPrefs);
  return {
    criticalAlerts: booleanPreference(row.criticalAlerts, true),
    systemUpdates: booleanPreference(row.systemUpdates, true),
    lnprHits: booleanPreference(row.lnprHits, true),
    defaultCameraQuality: 'sd',
    autoStartLive: booleanPreference(row.autoStartLive, true),
    backgroundPush: booleanPreference(row.backgroundPush, false),
  };
}

function booleanPreference(value: unknown, fallback: boolean) {
  return typeof value === 'boolean' ? value : fallback;
}

function relativeTime(value?: string) {
  if (!value) return 'Time unavailable';
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return 'Time unavailable';
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  if (elapsedMinutes < 1) return 'Just now';
  if (elapsedMinutes < 60) return `${elapsedMinutes}m ago`;
  if (elapsedMinutes < 1_440) return `${Math.floor(elapsedMinutes / 60)}h ago`;
  return formatTimestamp(value);
}

function NativeStateView(props: {
  title: string;
  message?: string;
  loading?: boolean;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
}) {
  return (
    <View style={styles.stateSafeArea}>
      <View style={styles.stateContent}>
        {props.loading ? <ActivityIndicator color="#a2c9ff" size="large" /> : null}
        <Text style={styles.stateTitle}>{props.title}</Text>
        {props.message ? <Text style={styles.stateMessage}>{props.message}</Text> : null}
        {props.actionLabel && props.onAction ? (
          <Pressable onPress={props.onAction} style={styles.primaryButton}>
            <Text style={styles.primaryButtonText}>{props.actionLabel}</Text>
          </Pressable>
        ) : null}
        {props.secondaryActionLabel && props.onSecondaryAction ? (
          <Pressable onPress={props.onSecondaryAction} style={styles.secondaryButton}>
            <Text style={styles.secondaryButtonText}>{props.secondaryActionLabel}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function ScreenWithNotice(props: {
  children: React.ReactNode;
  error?: string | null;
  notice?: string | null;
}) {
  return (
    <View style={styles.screenFrame}>
      {props.error || props.notice ? (
        <View style={[styles.notice, props.error ? styles.errorNotice : styles.infoNotice]}>
          <Text style={styles.noticeText}>{props.error || props.notice}</Text>
        </View>
      ) : null}
      <View style={styles.screenContent}>{props.children}</View>
    </View>
  );
}

function BusyOverlay() {
  return (
    <View accessibilityLabel="Loading" style={styles.busyOverlay}>
      <ActivityIndicator color="#a2c9ff" size="large" />
    </View>
  );
}

function tenantsFromDiscovery(value: unknown): ApprovedTenant[] {
  const root = record(value);
  const candidates = Array.isArray(value)
    ? value
    : (arrayField(root, 'tenants', 'organizations', 'items') ?? [value]);
  const approved: ApprovedTenant[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const row = record(candidate);
    const tenantId = stringField(row, 'tenantId', 'id', 'code', 'organizationCode');
    const normalizedTenantId = tenantId?.toLowerCase();
    if (!tenantId || !normalizedTenantId || seen.has(normalizedTenantId)) continue;
    seen.add(normalizedTenantId);
    approved.push({
      tenantId,
      organization: stringField(row, 'organization', 'organizationCode', 'code') || tenantId,
      label: stringField(row, 'displayLabel', 'displayName', 'name', 'label') || tenantId,
    });
  }
  return approved;
}

function tenantFromSession(session: AuthSession): ApprovedTenant | null {
  const tenantId = session.tenantId?.trim();
  return tenantId ? { tenantId, organization: tenantId, label: tenantId } : null;
}

async function currentDeviceInfo(
  secureStorage: ReturnType<typeof createExpoSecureSessionStorage>,
): Promise<MobileDeviceInfo> {
  return getOrCreateMobileDeviceInfo({
    secureStorage,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    appVersion: APP_VERSION,
    osVersion: String(Platform.Version),
  });
}

function valueOr<T>(result: MobileApiResult<T>, fallback: T): T {
  return result.ok ? result.data : fallback;
}

function stringArrayField(value: unknown, key: string) {
  const field = record(value)[key];
  return Array.isArray(field)
    ? field.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
    : [];
}

function buildAlertFilters(
  input: {
    severity: 'all' | AlertSeverity;
    status: string;
    category: string;
    search: string;
    timeRange: AlertTimeRange;
    order: 'occurredAt_desc' | 'occurredAt_asc';
    type?: string;
    floorId?: string;
    zoneId?: string;
    cameraId?: string;
  },
  now: number,
): MobileAlertFilters {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const from =
    input.timeRange === 'today'
      ? today.getTime()
      : input.timeRange === '24h'
        ? now - 24 * 60 * 60 * 1000
        : input.timeRange === '7d'
          ? now - 7 * 24 * 60 * 60 * 1000
          : input.timeRange === '30d'
            ? now - 30 * 24 * 60 * 60 * 1000
            : 0;
  return {
    severity: input.severity === 'all' ? undefined : input.severity,
    status: input.status === 'all' ? undefined : input.status,
    category: input.category === 'all' ? undefined : input.category,
    search: input.search.trim() || undefined,
    type: input.type,
    floorId: input.floorId,
    zoneId: input.zoneId,
    cameraId: input.cameraId,
    from,
    to: now,
    order: input.order,
  };
}

function buildLnprFilters(input: {
  disposition: 'all' | PlateDisposition;
  search: string;
  order: 'occurredAt_desc' | 'occurredAt_asc';
}): MobileLnprFilters {
  return {
    disposition: input.disposition === 'all' ? undefined : input.disposition,
    search: input.search.trim() || undefined,
    order: input.order,
  };
}

function lnprAggregateFromMeta(meta: Record<string, unknown>): LnprAggregate | undefined {
  const aggregate = record(meta.aggregate);
  const total = numberField(aggregate, 'total');
  const completeness = stringField(aggregate, 'completeness');
  const rawBuckets = aggregate.byDisposition;
  if (total === undefined || total < 0 || completeness !== 'complete' || !Array.isArray(rawBuckets))
    return undefined;
  const byDisposition = rawBuckets
    .map((value) => {
      const bucket = record(value);
      const disposition = stringField(bucket, 'disposition');
      const count = numberField(bucket, 'count');
      return disposition && count !== undefined && count >= 0
        ? { disposition, count: Math.floor(count) }
        : undefined;
    })
    .filter((value): value is { disposition: string; count: number } => Boolean(value));
  if (byDisposition.length !== rawBuckets.length) return undefined;
  return {
    total: Math.floor(total),
    byDisposition,
    generatedAt: stringField(aggregate, 'generatedAt'),
    completeness: 'complete',
  };
}

function operationalPage<T>(result: MobileApiResult<T[]>, loadedCount: number): OperationalPage {
  if (!result.ok) return { page: 1, hasMore: false };
  const page = Math.max(1, Math.floor(numberField(result.meta, 'page') ?? 1));
  const totalValue = numberField(result.meta, 'total');
  const total = totalValue === undefined ? undefined : Math.max(0, Math.floor(totalValue));
  return {
    page,
    total,
    hasMore: total === undefined ? result.data.length >= 50 : loadedCount < total,
  };
}

function mergeCanonicalRows<T extends { id: string }>(current: T[], next: T[]) {
  const merged = new Map(current.map((row) => [row.id, row]));
  for (const row of next) merged.set(row.id, row);
  return Array.from(merged.values());
}

function cameraStatus(camera: CanonicalCamera): LiveCamera['status'] {
  const status = (stringField(camera, 'status', 'state') || 'offline').toLowerCase();
  if (status.includes('motion')) return 'motion';
  if (status.includes('online') || status.includes('healthy') || status.includes('live'))
    return 'live';
  if (status.includes('degraded') || status.includes('connecting') || status.includes('unknown'))
    return 'degraded';
  return 'offline';
}

function alertSeverity(value?: string): AlertSeverity {
  const severity = value?.toLowerCase() || '';
  if (severity.includes('critical') || severity.includes('urgent')) return 'critical';
  if (severity.includes('high') || severity.includes('warning')) return 'high';
  return 'medium';
}

function siteSelectionNotice(sites: CanonicalSite[], existing: string | null) {
  if (existing) return existing;
  if (sites.length === 0) return 'No authorized sites were returned.';
  return null;
}

function isOfflineError(error: MobileApiError) {
  return (
    error.code === 'NETWORK_UNAVAILABLE' || error.code === 'REQUEST_TIMEOUT' || error.retryable
  );
}

function isTab(value: string): value is Tab {
  return ['Live', 'Alerts', 'Dashboard', 'LNPR', 'Recordings'].includes(value);
}

function validOrganizationCode(value: string) {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/.test(value);
}

function validWorkEmail(value: string) {
  return value.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function discoveryErrorMessage(error: MobileApiError) {
  if (error.status === 404 || error.code === 'MOBILE_API_UNAVAILABLE') {
    return 'Mobile workspace discovery is unavailable on this server. Ask your administrator to deploy and enable the current mobile API.';
  }
  return error.message;
}

function record(value: unknown): CanonicalRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as CanonicalRecord)
    : {};
}

function stringField(value: unknown, ...keys: string[]) {
  const row = record(value);
  for (const key of keys) {
    const candidate = row[key];
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return undefined;
}

function numberField(value: unknown, ...keys: string[]) {
  const row = record(value);
  for (const key of keys) {
    const candidate = row[key];
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
  }
  return undefined;
}

function arrayField(value: unknown, ...keys: string[]) {
  const row = record(value);
  for (const key of keys) {
    if (Array.isArray(row[key])) return row[key] as unknown[];
  }
  return undefined;
}

function safeHttpsUri(value: unknown, ...keys: string[]) {
  const candidate = stringField(value, ...keys);
  if (!candidate) return undefined;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password
      ? candidate
      : undefined;
  } catch {
    return undefined;
  }
}

function optionalTimestamp(value?: string) {
  return value ? formatTimestamp(value) : undefined;
}

function formatTimestamp(value?: string | Date) {
  if (!value) return 'Time unavailable';
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unavailable';
}

function titleCase(value: string) {
  return value ? `${value.charAt(0).toUpperCase()}${value.slice(1).replace(/[_-]+/g, ' ')}` : value;
}

function hasAccessPermission(access: CanonicalAccess | null, permission: string) {
  return Boolean(
    access?.permissions.includes('*') ||
      access?.permissions.includes(permission) ||
      access?.scopedPermissions.includes(permission),
  );
}

function effectivePermissionCount(access: CanonicalAccess | null) {
  if (!access) return 0;
  return new Set([
    ...(Array.isArray(access.permissions) ? access.permissions : []),
    ...(Array.isArray(access.scopedPermissions) ? access.scopedPermissions : []),
  ]).size;
}

function errorMessage(error: unknown) {
  return error instanceof Error && error.message.trim() ? error.message : 'The request failed.';
}

const styles = StyleSheet.create({
  app: { backgroundColor: '#0d1117', flex: 1 },
  screenFrame: { flex: 1 },
  screenContent: { flex: 1 },
  notice: { borderBottomWidth: 1, paddingHorizontal: 14, paddingVertical: 9 },
  errorNotice: { backgroundColor: '#4a171b', borderBottomColor: '#f85149' },
  infoNotice: { backgroundColor: '#13253a', borderBottomColor: '#58a6ff' },
  noticeText: { color: '#f0f6fc', fontSize: 13, lineHeight: 18 },
  sessionBar: {
    alignItems: 'center',
    backgroundColor: '#111820',
    borderBottomColor: '#30363d',
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  sessionScope: { color: '#f0f6fc', flex: 1, fontSize: 13, fontWeight: '600' },
  sessionAction: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 5 },
  sessionActionText: { color: '#a2c9ff', fontSize: 13, fontWeight: '600' },
  stateSafeArea: { backgroundColor: '#0d1117', flex: 1 },
  stateContent: { alignItems: 'center', flex: 1, gap: 16, justifyContent: 'center', padding: 28 },
  stateTitle: { color: '#f0f6fc', fontSize: 22, fontWeight: '700', textAlign: 'center' },
  stateMessage: { color: '#c0c7d4', fontSize: 15, lineHeight: 22, textAlign: 'center' },
  primaryButton: {
    alignItems: 'center',
    backgroundColor: '#a2c9ff',
    borderRadius: 6,
    minWidth: 160,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  primaryButtonText: { color: '#00315c', fontSize: 15, fontWeight: '700' },
  secondaryButton: {
    alignItems: 'center',
    borderColor: '#58606c',
    borderRadius: 6,
    borderWidth: 1,
    minWidth: 160,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  secondaryButtonText: { color: '#f0f6fc', fontSize: 15, fontWeight: '600' },
  busyOverlay: {
    alignItems: 'center',
    backgroundColor: 'rgba(13,17,23,0.72)',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
});

export default NativeApp;

function sameSessionScope(current: AuthSession | null, expected: AuthSession) {
  if (!current) return false;
  const currentPrincipal = current.principalId?.trim() || current.sessionId?.trim();
  const expectedPrincipal = expected.principalId?.trim() || expected.sessionId?.trim();
  return (
    current.tenantId?.trim() === expected.tenantId?.trim() &&
    currentPrincipal === expectedPrincipal &&
    current.sessionId?.trim() === expected.sessionId?.trim()
  );
}
