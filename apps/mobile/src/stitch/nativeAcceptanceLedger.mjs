export const NATIVE_STITCH_ACCEPTANCE = Object.freeze({
  'a02-sign-in-redesigned': entry(
    'src/native/screens/AuthScreen.tsx',
    'browser-free credential sign-in',
    'implemented',
  ),
  'a04-mfa-challenge-redesigned': entry(
    'src/native/screens/AuthScreen.tsx',
    'identity-provider challenge; no native MFA credential collector',
    'external-authority',
  ),
  'a07-site-selection': entry(
    'src/native/screens/SiteSelectionScreen.tsx',
    'authorized site selection',
    'implemented',
  ),
  'b04-filter-sheet': entry(
    'src/native/components/OperationalFilterSheet.tsx',
    'reusable multi-section filter modal',
    'implemented',
  ),
  'b05-notification-center': entry(
    'src/native/screens/NotificationsScreen.tsx',
    'durable notification inbox',
    'implemented',
  ),
  'b06-notification-resolver': entry(
    'src/native/screens/NotificationResolverScreen.tsx',
    'permission-checked notification deep-link resolver',
    'implemented',
  ),
  'b07-confirmation-sheets': entry(
    'src/native/screens/SettingsScreen.tsx',
    'safe-area confirmation dialog variants',
    'shared-native-state',
  ),
  'c01-dashboard-operator-center': entry(
    'src/native/screens/DashboardScreen.tsx',
    'operator dashboard root',
    'implemented',
  ),
  'c09-analytics-overview': entry(
    'src/native/screens/AnalyticsScreen.tsx',
    'Overview section',
    'shared-native-state',
  ),
  'c10-alert-analytics': entry(
    'src/native/screens/AnalyticsScreen.tsx',
    'Alerts section',
    'shared-native-state',
  ),
  'c11-analytics-cameras': entry(
    'src/native/screens/AnalyticsScreen.tsx',
    'Cameras section',
    'shared-native-state',
  ),
  'c12-occupancy-analytics': entry(
    'src/native/screens/AnalyticsScreen.tsx',
    'Occupancy section',
    'shared-native-state',
  ),
  'c13-lnpr-traffic': entry(
    'src/native/screens/AnalyticsScreen.tsx',
    'LNPR section',
    'shared-native-state',
  ),
  'd01-live-grid-high-visibility': entry(
    'src/native/screens/LiveScreen.tsx',
    'responsive live camera grid',
    'implemented',
  ),
  'd05-camera-detail': entry(
    'src/native/screens/details/CameraDetailScreen.tsx',
    'camera detail',
    'implemented',
  ),
  'd06-fullscreen-live-camera': entry(
    'src/native/media/NativeLiveVideoSurface.tsx',
    'full-screen native live playback',
    'implemented',
  ),
  'd07-camera-diagnostics': entry(
    'src/native/screens/CameraDiagnosticsScreen.tsx',
    'camera diagnostics',
    'implemented',
  ),
  'e01-alert-inbox-live-queue': entry(
    'src/native/screens/AlertsScreen.tsx',
    'alert queue',
    'implemented',
  ),
  'e03-alert-detail-investigation': entry(
    'src/native/screens/details/AlertDetailScreen.tsx',
    'alert investigation',
    'implemented',
  ),
  'e04-evidence-viewer-sector-a-breach': entry(
    'src/native/screens/EvidenceViewerScreen.tsx',
    'still and video evidence viewer',
    'implemented',
  ),
  'f01-lnpr-visit-list': entry(
    'src/native/screens/LnprScreen.tsx',
    'LNPR visit feed',
    'implemented',
  ),
  'f04-plate-visit-detail-standard': entry(
    'src/native/screens/details/LnprEventDetailScreen.tsx',
    'standard plate visit state',
    'shared-native-state',
  ),
  'f04-plate-hit-triage-critical-hit': entry(
    'src/native/screens/details/LnprEventDetailScreen.tsx',
    'critical hit triage state',
    'shared-native-state',
  ),
  'f07-plate-vehicle-history': entry(
    'src/native/screens/VehicleHistoryScreen.tsx',
    'vehicle history',
    'implemented',
  ),
  'f12-lpr-export': entry(
    'src/native/screens/LnprExportScreen.tsx',
    'export reference is unavailable until an owner-authorized LNPR export contract exists',
    'contract-blocked',
  ),
  'g01-recordings-browser': entry(
    'src/native/screens/RecordingsScreen.tsx',
    'recordings browser',
    'implemented',
  ),
  'g07-export-setup': entry(
    'src/native/screens/ExportWorkflowScreen.tsx',
    'setup state',
    'shared-native-state',
  ),
  'g08-export-job-progress': entry(
    'src/native/screens/ExportWorkflowScreen.tsx',
    'queued and running states',
    'shared-native-state',
  ),
  'g09-export-complete-share': entry(
    'src/native/screens/ExportWorkflowScreen.tsx',
    'downloaded and shared states',
    'shared-native-state',
  ),
  'g13-recording-empty-error-expired-states': entry(
    'src/native/screens/RecordingsScreen.tsx',
    'empty/error/expired/restricted states',
    'shared-native-state',
  ),
  'h01-settings-home': entry(
    'src/native/screens/SettingsScreen.tsx',
    'settings home',
    'implemented',
  ),
  'h02-profile-detail-redesigned': entry(
    'src/native/screens/SettingsScreen.tsx',
    'profile section',
    'shared-native-state',
  ),
  'h04-notification-preferences': entry(
    'src/native/screens/SettingsScreen.tsx',
    'notification preferences section',
    'shared-native-state',
  ),
  'h10-clear-local-cache': entry(
    'src/native/screens/SettingsScreen.tsx',
    'local cache section and confirmation',
    'shared-native-state',
  ),
  'h11-privacy-policy': entry(
    'src/native/screens/SettingsScreen.tsx',
    'authoritative privacy-policy handoff',
    'shared-native-state',
  ),
  'h12-active-sessions': entry(
    'src/native/screens/SettingsScreen.tsx',
    'active sessions section',
    'shared-native-state',
  ),
  'h13-security-settings': entry(
    'src/native/screens/SettingsScreen.tsx',
    'security settings section',
    'shared-native-state',
  ),
  'h14-user-role-management': entry(
    'src/native/screens/SettingsScreen.tsx',
    'reference only; no mobile owner contract for role mutation',
    'contract-blocked',
  ),
  'h16-watchlist-admin': entry(
    'src/native/screens/SettingsScreen.tsx',
    'reference only; no mobile owner contract for watchlist administration',
    'contract-blocked',
  ),
  'h17-audit-log': entry(
    'src/native/screens/SettingsScreen.tsx',
    'reference only; no mobile owner contract for audit-log administration',
    'contract-blocked',
  ),
  'h18-help-support-about': entry(
    'src/native/screens/SettingsScreen.tsx',
    'help and about section',
    'shared-native-state',
  ),
  'i01-offline-global-state': entry(
    'src/native/screens/FailureStateScreen.tsx',
    'offline state',
    'shared-native-state',
  ),
  'i04-api-error-retry': entry(
    'src/native/screens/FailureStateScreen.tsx',
    'retryable API error state',
    'shared-native-state',
  ),
  'i05-permission-denied': entry(
    'src/native/screens/FailureStateScreen.tsx',
    'permission-denied state',
    'shared-native-state',
  ),
  'i06-session-expired': entry(
    'src/native/screens/FailureStateScreen.tsx',
    'session-expired state',
    'shared-native-state',
  ),
  'i10-maintenance-mode': entry(
    'src/native/screens/FailureStateScreen.tsx',
    'maintenance state',
    'shared-native-state',
  ),
  'i14-device-storage-full': entry(
    'src/native/screens/FailureStateScreen.tsx',
    'storage-full state',
    'shared-native-state',
  ),
});

function entry(nativeSurface, nativeState, implementationStatus) {
  return Object.freeze({
    nativeSurface,
    nativeState,
    implementationStatus,
    controlAuthority: 'screenRegistry.SCREEN_ACTIONS',
    phoneVisualEvidence:
      'artifacts/mobile-v1/native-device-proof/stitch-ui-20260719/f22/screens-accepted',
    tabletVisualEvidence:
      'artifacts/mobile-v1/native-device-proof/stitch-ui-20260719/tablet/screens-accepted',
  });
}
