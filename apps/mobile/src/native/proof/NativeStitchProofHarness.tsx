import React, { useEffect, useMemo, useState } from 'react';
import { Linking, LogBox, Pressable, StyleSheet, View } from 'react-native';

import { OperationalFilterSheet, ConfirmationDialog, VeyvizText } from '../components';
import { NativeLiveVideoSurface } from '../media/NativeLiveVideoSurface';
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
  LnprExportScreen,
  LnprScreen,
  NotificationResolverScreen,
  NotificationsScreen,
  RecordingsScreen,
  SettingsScreen,
  SiteSelectionScreen,
  VehicleHistoryScreen,
} from '../screens';
import { MfaScreen } from '../screens/MfaScreen';
import { AlertDetailScreen, CameraDetailScreen, LnprEventDetailScreen } from '../screens/details';
import { colors, dimensions } from '../theme';
import { resolveProofStartScreen } from '../../stitch/proofStartScreen';
import { SCREENS } from '../../stitch/screenRegistry';
import type { ScreenId } from '../../stitch/types';

export const NATIVE_STITCH_PROOF_SCREEN_IDS = Object.freeze(Object.keys(SCREENS) as ScreenId[]);
const noop = () => undefined;

/** True only for an explicit debug proof request. Production builds always return false. */
export function isNativeStitchProofRequested(
  rawScreenId = process.env.EXPO_PUBLIC_STITCH_PROOF_START_SCREEN_ID,
  isDev = typeof __DEV__ === 'boolean' ? __DEV__ : false,
): boolean {
  return Boolean(isDev && rawScreenId && rawScreenId in SCREENS);
}

/**
 * Uses the existing proof resolver for phase-1 IDs. The explicit registry fallback makes the
 * development capture harness able to display reference/blocked states too; it is unreachable
 * when __DEV__ is false and never changes the production route resolver.
 */
export function resolveNativeStitchProofScreen(
  rawScreenId = process.env.EXPO_PUBLIC_STITCH_PROOF_START_SCREEN_ID,
): ScreenId {
  const resolved = resolveProofStartScreen(rawScreenId, true);
  return rawScreenId && rawScreenId in SCREENS ? (rawScreenId as ScreenId) : resolved;
}

export function NativeStitchProofHarness() {
  const initial = useMemo(() => resolveNativeStitchProofScreen(), []);
  const [screenId, setScreenId] = useState<ScreenId>(initial);
  const [selectorOpen, setSelectorOpen] = useState(false);
  useEffect(() => {
    LogBox.ignoreAllLogs(true);
    const subscription = Linking?.addEventListener?.('url', ({ url }) => {
      const prefix = 'veyviz://stitch-proof/';
      if (!url.startsWith(prefix)) return;
      const requested = decodeURIComponent(url.slice(prefix.length).split(/[?#]/, 1)[0] ?? '');
      if (requested in SCREENS) setScreenId(requested as ScreenId);
    });
    return () => subscription?.remove?.();
  }, []);

  const index = NATIVE_STITCH_PROOF_SCREEN_IDS.indexOf(screenId);
  const move = (delta: number) =>
    setScreenId(
      NATIVE_STITCH_PROOF_SCREEN_IDS[
        (index + delta + NATIVE_STITCH_PROOF_SCREEN_IDS.length) %
          NATIVE_STITCH_PROOF_SCREEN_IDS.length
      ],
    );

  return (
    <View style={styles.root} testID="native-stitch-proof.harness">
      <View key={screenId} style={styles.screen} testID={`native-stitch-proof.screen.${screenId}`}>
        <ProofScreen screenId={screenId} />
      </View>
      {selectorOpen ? (
        <View accessibilityLabel="Stitch proof screen selector" style={styles.selector}>
          <VeyvizText
            color="textPrimary"
            numberOfLines={2}
            style={styles.selectorLabel}
            variant="micro"
          >
            {index + 1}/47 {screenId}
          </VeyvizText>
          <Pressable
            accessibilityLabel="Previous Stitch proof screen"
            onPress={() => move(-1)}
            style={styles.selectorButton}
          >
            <VeyvizText color="primary" weight="700">
              PREV
            </VeyvizText>
          </Pressable>
          <Pressable
            accessibilityLabel="Next Stitch proof screen"
            onPress={() => move(1)}
            style={styles.selectorButton}
          >
            <VeyvizText color="primary" weight="700">
              NEXT
            </VeyvizText>
          </Pressable>
          <Pressable
            accessibilityLabel="Hide Stitch proof screen selector"
            onPress={() => setSelectorOpen(false)}
            style={styles.selectorButton}
          >
            <VeyvizText color="textSecondary">HIDE</VeyvizText>
          </Pressable>
        </View>
      ) : (
        <Pressable
          accessibilityLabel={`Show Stitch proof screen selector, ${index + 1} of 47`}
          onPress={() => setSelectorOpen(true)}
          style={styles.selectorHandle}
          testID="native-stitch-proof.selector.show"
        >
          <VeyvizText color="textSecondary" variant="micro">
            {index + 1}
          </VeyvizText>
        </Pressable>
      )}
    </View>
  );
}

function ProofScreen({ screenId }: { readonly screenId: ScreenId }) {
  switch (screenId) {
    case 'a02-sign-in-redesigned':
      return (
        <AuthScreen
          operatorId="OP-2048-ALPHA"
          authorizationKey=""
          onOperatorIdChange={noop}
          onAuthorizationKeyChange={noop}
          onSignIn={noop}
          onRecover={noop}
          onSso={noop}
          onTerms={noop}
          onPrivacy={noop}
        />
      );
    case 'a04-mfa-challenge-redesigned':
      return (
        <MfaScreen
          code=""
          expiresIn="0:55"
          onCodeChange={noop}
          onSubmit={noop}
          onResend={noop}
          onNavigateHome={noop}
          onOpenProfile={noop}
        />
      );
    case 'a07-site-selection':
      return <SiteSelectionScreen {...siteProps} />;
    case 'b04-filter-sheet':
      return <FilterProof />;
    case 'b05-notification-center':
      return <NotificationsScreen {...notificationProps} />;
    case 'b06-notification-resolver':
      return (
        <NotificationResolverScreen
          state="resolving"
          notification={{
            ...notifications[0],
            title: 'Perimeter Gate 4 Breach',
            message: 'North Campus',
            source: 'CAM-04',
            timestamp: '7m 45s ago',
          }}
          onCancel={noop}
        />
      );
    case 'b07-confirmation-sheets':
      return (
        <ConfirmationDialog
          visible
          title="Sign out of this device?"
          message="Your secure local session will be removed from this device."
          confirmLabel="Sign Out"
          destructive
          onCancel={noop}
          onConfirm={noop}
        />
      );
    case 'c01-dashboard-operator-center':
      return <DashboardScreen {...dashboardProps} />;
    case 'c09-analytics-overview':
      return <AnalyticsScreen {...analyticsProps} section="Overview" />;
    case 'c10-alert-analytics':
      return <AnalyticsScreen {...analyticsProps} section="Alerts" />;
    case 'c11-analytics-cameras':
      return <AnalyticsScreen {...analyticsProps} section="Cameras" />;
    case 'c12-occupancy-analytics':
      return <AnalyticsScreen {...analyticsProps} section="Occupancy" />;
    case 'c13-lnpr-traffic':
      return <AnalyticsScreen {...analyticsProps} section="LNPR" />;
    case 'd01-live-grid-high-visibility':
      return <LiveScreen {...liveProps} />;
    case 'd05-camera-detail':
      return (
        <CameraDetailScreen
          state={{ status: 'ready' }}
          camera={cameraDetail}
          onBack={noop}
          onOpenLive={noop}
          onViewAlerts={noop}
          onViewRecordings={noop}
        />
      );
    case 'd06-fullscreen-live-camera':
      return (
        <NativeLiveVideoSurface
          streamUrl=""
          cameraLabel="CAM-ENT-01 LIVE CAM"
          locationLabel="HQ / Main Entrance"
          statusLabel="LIVE"
          qualityLabel="HD"
          sessionState="unavailable"
          sessionMessage="Secure proof fixture has no media session."
          onClose={noop}
        />
      );
    case 'd07-camera-diagnostics':
      return (
        <CameraDiagnosticsScreen
          state={{ status: 'ready' }}
          diagnostics={cameraDiagnostics}
          onBack={noop}
          onRetry={noop}
          recoveryActions={[
            { id: 'refresh', label: 'Refresh diagnostics', onPress: noop },
            {
              id: 'reboot',
              label: 'Reboot camera',
              description: 'Unavailable: no mobile reboot contract.',
            },
          ]}
        />
      );
    case 'e01-alert-inbox-live-queue':
      return <AlertsScreen {...alertsProps} />;
    case 'e03-alert-detail-investigation':
      return (
        <AlertDetailScreen
          state={{ status: 'ready' }}
          alert={alertDetail}
          onBack={noop}
          onReviewEvidence={noop}
          onAcknowledge={noop}
        />
      );
    case 'e04-evidence-viewer-sector-a-breach':
      return (
        <EvidenceViewerScreen
          evidence={evidence}
          previewState="unavailable"
          clipState="unavailable"
          onBack={noop}
          onOpenLive={noop}
          onOpenRecordings={noop}
        />
      );
    case 'f01-lnpr-visit-list':
      return <LnprScreen {...lnprProps} />;
    case 'f04-plate-visit-detail-standard':
      return (
        <LnprEventDetailScreen
          state={{ status: 'ready' }}
          event={standardLnprDetail}
          onBack={noop}
          onHistory={noop}
        />
      );
    case 'f04-plate-hit-triage-critical-hit':
      return (
        <LnprEventDetailScreen
          state={{ status: 'ready' }}
          event={criticalLnprDetail}
          onBack={noop}
          onHistory={noop}
          onViewProfile={noop}
          onDismissMatch={noop}
        />
      );
    case 'f07-plate-vehicle-history':
      return <VehicleHistoryScreen {...historyProps} />;
    case 'f12-lpr-export':
      return (
        <LnprExportScreen
          eventId="visit-2048"
          cameraLabel="North Gate Camera"
          plate="KL 07 AB 1234"
          timestamp="Today, 10:42"
          confidenceLabel="98.7%"
          zoneLabel="North Gate"
          reason="Incident review"
          includeSnapshots
          includeConfidenceScores
          includeRelatedSightings={false}
          redactMetadata={false}
          onBack={noop}
          onReasonChange={noop}
          onToggleSnapshots={noop}
          onToggleConfidenceScores={noop}
          onToggleRelatedSightings={noop}
          onToggleRedactMetadata={noop}
        />
      );
    case 'g01-recordings-browser':
      return <RecordingsScreen {...recordingsProps} />;
    case 'g07-export-setup':
      return <ExportWorkflowScreen {...exportProps} status="setup" progressPercent={0} />;
    case 'g08-export-job-progress':
      return (
        <ExportWorkflowScreen
          {...exportProps}
          status="running"
          progressPercent={64}
          message="Preparing protected export"
        />
      );
    case 'g09-export-complete-share':
      return (
        <ExportWorkflowScreen
          {...exportProps}
          status="downloaded"
          progressPercent={100}
          fileName="HQ-Entrance-2026-07-19.mp4"
        />
      );
    case 'g13-recording-empty-error-expired-states':
      return (
        <RecordingsScreen
          {...recordingsProps}
          recordings={[]}
          expiredRecordingId="recording-expired"
          emptyMessage="This recording has expired and is no longer available."
          onRetry={noop}
        />
      );
    case 'h01-settings-home':
      return <SettingsProof section="home" />;
    case 'h02-profile-detail-redesigned':
      return <SettingsProof section="profile" />;
    case 'h04-notification-preferences':
      return <SettingsProof section="notifications" />;
    case 'h10-clear-local-cache':
      return <SettingsProof section="cache" />;
    case 'h11-privacy-policy':
      return <SettingsProof section="privacy" />;
    case 'h12-active-sessions':
      return <SettingsProof section="sessions" />;
    case 'h13-security-settings':
      return <SettingsProof section="security" />;
    case 'h14-user-role-management':
      return <SettingsProof section="user-management" />;
    case 'h16-watchlist-admin':
      return <SettingsProof section="watchlist-admin" />;
    case 'h17-audit-log':
      return <SettingsProof section="audit-log" />;
    case 'h18-help-support-about':
      return <SettingsProof section="help" />;
    case 'i01-offline-global-state':
      return (
        <FailureStateScreen
          kind="offline"
          primaryAction={retryAction}
          secondaryAction={settingsAction}
        />
      );
    case 'i04-api-error-retry':
      return <FailureStateScreen kind="generic-error" primaryAction={retryAction} />;
    case 'i05-permission-denied':
      return (
        <FailureStateScreen
          kind="permission-denied"
          primaryAction={requestAccessAction}
          secondaryAction={backAction}
        />
      );
    case 'i06-session-expired':
      return <FailureStateScreen kind="session-expired" primaryAction={signInAction} />;
    case 'i10-maintenance-mode':
      return (
        <FailureStateScreen
          kind="maintenance"
          primaryAction={retryAction}
          secondaryAction={signOutAction}
        />
      );
    case 'i14-device-storage-full':
      return (
        <FailureStateScreen
          kind="storage-full"
          primaryAction={settingsAction}
          secondaryAction={backAction}
        />
      );
  }
}

function FilterProof() {
  return (
    <OperationalFilterSheet
      visible
      variant="alert"
      title="Filter"
      sections={filterSections}
      selectedValues={{
        severity: 'critical',
        status: 'active',
        time: '24h',
        site: 'all',
        camera: 'all',
      }}
      onApplyValues={noop}
      onClose={noop}
    />
  );
}

function SettingsProof({
  section,
}: {
  readonly section: React.ComponentProps<typeof SettingsScreen>['section'];
}) {
  const [current, setCurrent] = useState(section);
  return <SettingsScreen {...settingsProps} section={current} onSectionChange={setCurrent} />;
}

const siteProps: React.ComponentProps<typeof SiteSelectionScreen> = {
  searchQuery: '',
  selectedSiteId: 'sector-a',
  tenantName: 'Quadbridge Security',
  organizationName: 'North Campus SOC',
  onlineCameraCount: 1248,
  activeFaultCount: 14,
  sites: [
    {
      id: 'sector-a',
      name: 'Sector A / Data Center',
      organizationName: 'North Campus SOC',
      subtitle: '124 cameras online',
    },
    {
      id: 'sector-b',
      name: 'Sector B / Logistics Hub',
      organizationName: 'North Campus SOC',
      subtitle: '98 cameras online',
    },
  ],
  organizationExpanded: true,
  tenantExpanded: true,
  northCampusExpanded: true,
  westRimExpanded: false,
  onSearchQueryChange: noop,
  onSelectSite: noop,
  onTenantExpandedChange: noop,
  onOrganizationExpandedChange: noop,
  onNorthCampusExpandedChange: noop,
  onWestRimExpandedChange: noop,
  onEnterDashboard: noop,
  onBack: noop,
  onHelp: noop,
};

const dashboardProps: React.ComponentProps<typeof DashboardScreen> = {
  scopeLabel: 'HQ / Sector A',
  systemHealthLabel: 'OPTIMAL',
  lastSyncLabel: 'LIVE',
  criticalAlertCount: 2,
  criticalTitle: 'Perimeter Gate 4 Breach',
  criticalTypeLabel: 'UNAUTHORIZED ACCESS',
  criticalSummary: 'Movement detected near the restricted perimeter gate.',
  criticalTimestamp: '2 min ago',
  metrics: [
    { label: 'Cameras Online', value: 124, tone: 'success' },
    { label: 'Active Alerts', value: 2, tone: 'warning' },
    { label: 'LNPR Hits', value: 3, tone: 'neutral' },
  ],
  feeds: [
    { id: 'feed-1', cameraId: 'camera-1', cameraLabel: 'HQ Entrance', online: true },
    { id: 'feed-2', cameraId: 'camera-2', cameraLabel: 'Loading Bay', online: true },
    { id: 'feed-3', cameraId: 'camera-3', cameraLabel: 'North Gate', online: false },
  ],
  feedCount: 124,
  feedReturnedCount: 3,
  incidentCount: 2,
  incidents: [
    {
      id: 'incident-1',
      title: 'Tailgating detected',
      location: 'HQ Entrance',
      elapsedLabel: '5 min ago',
    },
    {
      id: 'incident-2',
      title: 'Camera signal degraded',
      location: 'Loading Bay',
      elapsedLabel: '18 min ago',
    },
  ],
  plateHits: [
    { id: 'plate-1', plate: 'KL 07 AB 1234', ageLabel: '3 min ago', disposition: 'watchlist' },
    { id: 'plate-2', plate: 'KA 01 CD 9087', ageLabel: '14 min ago', disposition: 'match' },
  ],
  onReviewCritical: noop,
  onAcknowledgeCritical: noop,
  onFeedPress: noop,
  onIncidentPress: noop,
  onPlatePress: noop,
  onViewAllFeeds: noop,
  onAnalyticsOverview: noop,
  onAnalyticsAlerts: noop,
  onAnalyticsLnpr: noop,
  onAnalyticsCameras: noop,
  onAnalyticsOccupancy: noop,
  onTabPress: noop,
  previewEnabled: false,
};

const analyticsFixture = {
  generatedAt: '2026-07-19T10:45:00Z',
  scope: {
    tenantId: 'design-proof',
    siteId: 'sector-a',
    cameraIds: [],
    window: '24h' as const,
    from: '2026-07-18T10:45:00Z',
    to: '2026-07-19T10:45:00Z',
  },
  sections: {
    overview: {
      status: 'available' as const,
      metrics: [{ key: 'avg_response_time', value: '02:14' }],
      points: [
        { key: '00:00', values: { alerts: 6 } },
        { key: '04:00', values: { alerts: 11 } },
        { key: '08:00', values: { alerts: 18 } },
        { key: '12:00', values: { alerts: 14 } },
        { key: '16:00', values: { alerts: 22 } },
        { key: '20:00', values: { alerts: 13 } },
      ],
      buckets: [],
      cameras: [],
    },
    alerts: {
      status: 'available' as const,
      metrics: [
        { key: 'avg_response_time', value: '1m 42s' },
        { key: 'false_positive_rate', value: 8.4, unit: '%' },
        { key: 'resolution_rate', value: 94.2, unit: '%' },
      ],
      points: [
        { key: '00:00', values: { alerts: 8 } },
        { key: '06:00', values: { alerts: 15 } },
        { key: '12:00', values: { alerts: 23 } },
        { key: '18:00', values: { alerts: 17 } },
      ],
      buckets: [
        { key: 'Intrusion', value: 18, category: 'critical' },
        { key: 'Access', value: 12, category: 'high' },
        { key: 'Vehicle', value: 7, category: 'medium' },
      ],
      cameras: [],
    },
    cameras: {
      status: 'available' as const,
      metrics: [{ key: 'avg_stream_latency', value: 112, unit: 'ms' }],
      points: [
        { key: '00:00', values: { latency: 98, bitrate: 4.1 } },
        { key: '08:00', values: { latency: 126, bitrate: 3.8 } },
        { key: '16:00', values: { latency: 112, bitrate: 4.3 } },
      ],
      buckets: [],
      cameras: [],
    },
    occupancy: {
      status: 'available' as const,
      metrics: [{ key: 'avg_dwell_time', value: 42, unit: 'min' }],
      points: [
        { key: '06:00', values: { occupancy: 18 } },
        { key: '10:00', values: { occupancy: 64 } },
        { key: '14:00', values: { occupancy: 86 } },
        { key: '18:00', values: { occupancy: 54 } },
      ],
      buckets: [
        { key: 'Reception', value: 74 },
        { key: 'Operations', value: 54 },
        { key: 'Warehouse', value: 31 },
      ],
      cameras: [],
    },
    lpr: {
      status: 'available' as const,
      metrics: [
        { key: 'repeat_vehicles', value: 82 },
        { key: 'avg_confidence', value: 94.2, unit: '%' },
      ],
      points: [
        { key: '00:00', values: { visits: 12 } },
        { key: '06:00', values: { visits: 28 } },
        { key: '12:00', values: { visits: 44 } },
        { key: '18:00', values: { visits: 31 } },
      ],
      buckets: [],
      cameras: [],
    },
  },
};
const analyticsProps: Omit<React.ComponentProps<typeof AnalyticsScreen>, 'section'> = {
  scopeLabel: 'HQ / Sector A',
  analytics: analyticsFixture,
  metrics: [
    { label: 'Total Alerts', value: '128', detail: 'Last 24 hours', tone: 'critical' },
    { label: 'Avg Response', value: '02:14', detail: 'Within SLA', tone: 'success' },
    { label: 'Occupancy Peak', value: '86%', tone: 'warning' },
  ],
  alertCounts: { critical: 4, high: 9, medium: 18 },
  cameras: [
    { id: 'camera-1', label: 'HQ Entrance', alertCount: 4, online: true },
    { id: 'camera-2', label: 'North Gate', alertCount: 2, online: false },
  ],
  visits: [{ id: 'visit-1', plate: 'KL 07 AB 1234', status: 'Watchlist', timestamp: '10:42' }],
  occupancy: {
    currentValue: '54',
    peakValue: '86',
    capacityLabel: '120',
    detail: 'HQ active occupancy',
  },
  availability: { alerts: true, cameras: true, visits: true },
  loadState: 'ready',
  window: '24h',
  onWindowChange: noop,
  onBack: noop,
  onSectionChange: noop,
  onRetry: noop,
  onCameraPress: noop,
  onVisitPress: noop,
  onTabPress: noop,
  onOpenNotifications: noop,
  onChangeScope: noop,
  notificationUnreadCount: 3,
};

const liveProps: React.ComponentProps<typeof LiveScreen> = {
  scopeLabel: 'HQ > SECTOR A',
  previewEnabled: false,
  previewMode: 'off',
  onCameraPress: noop,
  onRetryCamera: noop,
  onTabPress: noop,
  zones: [
    {
      id: 'zone-entrance',
      floorId: 'floor-2',
      floorLabel: 'Floor 2',
      title: 'Entrance',
      statusLabel: '2 ONLINE',
      cameras: [
        { id: 'cam-ent-01', cameraId: 'CAM-ENT-01', label: 'CAM-ENT-01', status: 'live' },
        { id: 'cam-ent-02', cameraId: 'CAM-ENT-02', label: 'CAM-ENT-02', status: 'live' },
      ],
    },
    {
      id: 'zone-corridor',
      floorId: 'floor-2',
      floorLabel: 'Floor 2',
      title: 'Secure Corridor',
      statusLabel: '1 OFFLINE',
      cameras: [
        { id: 'cam-cor-01', cameraId: 'CAM-COR-01', label: 'CAM-COR-01', status: 'offline' },
        { id: 'cam-cor-02', cameraId: 'CAM-COR-02', label: 'CAM-COR-02', status: 'motion' },
      ],
    },
  ],
};
const alertsProps: React.ComponentProps<typeof AlertsScreen> = {
  scopeLabel: 'HQ / Sector A',
  counts: [
    { severity: 'critical', label: 'Critical', count: 4 },
    { severity: 'high', label: 'High', count: 9 },
    { severity: 'medium', label: 'Medium', count: 18 },
  ],
  totalCount: 31,
  lastSyncLabel: 'LIVE',
  alerts: [
    {
      id: 'alert-1',
      title: 'Restricted-area breach',
      location: 'North Entrance',
      timestamp: '2 min ago',
      severity: 'critical',
      statusLabel: 'NEW',
      secondaryLabel: 'Person detected',
      actionLabel: 'Acknowledge',
    },
    {
      id: 'alert-2',
      title: 'Vehicle dwell exceeded',
      location: 'Loading Bay',
      timestamp: '8 min ago',
      severity: 'high',
      statusLabel: 'ACTIVE',
      actionLabel: 'Review',
    },
  ],
  resultState: 'ready',
  searchValue: '',
  statusValue: 'active',
  categoryValue: 'all',
  categoryOptions: [{ key: 'security', label: 'Security', count: 13 }],
  timeRange: '24h',
  order: 'occurredAt_desc',
  onSearchChange: noop,
  onStatusChange: noop,
  onCategoryChange: noop,
  onTimeRangeChange: noop,
  onOrderChange: noop,
  onRefresh: noop,
  onSeverityPress: noop,
  onAlertPress: noop,
  onAlertAction: noop,
  onTabPress: noop,
};

const notifications = [
  {
    id: 'notification-1',
    targetId: 'alert-1',
    target: 'alert' as const,
    title: 'Perimeter Gate 4 Breach',
    message: 'Restricted-zone movement detected at the north perimeter.',
    source: 'Alerts',
    timestamp: '2s ago',
    occurredAt: '2026-07-19T10:40:00Z',
    category: 'critical' as const,
    read: false,
  },
  {
    id: 'notification-2',
    targetId: 'camera-2',
    target: 'camera' as const,
    title: 'Firmware Update Complete',
    message: 'CAM-ENT-01 is online with firmware V2.4.1.',
    source: 'System',
    timestamp: '45s ago',
    occurredAt: '2026-07-19T10:39:17Z',
    category: 'system' as const,
    read: false,
  },
  {
    id: 'notification-3',
    targetId: 'visit-1',
    target: 'lnpr' as const,
    title: 'Watchlist Hit ABC-1234',
    message: 'The vehicle was detected at North Gate.',
    source: 'LPR',
    timestamp: 'Yesterday',
    occurredAt: '2026-07-18T12:16:00Z',
    category: 'lnpr' as const,
    read: true,
  },
  {
    id: 'notification-4',
    targetId: 'report-1',
    target: 'report-delivery' as const,
    title: 'Daily Shift Report Generated',
    message: 'The authorized daily operations report is ready.',
    source: 'Reports',
    timestamp: 'Yesterday',
    occurredAt: '2026-07-18T08:00:00Z',
    category: 'report' as const,
    read: true,
  },
];
const notificationProps: React.ComponentProps<typeof NotificationsScreen> = {
  scopeLabel: 'Global Scope',
  notifications,
  state: 'ready',
  onBack: noop,
  onMarkAllRead: noop,
  onNotificationPress: noop,
  onRefresh: noop,
};

const cameraDetail = {
  id: 'CAM-ENT-01',
  name: 'CAM-ENT-01 Entrance',
  location: 'HQ / Main Site / Lobby',
  status: 'online' as const,
  statusLabel: 'Available for live',
  qualityLabel: '4K UHD / 30 FPS',
  specs: [
    { label: 'IP Address', value: '192.168.10.45' },
    { label: 'Resolution', value: '3840x2160 (4K)' },
    { label: 'Frame Rate', value: '30.0 FPS' },
    { label: 'Bitrate', value: '4.2 Mbps' },
    { label: 'Codec', value: 'H.265 (HEVC)' },
    { label: 'Latency', value: '112ms' },
    { label: 'Firmware Status', value: 'V2.4.1 (Stable)' },
  ],
  recentAlerts: [
    {
      id: 'alert-loitering',
      title: 'Loitering Detected',
      timestamp: '14:12',
      summary: 'Subject present > 5 mins at main entrance.',
      tone: 'warning' as const,
    },
    {
      id: 'alert-tailgating',
      title: 'Tailgating Event',
      timestamp: '09:45',
      summary: 'Multiple entries on single credential.',
      tone: 'critical' as const,
    },
    {
      id: 'alert-door',
      title: 'Door Propped',
      timestamp: 'Yesterday',
      summary: 'Resolved automatically.',
      tone: 'success' as const,
    },
  ],
};
const cameraDiagnostics = {
  cameraId: 'CAM-ENT-01',
  cameraLabel: 'CAM-ENT-01 Entrance',
  locationLabel: 'HQ / Main Site / Lobby',
  statusLabel: 'online',
  statusTone: 'success' as const,
  qualityLabel: '4K UHD / 30 FPS',
  firmwareVersion: 'V2.4.1',
  connection: [
    { label: 'Connection', value: 'Connected', tone: 'success' as const },
    { label: 'Latency', value: '42 ms', tone: 'success' as const },
  ],
  stream: [
    { label: 'Bitrate', value: '4.8 Mbps' },
    { label: 'Packet loss', value: '0.2%' },
  ],
  storage: [{ label: 'Retention', value: '30 days' }],
  recentErrors: [],
};
const alertDetail = {
  id: 'ALERT-8492',
  title: 'Intrusion Detection',
  location: 'HQ / Sector A / Main Entrance',
  severity: 'critical' as const,
  statusLabel: 'CRITICAL',
  completed: false,
  cameraId: 'CAM-04',
  occurredAt: '08:42:15',
  hasPreview: false,
  hasClip: false,
  fields: [
    { label: 'Category', value: 'Unauthorized access' },
    { label: 'Confidence', value: '96.8%' },
    { label: 'Rule', value: 'North perimeter line crossing' },
  ],
  timeline: [
    {
      id: 'timeline-1',
      timestamp: '08:42:15',
      title: 'Alert Generated',
      description:
        'System detected anomalous motion pattern matching restricted posture at Main Entrance.',
    },
    {
      id: 'timeline-2',
      timestamp: '08:42:21',
      title: 'Escalation Notice',
      description: 'Alert escalated to operator queue.',
    },
  ],
};
const evidence = {
  alertId: 'INC-98276-001',
  title: 'Intrusion Detected',
  severity: 'critical' as const,
  cameraId: 'CAM-04-EXT',
  location: 'Perimeter Gate 4',
  occurredAt: '08:42:15 UTC',
  hasPreview: false,
  hasClip: false,
  timeline: [
    { id: 'timeline-1', timestamp: '10:42:18', title: 'Detection captured' },
    { id: 'timeline-2', timestamp: '10:42:25', title: 'Evidence authorization checked' },
  ],
};

const lnprProps: React.ComponentProps<typeof LnprScreen> = {
  scopeLabel: 'HQ / North Gate',
  totalDetectionsLabel: '248 detections today',
  totalCount: 248,
  searchValue: '',
  resultState: 'ready',
  selectedDisposition: 'all',
  order: 'occurredAt_desc',
  visits: [
    {
      id: 'visit-1',
      plate: 'KL 07 AB 1234',
      disposition: 'watchlist',
      statusLabel: 'WATCHLIST HIT',
      cameraLabel: 'North Gate Camera',
      matchLabel: 'Security watchlist',
      vehicleLabel: 'White SUV',
      entryTime: 'Today, 10:42',
    },
    {
      id: 'visit-2',
      plate: 'KA 01 CD 9087',
      disposition: 'logged',
      statusLabel: 'LOGGED',
      cameraLabel: 'South Gate Camera',
      vehicleLabel: 'Black sedan',
      entryTime: 'Today, 10:31',
    },
  ],
  onRetry: noop,
  onRefresh: noop,
  onSearchChange: noop,
  onDispositionChange: noop,
  onOrderChange: noop,
  onFilterPress: noop,
  onAnalyticsPress: noop,
  onVisitPress: noop,
  onPrimaryAction: noop,
  onSecondaryAction: noop,
  onTabPress: noop,
};
const standardLnprDetail = {
  id: 'VISIT-240719-2048',
  cameraId: 'camera-1',
  plate: 'KA 01 CD 9087',
  statusLabel: 'LOGGED',
  statusMessage: 'Routine authorized vehicle visit.',
  variant: 'standard' as const,
  location: 'South Gate',
  fields: [
    { label: 'Direction', value: 'Inbound' },
    { label: 'Confidence', value: '98.4%' },
    { label: 'Vehicle', value: 'Black sedan' },
  ],
  captures: [],
  sightings: [{ id: 'sighting-1', location: 'South Gate', timestamp: 'Today, 10:31' }],
};
const criticalLnprDetail = {
  ...standardLnprDetail,
  id: 'VISIT-240719-2049',
  plate: 'KL 07 AB 1234',
  statusLabel: 'CRITICAL HIT',
  statusMessage: 'Vehicle matched the active security watchlist.',
  variant: 'critical' as const,
  matchLabel: 'Priority watchlist',
  location: 'North Gate',
};
const historyProps: React.ComponentProps<typeof VehicleHistoryScreen> = {
  plate: 'KL 07 AB 1234',
  scopeLabel: 'HQ authorized history',
  totalCount: 3,
  resultState: 'ready',
  sightings: [
    {
      id: 'sighting-1',
      location: 'North Gate',
      timestamp: 'Today, 10:42',
      cameraLabel: 'North Gate Camera',
      directionLabel: 'Inbound',
      dispositionLabel: 'Watchlist',
    },
    {
      id: 'sighting-2',
      location: 'West Exit',
      timestamp: '17 Jul, 18:26',
      cameraLabel: 'West Exit Camera',
      directionLabel: 'Outbound',
      dispositionLabel: 'Logged',
    },
  ],
  onBack: noop,
  onRetry: noop,
  onRefresh: noop,
  onOpenSighting: noop,
};

const recordingsProps: React.ComponentProps<typeof RecordingsScreen> = {
  scopeLabel: 'HQ / Sector A',
  searchValue: '',
  selectedFilter: 'All',
  filters: ['All', 'Available', 'Partial', 'Unavailable'],
  breadcrumb: ['Headquarters', 'Sector A'],
  recordings: [
    {
      id: 'recording-1',
      cameraLabel: 'HQ Entrance',
      locationLabel: 'Ground Floor / Main Entrance',
      status: 'available',
      timestampLabel: 'Today, 10:42',
      detailLabel: '30 day retention',
    },
    {
      id: 'recording-2',
      cameraLabel: 'Loading Bay',
      locationLabel: 'Ground Floor / West Wing',
      status: 'partial',
      timestampLabel: 'Today, 10:31',
      detailLabel: 'Motion event',
    },
  ],
  onSearchChange: noop,
  onFilterPress: noop,
  onScopePress: noop,
  onRecordingPress: noop,
  onLoadMore: noop,
  onClearFilters: noop,
  onRetry: noop,
  onTabPress: noop,
};
const exportProps: Omit<
  React.ComponentProps<typeof ExportWorkflowScreen>,
  'status' | 'progressPercent'
> = {
  recordingId: 'recording-1',
  recordingTitle: 'HQ Entrance â€” 10:30 to 10:45',
  cameraLabel: 'HQ Entrance',
  exportTitle: 'Incident evidence',
  reason: 'Security review',
  onBack: noop,
  onInitiate: noop,
  onRefresh: noop,
  onDownloadAgain: noop,
  onShare: noop,
};

const settingsProps: Omit<
  React.ComponentProps<typeof SettingsScreen>,
  'section' | 'onSectionChange'
> = {
  tenantLabel: 'Veyviz Operations',
  principalType: 'Operator',
  roles: ['tenant-admin', 'security-operator'],
  permissionCount: 28,
  siteLabel: 'Headquarters',
  deviceLabel: 'Samsung Galaxy F22',
  preferences: {
    criticalAlerts: true,
    systemUpdates: true,
    lnprHits: true,
    defaultCameraQuality: 'sd',
    autoStartLive: false,
    backgroundPush: false,
  },
  pushAvailable: false,
  notificationCategoryControlsAvailable: true,
  liveAutoplayPreferenceAvailable: true,
  sessions: [
    {
      id: 'session-current',
      label: 'Samsung Galaxy F22',
      detail: 'Current session â€¢ Android 13',
      current: true,
    },
    { id: 'session-web', label: 'Chrome on Windows', detail: 'Last active 12 min ago' },
  ],
  securityCapabilities: { mfa: 'enabled', biometricUnlock: 'disabled', passwordManagement: false },
  appVersionLabel: 'Veyviz Mobile 1.0.0',
  onHelp: noop,
  onManageSecurity: noop,
  onBack: noop,
  onChangeSite: noop,
  onUpdatePreferences: noop,
  onClearCache: noop,
  onSignOutOthers: noop,
  onSignOut: noop,
  onSignOutAll: noop,
  onPrivacy: noop,
};

const filterSections = [
  {
    key: 'severity',
    label: 'Severity',
    options: [
      { key: 'critical', label: 'Critical', tone: 'critical' as const },
      { key: 'high', label: 'High', tone: 'warning' as const },
      { key: 'medium', label: 'Medium' },
    ],
  },
  {
    key: 'status',
    label: 'Status',
    options: [
      { key: 'active', label: 'Active' },
      { key: 'acknowledged', label: 'Acknowledged' },
      { key: 'resolved', label: 'Resolved' },
    ],
  },
  {
    key: 'time',
    label: 'Time Range',
    options: [
      { key: '24h', label: 'Last 24h' },
      { key: '7d', label: 'Last 7 Days' },
      { key: 'custom', label: 'Custom Range', disabled: true },
    ],
  },
  {
    key: 'site',
    label: 'Site / Zone',
    options: [
      { key: 'all', label: 'All Sites' },
      { key: 'sector-a', label: 'Sector A' },
    ],
  },
  {
    key: 'camera',
    label: 'Camera',
    options: [
      { key: 'all', label: 'All Cameras' },
      { key: 'hq-entrance', label: 'HQ Entrance' },
    ],
  },
];
const retryAction = { label: 'Retry Connection', intent: 'retry' as const, onPress: noop };
const settingsAction = { label: 'Open Settings', intent: 'settings' as const, onPress: noop };
const requestAccessAction = {
  label: 'Request Access',
  intent: 'request-access' as const,
  onPress: noop,
};
const backAction = { label: 'Go Back', intent: 'back' as const, onPress: noop };
const signInAction = { label: 'Sign In', intent: 'sign-in' as const, onPress: noop };
const signOutAction = { label: 'Sign Out', intent: 'sign-out' as const, onPress: noop };

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  screen: { flex: 1 },
  selector: {
    position: 'absolute',
    zIndex: 20000,
    left: 6,
    right: 6,
    bottom: 6,
    minHeight: dimensions.minimumTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainerLowest,
    padding: 4,
  },
  selectorLabel: { flex: 1 },
  selectorButton: {
    minHeight: dimensions.minimumTouchTarget,
    minWidth: dimensions.minimumTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  selectorHandle: {
    position: 'absolute',
    zIndex: 20000,
    right: 2,
    top: 2,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainerLowest,
    opacity: 0,
  },
});
