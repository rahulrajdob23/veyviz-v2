// What the WebRTC stack will negotiate is a different question from what the chipset
// can decode. A phone with a hardware HEVC decoder still cannot receive H.265 over
// WebRTC unless the stack offers it in SDP.
//
// This mirrors browserCanOfferH265WebRtc() in
// apps/web/components/live/sd-playback-surface.tsx so both applications answer the
// question the same way: generate a real offer and read what it actually contains,
// rather than trusting a capability list.

type ProbePeerConnection = {
  addTransceiver: (kind: string, init: { direction: string }) => unknown;
  createOffer: (options?: unknown) => Promise<{ sdp?: string }>;
  close: () => void;
};

export function sdpOffersH265(sdp: string | null | undefined): boolean {
  return /(?:H265|HEVC)/i.test(sdp ?? '');
}

export async function probeH265Offer(
  createPeerConnection: () => ProbePeerConnection,
): Promise<boolean> {
  let peer: ProbePeerConnection | null = null;
  try {
    peer = createPeerConnection();
    peer.addTransceiver('video', { direction: 'recvonly' });
    const offer = await peer.createOffer({ offerToReceiveVideo: true });
    return sdpOffersH265(offer.sdp);
  } catch {
    // A probe that cannot run proves nothing, so claim no support and let the server
    // keep converting. Failing closed here costs a transcode, never a black screen.
    return false;
  } finally {
    // The connection never carries media; close it whatever happened.
    peer?.close();
  }
}

export function describeH265Support(offersH265: boolean): string {
  return offersH265
    ? 'H.265 is available on this device for live video.'
    : 'H.265 is not available on this device for live video, so H.265 cameras are converted first.';
}
