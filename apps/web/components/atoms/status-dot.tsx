import { cn } from '@/lib/utils';

type StatusVariant = 'online' | 'offline' | 'error' | 'warning' | 'unknown';

const statusStyles: Record<StatusVariant, string> = {
  online: 'bg-emerald-500 shadow-[0_0_12px_rgba(16,185,129,0.4)]',
  unknown: 'bg-muted-foreground/40',
  offline: 'bg-muted-foreground/40',
  error: 'bg-red-500 shadow-[0_0_12px_rgba(239,68,68,0.45)]',
  warning: 'bg-amber-500 shadow-[0_0_12px_rgba(245,158,11,0.45)]',
};

export function StatusDot({
  status = 'offline',
  className,
  pulse = false,
}: {
  status?: StatusVariant;
  className?: string;
  pulse?: boolean;
}) {
  return (
    <span
      className={cn(
        'relative inline-flex h-2.5 w-2.5 rounded-full transition-colors duration-300',
        statusStyles[status],
        className,
      )}
    >
      {pulse && (
        <span
          className={cn(
            'absolute inset-0 rounded-full opacity-75',
            pulse ? 'animate-ping' : 'hidden',
            status === 'online' ? 'bg-emerald-500/60' : 'bg-amber-500/60',
          )}
        />
      )}
    </span>
  );
}
