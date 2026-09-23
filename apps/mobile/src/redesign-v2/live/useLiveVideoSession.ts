// The Live tab's video. It is the only caller of services.livePool, the shared
// NativeLiveGridPlaybackPool capped at six concurrent sessions, so a tile that wants a
// picture asks through here and nowhere else - two callers would each believe they held
// a stream the pool had already given away.
import { useEffect, useState } from 'react';
import type { ConnectionMode } from '../../../../../libs/shared/src/media/connection-mode';

import { useServices } from '../state/ServicesContext';
import type { LiveCamera } from './liveProjection';
import type { PreviewFeedStatus } from './previewPolicy';

// The same deadline the retired JPEG preview used. A tile stuck
// on "Connecting" forever is precisely the complaint this file answers, so a session
// that has produced no picture by now is reported as a failure rather than left
// spinning at the owner indefinitely.
const FIRST_PICTURE_DEADLINE_MS = 15_000;

export type LiveVideoSession = {
  status: PreviewFeedStatus;
  streamUrl?: string;
  connectionMode?: ConnectionMode;
  startupSlow?: boolean;
};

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
    // Latched, because the teardown that follows a time-up reports the picture
    // going away exactly as a dropped connection does. Without this the screen
    // says "time is up" and then corrects itself to "Reconnecting" a frame later,
    // over a session nothing is going to reconnect.
    let timeUp = false;
    const startedAt = Date.now();
    setSession({ status: 'connecting' });
    const targetTimer = setTimeout(() => {
      if (disposed || pictured || timeUp) return;
      setSession((current) => ({ ...current, startupSlow: true }));
      console.warn('Veyviz video startup target missed', { targetMs: 4000 });
    }, 4000);

    const deadline = setTimeout(() => {
      if (disposed || pictured || timeUp) return;
      setSession({ status: 'unavailable' });
    }, FIRST_PICTURE_DEADLINE_MS);

    void (async () => {
      try {
        const started = await livePool.start(
          identity,
          (streamUrl) => {
            if (disposed || timeUp) return;
            if (streamUrl) {
              if (!pictured) {
                const elapsedMs = Date.now() - startedAt;
                console.info('Veyviz first video frame', {
                  elapsedMs,
                  targetMet: elapsedMs <= 4000,
                });
              }
              pictured = true;
              clearTimeout(targetTimer);
              setSession({ status: 'live', streamUrl });
              return;
            }
            // The picture went away. After one has arrived that is a feed recovering;
            // before one it is still the first connection being made.
            setSession({ status: pictured ? 'stale' : 'connecting' });
          },
          () => {
            if (disposed) return;
            timeUp = true;
            // No streamUrl carried through: the session behind it is being torn
            // down, and a surface still pointed at it is the frozen last frame an
            // owner reads as a camera that is still watching.
            setSession({ status: 'relay-time-up' });
          },
          (connectionMode) => {
            if (!disposed && !timeUp) setSession((current) => ({ ...current, connectionMode }));
          },
        );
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
      clearTimeout(targetTimer);
      void livePool.stop(identity);
    };
  }, [active, agentId, attempt, cameraId, livePool, resourceId]);

  return session;
}
