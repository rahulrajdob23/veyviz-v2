// All that is left of the Stitch proof harness, retired 2026-07-31 with the v1
// shell. Kept only because src/services/mobileScreenState.ts and
// mobileNotificationTapRuntime.ts still type against ScreenId and
// ScreenStatePayload. Both of those modules are themselves now unreachable from
// the v2 app; this file goes when they do.

export type BottomTab = 'Live' | 'Alerts' | 'Dashboard' | 'LNPR' | 'Recordings';

export type ScreenId =
  | 'a02-sign-in-redesigned'
  | 'a04-mfa-challenge-redesigned'
  | 'a07-site-selection'
  | 'b04-filter-sheet'
  | 'b05-notification-center'
  | 'b06-notification-resolver'
  | 'b07-confirmation-sheets'
  | 'c01-dashboard-operator-center'
  | 'c09-analytics-overview'
  | 'c10-alert-analytics'
  | 'c11-analytics-cameras'
  | 'c12-occupancy-analytics'
  | 'c13-lnpr-traffic'
  | 'd01-live-grid-high-visibility'
  | 'd05-camera-detail'
  | 'd06-fullscreen-live-camera'
  | 'd07-camera-diagnostics'
  | 'e01-alert-inbox-live-queue'
  | 'e03-alert-detail-investigation'
  | 'e04-evidence-viewer-sector-a-breach'
  | 'f01-lnpr-visit-list'
  | 'f04-plate-visit-detail-standard'
  | 'f04-plate-hit-triage-critical-hit'
  | 'f07-plate-vehicle-history'
  | 'f12-lpr-export'
  | 'g01-recordings-browser'
  | 'g07-export-setup'
  | 'g08-export-job-progress'
  | 'g09-export-complete-share'
  | 'g13-recording-empty-error-expired-states'
  | 'h01-settings-home'
  | 'h02-profile-detail-redesigned'
  | 'h04-notification-preferences'
  | 'h10-clear-local-cache'
  | 'h11-privacy-policy'
  | 'h12-active-sessions'
  | 'h13-security-settings'
  | 'h14-user-role-management'
  | 'h16-watchlist-admin'
  | 'h17-audit-log'
  | 'h18-help-support-about'
  | 'i01-offline-global-state'
  | 'i04-api-error-retry'
  | 'i05-permission-denied'
  | 'i06-session-expired'
  | 'i10-maintenance-mode'
  | 'i14-device-storage-full';

export type ExactScreenAsset =
  | {
      kind: 'html';
      sourceBundlePath: string;
    }
  | {
      kind: 'image';
      sourceBundlePath: string;
    }
  | {
      kind: 'missing';
      sourceBundlePath: string;
      reason: string;
    };

export type ScreenDefinition = {
  id: ScreenId;
  title: string;
  tab?: BottomTab;
  asset: ExactScreenAsset;
  phase: 'phase-1' | 'phase-1-fallback' | 'phase-2-reference';
};

export type NormalizedHotspot = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type NativeActionName =
  | 'auth.startPkceLogin'
  | 'session.logout'
  | 'session.logoutAll'
  | 'cache.clearLocalState'
  | 'alert.acknowledge'
  | 'lnpr.triage'
  | 'media.prepareLivePlayback'
  | 'media.prepareRecordingPlayback'
  | 'recording.startExport'
  | 'recording.refreshExportStatus'
  | 'recording.completeExport'
  | 'recording.downloadExport'
  | 'recording.shareExport';

export type ScreenAction = {
  key: string;
  target?: ScreenId;
  nativeAction?: NativeActionName;
  phase?: 'phase-1' | 'phase-2-reference' | 'backend-pending';
  textTriggers?: string[];
  selectors?: string[];
  hotspots?: NormalizedHotspot[];
  behavior?: 'navigate' | 'back' | 'disabled' | 'native';
  note?: string;
};

export type VeyvizWebViewMessage =
  | {
      type: 'navigate';
      actionKey: string;
      screenId: ScreenId;
      nonce: string;
      target?: ScreenId;
      selectionIndex?: number;
    }
  | {
      type: 'back';
      actionKey: string;
      screenId: ScreenId;
      nonce: string;
      selectionIndex?: number;
    }
  | {
      type: 'disabled';
      actionKey: string;
      screenId: ScreenId;
      nonce: string;
      reason?: string;
      selectionIndex?: number;
    }
  | {
      type: 'native';
      actionKey: string;
      screenId: ScreenId;
      nonce: string;
      selectionIndex?: number;
    };

export type ScreenStatePayload = {
  screenId: ScreenId;
  status: 'static' | 'loading' | 'ready' | 'signed-out' | 'error';
  resource: string;
  data?: unknown;
  meta: {
    generatedAt: string;
    requestId?: string;
    stale?: boolean;
    retryable?: boolean;
  };
  error?: {
    code: string;
    message: string;
    retryable: boolean;
  };
};
