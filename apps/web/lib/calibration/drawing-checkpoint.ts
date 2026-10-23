import { z } from 'zod';

export const DRAWING_CHECKPOINT_KEY = 'veyviz:drawing-recovery:v1';
export const DRAWING_CHECKPOINT_TTL = 30 * 60 * 1000;
const MAX_BYTES = 256 * 1024;
export type DrawingCheckpointScope = { user: string; tenant: string; camera: string; site: string };
type CheckpointStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const text = z.string().max(2000);
const point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
const json: z.ZodType<unknown> = z.lazy(() => z.union([z.null(), z.boolean(), z.number().finite(), text, z.array(json).max(500), z.record(json)]));
const queueDraft = z.object({ alertTypeKey: text, severity: z.enum(['low', 'medium', 'high', 'critical']), queueAlertMode: z.enum(['queue', 'crowd', 'both']), queueDepthThreshold: z.number().finite(), crowdThreshold: z.number().finite().optional(), contributesToAnalytics: z.boolean(), contributesToOccupancy: z.boolean(), scheduleMode: z.enum(['always_active', 'windows']), scheduleStartLocal: text, scheduleEndLocal: text, scheduleDays: z.array(text).max(7) }).strict();
export const drawingCheckpointStateSchema = z.object({
  rois: z.array(z.object({ id: text, type: z.enum(['line', 'polygon']), points: z.array(point).max(500) }).passthrough()).max(500),
  drawingRuleSet: z.object({ schemaVersion: z.literal('2'), rules: z.array(json).max(500), bindings: z.array(json).max(500) }).nullable(),
  selectedRoiId: text.nullable(), selectedCanonicalRuleId: text.nullable(), polygonName: text,
  criteriaAlertTypeKey: text, criteriaSeverity: z.enum(['low', 'medium', 'high', 'critical']),
  scheduleMode: z.enum(['always_active', 'windows']), scheduleStartLocal: text, scheduleEndLocal: text, scheduleDays: z.array(z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])).max(7),
  queueDepthThreshold: z.number().finite(), crowdThreshold: z.number().finite().optional(), queueAlertMode: z.enum(['queue', 'crowd', 'both']),
  dwellThresholdSeconds: z.number().finite().optional(), minTrackConfidence: z.number().finite(), presenceThreshold: z.number().finite(),
  contributesToOccupancy: z.boolean(), contributesToAnalytics: z.boolean(), gateFlowRole: z.enum(['entry', 'exit', 'bidirectional']), automationAllowed: z.boolean(),
  queueDrafts: z.array(z.tuple([text, queueDraft])).max(500),
}).strict();

export function drawingCheckpointStorage(): CheckpointStorage | null {
  try { return window.sessionStorage; } catch { return null; }
}

export function clearDrawingCheckpoint(storage: CheckpointStorage | null) {
  try { storage?.removeItem(DRAWING_CHECKPOINT_KEY); } catch { /* Recovery cannot block authentication. */ }
}

export function readDrawingCheckpoint<T>(storage: CheckpointStorage | null, owner: Pick<DrawingCheckpointScope, 'user' | 'tenant'>, validate: (value: unknown) => value is T, now = Date.now()): { scope: DrawingCheckpointScope; state: T; points: { x: number; y: number }[] } | null {
  try {
    const raw = storage?.getItem(DRAWING_CHECKPOINT_KEY);
    if (!raw) return null;
    if (raw.length > MAX_BYTES) throw new Error('Oversized checkpoint');
    const value = z.object({ version: z.literal(1), savedAt: z.number().finite(), scope: z.object({ user: text.min(1), tenant: text.min(1), camera: text.min(1), site: text.min(1) }).strict(), state: json, points: z.array(point).max(500) }).strict().parse(JSON.parse(raw));
    if (value.savedAt > now || now - value.savedAt >= DRAWING_CHECKPOINT_TTL || value.scope.user !== owner.user || value.scope.tenant !== owner.tenant || !validate(value.state)) throw new Error('Stale checkpoint');
    return { scope: value.scope, state: value.state, points: value.points };
  } catch { clearDrawingCheckpoint(storage); return null; }
}

export function writeDrawingCheckpoint(storage: CheckpointStorage | null, scope: DrawingCheckpointScope, state: unknown, points: { x: number; y: number }[], now = Date.now()) {
  try {
    const raw = JSON.stringify({ version: 1, savedAt: now, scope, state, points });
    if (raw.length > MAX_BYTES) return false;
    if (!storage) return false;
    storage.setItem(DRAWING_CHECKPOINT_KEY, raw);
    return true;
  } catch { return false; }
}

export function drawingCheckpointMatches(saved: DrawingCheckpointScope, current: DrawingCheckpointScope, authorized: boolean) {
  return authorized && saved.user === current.user && saved.tenant === current.tenant && saved.camera === current.camera && saved.site === current.site;
}
