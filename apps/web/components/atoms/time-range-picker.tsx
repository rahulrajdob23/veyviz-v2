'use client';

import * as React from 'react';
import { addMinutes, format } from 'date-fns';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export type TimeRangeValue = {
  from: Date | null;
  to: Date | null;
};

type TimeRangePickerProps = {
  value: TimeRangeValue;
  onChange: (value: TimeRangeValue) => void;
  className?: string;
  variant?: 'default' | 'compact';
  quickRanges?: number[];
  showReset?: boolean;
  resetLabel?: string;
  onReset?: () => void;
};

const DEFAULT_QUICK_RANGES = [15, 60, 240];

function formatDateInput(value: Date | null) {
  return value ? format(value, 'yyyy-MM-dd') : '';
}

function formatTimeInput(value: Date | null) {
  return value ? format(value, 'HH:mm') : '';
}

function combineDateAndTime(dateValue: string, timeValue: string, fallback: Date | null) {
  if (!dateValue) {
    return null;
  }

  const [year, month, day] = dateValue.split('-').map(Number);
  if ([year, month, day].some((part) => Number.isNaN(part))) {
    return null;
  }

  const [hours, minutes] = timeValue ? timeValue.split(':').map(Number) : [];
  const next = fallback ? new Date(fallback) : new Date();
  next.setFullYear(year, month - 1, day);
  next.setHours(
    Number.isNaN(hours) ? fallback?.getHours() ?? 0 : hours,
    Number.isNaN(minutes) ? fallback?.getMinutes() ?? 0 : minutes,
    0,
    0,
  );
  return next;
}

export function TimeRangePicker({
  value,
  onChange,
  className,
  variant = 'default',
  quickRanges = DEFAULT_QUICK_RANGES,
  showReset = false,
  resetLabel,
  onReset,
}: TimeRangePickerProps) {
  const t = useTranslations('common.timeRange');
  const { from, to } = value;
  const resolvedResetLabel = resetLabel ?? t('reset');

  const updateValue = React.useCallback(
    (key: keyof TimeRangeValue, next: Date | null) => {
      onChange({
        ...value,
        [key]: next,
      });
    },
    [onChange, value],
  );

  const handleDateChange =
    (key: keyof TimeRangeValue) => (event: React.ChangeEvent<HTMLInputElement>) => {
      const current = value[key];
      const nextDate = event.target.value;
      updateValue(key, combineDateAndTime(nextDate, formatTimeInput(current), current));
    };

  const handleTimeChange =
    (key: keyof TimeRangeValue) => (event: React.ChangeEvent<HTMLInputElement>) => {
      const current = value[key];
      const nextTime = event.target.value;
      if (!current && !nextTime) {
        updateValue(key, null);
        return;
      }
      const dateValue = current ? formatDateInput(current) : formatDateInput(new Date());
      updateValue(key, combineDateAndTime(dateValue, nextTime, current));
    };

  const quickSet = (minutes: number) => {
    const now = new Date();
    onChange({ from: addMinutes(now, -minutes), to: now });
  };

  const hasExplicitRange = Boolean(from || to);

  const isQuickRangeActive = (minutes: number) => {
    if (!from || !to) {
      return false;
    }
    const now = Date.now();
    const durationDelta = Math.abs(to.getTime() - from.getTime() - minutes * 60_000);
    const freshnessDelta = Math.abs(now - to.getTime());
    return durationDelta < 60_000 && freshnessDelta < 60_000;
  };

  const handleReset = () => {
    if (onReset) {
      onReset();
      return;
    }
    onChange({ from: null, to: null });
  };

  const renderField = (key: keyof TimeRangeValue, label: string) => {
    const current = value[key];

    return (
      <label className="grid gap-1.5 text-[11px]">
        <span className="text-muted-foreground">{label}</span>
        <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-2">
          <Input
            type="date"
            className={cn('text-xs', variant === 'compact' && 'h-8')}
            value={formatDateInput(current)}
            onChange={handleDateChange(key)}
          />
          <Input
            type="time"
            step={60}
            className={cn('text-xs', variant === 'compact' && 'h-8')}
            value={formatTimeInput(current)}
            onChange={handleTimeChange(key)}
          />
        </div>
      </label>
    );
  };

  if (variant === 'compact') {
    return (
      <div
        className={cn(
          'border-border/30 bg-card/5 rounded-xl border px-3 py-2 text-xs',
          className,
        )}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="text-muted-foreground text-[10px] font-semibold uppercase">
            {t('title')}
          </div>
          {showReset ? (
            <button
              type="button"
              onClick={handleReset}
              className="text-muted-foreground hover:text-foreground text-[11px] font-medium transition"
            >
              {resolvedResetLabel}
            </button>
          ) : null}
        </div>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {renderField('from', t('from'))}
          {renderField('to', t('to'))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {quickRanges.map((minutes) => (
            <button
              key={minutes}
              onClick={() => quickSet(minutes)}
              className={cn(
                'focus-visible:ring-ring rounded-md border px-2 py-1 text-[11px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
                isQuickRangeActive(minutes)
                  ? 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-border/70 bg-muted/30 text-muted-foreground hover:bg-muted/60',
              )}
              type="button"
            >
              {minutes >= 60
                ? t('lastHours', { count: minutes / 60 })
                : t('lastMinutes', { count: minutes })}
            </button>
          ))}
          {showReset && hasExplicitRange ? (
            <span className="text-muted-foreground text-[11px]">{t('hint')}</span>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className={cn('border-border bg-card/50 space-y-3 rounded-xl border p-3', className)}>
      <div className="flex items-center justify-between gap-3">
        <div className="text-muted-foreground text-xs font-medium uppercase">{t('title')}</div>
        {showReset ? (
          <button
            type="button"
            onClick={handleReset}
            className="text-muted-foreground hover:text-foreground text-xs font-medium transition"
          >
            {resolvedResetLabel}
          </button>
        ) : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {renderField('from', t('from'))}
        {renderField('to', t('to'))}
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {quickRanges.map((minutes) => (
          <button
            key={minutes}
            onClick={() => quickSet(minutes)}
            className={cn(
              'focus-visible:ring-ring rounded-md border px-2 py-1 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
              isQuickRangeActive(minutes)
                ? 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                : 'border-border bg-muted text-muted-foreground hover:bg-muted/70',
            )}
            type="button"
          >
            {minutes >= 60
              ? t('lastHours', { count: minutes / 60 })
              : t('lastMinutes', { count: minutes })}
          </button>
        ))}
      </div>
    </div>
  );
}
