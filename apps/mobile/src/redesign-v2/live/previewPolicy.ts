export type PreviewReason =
  | 'streaming'
  | 'offscreen'
  | 'over-budget'
  | 'screen-inactive'
  | 'app-background'
  | 'not-permitted'
  | 'no-agent';

export type PreviewDecision = { active: boolean; reason: PreviewReason };

// The complete status union a live feed can report, and it starts at 'idle' - treating
// an unrecognised member as failure would paint every tile red before the first frame
// ever arrives. Every member is matched explicitly in previewStatusLabel below for that
// reason; add a member here and that function must gain a branch for it.
export type PreviewFeedStatus =
  | 'idle'
  | 'connecting'
  | 'live'
  | 'stale'
  | 'unavailable'
  // The session ran for as long as it was allowed to and was then ended on
  // purpose. Nothing is broken, so this must never be told as a failure - and it
  // must never be told as a pause either, because the owner did not choose it.
  | 'relay-time-up';

// A tile streams only while all five conditions hold. Anything else stops the socket,
// which is what keeps unwatched cameras from costing bandwidth and server work.
export function decidePreview(input: {
  visible: boolean;
  screenFocused: boolean;
  appActive: boolean;
  liveEnabled: boolean;
  streamable: boolean;
  // On screen, but past the number of streams the phone will run at once. Optional so
  // the callers that have no budget to hand out keep working unchanged.
  overBudget?: boolean;
}): PreviewDecision {
  if (!input.liveEnabled) return { active: false, reason: 'not-permitted' };
  // A camera with no agent id cannot be streamed by this client at all: the preview
  // ticket call throws on a blank agent id and the playback pool cannot key a session.
  // Attempting it anyway is how a client-side gap gets shown as a camera fault.
  if (!input.streamable) return { active: false, reason: 'no-agent' };
  if (!input.appActive) return { active: false, reason: 'app-background' };
  if (!input.screenFocused) return { active: false, reason: 'screen-inactive' };
  // Sits above 'offscreen' because a camera queueing for a slot is on screen: the owner
  // can see the card, so "paused" reads as a choice they made rather than a queue.
  if (input.overBudget) return { active: false, reason: 'over-budget' };
  if (!input.visible) return { active: false, reason: 'offscreen' };
  return { active: true, reason: 'streaming' };
}

export function previewStatusLabel(
  decision: PreviewDecision,
  feedStatus: PreviewFeedStatus,
  // True only when the camera itself reported offline. Defaulted so the two
  // existing call sites keep working; without it, every failure of this phone's
  // own video connection was reported to the owner as a broken camera.
  cameraKnownOffline = false,
): { label: string; tone: 'healthy' | 'warning' | 'danger' | 'neutral'; icon: string } {
  // Not a pause we chose - this camera is missing the agent id the transport needs.
  // Say that, rather than implying the user can fix it by scrolling back.
  if (decision.reason === 'no-agent') {
    return { label: 'Live view not available', tone: 'neutral', icon: 'videocam-off' };
  }
  // Nothing is wrong with this camera and nothing was even attempted: the phone runs six
  // live streams at once and this one is the seventh. "Live view paused" would read as a
  // choice the owner made, and "Unable to connect" - what it used to say - was a plain
  // false alarm. Scrolling it up into the first six is what gets it a picture.
  if (decision.reason === 'over-budget') {
    return { label: 'Waiting its turn', tone: 'neutral', icon: 'hourglass-empty' };
  }
  // A preview we chose to stop is paused. Calling it offline would blame the camera
  // for a decision the application made.
  if (!decision.active) {
    return { label: 'Live view paused', tone: 'neutral', icon: 'pause-circle-outline' };
  }
  if (feedStatus === 'live') return { label: 'Live', tone: 'healthy', icon: 'fiber-manual-record' };
  // Watched for as long as one viewing is allowed to run, then stopped on
  // purpose. Said in the owner's own terms - no mention of a relay, which is our
  // plumbing and not their concern - and kept apart from every failure wording
  // below it, because "Unable to connect right now" over a session that worked
  // perfectly for five minutes sends an owner looking for a fault that is not
  // there. Watching again is one press away, so the tone is neutral.
  if (feedStatus === 'relay-time-up') {
    return { label: 'Viewing time is up', tone: 'neutral', icon: 'timer-off' };
  }
  // 'idle' and 'connecting' are the states the hook occupies before its first frame.
  // They are progress, not failure, and are matched explicitly so that no future
  // member of the union can silently fall through to the danger branch.
  if (feedStatus === 'idle' || feedStatus === 'connecting') {
    return { label: 'Connecting', tone: 'neutral', icon: 'hourglass-empty' };
  }
  if (feedStatus === 'stale') return { label: 'Reconnecting', tone: 'warning', icon: 'sync' };
  // Everything left is 'unavailable', which means our own video connection failed.
  // That is the camera's fault only when the camera itself said it was offline.
  // Anything else is this phone's connection, and telling an owner a working camera
  // is down is a false alarm in a product whose whole job is raising true ones.
  if (cameraKnownOffline) {
    return { label: 'Camera unavailable', tone: 'danger', icon: 'videocam-off' };
  }
  return { label: 'Unable to connect right now', tone: 'warning', icon: 'sync-problem' };
}
