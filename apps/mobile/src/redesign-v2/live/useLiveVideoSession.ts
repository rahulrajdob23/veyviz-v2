// apps/mobile/src/redesign-v2/live/useLiveVideoSession.ts
//
// The Live tab's actual video. Everything under this hook was already built and
// simply never called from v2: RedesignV2App constructs a NativeLiveGridPlaybackPool
// and hands it to every screen as services.livePool, capped at six concurrent
// sessions. Until this file existed the tab drew a one-frame-per-second JPEG still
// in an <Image> and labelled it LIVE, which is why every tile on the device read
// "Connecting" and never showed a picture.
import { useEffect, useState } from 'react';

import { useServices } from '../state/ServicesContext';
import type { LiveCamera } from './liveProjection';
import type { PreviewFeedStatus } from './previewPolicy';

// The same deadline the JPEG preview used (useNativeSdPreview.ts:25). A tile stuck
// on "Connecting" forever is precisely the complaint this file answers, so a session
// that has produced no picture by now is reported as a failure rather than left
// spinning at the owner indefinitely.
const FIRST_PICTURE_DEADLINE_MS = 15_000;

export type LiveVideoSession = { status: PreviewFeedStatus; streamUrl?: string };

export function useLiveVideoSession({
  camera,
  active,
  attempt = 0,
}: {
  camera: LiveCamera;
  active: boolean;
  // Bumped by Try again. Nothing reads it; it is an effect dependency so a retry
  // tears the failed peer down and negotiates a new one, rather than re-rendering
  // a session that is already dead.
  attempt?: number;
}): LiveVideoSession {
  const { livePool } = useServices();
  const [session, setSession] = useState<LiveVideoSession>({ status: 'idle' });
  // Destructured so the effect depends on the three identifiers rather than on the
  // camera object's identity. The pool tears a session down and rebuilds it on every
  // start(), so a fresh object each render would restart a live peer connection every
  // render - which the owner sees as a tile that flickers and reconnects forever.
  const { resourceId, cameraId, agentId } = camera;

  useEffect(() => {
    if (!active) {
      setSession({ status: 'idle' });
      return undefined;
    }

    const identity = { resourceId, cameraId, agentId: agentId ?? undefined };
    let disposed = false;
    let pictured = false;
    setSession({ status: 'connecting' });

    const deadline = setTimeout(() => {
      if (disposed || pictured) return;
      setSession({ status: 'unavailable' });
    }, FIRST_PICTURE_DEADLINE_MS);

    void (async () => {
      try {
        const started = await livePool.start(identity, (streamUrl) => {
          if (disposed) return;
          if (streamUrl) {
            pictured = true;
            setSession({ status: 'live', streamUrl });
            return;
          }
          // The picture went away. After one has arrived that is a feed recovering;
          // before one it is still the first connection being made.
          setSession({ status: pictured ? 'stale' : 'connecting' });
        });
        // The tile may have scrolled away while the peer was still negotiating.
        // Stopping again is what keeps an orphan session from holding one of the six.
        if (disposed) {
          await livePool.stop(identity);
          return;
        }
        if (!started.ok) setSession({ status: 'unavailable' });
      } catch {
        // The pool's own message can carry transport vocabulary, so none of it is
        // shown. The screen says only that the connection did not come up.
        if (!disposed) setSession({ status: 'unavailable' });
      }
    })();

    return () => {
      disposed = true;
      clearTimeout(deadline);
      void livePool.stop(identity);
    };
  }, [active, agentId, attempt, cameraId, livePool, resourceId]);

  return session;
}
