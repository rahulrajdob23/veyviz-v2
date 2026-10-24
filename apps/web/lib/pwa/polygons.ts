'use client';

import {
  getKv,
  listQueueRecords,
  putQueueRecord,
  removeQueueRecord,
  setKv,
  type QueueRecord,
} from '@/lib/pwa/indexed-db';
import { PWA_QUEUE_EVENT } from '@/lib/pwa/events';
import { authenticatedFetch } from '@/lib/authenticated-fetch';

const SNAPSHOT_PREFIX = 'polygons:snapshot:';
const QUEUE_KIND = 'polygons-put';

export type PolygonPoint = {
  x: number;
  y: number;
};

export type PolygonLineType =
  | 'entrance'
  | 'exit'
  | 'passage'
  | 'generic_counter'
  | 'lpr_gate'
  | 'custom';
export type PolygonLineEnterFrom = 'left' | 'right' | 'top' | 'bottom' | 'unknown';
export type PolygonRuleIntent =
  | 'entry_line'
  | 'exit_line'
  | 'passage_line'
  | 'count_zone'
  | 'ignore_region'
  | 'queue_zone'
  | 'dwell_zone'
  | 'restricted_zone'
  | 'lpr_gate';
export type PolygonRuleObjectClass = 'person' | 'vehicle' | 'bag' | 'any';
export type PolygonRuleCountBehavior =
  | 'count_in'
  | 'count_out'
  | 'count_net'
  | 'count_latest'
  | 'none';
export type PolygonLineScheduleDay = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export type PolygonLineRuleSchedule =
  | {
      mode: 'always_active';
      timezone: string;
    }
  | {
      mode: 'windows';
      timezone: string;
      windows: Array<{
        daysOfWeek: PolygonLineScheduleDay[];
        startLocal: string;
        endLocal: string;
      }>;
    };

export type PolygonRoi = {
  id: string;
  type: 'polygon' | 'line';
  points: PolygonPoint[];
  featureId?: string;
  name?: string;
  color?: string;
  lineType?: PolygonLineType;
  enterFrom?: PolygonLineEnterFrom;
  ruleId?: string;
  intent?: PolygonRuleIntent;
  objectClass?: PolygonRuleObjectClass;
  countBehavior?: PolygonRuleCountBehavior;
  lineSchedule?: PolygonLineRuleSchedule;
};

export type PolygonsSnapshot = {
  cameraId: string;
  pending: boolean;
  rois: PolygonRoi[];
  scope: string;
  source: 'server' | 'queued';
  updatedAt: number;
};

type PolygonQueuePayload = {
  cameraId: string;
  rois: PolygonRoi[];
};

const LINE_TYPES = new Set<PolygonLineType>([
  'entrance',
  'exit',
  'passage',
  'generic_counter',
  'lpr_gate',
  'custom',
]);
const LINE_ENTER_FROM_VALUES = new Set<PolygonLineEnterFrom>([
  'left',
  'right',
  'top',
  'bottom',
  'unknown',
]);
const RULE_INTENTS = new Set<PolygonRuleIntent>([
  'entry_line',
  'exit_line',
  'passage_line',
  'count_zone',
  'ignore_region',
  'queue_zone',
  'dwell_zone',
  'restricted_zone',
  'lpr_gate',
]);
const RULE_OBJECT_CLASSES = new Set<PolygonRuleObjectClass>(['person', 'vehicle', 'bag', 'any']);
const RULE_COUNT_BEHAVIORS = new Set<PolygonRuleCountBehavior>([
  'count_in',
  'count_out',
  'count_net',
  'count_latest',
  'none',
]);
const LINE_SCHEDULE_DAY_VALUES = new Set<PolygonLineScheduleDay>([
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
  'sun',
]);
const LOCAL_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function snapshotKey(scope: string, cameraId: string) {
  return `${SNAPSHOT_PREFIX}${scope}:${cameraId}`;
}

function notifyQueueChanged(scope?: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(PWA_QUEUE_EVENT, { detail: { scope } }));
}

function normalizePoint(value: unknown): PolygonPoint | null {
  if (!value || typeof value !== 'object') return null;
  const point = value as { x?: unknown; y?: unknown };
  if (typeof point.x !== 'number' || typeof point.y !== 'number') return null;
  return { x: point.x, y: point.y };
}

function normalizeLineSchedule(value: unknown): PolygonLineRuleSchedule | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const schedule = value as { mode?: unknown; timezone?: unknown; windows?: unknown };
  const timezone =
    typeof schedule.timezone === 'string' && schedule.timezone.trim()
      ? schedule.timezone.trim()
      : undefined;
  if (!timezone) return undefined;

  if (schedule.mode === 'always_active') {
    return { mode: 'always_active', timezone };
  }

  if (schedule.mode !== 'windows' || !Array.isArray(schedule.windows)) {
    return undefined;
  }

  const windows = schedule.windows
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      const window = entry as {
        daysOfWeek?: unknown;
        startLocal?: unknown;
        endLocal?: unknown;
      };
      if (
        typeof window.startLocal !== 'string' ||
        typeof window.endLocal !== 'string' ||
        !LOCAL_TIME_PATTERN.test(window.startLocal) ||
        !LOCAL_TIME_PATTERN.test(window.endLocal) ||
        window.startLocal === window.endLocal ||
        !Array.isArray(window.daysOfWeek)
      ) {
        return null;
      }
      const daysOfWeek = Array.from(
        new Set(
          window.daysOfWeek.filter((day): day is PolygonLineScheduleDay =>
            LINE_SCHEDULE_DAY_VALUES.has(day as PolygonLineScheduleDay),
          ),
        ),
      );
      if (daysOfWeek.length === 0) return null;
      return {
        daysOfWeek,
        startLocal: window.startLocal,
        endLocal: window.endLocal,
      };
    })
    .filter(
      (entry): entry is Extract<PolygonLineRuleSchedule, { mode: 'windows' }>['windows'][number] =>
        Boolean(entry),
    );

  return windows.length > 0 ? { mode: 'windows', timezone, windows } : undefined;
}

function normalizeRoi(value: unknown): PolygonRoi | null {
  if (!value || typeof value !== 'object') return null;
  const roi = value as {
    color?: unknown;
    featureId?: unknown;
    id?: unknown;
    name?: unknown;
    points?: unknown;
    type?: unknown;
    lineType?: unknown;
    enterFrom?: unknown;
    ruleId?: unknown;
    intent?: unknown;
    objectClass?: unknown;
    countBehavior?: unknown;
    lineSchedule?: unknown;
  };
  const id = typeof roi.id === 'string' && roi.id.trim() ? roi.id.trim() : '';
  if (!id) return null;

  const type = roi.type === 'line' ? 'line' : 'polygon';
  const points = Array.isArray(roi.points)
    ? roi.points
        .map((point) => normalizePoint(point))
        .filter((point): point is PolygonPoint => Boolean(point))
    : [];

  return {
    id,
    type,
    points,
    featureId:
      typeof roi.featureId === 'string' && roi.featureId.trim() ? roi.featureId.trim() : undefined,
    name: typeof roi.name === 'string' && roi.name.trim() ? roi.name.trim() : undefined,
    color: typeof roi.color === 'string' && roi.color.trim() ? roi.color.trim() : undefined,
    lineType:
      type === 'line' && LINE_TYPES.has(roi.lineType as PolygonLineType)
        ? (roi.lineType as PolygonLineType)
        : undefined,
    enterFrom:
      type === 'line' && LINE_ENTER_FROM_VALUES.has(roi.enterFrom as PolygonLineEnterFrom)
        ? (roi.enterFrom as PolygonLineEnterFrom)
        : undefined,
    ruleId: typeof roi.ruleId === 'string' && roi.ruleId.trim() ? roi.ruleId.trim() : undefined,
    intent: RULE_INTENTS.has(roi.intent as PolygonRuleIntent)
      ? (roi.intent as PolygonRuleIntent)
      : undefined,
    objectClass: RULE_OBJECT_CLASSES.has(roi.objectClass as PolygonRuleObjectClass)
      ? (roi.objectClass as PolygonRuleObjectClass)
      : undefined,
    countBehavior: RULE_COUNT_BEHAVIORS.has(roi.countBehavior as PolygonRuleCountBehavior)
      ? (roi.countBehavior as PolygonRuleCountBehavior)
      : undefined,
    lineSchedule: type === 'line' ? normalizeLineSchedule(roi.lineSchedule) : undefined,
  };
}

function normalizeRois(value: unknown): PolygonRoi[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => normalizeRoi(entry))
    .filter((entry): entry is PolygonRoi => Boolean(entry));
}

export async function getPolygonsSnapshot(scope: string, cameraId: string) {
  return getKv<PolygonsSnapshot>(snapshotKey(scope, cameraId));
}

export async function setPolygonsSnapshot(
  scope: string,
  cameraId: string,
  snapshot: PolygonsSnapshot,
) {
  await setKv(snapshotKey(scope, cameraId), {
    ...snapshot,
    cameraId,
    rois: normalizeRois(snapshot.rois),
    scope,
  });
  notifyQueueChanged(scope);
}

export async function getPolygonsQueue(scope: string, cameraId?: string) {
  const records = await listQueueRecords<PolygonQueuePayload>(QUEUE_KIND, scope);
  return records.filter((record) => !cameraId || record.payload.cameraId === cameraId);
}

export async function getPolygonsQueueCount(scope: string, cameraId?: string) {
  const records = await getPolygonsQueue(scope, cameraId);
  return records.length;
}

export async function queuePolygonsReplace(scope: string, cameraId: string, rois: PolygonRoi[]) {
  const existing = await getPolygonsQueue(scope, cameraId);
  await Promise.all(existing.map((entry) => removeQueueRecord(entry.id)));

  const normalized = normalizeRois(rois);
  await putQueueRecord<PolygonQueuePayload>({
    id: `${QUEUE_KIND}:${scope}:${cameraId}`,
    attempts: 0,
    createdAt: Date.now(),
    kind: QUEUE_KIND,
    payload: {
      cameraId,
      rois: normalized,
    },
    scope,
  });

  await setPolygonsSnapshot(scope, cameraId, {
    cameraId,
    pending: true,
    rois: normalized,
    scope,
    source: 'queued',
    updatedAt: Date.now(),
  });

  notifyQueueChanged(scope);
}

async function replayItem(entry: QueueRecord<PolygonQueuePayload>, signal?: AbortSignal, isCurrent = () => true) {
  const check = () => { if (signal?.aborted || !isCurrent()) throw new DOMException('Aborted', 'AbortError'); };
  check();
  const response = await authenticatedFetch(entry.scope, '/web-api/polygons', {
    signal,
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'x-pwa-replay': '1',
    },
    body: JSON.stringify({
      cameraId: entry.payload.cameraId,
      rois: normalizeRois(entry.payload.rois),
    }),
  });

  check();
  if (!response.ok) {
    await putQueueRecord({
      ...entry,
      attempts: entry.attempts + 1,
      lastError: `Status ${response.status}`,
    });
    throw new Error(`Status ${response.status}`);
  }

  await setPolygonsSnapshot(entry.scope, entry.payload.cameraId, {
    cameraId: entry.payload.cameraId,
    pending: false,
    rois: normalizeRois(entry.payload.rois),
    scope: entry.scope,
    source: 'server',
    updatedAt: Date.now(),
  });
  check();
  await removeQueueRecord(entry.id);
}

export async function flushPolygonsQueue(scope: string, cameraId?: string, signal?: AbortSignal, isCurrent = () => true) {
  if (!scope || signal?.aborted || !isCurrent() || typeof window === 'undefined' || !window.navigator.onLine) {
    return { failed: 0, flushed: 0 };
  }

  const entries = await getPolygonsQueue(scope, cameraId);
  let flushed = 0;
  let failed = 0;

  for (const entry of entries) {
    if (signal?.aborted || !isCurrent()) break;
    try {
      await replayItem(entry, signal, isCurrent);
      flushed += 1;
    } catch {
      if (signal?.aborted || !isCurrent()) break;
      failed += 1;
      break;
    }
  }

  notifyQueueChanged(scope);
  return { failed, flushed };
}
