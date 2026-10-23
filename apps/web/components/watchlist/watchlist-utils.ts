import type { WatchlistPersonAlertPolicy, WatchlistRiskLevel } from '@veyviz/shared';
import {
  normalizeWeekdayNumbers,
  type WeekdayNumber,
} from '@/components/scheduling/weekday-selector';

export type WatchlistFaceDraft = {
  id: string;
  label: string;
  dataUrl: string;
  fileName: string;
};

export type WatchlistEditorSubmitValues = {
  name: string;
  riskLevel: WatchlistRiskLevel;
  enabled: boolean;
  similarityThreshold: number | null;
  notes?: string;
  tags: string[];
  alertPolicy?: WatchlistPersonAlertPolicy | null;
  newFaces: WatchlistFaceDraft[];
  removedFaceIds: string[];
};

export const WATCHLIST_POLICY_DAYS: WeekdayNumber[] = [1, 2, 3, 4, 5, 6, 0];

export function normalizeWatchlistPolicyDays(days: readonly number[] | undefined) {
  return normalizeWeekdayNumbers(days);
}

export async function requestJson<T>(input: string, init?: RequestInit): Promise<T> {
  const response = await fetch(input, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    cache: 'no-store',
  });
  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const message =
      payload &&
      typeof payload === 'object' &&
      'message' in payload &&
      typeof payload.message === 'string'
        ? payload.message
        : `Request failed with status ${response.status}`;
    throw new Error(message);
  }
  return payload as T;
}

export function formatTimestamp(value: string | undefined, fallback: string) {
  if (!value) {
    return fallback;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function splitCommaList(value: string) {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function joinCommaList(values: string[] | undefined) {
  return (values ?? []).join(', ');
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string') {
        resolve(result);
        return;
      }
      reject(new Error(`Failed to convert ${file.name} to data URL`));
    };
    reader.readAsDataURL(file);
  });
}

export function inferLabelFromFilename(fileName: string) {
  return (
    fileName
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim() || fileName
  );
}

export function getInitials(name: string) {
  const parts = name
    .split(/\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) {
    return '?';
  }
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}
