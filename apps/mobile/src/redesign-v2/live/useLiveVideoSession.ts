// The Live tab's video. It is the only caller of services.livePool, the shared
// NativeLiveGridPlaybackPool capped at six concurrent sessions, so a tile that wants a
// picture asks through here and nowhere else - two callers would each believe they held
// a stream the pool had already given away.
import { useCallback, useEffect, useRef, useState } from 'react';
import { NativeModules, Platform } from 'react-native';
import type { ConnectionMode } from '../../../../../libs/shared/src/media/connection-mode';

import { useServices } from '../state/ServicesContext';
import type { LiveCamera } from './liveProjection';
import type { PreviewFeedStatus } from './previewPolicy';
import { useRetainedFrameAuthority } from './RetainedFrameAuthority';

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
  onPresentationState?: (streamUrl: string, presented: boolean) => void;
};

const IDLE_SESSION: LiveVideoSession = { status: 'idle' };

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
  const authority = useRetainedFrameAuthority();
  const binding = JSON.stringify([authority, camera.agentId, camera.resourceId, camera.cameraId]);
  const [held, setHeld] = useState<{ binding: string; session: LiveVideoSession }>({ binding, session: IDLE_SESSION });
  const session = held.binding === binding ? held.session : IDLE_SESSION;
  // Destructured so the effect depends on the three identifiers rather than on the
  // camera object's identity. The pool tears a session down and rebuilds it on every
  // start(), so a fresh object each render would restart a live peer connection every
  // render - which the owner sees as a tile that flickers and reconnects forever.
  const { resourceId, cameraId, agentId } = camera;
  const [automaticAttempt, setAutomaticAttempt] = useState(0);
  const retries = useRef(0);
  const presentation = useRef<{ binding: string; receive: (url: string, presented: boolean) => void } | null>(null);
  const onPresentationState = useCallback((url: string, presented: boolean) => {
    if (presentation.current?.binding === binding) presentation.current?.receive(url, presented);
  }, [binding]);

  useEffect(() => {
    retries.current = 0;
  }, [active, agentId, attempt, authority, cameraId, livePool, resourceId]);

  useEffect(() => {
    const setSession = (next: LiveVideoSession | ((current: LiveVideoSession) => LiveVideoSession)) => {
      setHeld(previous => ({ binding, session: typeof next === 'function'
        ? next(previous.binding === binding ? previous.session : IDLE_SESSION) : next }));
    };
    if (!active) {
      setSession(IDLE_SESSION);
      return undefined;
    }

    const identity = { resourceId, cameraId, agentId: agentId ?? undefined };
    const controller = new AbortController();
    let disposed = false;
    let failed = false;
    let pictured = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
    let presentationTimer: ReturnType<typeof setTimeout> | undefined;
    let currentStream: string | undefined;
    // Latched, because the teardown that follows a time-up reports the picture
    // going away exactly as a dropped connection does. Without this the screen
    // says "time is up" and then corrects itself to "Reconnecting" a frame later,
    // over a session nothing is going to reconnect.
    let timeUp = false;
    const startedAt = Date.now();
    setSession({ status: 'connecting' });
    const targetTimer = setTimeout(() => {
      if (disposed || failed || pictured || timeUp) return;
      setSession((current) => ({ ...current, startupSlow: true }));
      console.warn('Veyviz video startup target missed', { targetMs: 4000 });
    }, 4000);

    const deadline = setTimeout(() => {
      if (disposed || failed || pictured || timeUp) return;
      fail(true);
    }, FIRST_PICTURE_DEADLINE_MS);

    const fail = (retryable: boolean) => {
      if (disposed || failed || timeUp) return;
      failed = true;
      controller.abort();
      clearTimeout(deadline);
      clearTimeout(targetTimer);
      clearTimeout(recoveryTimer);
      clearTimeout(presentationTimer);
      setSession({ status: 'unavailable' });
      void livePool.stop(identity);
      if (retryable && retries.current < 1) {
        retries.current += 1;
        retryTimer = setTimeout(() => {
          if (!disposed && !timeUp) setAutomaticAttempt((value) => value + 1);
        }, 1000);
      }
    };

    presentation.current = { binding, receive: (url, presented) => {
      if (disposed || failed || timeUp || url !== currentStream) return;
      clearTimeout(presentationTimer);
      if (!presented) fail(true);
      else {
        setSession(current => ({ ...current, status: 'live' }));
        console.info('Veyviz live startup', { stage: 'displayed', elapsedMs: Date.now() - startedAt });
      }
    } };

    void (async () => {
      try {
        const started = await livePool.start(
          identity,
          (streamUrl) => {
            if (disposed || failed || timeUp) return;
            if (streamUrl) {
              currentStream = streamUrl;
              clearTimeout(recoveryTimer);
              recoveryTimer = undefined;
              clearTimeout(presentationTimer);
              if (Platform.OS === 'android' && NativeModules.VeyvizPreviewCache) {
                presentationTimer = setTimeout(() => fail(true), 10_000);
              }
              if (!pictured) {
                const elapsedMs = Date.now() - startedAt;
                console.info('Veyviz first video frame', {
                  elapsedMs,
                  targetMet: elapsedMs <= 4000,
                });
              }
              pictured = true;
              clearTimeout(deadline);
              clearTimeout(targetTimer);
              setSession({ status: Platform.OS === 'android' && NativeModules.VeyvizPreviewCache ? 'connecting' : 'live', streamUrl });
              return;
            }
            // The picture went away. After one has arrived that is a feed recovering;
            // before one it is still the first connection being made.
            currentStream = undefined;
            clearTimeout(presentationTimer);
            setSession({ status: pictured ? 'stale' : 'connecting' });
            if (pictured && !recoveryTimer) {
              // A deliberate route handoff can detach briefly before its replacement arrives.
              recoveryTimer = setTimeout(() => fail(true), 1000);
            }
          },
          () => {
            if (disposed || failed) return;
            timeUp = true;
            clearTimeout(recoveryTimer);
            clearTimeout(presentationTimer);
            // No streamUrl carried through: the session behind it is being torn
            // down, and a surface still pointed at it is the frozen last frame an
            // owner reads as a camera that is still watching.
            setSession({ status: 'relay-time-up' });
          },
          (connectionMode) => {
            if (!disposed && !failed && !timeUp) setSession((current) => ({ ...current, connectionMode }));
          },
          controller.signal,
          () => fail(false),
        );
        // Cleanup already stopped this attempt; a late result must not stop its replacement.
        if (disposed || failed) return;
        if (!started.ok) {
          const error = started.error;
          fail(error.retryable && error.status !== 401 && error.status !== 403 &&
            !/UNAUTHORIZED|FORBIDDEN|PERMISSION|AUTH_REQUIRED|HTTP_40[13]/i.test(error.code));
        }
      } catch {
        // The pool's own message can carry transport vocabulary, so none of it is
        // shown. The screen says only that the connection did not come up.
        fail(false);
      }
    })();

    return () => {
      disposed = true;
      controller.abort();
      clearTimeout(deadline);
      clearTimeout(targetTimer);
      clearTimeout(recoveryTimer);
      clearTimeout(presentationTimer);
      if (retryTimer) clearTimeout(retryTimer);
      void livePool.stop(identity);
    };
  }, [active, agentId, attempt, authority, automaticAttempt, binding, cameraId, livePool, resourceId]);

  return { ...session, onPresentationState };
}
