import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { sdpOffersH265, describeH265Support, probeH265Offer } = loadServiceModule(
  '../redesign-v2/live/codecCapability.ts',
);

const H264_ONLY_SDP = [
  'm=video 9 UDP/TLS/RTP/SAVPF 96 97',
  'a=rtpmap:96 VP8/90000',
  'a=rtpmap:97 H264/90000',
].join('\n');

const H265_SDP = [
  'm=video 9 UDP/TLS/RTP/SAVPF 96 98',
  'a=rtpmap:96 H264/90000',
  'a=rtpmap:98 H265/90000',
].join('\n');

function createPeer(sdp, behaviour = 'ok') {
  const calls = { closed: 0, transceivers: [] };
  return {
    calls,
    peer: () => ({
      addTransceiver: (kind, init) => calls.transceivers.push([kind, init]),
      createOffer: async () => {
        if (behaviour === 'throw') throw new Error('offer failed');
        return { sdp };
      },
      close: () => {
        calls.closed += 1;
      },
    }),
  };
}

test('an offer without H265 is recognised as unsupported', () => {
  assert.equal(sdpOffersH265(H264_ONLY_SDP), false);
});

test('an offer carrying H265 or HEVC is recognised as supported', () => {
  assert.equal(sdpOffersH265(H265_SDP), true);
  assert.equal(sdpOffersH265('a=rtpmap:98 HEVC/90000'), true);
  assert.equal(sdpOffersH265('a=rtpmap:98 h265/90000'), true);
});

test('a missing or empty offer claims nothing', () => {
  assert.equal(sdpOffersH265(undefined), false);
  assert.equal(sdpOffersH265(null), false);
  assert.equal(sdpOffersH265(''), false);
});

test('the probe asks for a receive-only video transceiver, as the web app does', async () => {
  const { peer, calls } = createPeer(H265_SDP);
  await probeH265Offer(peer);
  // The init object is constructed inside the vm-realm module, so its prototype
  // differs from this file's literal. Round-trip through JSON first.
  assert.deepEqual(JSON.parse(JSON.stringify(calls.transceivers)), [
    ['video', { direction: 'recvonly' }],
  ]);
});

test('the probe reports what the offer actually contained', async () => {
  assert.equal(await probeH265Offer(createPeer(H265_SDP).peer), true);
  assert.equal(await probeH265Offer(createPeer(H264_ONLY_SDP).peer), false);
});

test('the throwaway connection is always closed, including on failure', async () => {
  const ok = createPeer(H265_SDP);
  await probeH265Offer(ok.peer);
  assert.equal(ok.calls.closed, 1);

  const failed = createPeer(null, 'throw');
  assert.equal(await probeH265Offer(failed.peer), false);
  assert.equal(failed.calls.closed, 1);
});

test('the description states the finding plainly for a support readout', () => {
  // Exact strings, not /available/, because that pattern also matches "not available", so
  // supported and unsupported readouts would both satisfy it.
  assert.equal(describeH265Support(true), 'H.265 is available on this device for live video.');
  assert.equal(
    describeH265Support(false),
    'H.265 is not available on this device for live video, so H.265 cameras are converted first.',
  );
});
