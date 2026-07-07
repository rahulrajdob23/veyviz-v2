'use client';

import * as React from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

export const WEEKDAY_NUMBERS = [1, 2, 3, 4, 5, 6, 0] as const;
export const WEEKDAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

export type WeekdayNumber = (typeof WEEKDAY_NUMBERS)[number];
export type WeekdayKey = (typeof WEEKDAY_KEYS)[number];

const NUMBER_TO_KEY: Record<WeekdayNumber, WeekdayKey> = {
  0: 'sun',
  1: 'mon',
  2: 'tue',
  3: 'wed',
  4: 'thu',
  5: 'fri',
  6: 'sat',
};

const KEY_TO_NUMBER: Record<WeekdayKey, WeekdayNumber> = {
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
  sun: 0,
};

const KEY_TO_LABEL: Record<WeekdayKey, string> = {
  mon: 'monday',
  tue: 'tuesday',
  wed: 'wednesday',
  thu: 'thursday',
  fri: 'friday',
  sat: 'saturday',
  sun: 'sunday',
};

export function normalizeWeekdayNumbers(days: readonly number[] | undefined): WeekdayNumber[] {
  const source = days?.length ? days : WEEKDAY_NUMBERS;
  const unique = new Set(
    source.filter((day): day is WeekdayNumber => WEEKDAY_NUMBERS.includes(day as WeekdayNumber)),
  );
  const ordered = WEEKDAY_NUMBERS.filter((day) => unique.has(day));
  return ordered.length ? ordered : [...WEEKDAY_NUMBERS];
}

export function weekdayKeysToNumbers(days: readonly WeekdayKey[] | undefined): WeekdayNumber[] {
  return normalizeWeekdayNumbers((days ?? WEEKDAY_KEYS).map((day) => KEY_TO_NUMBER[day]));
}

export function weekdayNumbersToKeys(days: readonly number[] | undefined): WeekdayKey[] {
  return normalizeWeekdayNumbers(days).map((day) => NUMBER_TO_KEY[day]);
}

export function WeekdaySelector({
  label,
  selectedDays,
  onChange,
  disabled = false,
  testId,
  compact = false,
}: {
  label: string;
  selectedDays: readonly number[];
  onChange: (days: WeekdayNumber[]) => void;
  disabled?: boolean;
  testId?: string;
  compact?: boolean;
}) {
  const t = useTranslations('common.weekdays');
  const normalized = normalizeWeekdayNumbers(selectedDays);
  const selected = new Set(normalized);

  const toggle = (day: WeekdayNumber) => {
    if (disabled) return;
    const next = new Set(selected);
    if (next.has(day) && next.size > 1) {
      next.delete(day);
    } else {
      next.add(day);
    }
    onChange(WEEKDAY_NUMBERS.filter((candidate) => next.has(candidate)));
  };

  return (
    <div className="space-y-2" data-testid={testId}>
      <div className="text-muted-foreground text-xs font-medium">{label}</div>
      <div
        className={cn(
          'grid gap-1.5',
          compact
            ? 'grid-cols-[repeat(auto-fit,minmax(2rem,1fr))]'
            : 'grid-cols-[repeat(auto-fit,minmax(2.75rem,1fr))]',
        )}
      >
        {WEEKDAY_NUMBERS.map((day) => {
          const key = NUMBER_TO_KEY[day];
          const active = selected.has(day);
          const fullLabel = t(KEY_TO_LABEL[key]);
          return (
            <button
              key={day}
              type="button"
              aria-label={fullLabel}
              aria-pressed={active}
              disabled={disabled}
              onClick={() => toggle(day)}
              className={cn(
                'h-8 min-w-0 rounded-md border text-xs font-semibold transition',
                compact ? 'px-1' : 'px-1.5',
                active
                  ? 'border-blue-500 bg-blue-500 text-white shadow-sm'
                  : 'border-border/70 bg-background/70 text-muted-foreground',
                disabled ? 'cursor-not-allowed opacity-50' : 'hover:border-blue-400',
              )}
            >
              <span className="block truncate">{t(`${KEY_TO_LABEL[key]}Short`)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
