'use client';

import React, { useEffect, useRef, useState } from 'react';

type Props = {
  agentId: string;
  cameraId: string;
  className?: string;
  cooldownMs?: number;
  onSent?(ok: boolean): void;
};

const PTZ_API = '/web-api/bridge/ptz';

export default function PTZPad({
  agentId,
  cameraId,
  className,
  cooldownMs = Number(process.env.NEXT_PUBLIC_PTZ_COOLDOWN_MS || 300),
  onSent,
}: Props) {
  const [cooling, setCooling] = useState(false);
  const timer = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) {
        clearTimeout(timer.current);
      }
    };
  }, []);

  async function send(action: string, duration = 300, speed = 0.6) {
    try {
      const response = await fetch(PTZ_API, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          agentId,
          camId: cameraId,
          action,
          duration,
          speed,
        }),
      });
      onSent?.(response.ok);
    } catch {
      onSent?.(false);
    }
    setCooling(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCooling(false), cooldownMs);
  }

  function handleStart(action: string) {
    if (!cooling) {
      void send(action);
    }
  }

  function handleStop() {
    void send('stop', 0, 0);
  }

  const btn =
    'border-border bg-secondary text-foreground hover:bg-accent rounded-md border px-3 py-2 transition disabled:opacity-50';

  return (
    <div className={className || 'grid w-full max-w-[12rem] grid-cols-3 gap-2 text-sm'}>
      <button
        className={btn}
        disabled={cooling}
        onMouseDown={() => handleStart('up')}
        onMouseUp={handleStop}
        onMouseLeave={handleStop}
        onTouchStart={() => handleStart('up')}
        onTouchEnd={handleStop}
        type="button"
      >
        ▲
      </button>
      <div />
      <button
        className={btn}
        disabled={cooling}
        onMouseDown={() => handleStart('zoom_in')}
        onMouseUp={handleStop}
        onMouseLeave={handleStop}
        onTouchStart={() => handleStart('zoom_in')}
        onTouchEnd={handleStop}
        type="button"
      >
        ＋
      </button>
      <button
        className={btn}
        disabled={cooling}
        onMouseDown={() => handleStart('left')}
        onMouseUp={handleStop}
        onMouseLeave={handleStop}
        onTouchStart={() => handleStart('left')}
        onTouchEnd={handleStop}
        type="button"
      >
        ◀
      </button>
      <button className={`${btn} opacity-50`} disabled type="button">
        PTZ
      </button>
      <button
        className={btn}
        disabled={cooling}
        onMouseDown={() => handleStart('right')}
        onMouseUp={handleStop}
        onMouseLeave={handleStop}
        onTouchStart={() => handleStart('right')}
        onTouchEnd={handleStop}
        type="button"
      >
        ▶
      </button>
      <button
        className={btn}
        disabled={cooling}
        onMouseDown={() => handleStart('down')}
        onMouseUp={handleStop}
        onMouseLeave={handleStop}
        onTouchStart={() => handleStart('down')}
        onTouchEnd={handleStop}
        type="button"
      >
        ▼
      </button>
      <div />
      <button
        className={btn}
        disabled={cooling}
        onMouseDown={() => handleStart('zoom_out')}
        onMouseUp={handleStop}
        onMouseLeave={handleStop}
        onTouchStart={() => handleStart('zoom_out')}
        onTouchEnd={handleStop}
        type="button"
      >
        －
      </button>
      {cooling && (
        <div className="text-muted-foreground col-span-3 text-center text-xs">cooldown active</div>
      )}
    </div>
  );
}
