export type NativeRemoteMediaStream = object;

export type WhepPeerDescription = {
  type: 'offer' | 'answer';
  sdp: string;
};

export type MobileIceServer = {
  urls: string[];
  username?: string;
  credential?: string;
};

export type NativeWhepPeerAdapter = {
  createOffer(): Promise<WhepPeerDescription | string>;
  setLocalDescription(description: WhepPeerDescription): Promise<void>;
  getLocalDescription?(): WhepPeerDescription | undefined;
  waitForIceGatheringComplete?(timeoutMs: number): Promise<void>;
  setRemoteDescription(description: WhepPeerDescription): Promise<void>;
  /**
   * Accepts a candidate the far peer sent after its answer.
   *
   * Only the connector path needs this: the cloud path gathers everything into
   * one offer and the gateway answers the same way, so nothing trickles. It is
   * optional because a build whose WebRTC runtime cannot add a late candidate
   * must still play the cloud path rather than fail to load at all.
   */
  addIceCandidate?(candidate: unknown): Promise<void>;
  subscribeToRemoteStream?(listener: (stream: NativeRemoteMediaStream) => void): () => void;
  /** Resolve only after native decoded-frame or sustained inbound-video evidence. */
  waitForRenderableMedia?(timeoutMs: number, minimumDecodedFrames?: number): Promise<void>;
  subscribeToConnectionFailure?(
    listener: (state: 'failed' | 'disconnected' | 'closed') => void,
  ): () => void;
  /**
   * The WebRTC statistics report, used to answer one question: did this session
   * play direct or through our paid relay. Optional because a build without a
   * native WebRTC runtime has no statistics to give -- and "cannot measure" must
   * stay distinguishable from "measured, and it was direct".
   */
  getStats?(): Promise<unknown>;
  close(): void | Promise<void>;
};

export type NativeVideoPlaybackAdapter = {
  attachRemoteStream(stream: NativeRemoteMediaStream): void | Promise<void>;
  detachRemoteStream(): void | Promise<void>;
};

export type NativeWebRtcVideoAdapter = {
  createPeerConnection(iceServers?: MobileIceServer[]): NativeWhepPeerAdapter | null;
  videoPlayback: NativeVideoPlaybackAdapter;
};

/** No native Product WHEP route exists, so global peer creation is disabled. */
export function createGlobalWhepPeerAdapter(): NativeWhepPeerAdapter | null {
  return null;
}

/**
 * Reads an ICE server list off the wire, keeping only entries this phone could
 * actually use.
 *
 * The one reader for both live paths - the cloud relay's `/signaling/ice` and
 * the connector introduction's `peer` answer - so a server list that is empty,
 * absent or malformed produces an EMPTY list on both, never a substituted
 * default. There is deliberately no public STUN fallback anywhere in this app:
 * the browser had one, it told a public server every viewer's IP address, and it
 * could never have completed a connection because it carried no relay. A caller
 * handed an empty list must refuse to negotiate rather than try without one.
 */
export function normalizeIceServers(value: unknown): MobileIceServer[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 8).flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const candidate = entry as Record<string, unknown>;
    const rawUrls =
      typeof candidate.urls === 'string'
        ? [candidate.urls]
        : Array.isArray(candidate.urls)
          ? candidate.urls
          : [];
    const urls = rawUrls
      .filter((url): url is string => typeof url === 'string')
      .map((url) => url.trim())
      .filter((url) => /^(?:stun|turn|turns):/i.test(url) && url.length <= 2048)
      .slice(0, 8);
    if (!urls.length) return [];
    const username =
      typeof candidate.username === 'string' && candidate.username.length <= 512
        ? candidate.username
        : undefined;
    const credential =
      typeof candidate.credential === 'string' && candidate.credential.length <= 1024
        ? candidate.credential
        : undefined;
    return [{ urls, ...(username ? { username } : {}), ...(credential ? { credential } : {}) }];
  });
}
