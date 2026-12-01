type StartupOutcome = 'displayed' | 'decoded' | 'failed' | 'superseded' | 'stopped';

function candidateType(value: unknown) {
  return value === 'host' || value === 'srflx' || value === 'prflx' || value === 'relay'
    ? value
    : null;
}

export function playbackStartupTiming(
  route: 'cloud' | 'connector',
  startedAt: number,
  leaseGrantedAt: number | undefined,
  attemptId: string,
  routeAttempt = 1,
) {
  const elapsed = () => Math.max(0, Math.round(performance.now() - startedAt));
  const milestones = {
    leaseGrantedMs: leaseGrantedAt == null ? null : Math.round(leaseGrantedAt - startedAt),
    offerPostedMs: null as number | null,
    lastOfferPostedMs: null as number | null,
    offerPostCount: 0,
    answerReceivedMs: null as number | null,
    sdpAppliedMs: null as number | null,
    iceConnectedMs: null as number | null,
    videoBytesObservedMs: null as number | null,
    videoDecodedObservedMs: null as number | null,
    firstKeyframeObservedMs: null as number | null,
    firstDisplayedMs: null as number | null,
    localCandidateType: null as RTCIceCandidateType | null,
    remoteCandidateType: null as RTCIceCandidateType | null,
  };
  let sessionId: string | undefined;
  let reported = false;
  const finish = (outcome: StartupOutcome) => {
    if (reported) return;
    reported = true;
    console.info('Veyviz playback startup timing', {
      route, attemptId, routeAttempt, sessionId, completedMs: elapsed(),
      outcome: milestones.firstDisplayedMs == null ? outcome : 'displayed', ...milestones,
    });
  };
  const observeIce = (state: RTCIceConnectionState) => {
    if (state === 'connected' || state === 'completed') milestones.iceConnectedMs ??= elapsed();
  };
  return {
    finish,
    bindSession: (id: string) => { sessionId = id; },
    offerPosted() {
      const observedAt = elapsed();
      milestones.offerPostedMs ??= observedAt;
      milestones.lastOfferPostedMs = observedAt;
      milestones.offerPostCount += 1;
    },
    answerReceived: () => { milestones.answerReceivedMs ??= elapsed(); },
    sdpApplied: () => { milestones.sdpAppliedMs ??= elapsed(); },
    observeIce,
    sample(stats: RTCStatsReport) {
      if (reported) return;
      let transportId: string | undefined;
      const observedAt = elapsed();
      stats.forEach((report) => {
        if (report.type !== 'inbound-rtp' || report.kind !== 'video') return;
        transportId ??= report.transportId;
        if (report.bytesReceived > 0) milestones.videoBytesObservedMs ??= observedAt;
        if (report.framesDecoded > 0) milestones.videoDecodedObservedMs ??= observedAt;
        if (report.keyFramesDecoded > 0) milestones.firstKeyframeObservedMs ??= observedAt;
      });
      if (transportId) {
        const pairId = stats.get(transportId)?.selectedCandidatePairId;
        const pair = pairId ? stats.get(pairId) : undefined;
        if (pair) {
          milestones.localCandidateType = candidateType(stats.get(pair.localCandidateId)?.candidateType);
          milestones.remoteCandidateType = candidateType(stats.get(pair.remoteCandidateId)?.candidateType);
        }
      }
      if (milestones.firstDisplayedMs != null && milestones.videoDecodedObservedMs != null)
        finish('displayed');
    },
    displayed() {
      milestones.firstDisplayedMs ??= elapsed();
      if (milestones.videoDecodedObservedMs != null) finish('displayed');
    },
  };
}
