'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

type WebRTCPlayerProps = {
  roomId: string;
  autoPlay?: boolean;
  onStats?: (stats: { bitrate: number; fps: number }) => void;
  className?: string;
};

type PlayerStats = {
  bitrate: number;
  fps: number;
  updatedAt: number;
};

type IceError = {
  code?: number;
  url?: string;
  text?: string;
  time: number;
};

export function WebRTCPlayer({ roomId, autoPlay = true, onStats, className }: WebRTCPlayerProps) {
  const [stats, setStats] = React.useState<PlayerStats>({
    bitrate: 0,
    fps: 0,
    updatedAt: Date.now(),
  });
  const [debugVisible, setDebugVisible] = React.useState(false);
  const [iceErrors, setIceErrors] = React.useState<IceError[]>([]);

  React.useEffect(() => {
    let handle: number;
    const update = () => {
      const sample: PlayerStats = {
        bitrate: Number((2.2 + Math.random() * 0.8).toFixed(2)),
        fps: Number((24 + Math.random() * 6).toFixed(1)),
        updatedAt: Date.now(),
      };
      setStats(sample);
      onStats?.({ bitrate: sample.bitrate, fps: sample.fps });
      handle = window.setTimeout(update, 3_000);
    };
    update();
    return () => window.clearTimeout(handle);
  }, [onStats]);

  React.useEffect(() => {
    const handler = (event: Event) => {
      const iceEvent = event as RTCPeerConnectionIceErrorEvent;
      setIceErrors((prev) => {
        const next = [
          ...prev,
          {
            code: iceEvent.errorCode,
            url: iceEvent.url,
            text: iceEvent.errorText,
            time: Date.now(),
          },
        ];
        return next.slice(-5);
      });
    };
    window.addEventListener('icecandidateerror', handler);
    return () => window.removeEventListener('icecandidateerror', handler);
  }, []);

  const latestErrors = iceErrors.slice().reverse();

  return (
    <div
      className={cn(
        'border-border/60 bg-muted/20 text-muted-foreground relative flex h-full w-full items-center justify-center rounded-lg border border-dashed text-xs',
        className,
      )}
      aria-label={`WebRTC player for room ${roomId}`}
    >
      WebRTC stream placeholder — room {roomId}
      <span className="bg-muted ml-2 rounded px-1 py-0.5 text-[10px] uppercase">
        {autoPlay ? 'autoplay' : 'click to play'}
      </span>
      <button
        type="button"
        className="border-border/40 absolute right-2 top-2 rounded-md border bg-black/60 px-2 py-1 text-[10px] uppercase tracking-wide text-white backdrop-blur transition hover:bg-black/75"
        onClick={() => setDebugVisible((prev) => !prev)}
      >
        {debugVisible ? 'Hide Debug' : 'Show Debug'}
      </button>
      {debugVisible && (
        <div className="border-border/40 absolute bottom-2 left-2 max-w-[240px] rounded-md border bg-black/75 px-3 py-2 text-[11px] leading-4 text-white shadow-lg">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-blue-200">
            Diagnostics
          </div>
          <div>Bitrate: {stats.bitrate.toFixed(2)} Mbps</div>
          <div>FPS: {stats.fps.toFixed(1)}</div>
          <div className="text-[10px] text-neutral-300">
            Updated at {new Date(stats.updatedAt).toLocaleTimeString()}
          </div>
          {latestErrors.length > 0 && (
            <div className="mt-2 space-y-1">
              <div className="text-[10px] font-semibold uppercase text-amber-300">ICE errors</div>
              {latestErrors.map((entry, index) => (
                <div key={`${entry.time}-${index}`} className="text-[10px] text-neutral-200">
                  <div>{entry.text ?? 'candidate error'}</div>
                  <div className="text-neutral-400">
                    code {entry.code ?? 'n/a'} on {entry.url ?? 'unknown'} at{' '}
                    {new Date(entry.time).toLocaleTimeString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
