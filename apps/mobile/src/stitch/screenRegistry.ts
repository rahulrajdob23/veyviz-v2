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

const missing = (sourceBundlePath: string, reason: string): ScreenDefinition['asset'] => ({
  kind: 'missing',
  sourceBundlePath,
  reason,
});

export const SCREENS: Record<ScreenId, ScreenDefinition> = {
  'a02-sign-in-redesigned': screen('a02-sign-in-redesigned', 'A02 Sign In - Redesigned', html('a02_sign_in_redesigned/code.html')),
  'a04-mfa-challenge-redesigned': screen('a04-mfa-challenge-redesigned', 'A04 MFA Challenge - Redesigned', html('a04_mfa_challenge_redesigned/code.html')),
  'a07-site-selection': screen('a07-site-selection', 'A07 Site Selection', html('a06_unified_scope_selection_functional_interactivity/code.html')),
  'b06-notification-resolver': screen('b06-notification-resolver', 'B06 Notification Resolver', image('b06_notification_resolver_d6ac4c67.png/screen.png')),
  'c01-dashboard-operator-center': screen('c01-dashboard-operator-center', 'C01 Dashboard - Operator Center', html('c01_dashboard_operator_center_v3/code.html'), 'phase-1', 'Dashboard'),
  'c09-analytics-overview': screen('c09-analytics-overview', 'C09 Analytics Overview', image('c09_analytics_overview_1e60003d.png/screen.png'), 'phase-1', 'Dashboard'),
  'c10-alert-analytics': screen('c10-alert-analytics', 'C10 Alert Analytics', image('c10_analytics_alerts_e540499d.png/screen.png'), 'phase-1', 'Alerts'),
  'c11-analytics-cameras': screen('c11-analytics-cameras', 'C11 Analytics - Cameras', image('c11_analytics_cameras_1fbcca59.png/screen.png'), 'phase-1', 'Live'),
  'c12-occupancy-analytics': screen('c12-occupancy-analytics', 'C12 Occupancy Analytics', image('c12_analytics_occupancy_5d8570ab.png/screen.png'), 'phase-1', 'Dashboard'),
  'c13-lnpr-traffic': screen('c13-lnpr-traffic', 'C13 LNPR Traffic', image('c13_analytics_lnpr_tab_3ee709e9.png/screen.png'), 'phase-1', 'LNPR'),
  'd01-live-grid-high-visibility': screen('d01-live-grid-high-visibility', 'D01 Live Grid - High Visibility', html('d01_live_grid_high_visibility/code.html'), 'phase-1', 'Live'),
  'd05-camera-detail': screen('d05-camera-detail', 'D05 Camera Detail', html('d05_camera_detail_hq_entrance_1/code.html'), 'phase-1', 'Live'),
  'd06-fullscreen-live-camera': screen('d06-fullscreen-live-camera', 'D06 Fullscreen Live Camera', html('d06_fullscreen_live_camera_1/code.html'), 'phase-1', 'Live'),
  'd07-camera-diagnostics': screen('d07-camera-diagnostics', 'D07 Camera Diagnostics', html('d07_camera_diagnostics/code.html'), 'phase-1', 'Live'),
  'e01-alert-inbox-live-queue': screen('e01-alert-inbox-live-queue', 'E01 Alert Inbox - Live Queue', html('e01_alert_inbox_live_queue/code.html'), 'phase-1', 'Alerts'),
  'e03-alert-detail-investigation': screen('e03-alert-detail-investigation', 'E03 Alert Detail - Investigation', html('e03_alert_detail_investigation/code.html'), 'phase-1', 'Alerts'),
  'e04-evidence-viewer-sector-a-breach': screen('e04-evidence-viewer-sector-a-breach', 'E04 Evidence Viewer - Sector A Breach', html('e04_evidence_viewer_sector_a_breach_1/code.html'), 'phase-1', 'Alerts'),
  'f01-lnpr-visit-list': screen('f01-lnpr-visit-list', 'F01 LNPR Visit List', html('f01_lnpr_visit_list_live_feed/code.html'), 'phase-1', 'LNPR'),
  'f04-plate-visit-detail-standard': screen('f04-plate-visit-detail-standard', 'F04 Plate Visit Detail - Standard', html('f04_plate_visit_detail_standard/code.html'), 'phase-1', 'LNPR'),
  'f04-plate-hit-triage-critical-hit': screen('f04-plate-hit-triage-critical-hit', 'F04 Plate Hit Triage - Critical Hit', html('f04_plate_hit_triage_critical_hit/code.html'), 'phase-1', 'LNPR'),
  'f07-plate-vehicle-history': screen('f07-plate-vehicle-history', 'F07 Plate - Vehicle History', image('f07_plate_vehicle_history_ff15efb6.png/screen.png'), 'phase-1', 'LNPR'),
  'f12-lpr-export': screen('f12-lpr-export', 'F12 LPR Export', image('f12_lpr_export_b2ae0584.png/screen.png'), 'phase-2-reference', 'LNPR'),
  'g01-recordings-browser': screen('g01-recordings-browser', 'G01 Recordings Browser', html('g01_recordings_browser_wired/code.html'), 'phase-1', 'Recordings'),
  'g04-playback-detail-forensic': screen('g04-playback-detail-forensic', 'G04 Playback Detail - Forensic', missing('g04_playback_detail_forensic/screen.png', 'The uploaded bundle did not include a G04 exact screen asset. Add the exact Stitch export here when available.'), 'phase-1', 'Recordings'),
  'g07-export-setup': screen('g07-export-setup', 'G07 Export Setup', image('g07_export_setup_e52ebf9d.png/screen.png'), 'phase-1', 'Recordings'),
  'g08-export-job-progress': screen('g08-export-job-progress', 'G08 Export Job Progress', image('g08_export_job_progress_65c07f20.png/screen.png'), 'phase-1', 'Recordings'),
  'g09-export-complete-share': screen('g09-export-complete-share', 'G09 Export Complete - Share', image('g09_export_complete_share_850b09a0.png/screen.png'), 'phase-1', 'Recordings'),
  'g13-recording-empty-error-expired-states': screen('g13-recording-empty-error-expired-states', 'G13 Recording Empty / Error / Expired States', image('g13_recording_empty_error_expired_states_579ed4f7.png/screen.png'), 'phase-1-fallback', 'Recordings'),
  'h01-settings-home': screen('h01-settings-home', 'H01 Settings Home', image('h01_settings_home_1e9fb22b.png/screen.png'), 'phase-1'),
  'h02-profile-detail-redesigned': screen('h02-profile-detail-redesigned', 'H02 Profile Detail - Redesigned', html('h02_profile_detail_redesigned/code.html'), 'phase-1'),
  'h04-notification-preferences': screen('h04-notification-preferences', 'H04 Notification Preferences', image('h04_notification_preferences_2d2c9fca.png/screen.png'), 'phase-1'),
  'h10-clear-local-cache': screen('h10-clear-local-cache', 'H10 Clear Local Cache', image('h10_clear_local_cache_58af1097.png_1/screen.png'), 'phase-1'),
  'h11-privacy-policy': screen('h11-privacy-policy', 'H11 Privacy Policy', image('h11_privacy_policy_9feef2b5.png/screen.png'), 'phase-1'),
  'h12-active-sessions': screen('h12-active-sessions', 'H12 Active Sessions', image('h12_active_sessions_6927850d.png/screen.png'), 'phase-1'),
  'h13-security-settings': screen('h13-security-settings', 'H13 Security Settings', image('h13_security_settings_9961a2fe.png/screen.png'), 'phase-1'),
  'h14-user-role-management': screen('h14-user-role-management', 'H14 User & Role Management', image('h14_user_role_management_98123b9a.png/screen.png'), 'phase-2-reference'),
  'h15-camera-site-admin': screen('h15-camera-site-admin', 'H15 Camera - Site Admin', missing('h15_camera_site_admin/screen.png', 'The uploaded bundle did not include an H15 exact screen asset. Add the exact Stitch export here when available.'), 'phase-2-reference'),
  'h16-watchlist-admin': screen('h16-watchlist-admin', 'H16 Watchlist Admin', image('h16_watchlist_admin_c84b0d2d.png/screen.png'), 'phase-2-reference'),
  'h17-audit-log': screen('h17-audit-log', 'H17 Audit Log', image('h17_audit_log_e5920357.png/screen.png'), 'phase-2-reference'),
  'h18-help-support-about': screen('h18-help-support-about', 'H18 Help - Support - About', image('h18_help_support_about_a984417d.png/screen.png'), 'phase-1'),
  'i01-offline-global-state': screen('i01-offline-global-state', 'I01 Offline Global State', html('i01_offline_global_state_redesigned/code.html'), 'phase-1-fallback'),
  'i04-api-error-retry': screen('i04-api-error-retry', 'I04 API Error Retry', image('i04_api_error_retry_98b2d9dc.png/screen.png'), 'phase-1-fallback'),
  'i05-permission-denied': screen('i05-permission-denied', 'I05 Permission Denied', html('i05_permission_denied_redesigned/code.html'), 'phase-1-fallback'),
  'i10-maintenance-mode': screen('i10-maintenance-mode', 'I10 Maintenance Mode', html('i10_maintenance_mode_redesigned/code.html'), 'phase-1-fallback'),
  'i14-device-storage-full': screen('i14-device-storage-full', 'I14 Device Storage Full', image('i14_device_storage_full_e70ea8c6.png/screen.png'), 'phase-1-fallback'),
};

const tabRoots: Record<BottomTab, ScreenId> = {
  Live: 'd01-live-grid-high-visibility',
  Alerts: 'e01-alert-inbox-live-queue',
  Dashboard: 'c01-dashboard-operator-center',
  LNPR: 'f01-lnpr-visit-list',
  Recordings: 'g01-recordings-browser',
};

const topLeftBack = [{ x: 0, y: 0, width: 0.18, height: 0.08 }];

const disabled = (key: string, textTriggers: string[], note: string): ScreenAction => ({
  key,
  textTriggers,
  behavior: 'disabled',
  phase: 'backend-pending',
  note,
});

const back = (key = 'back'): ScreenAction => ({
  key,
  behavior: 'back',
  textTriggers: ['Back', 'Close', 'Cancel', 'Exit'],
  hotspots: topLeftBack,
});

const navigate = (
  key: string,
  target: ScreenId,
  textTriggers: string[],
  hotspots: ScreenAction['hotspots'] = [],
): ScreenAction => ({
  key,
  target,
  textTriggers,
  hotspots,
  behavior: 'navigate',
  phase: 'phase-1',
});

const tabActions: ScreenAction[] = [
  navigate('bottom.live', tabRoots.Live, ['Live']),
  navigate('bottom.alerts', tabRoots.Alerts, ['Alerts']),
  navigate('bottom.dashboard', tabRoots.Dashboard, ['Dashboard']),
  navigate('bottom.lnpr', tabRoots.LNPR, ['LNPR', 'LPR']),
  navigate('bottom.recordings', tabRoots.Recordings, ['Recordings']),
];

export const SCREEN_ACTIONS: Partial<Record<ScreenId, ScreenAction[]>> = {
  'a02-sign-in-redesigned': [navigate('sign-in.submit', 'a04-mfa-challenge-redesigned', ['Sign In'])],
  'a04-mfa-challenge-redesigned': [back(), navigate('mfa.submit', 'a07-site-selection', ['Submit'])],
  'a07-site-selection': [back(), navigate('site.enter-dashboard', 'c01-dashboard-operator-center', ['Enter Dashboard', 'Dashboard'])],
  'c01-dashboard-operator-center': [
    ...tabActions,
    navigate('dashboard.review-footage', 'e03-alert-detail-investigation', ['Review Footage', 'Critical alert']),
    navigate('dashboard.critical-alert-check', 'e03-alert-detail-investigation', ['Check', 'Confirm']),
    navigate('dashboard.active-feeds-view-all', 'd01-live-grid-high-visibility', ['View All']),
    navigate('dashboard.active-feed', 'd05-camera-detail', ['HQ Entrance', 'Active feed']),
    navigate('dashboard.incident-update', 'e03-alert-detail-investigation', ['Update']),
    navigate('dashboard.analytics-overview', 'c09-analytics-overview', ['Overview', 'Operational Analytics']),
    navigate('dashboard.analytics-alerts', 'c10-alert-analytics', ['Alert Analytics', 'Alerts Analytics']),
    navigate('dashboard.analytics-lnpr', 'c13-lnpr-traffic', ['LNPR Traffic', 'LPR Traffic']),
    navigate('dashboard.analytics-camera', 'c11-analytics-cameras', ['Camera Analytics']),
    navigate('dashboard.analytics-occupancy', 'c12-occupancy-analytics', ['Occupancy']),
    navigate('dashboard.plate-standard', 'f04-plate-visit-detail-standard', ['normal', 'standard', 'verified']),
    navigate('dashboard.plate-critical', 'f04-plate-hit-triage-critical-hit', ['critical', 'watchlist', 'restricted']),
    navigate('settings.open', 'h01-settings-home', ['Settings', 'Profile']),
  ],
  'd01-live-grid-high-visibility': [
    ...tabActions,
    navigate('live.camera', 'd05-camera-detail', ['HQ Entrance', 'Live camera']),
    navigate('live.motion-alert', 'e03-alert-detail-investigation', ['Motion alert']),
    disabled('live.offline-retry', ['Retry'], 'Offline camera retry remains on D01 and shows loading when the exact Stitch state is supplied.'),
  ],
  'd05-camera-detail': [
    back(),
    navigate('camera.open-live', 'd06-fullscreen-live-camera', ['Open Live']),
    navigate('camera.diagnostics', 'd07-camera-diagnostics', ['Diagnostics']),
    navigate('camera.recent-alert', 'e03-alert-detail-investigation', ['Recent alert', 'Alert']),
    navigate('camera.recording', 'g04-playback-detail-forensic', ['Recording', 'Playback']),
  ],
  'd06-fullscreen-live-camera': [back('fullscreen.back')],
  'd07-camera-diagnostics': [back(), navigate('diagnostics.analytics', 'c11-analytics-cameras', ['Analytics'])],
  'e01-alert-inbox-live-queue': [
    ...tabActions,
    navigate('alerts.review', 'e03-alert-detail-investigation', ['Review', 'Alert card']),
    navigate('alerts.insights', 'c10-alert-analytics', ['Insights', 'Chart']),
    disabled('alerts.bulk-actions', ['Bulk'], 'Bulk alert lifecycle actions are Phase 2/backend pending.'),
  ],
  'e03-alert-detail-investigation': [
    back(),
    navigate('alert.evidence', 'e04-evidence-viewer-sector-a-breach', ['Review Evidence', 'Evidence']),
    navigate('alert.camera', 'd05-camera-detail', ['Camera', 'Source']),
    navigate('alert.playback', 'g04-playback-detail-forensic', ['Playback', 'Recording']),
    disabled('alert.acknowledge', ['Acknowledge'], 'Acknowledge is Phase 2/backend pending.'),
    disabled('alert.assign', ['Assign'], 'Assign is Phase 2/backend pending.'),
    disabled('alert.resolve', ['Resolve'], 'Resolve is Phase 2/backend pending.'),
    disabled('alert.escalate', ['Escalate'], 'Escalate is Phase 2/backend pending.'),
    disabled('alert.create-link-incident', ['Create', 'Link Incident', 'Incident'], 'Incident creation/linking is Phase 2/backend pending.'),
    disabled('alert.add-note', ['Add Note', 'Comment'], 'Notes require the comments API to be confirmed.'),
  ],
  'e04-evidence-viewer-sector-a-breach': [
    back(),
    navigate('evidence.open-recording', 'g04-playback-detail-forensic', ['Open Recording']),
    navigate('evidence.open-live', 'd05-camera-detail', ['Open Live']),
  ],
  'f01-lnpr-visit-list': [
    ...tabActions,
    navigate('lnpr.standard', 'f04-plate-visit-detail-standard', ['Verified', 'Standard']),
    navigate('lnpr.triage', 'f04-plate-hit-triage-critical-hit', ['Watchlist', 'Restricted', 'Critical']),
    navigate('lnpr.analytics', 'c13-lnpr-traffic', ['Analytics', 'Chart']),
  ],
  'f04-plate-visit-detail-standard': [
    back(),
    navigate('plate.history', 'f07-plate-vehicle-history', ['Full History', 'History']),
    navigate('plate.live-feed', 'd05-camera-detail', ['Live Feed']),
    disabled('plate.share-dossier', ['Share Dossier', 'Export'], 'LPR export/dossier remains backend pending unless export APIs exist.'),
  ],
  'f04-plate-hit-triage-critical-hit': [
    back(),
    navigate('triage.evidence', 'e04-evidence-viewer-sector-a-breach', ['Review Evidence']),
    navigate('triage.live-feed', 'd05-camera-detail', ['Live Feed']),
    navigate('triage.related-sighting', 'f07-plate-vehicle-history', ['Related', 'History']),
    disabled('triage.create-alert-link-case', ['Create Alert', 'Link Case', 'Case'], 'Create alert/link case is Phase 2/backend pending.'),
  ],
  'f07-plate-vehicle-history': [back()],
  'g01-recordings-browser': [
    ...tabActions,
    navigate('recordings.open', 'g04-playback-detail-forensic', ['Open', 'Recording']),
    navigate('recordings.fallbacks', 'g13-recording-empty-error-expired-states', ['Empty', 'Error', 'Expired', 'Restricted']),
  ],
  'g04-playback-detail-forensic': [
    back(),
    navigate('playback.export', 'g07-export-setup', ['Export']),
    disabled('playback.trim', ['Trim Clip'], 'Trim Clip is Phase 2/reference unless trim backend exists.'),
    disabled('playback.add-note', ['Add Note'], 'Add Note requires comments backend confirmation.'),
  ],
  'g07-export-setup': [back(), navigate('export.initiate', 'g08-export-job-progress', ['Initiate Export'])],
  'g08-export-job-progress': [back(), navigate('export.complete', 'g09-export-complete-share', ['Complete', 'Done'])],
  'g09-export-complete-share': [
    back(),
    disabled('export.download', ['Download Package'], 'Download can be enabled when signed export URLs are supplied.'),
    disabled('export.share', ['Share'], 'Share is disabled while backend-generated links are pending.'),
    disabled('export.copy-link', ['Copy Link'], 'Copy Link requires signed URL generation and permission checks.'),
  ],
  'c09-analytics-overview': [back()],
  'c10-alert-analytics': [back()],
  'c11-analytics-cameras': [back()],
  'c12-occupancy-analytics': [back()],
  'c13-lnpr-traffic': [back()],
  'h01-settings-home': [
    back(),
    navigate('settings.profile', 'h02-profile-detail-redesigned', ['Profile']),
    navigate('settings.notifications', 'h04-notification-preferences', ['Notifications']),
    navigate('settings.security', 'h13-security-settings', ['Security']),
    navigate('settings.sessions', 'h12-active-sessions', ['Active Sessions']),
    navigate('settings.cache', 'h10-clear-local-cache', ['Clear Local Cache']),
    navigate('settings.privacy', 'h11-privacy-policy', ['Privacy Policy']),
    navigate('settings.help', 'h18-help-support-about', ['Help', 'Support', 'About']),
    navigate('settings.roles', 'h14-user-role-management', ['User', 'Role']),
    navigate('settings.camera-admin', 'h15-camera-site-admin', ['Camera', 'Site Admin']),
    navigate('settings.watchlist', 'h16-watchlist-admin', ['Watchlist']),
    navigate('settings.audit', 'h17-audit-log', ['Audit Log']),
  ],
  'h02-profile-detail-redesigned': [back()],
  'h04-notification-preferences': [back()],
  'h10-clear-local-cache': [back(), disabled('cache.clear-selected', ['Clear selected cache', 'Confirm'], 'Cache clear success should be shown only by the exact confirmation state/snackbar.')],
  'h11-privacy-policy': [back()],
  'h12-active-sessions': [back()],
  'h13-security-settings': [back(), navigate('security.sessions', 'h12-active-sessions', ['Active Sessions']), disabled('security.sign-out-all', ['Sign out all devices'], 'Sign-out-all confirmation is backend/session pending.')],
  'h14-user-role-management': [back()],
  'h15-camera-site-admin': [back()],
  'h16-watchlist-admin': [back()],
  'h17-audit-log': [back()],
  'h18-help-support-about': [back()],
  'b06-notification-resolver': [
    back(),
    navigate('resolver.alert', 'e03-alert-detail-investigation', ['Alert']),
    navigate('resolver.plate', 'f04-plate-hit-triage-critical-hit', ['Plate']),
    navigate('resolver.camera', 'd05-camera-detail', ['Camera']),
    navigate('resolver.recording', 'g04-playback-detail-forensic', ['Recording']),
    navigate('resolver.failure', 'i05-permission-denied', ['Failure', 'Permission']),
  ],
  'i01-offline-global-state': [back()],
  'i04-api-error-retry': [back()],
  'i05-permission-denied': [back()],
  'i10-maintenance-mode': [back()],
  'i14-device-storage-full': [back(), navigate('storage.clear-cache', 'h10-clear-local-cache', ['Clear Local Cache'])],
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
