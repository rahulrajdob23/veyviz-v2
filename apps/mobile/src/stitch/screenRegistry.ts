import type { BottomTab, ScreenAction, ScreenDefinition, ScreenId } from './types';

export const START_SCREEN_ID: ScreenId = 'a02-sign-in-redesigned';

const screen = (
  id: ScreenId,
  title: string,
  asset: ScreenDefinition['asset'],
  phase: ScreenDefinition['phase'] = 'phase-1',
  tab?: BottomTab,
): ScreenDefinition => ({ id, title, asset, phase, tab });

const html = (sourceBundlePath: string): ScreenDefinition['asset'] => ({
  kind: 'html',
  sourceBundlePath,
});
const image = (sourceBundlePath: string): ScreenDefinition['asset'] => ({
  kind: 'image',
  sourceBundlePath,
});

export const SCREENS: Record<ScreenId, ScreenDefinition> = {
  'a02-sign-in-redesigned': screen(
    'a02-sign-in-redesigned',
    'A02 Sign In - Redesigned',
    html('a02_sign_in_redesigned/code.html'),
  ),
  'a04-mfa-challenge-redesigned': screen(
    'a04-mfa-challenge-redesigned',
    'A04 MFA Challenge - Redesigned',
    html('a04_mfa_challenge_redesigned/code.html'),
  ),
  'a07-site-selection': screen(
    'a07-site-selection',
    'A07 Site Selection',
    html('a06_unified_scope_selection_functional_interactivity/code.html'),
  ),
  'b04-filter-sheet': screen(
    'b04-filter-sheet',
    'B04 Filter Sheet - Reusable',
    html('additional_screens/2/code.html'),
    'phase-1',
  ),
  'b05-notification-center': screen(
    'b05-notification-center',
    'B05 Notification Center',
    image('additional_screens/5/b05_notification_center_3aa8d604.png'),
    'phase-1',
  ),
  'b06-notification-resolver': screen(
    'b06-notification-resolver',
    'B06 Notification Resolver',
    image('b06_notification_resolver_d6ac4c67.png/screen.png'),
  ),
  'b07-confirmation-sheets': screen(
    'b07-confirmation-sheets',
    'Confirmation Sheets',
    html('additional_screens/1/code.html'),
    'phase-1',
  ),
  'c01-dashboard-operator-center': screen(
    'c01-dashboard-operator-center',
    'C01 Dashboard - Operator Center',
    html('c01_dashboard_operator_center_v3/code.html'),
    'phase-1',
    'Dashboard',
  ),
  'c09-analytics-overview': screen(
    'c09-analytics-overview',
    'C09 Analytics Overview',
    image('c09_analytics_overview_1e60003d.png/screen.png'),
    'phase-1',
    'Dashboard',
  ),
  'c10-alert-analytics': screen(
    'c10-alert-analytics',
    'C10 Alert Analytics',
    image('c10_analytics_alerts_e540499d.png/screen.png'),
    'phase-1',
    'Alerts',
  ),
  'c11-analytics-cameras': screen(
    'c11-analytics-cameras',
    'C11 Analytics - Cameras',
    image('c11_analytics_cameras_1fbcca59.png/screen.png'),
    'phase-1',
    'Live',
  ),
  'c12-occupancy-analytics': screen(
    'c12-occupancy-analytics',
    'C12 Occupancy Analytics',
    image('c12_analytics_occupancy_5d8570ab.png/screen.png'),
    'phase-1',
    'Dashboard',
  ),
  'c13-lnpr-traffic': screen(
    'c13-lnpr-traffic',
    'C13 LNPR Traffic',
    image('c13_analytics_lnpr_tab_3ee709e9.png/screen.png'),
    'phase-1',
    'LNPR',
  ),
  'd01-live-grid-high-visibility': screen(
    'd01-live-grid-high-visibility',
    'D01 Live Grid - High Visibility',
    html('d01_live_grid_high_visibility/code.html'),
    'phase-1',
    'Live',
  ),
  'd05-camera-detail': screen(
    'd05-camera-detail',
    'D05 Camera Detail',
    html('d05_camera_detail_hq_entrance_1/code.html'),
    'phase-1',
    'Live',
  ),
  'd06-fullscreen-live-camera': screen(
    'd06-fullscreen-live-camera',
    'D06 Fullscreen Live Camera',
    html('d06_fullscreen_live_camera_1/code.html'),
    'phase-1',
    'Live',
  ),
  'd07-camera-diagnostics': screen(
    'd07-camera-diagnostics',
    'D07 Camera Diagnostics',
    html('d07_camera_diagnostics/code.html'),
    'phase-1',
    'Live',
  ),
  'e01-alert-inbox-live-queue': screen(
    'e01-alert-inbox-live-queue',
    'E01 Alert Inbox - Live Queue',
    html('e01_alert_inbox_live_queue/code.html'),
    'phase-1',
    'Alerts',
  ),
  'e03-alert-detail-investigation': screen(
    'e03-alert-detail-investigation',
    'E03 Alert Detail - Investigation',
    html('e03_alert_detail_investigation/code.html'),
    'phase-1',
    'Alerts',
  ),
  'e04-evidence-viewer-sector-a-breach': screen(
    'e04-evidence-viewer-sector-a-breach',
    'E04 Evidence Viewer - Sector A Breach',
    html('e04_evidence_viewer_sector_a_breach_1/code.html'),
    'phase-1',
    'Alerts',
  ),
  'f01-lnpr-visit-list': screen(
    'f01-lnpr-visit-list',
    'F01 LNPR Visit List',
    html('f01_lnpr_visit_list_live_feed/code.html'),
    'phase-1',
    'LNPR',
  ),
  'f04-plate-visit-detail-standard': screen(
    'f04-plate-visit-detail-standard',
    'F04 Plate Visit Detail - Standard',
    html('f04_plate_visit_detail_standard/code.html'),
    'phase-1',
    'LNPR',
  ),
  'f04-plate-hit-triage-critical-hit': screen(
    'f04-plate-hit-triage-critical-hit',
    'F04 Plate Hit Triage - Critical Hit',
    html('f04_plate_hit_triage_critical_hit/code.html'),
    'phase-1',
    'LNPR',
  ),
  'f07-plate-vehicle-history': screen(
    'f07-plate-vehicle-history',
    'F07 Plate - Vehicle History',
    image('f07_plate_vehicle_history_ff15efb6.png/screen.png'),
    'phase-1',
    'LNPR',
  ),
  'f12-lpr-export': screen(
    'f12-lpr-export',
    'F12 LPR Export',
    image('f12_lpr_export_b2ae0584.png/screen.png'),
    'phase-2-reference',
    'LNPR',
  ),
  'g01-recordings-browser': screen(
    'g01-recordings-browser',
    'G01 Recordings Browser',
    html('g01_recordings_browser_wired/code.html'),
    'phase-1',
    'Recordings',
  ),
  'g07-export-setup': screen(
    'g07-export-setup',
    'G07 Export Setup',
    image('g07_export_setup_e52ebf9d.png/screen.png'),
    'phase-1',
    'Recordings',
  ),
  'g08-export-job-progress': screen(
    'g08-export-job-progress',
    'G08 Export Job Progress',
    image('g08_export_job_progress_65c07f20.png/screen.png'),
    'phase-1',
    'Recordings',
  ),
  'g09-export-complete-share': screen(
    'g09-export-complete-share',
    'G09 Export Complete - Share',
    image('g09_export_complete_share_850b09a0.png/screen.png'),
    'phase-1',
    'Recordings',
  ),
  'g13-recording-empty-error-expired-states': screen(
    'g13-recording-empty-error-expired-states',
    'G13 Recording Empty / Error / Expired States',
    image('g13_recording_empty_error_expired_states_579ed4f7.png/screen.png'),
    'phase-1-fallback',
    'Recordings',
  ),
  'h01-settings-home': screen(
    'h01-settings-home',
    'H01 Settings Home',
    image('h01_settings_home_1e9fb22b.png/screen.png'),
    'phase-1',
  ),
  'h02-profile-detail-redesigned': screen(
    'h02-profile-detail-redesigned',
    'H02 Profile Detail - Redesigned',
    html('h02_profile_detail_redesigned/code.html'),
    'phase-1',
  ),
  'h04-notification-preferences': screen(
    'h04-notification-preferences',
    'H04 Notification Preferences',
    image('h04_notification_preferences_2d2c9fca.png/screen.png'),
    'phase-1',
  ),
  'h10-clear-local-cache': screen(
    'h10-clear-local-cache',
    'H10 Clear Local Cache',
    image('h10_clear_local_cache_58af1097.png_1/screen.png'),
    'phase-1',
  ),
  'h11-privacy-policy': screen(
    'h11-privacy-policy',
    'H11 Privacy Policy',
    image('h11_privacy_policy_9feef2b5.png/screen.png'),
    'phase-1',
  ),
  'h12-active-sessions': screen(
    'h12-active-sessions',
    'H12 Active Sessions',
    image('h12_active_sessions_6927850d.png/screen.png'),
    'phase-1',
  ),
  'h13-security-settings': screen(
    'h13-security-settings',
    'H13 Security Settings',
    image('h13_security_settings_9961a2fe.png/screen.png'),
    'phase-1',
  ),
  'h14-user-role-management': screen(
    'h14-user-role-management',
    'H14 User & Role Management',
    image('h14_user_role_management_98123b9a.png/screen.png'),
    'phase-2-reference',
  ),
  'h16-watchlist-admin': screen(
    'h16-watchlist-admin',
    'H16 Watchlist Admin',
    image('h16_watchlist_admin_c84b0d2d.png/screen.png'),
    'phase-2-reference',
  ),
  'h17-audit-log': screen(
    'h17-audit-log',
    'H17 Audit Log',
    image('h17_audit_log_e5920357.png/screen.png'),
    'phase-2-reference',
  ),
  'h18-help-support-about': screen(
    'h18-help-support-about',
    'H18 Help - Support - About',
    image('h18_help_support_about_a984417d.png/screen.png'),
    'phase-1',
  ),
  'i01-offline-global-state': screen(
    'i01-offline-global-state',
    'I01 Offline Global State',
    html('i01_offline_global_state_redesigned/code.html'),
    'phase-1-fallback',
  ),
  'i04-api-error-retry': screen(
    'i04-api-error-retry',
    'I04 API Error Retry',
    image('i04_api_error_retry_98b2d9dc.png/screen.png'),
    'phase-1-fallback',
  ),
  'i05-permission-denied': screen(
    'i05-permission-denied',
    'I05 Permission Denied',
    html('additional_screens/4/code.html'),
    'phase-1-fallback',
  ),
  'i06-session-expired': screen(
    'i06-session-expired',
    'Session Expired',
    html('additional_screens/3/code.html'),
    'phase-1-fallback',
  ),
  'i10-maintenance-mode': screen(
    'i10-maintenance-mode',
    'I10 Maintenance Mode',
    html('i10_maintenance_mode_redesigned/code.html'),
    'phase-1-fallback',
  ),
  'i14-device-storage-full': screen(
    'i14-device-storage-full',
    'I14 Device Storage Full',
    image('i14_device_storage_full_e70ea8c6.png/screen.png'),
    'phase-1-fallback',
  ),
};

const tabRoots: Record<BottomTab, ScreenId> = {
  Live: 'd01-live-grid-high-visibility',
  Alerts: 'e01-alert-inbox-live-queue',
  Dashboard: 'c01-dashboard-operator-center',
  LNPR: 'f01-lnpr-visit-list',
  Recordings: 'g01-recordings-browser',
};

const topLeftBack = [{ x: 0, y: 0, width: 0.18, height: 0.08 }];

const back = (key = 'back'): ScreenAction => ({
  key,
  behavior: 'back',
  textTriggers: ['Back', 'Close', 'Cancel', 'Exit', 'Go Back'],
  hotspots: topLeftBack,
});

const navigate = (
  key: string,
  target: ScreenId,
  textTriggers: string[],
  hotspots: ScreenAction['hotspots'] = [],
  phase: ScreenAction['phase'] = 'phase-1',
  selectors: string[] = [],
): ScreenAction => ({
  key,
  target,
  textTriggers,
  hotspots,
  selectors,
  behavior: 'navigate',
  phase,
});

const blocked = (key: string, textTriggers: string[]): ScreenAction =>
  navigate(key, 'i05-permission-denied', textTriggers, [], 'backend-pending');

const nativeAction = (
  key: string,
  nativeActionName: NonNullable<ScreenAction['nativeAction']>,
  textTriggers: string[],
  hotspots: ScreenAction['hotspots'] = [],
  selectors: string[] = [],
): ScreenAction => ({
  key,
  nativeAction: nativeActionName,
  textTriggers,
  hotspots,
  selectors,
  behavior: 'native',
  phase: 'phase-1',
});

const tabActions: ScreenAction[] = [
  navigate('bottom.live', tabRoots.Live, ['Live'], [], 'phase-1', ['nav > a:nth-of-type(1)']),
  navigate('bottom.alerts', tabRoots.Alerts, ['Alerts'], [], 'phase-1', ['nav > a:nth-of-type(2)']),
  navigate('bottom.dashboard', tabRoots.Dashboard, ['Dashboard'], [], 'phase-1', [
    'nav > a:nth-of-type(3)',
  ]),
  navigate('bottom.lnpr', tabRoots.LNPR, ['LNPR', 'LPR'], [], 'phase-1', [
    'nav > a:nth-of-type(4)',
  ]),
  navigate('bottom.recordings', tabRoots.Recordings, ['Recordings'], [], 'phase-1', [
    'nav > a:nth-of-type(5)',
  ]),
];

export const SCREEN_ACTIONS: Partial<Record<ScreenId, ScreenAction[]>> = {
  'a02-sign-in-redesigned': [nativeAction('sign-in.submit', 'auth.startPkceLogin', ['Sign In'])],
  'a04-mfa-challenge-redesigned': [
    back(),
    navigate('mfa.submit', 'a07-site-selection', ['Submit']),
  ],
  'a07-site-selection': [
    back(),
    navigate('site.enter-dashboard', 'c01-dashboard-operator-center', [
      'Enter Dashboard',
      'Dashboard',
    ]),
  ],
  'c01-dashboard-operator-center': [
    ...tabActions,
    navigate(
      'dashboard.review-footage',
      'e03-alert-detail-investigation',
      ['Review Footage', 'Critical alert'],
      [],
      'phase-1',
      ['main > section:nth-of-type(1) button:nth-of-type(1)'],
    ),
    navigate(
      'dashboard.critical-alert-check',
      'e03-alert-detail-investigation',
      ['Check', 'Confirm'],
      [],
      'phase-1',
      ['main > section:nth-of-type(1) button:nth-of-type(2)'],
    ),
    navigate(
      'dashboard.active-feeds-view-all',
      'd01-live-grid-high-visibility',
      ['View All'],
      [],
      'phase-1',
      ['main > section:nth-of-type(3) button'],
    ),
    navigate(
      'dashboard.active-feed',
      'd05-camera-detail',
      ['Main Entrance', 'Loading Dock A'],
      [],
      'phase-1',
      ['main > section:nth-of-type(3) > div:nth-child(2) > div'],
    ),
    navigate(
      'dashboard.incident-update',
      'e03-alert-detail-investigation',
      ['Update'],
      [],
      'phase-1',
      ['main > section:nth-of-type(4) button'],
    ),
    navigate('dashboard.analytics-overview', 'c09-analytics-overview', [
      'Overview',
      'Operational Analytics',
    ]),
    navigate('dashboard.analytics-alerts', 'c10-alert-analytics', [
      'Alert Analytics',
      'Alerts Analytics',
    ]),
    navigate('dashboard.analytics-lnpr', 'c13-lnpr-traffic', ['LNPR Traffic', 'LPR Traffic']),
    navigate('dashboard.analytics-camera', 'c11-analytics-cameras', ['Camera Analytics']),
    navigate('dashboard.analytics-occupancy', 'c12-occupancy-analytics', ['Occupancy']),
    navigate('dashboard.plate-standard', 'f04-plate-visit-detail-standard', [
      'normal',
      'standard',
      'verified',
    ]),
    navigate('dashboard.plate-critical', 'f04-plate-hit-triage-critical-hit', [
      'critical',
      'watchlist',
      'restricted',
    ]),
    navigate('dashboard.notifications', 'b05-notification-center', ['Notifications', 'Bell']),
    navigate('settings.open', 'h01-settings-home', ['Settings', 'Profile']),
  ],
  'd01-live-grid-high-visibility': [
    ...tabActions,
    navigate(
      'live.camera',
      'd05-camera-detail',
      ['CAM-ENT-01', 'CAM-ENT-02', 'CAM-COR-01', 'CAM-COR-02'],
      [],
      'phase-1',
      ['main > section:nth-of-type(1) .feed-card', 'main > section:nth-of-type(2) .feed-card'],
    ),
    navigate('live.motion-alert', 'e03-alert-detail-investigation', ['Motion alert']),
    navigate('live.filter', 'b04-filter-sheet', ['Filter']),
    blocked('live.offline-retry', ['Retry']),
  ],
  'd05-camera-detail': [
    back(),
    nativeAction('camera.open-live', 'media.prepareLivePlayback', ['Open Live']),
    navigate('camera.diagnostics', 'd07-camera-diagnostics', ['Diagnostics']),
    navigate('camera.recent-alert', 'e03-alert-detail-investigation', ['Recent alert', 'Alert']),
    navigate('camera.recordings', 'g01-recordings-browser', ['Recording', 'Recordings']),
  ],
  'd06-fullscreen-live-camera': [back('fullscreen.back')],
  'd07-camera-diagnostics': [
    back(),
    navigate('diagnostics.analytics', 'c11-analytics-cameras', ['Analytics']),
  ],
  'e01-alert-inbox-live-queue': [
    ...tabActions,
    navigate(
      'alerts.review',
      'e03-alert-detail-investigation',
      ['Review Footage', 'Assign Operator', 'View History'],
      [],
      'phase-1',
      ['main article'],
    ),
    navigate('alerts.insights', 'c10-alert-analytics', ['Insights', 'Chart']),
    navigate('alerts.filter', 'b04-filter-sheet', ['Filter']),
    blocked('alerts.bulk-actions', ['Bulk']),
  ],
  'e03-alert-detail-investigation': [
    back(),
    navigate('alert.evidence', 'e04-evidence-viewer-sector-a-breach', [
      'Review Evidence',
      'Evidence',
    ]),
    navigate('alert.camera', 'd05-camera-detail', ['Camera', 'Source']),
    nativeAction('alert.recordings', 'media.prepareRecordingPlayback', ['Playback', 'Recording']),
    nativeAction('alert.acknowledge', 'alert.acknowledge', ['Acknowledge']),
    blocked('alert.assign', ['Assign']),
    blocked('alert.resolve', ['Resolve']),
    blocked('alert.escalate', ['Escalate']),
    blocked('alert.create-link-incident', ['Create', 'Link Incident', 'Incident']),
    blocked('alert.add-note', ['Add Note', 'Comment']),
  ],
  'e04-evidence-viewer-sector-a-breach': [
    back(),
    nativeAction('evidence.open-recording', 'media.prepareRecordingPlayback', ['Open Recording']),
    nativeAction('evidence.open-live', 'media.prepareLivePlayback', ['Open Live']),
  ],
  'f01-lnpr-visit-list': [
    ...tabActions,
    navigate('lnpr.standard', 'f04-plate-visit-detail-standard', ['Verified', 'Standard']),
    navigate('lnpr.triage', 'f04-plate-hit-triage-critical-hit', [
      'Begin Triage',
      'Escalate',
      'Watchlist',
      'Restricted',
      'Critical',
    ]),
    navigate('lnpr.analytics', 'c13-lnpr-traffic', ['Analytics', 'Chart']),
    navigate('lnpr.filter', 'b04-filter-sheet', ['Filter']),
  ],
  'f04-plate-visit-detail-standard': [
    back(),
    navigate('plate.history', 'f07-plate-vehicle-history', ['Full History', 'History']),
    navigate('plate.live-feed', 'd05-camera-detail', ['Live Feed']),
    blocked('plate.share-dossier', ['Share Dossier', 'Export']),
  ],
  'f04-plate-hit-triage-critical-hit': [
    back(),
    navigate('triage.evidence', 'e04-evidence-viewer-sector-a-breach', ['Review Evidence']),
    navigate('triage.live-feed', 'd05-camera-detail', ['Live Feed']),
    navigate('triage.related-sighting', 'f07-plate-vehicle-history', ['Related', 'History']),
    nativeAction('triage.record-decision', 'lnpr.triage', [
      'Create Alert',
      'Link Case',
      'Case',
      'Acknowledge',
      'Deny Entry',
    ]),
  ],
  'f07-plate-vehicle-history': [back()],
  'f12-lpr-export': [back(), blocked('lnpr-export.unavailable', ['Export', 'Create Export'])],
  'g01-recordings-browser': [
    ...tabActions,
    navigate(
      'recordings.export',
      'g07-export-setup',
      ['Open', 'Recording', 'Export'],
      [],
      'phase-1',
      ['main > section:nth-of-type(2) > div'],
    ),
    navigate('recordings.fallbacks', 'g13-recording-empty-error-expired-states', [
      'Empty',
      'Error',
      'Expired',
      'Restricted',
    ]),
    navigate('recordings.filter', 'b04-filter-sheet', ['Filter']),
  ],
  'g07-export-setup': [
    back(),
    nativeAction(
      'export.initiate',
      'recording.startExport',
      ['Initiate Export'],
      [{ x: 0.1, y: 0.78, width: 0.8, height: 0.12 }],
    ),
  ],
  'g08-export-job-progress': [
    back(),
    nativeAction('export.refresh', 'recording.refreshExportStatus', ['Refresh']),
    nativeAction('export.complete', 'recording.completeExport', ['Complete', 'Done']),
  ],
  'g13-recording-empty-error-expired-states': [
    back(),
    navigate('recordings.retry', 'g01-recordings-browser', ['Retry', 'Back to recordings']),
  ],
  'g09-export-complete-share': [
    back(),
    nativeAction('export.download', 'recording.downloadExport', ['Download Package']),
    nativeAction('export.share', 'recording.shareExport', ['Share']),
    blocked('export.copy-link', ['Copy Link']),
  ],
  'c09-analytics-overview': [back()],
  'c10-alert-analytics': [back()],
  'c11-analytics-cameras': [back()],
  'c12-occupancy-analytics': [back()],
  'c13-lnpr-traffic': [back()],
  'b04-filter-sheet': [
    back(),
    navigate('filter.apply', 'c01-dashboard-operator-center', ['Apply Filters']),
    navigate('filter.reset', 'b07-confirmation-sheets', ['Reset']),
  ],
  'b05-notification-center': [
    back(),
    navigate('notifications.alert', 'e03-alert-detail-investigation', ['Alert']),
    navigate('notifications.plate', 'f04-plate-hit-triage-critical-hit', ['Plate']),
  ],
  'b06-notification-resolver': [
    back(),
    navigate('resolver.alert', 'e03-alert-detail-investigation', ['Alert']),
    navigate('resolver.plate', 'f04-plate-hit-triage-critical-hit', ['Plate']),
    navigate('resolver.camera', 'd05-camera-detail', ['Camera']),
    navigate('resolver.recording', 'g01-recordings-browser', ['Recording']),
    navigate('resolver.failure', 'i05-permission-denied', ['Failure', 'Permission']),
  ],
  'b07-confirmation-sheets': [back()],
  'h01-settings-home': [
    back(),
    navigate('settings.profile', 'h02-profile-detail-redesigned', ['Profile']),
    navigate('settings.notifications', 'h04-notification-preferences', ['Notifications']),
    navigate('settings.security', 'h13-security-settings', ['Security']),
    navigate('settings.sessions', 'h12-active-sessions', ['Active Sessions']),
    navigate('settings.cache', 'h10-clear-local-cache', ['Clear Local Cache']),
    navigate('settings.privacy', 'h11-privacy-policy', ['Privacy Policy']),
    navigate('settings.help', 'h18-help-support-about', ['Help', 'Support', 'About']),
    blocked('settings.roles', ['User', 'Role']),
    blocked('settings.watchlist', ['Watchlist']),
    blocked('settings.audit', ['Audit Log']),
  ],
  'h02-profile-detail-redesigned': [back()],
  'h04-notification-preferences': [back()],
  'h10-clear-local-cache': [
    back(),
    nativeAction('cache.clear-selected', 'cache.clearLocalState', [
      'Clear selected cache',
      'Confirm',
    ]),
  ],
  'h11-privacy-policy': [back()],
  'h12-active-sessions': [back()],
  'h13-security-settings': [
    back(),
    navigate('security.sessions', 'h12-active-sessions', ['Active Sessions']),
    nativeAction('security.sign-out-all', 'session.logoutAll', ['Sign out all devices']),
  ],
  'h14-user-role-management': [back()],
  'h16-watchlist-admin': [back()],
  'h17-audit-log': [back()],
  'h18-help-support-about': [back()],
  'i01-offline-global-state': [back()],
  'i04-api-error-retry': [back()],
  'i05-permission-denied': [back(), blocked('permission.request-access', ['Request Access'])],
  'i06-session-expired': [
    navigate('session.sign-in', 'a02-sign-in-redesigned', ['Sign In', 'Sign in again']),
  ],
  'i10-maintenance-mode': [back()],
  'i14-device-storage-full': [
    back(),
    navigate('storage.clear-cache', 'h10-clear-local-cache', ['Clear Local Cache']),
  ],
};

export function getScreen(id: ScreenId) {
  return SCREENS[id];
}

export function getScreenActions(id: ScreenId) {
  return SCREEN_ACTIONS[id] ?? [];
}

export function resolveBottomTab(tabOrScreen: BottomTab | ScreenId) {
  if (tabOrScreen in tabRoots) {
    return tabRoots[tabOrScreen as BottomTab];
  }

  const screenDefinition = SCREENS[tabOrScreen as ScreenId];
  return screenDefinition?.tab ? tabRoots[screenDefinition.tab] : undefined;
}
