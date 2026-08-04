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
  subscribeToRemoteStream?(listener: (stream: NativeRemoteMediaStream) => void): () => void;
  /** Resolve only after native decoded-frame or sustained inbound-video evidence. */
  waitForRenderableMedia?(timeoutMs: number): Promise<void>;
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
