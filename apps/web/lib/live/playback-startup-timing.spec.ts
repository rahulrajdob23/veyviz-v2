import { playbackStartupTiming } from './playback-startup-timing';

it('logs the first observed video milestones and selected ICE pair once', () => {
  const log = jest.spyOn(console, 'info').mockImplementation(() => undefined);
  const now = jest.spyOn(performance, 'now');
  const reports = new Map<string, Record<string, unknown>>([
    ['audio', { type: 'inbound-rtp', kind: 'audio', bytesReceived: 1, framesDecoded: 1 }],
    ['video', { type: 'inbound-rtp', kind: 'video', transportId: 'transport', bytesReceived: 0 }],
    ['transport', { type: 'transport', selectedCandidatePairId: 'selected' }],
    ['selected', { type: 'candidate-pair', localCandidateId: 'local', remoteCandidateId: 'remote' }],
    ['local', { candidateType: 'host', address: '192.0.2.1' }],
    ['remote', { candidateType: 'relay', address: '192.0.2.2' }],
  ]);
  const stats = reports as unknown as RTCStatsReport;
  try {
    const timing = playbackStartupTiming('connector', 100, 112, 'attempt');
    timing.bindSession('session');
    now.mockReturnValue(113);
    timing.offerPosted();
    now.mockReturnValue(116);
    timing.offerPosted();
    now.mockReturnValue(118);
    timing.answerReceived();
    now.mockReturnValue(120);
    timing.sdpApplied();
    now.mockReturnValue(135);
    timing.observeIce('completed');
    timing.sample(stats);
    now.mockReturnValue(150);
    Object.assign(reports.get('video')!, { bytesReceived: 12 });
    timing.sample(stats);
    now.mockReturnValue(160);
    timing.displayed();
    now.mockReturnValue(170);
    Object.assign(reports.get('video')!, { framesDecoded: 1, keyFramesDecoded: 1 });
    timing.sample(stats);
    timing.finish('stopped');
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('Veyviz playback startup timing', {
      route: 'connector', attemptId: 'attempt', routeAttempt: 1, sessionId: 'session', completedMs: 70,
      outcome: 'displayed', leaseGrantedMs: 12, offerPostedMs: 13, lastOfferPostedMs: 16,
      offerPostCount: 2, answerReceivedMs: 18, sdpAppliedMs: 20, iceConnectedMs: 35,
      videoBytesObservedMs: 50, videoDecodedObservedMs: 70, firstKeyframeObservedMs: 70,
      firstDisplayedMs: 60, localCandidateType: 'host', remoteCandidateType: 'relay',
    });
  } finally {
    log.mockRestore();
    now.mockRestore();
  }
});
