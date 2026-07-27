export type PreviewReason =
  | 'streaming'
  | 'offscreen'
  | 'screen-inactive'
  | 'app-background'
  | 'not-permitted'
  | 'no-agent';

export type PreviewDecision = { active: boolean; reason: PreviewReason };

// The complete status union of useNativeSdPreview (useNativeSdPreview.ts:7). It is five
// members and it starts at 'idle' (:31) - treating an unrecognised member as failure
// would paint every tile red before the first frame ever arrives.
export type PreviewFeedStatus = 'idle' | 'connecting' | 'live' | 'stale' | 'unavailable';

// A tile streams only while all five conditions hold. Anything else stops the socket,
// which is what keeps unwatched cameras from costing bandwidth and server work.
export function decidePreview(input: {
  visible: boolean;
  screenFocused: boolean;
  appActive: boolean;
  liveEnabled: boolean;
  streamable: boolean;
}): PreviewDecision {
  if (!input.liveEnabled) return { active: false, reason: 'not-permitted' };
  // A camera with no agent id cannot be streamed by this client at all: the preview
  // ticket call throws on a blank agent id and the playback pool cannot key a session.
  // Attempting it anyway is how a client-side gap gets shown as a camera fault.
  if (!input.streamable) return { active: false, reason: 'no-agent' };
  if (!input.appActive) return { active: false, reason: 'app-background' };
  if (!input.screenFocused) return { active: false, reason: 'screen-inactive' };
  if (!input.visible) return { active: false, reason: 'offscreen' };
  return { active: true, reason: 'streaming' };
}

export function previewStatusLabel(
  decision: PreviewDecision,
  feedStatus: PreviewFeedStatus,
): { label: string; tone: 'healthy' | 'warning' | 'danger' | 'neutral'; icon: string } {
  // Not a pause we chose - this camera is missing the agent id the transport needs.
  // Say that, rather than implying the user can fix it by scrolling back.
  if (decision.reason === 'no-agent') {
    return { label: 'Live view not available', tone: 'neutral', icon: 'videocam-off' };
  }
  // A preview we chose to stop is paused. Calling it offline would blame the camera
  // for a decision the application made.
  if (!decision.active) {
    return { label: 'Live view paused', tone: 'neutral', icon: 'pause-circle-outline' };
  }
  if (feedStatus === 'live') return { label: 'Live', tone: 'healthy', icon: 'fiber-manual-record' };
  // 'idle' and 'connecting' are the states the hook occupies before its first frame.
  // They are progress, not failure, and are matched explicitly so that no future
  // member of the union can silently fall through to the danger branch.
  if (feedStatus === 'idle' || feedStatus === 'connecting') {
    return { label: 'Connecting', tone: 'neutral', icon: 'hourglass-empty' };
  }
  if (feedStatus === 'stale') return { label: 'Reconnecting', tone: 'warning', icon: 'sync' };
  return { label: 'Camera unavailable', tone: 'danger', icon: 'videocam-off' };
}
