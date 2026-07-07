'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

type ExpiryCountdownProps = {
  expMs: number;
  className?: string;
  onExpire?: () => void;
};

export function ExpiryCountdown({ expMs, className, onExpire }: ExpiryCountdownProps) {
  const [remainingMs, setRemainingMs] = React.useState(Math.max(expMs - Date.now(), 0));
  const expiredRef = React.useRef(false);

  React.useEffect(() => {
    expiredRef.current = false;
    setRemainingMs(Math.max(expMs - Date.now(), 0));

    const tick = () => {
      const timeLeft = Math.max(expMs - Date.now(), 0);
      setRemainingMs(timeLeft);
      if (timeLeft === 0 && !expiredRef.current) {
        expiredRef.current = true;
        onExpire?.();
      }
    };

    const interval = window.setInterval(tick, 1000);
    tick();

    return () => {
      window.clearInterval(interval);
    };
  }, [expMs, onExpire]);

  const seconds = Math.floor(remainingMs / 1000);
  const minutesPart = Math.floor(seconds / 60)
    .toString()
    .padStart(2, '0');
  const secondsPart = (seconds % 60).toString().padStart(2, '0');
  const isExpiringSoon = remainingMs > 0 && remainingMs <= 30_000;

  if (remainingMs === 0) {
    return <span className={cn('text-destructive text-xs font-medium', className)}>Expired</span>;
  }

  return (
    <span
      className={cn(
        'text-xs font-medium tabular-nums',
        isExpiringSoon ? 'text-destructive' : 'text-muted-foreground',
        className,
      )}
    >
      {minutesPart}:{secondsPart}
    </span>
  );
}
