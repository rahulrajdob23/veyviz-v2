import { z } from 'zod';

const FloorSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  capacity: z.number().int().nonnegative(),
});

const DashboardConfigSchema = z.object({
  mallName: z.string().min(1),
  mallCapacity: z.number().int().nonnegative(),
  floors: z.array(FloorSchema).min(1),
  attentionThreshold: z.number().min(0).max(1),
  criticalThreshold: z.number().min(0).max(1),
  staleMs: z.number().int().positive(),
});

export type FloorConfig = z.infer<typeof FloorSchema>;
export type DashboardConfig = z.infer<typeof DashboardConfigSchema>;

export const DEFAULT_DASHBOARD_FLOORS: FloorConfig[] = [
  { id: 'floor-1', name: 'Ground Level', capacity: 4000 },
  { id: 'floor-2', name: 'Level 1', capacity: 3500 },
  { id: 'floor-3', name: 'Level 2', capacity: 3000 },
];

export const DEFAULT_DASHBOARD_CONFIG: DashboardConfig = {
  mallName: 'Veyviz Mall',
  mallCapacity: DEFAULT_DASHBOARD_FLOORS.reduce((sum, floor) => sum + floor.capacity, 0),
  floors: DEFAULT_DASHBOARD_FLOORS,
  attentionThreshold: 0.7,
  criticalThreshold: 0.9,
  staleMs: 60_000,
};

const FLOOR_ENV_KEYS = ['DASHBOARD_FLOORS_JSON', 'NEXT_PUBLIC_FLOORS_JSON'];
const MALL_NAME_ENV_KEYS = ['DASHBOARD_MALL_NAME', 'NEXT_PUBLIC_MALL_NAME'];
const MALL_CAPACITY_ENV_KEYS = ['DASHBOARD_MALL_CAPACITY', 'NEXT_PUBLIC_MALL_CAPACITY'];
const ATTENTION_ENV_KEYS = [
  'DASHBOARD_OCCUPANCY_ATTENTION_THRESHOLD',
  'NEXT_PUBLIC_OCCUPANCY_ATTENTION_THRESHOLD',
];
const CRITICAL_ENV_KEYS = [
  'DASHBOARD_OCCUPANCY_CRITICAL_THRESHOLD',
  'NEXT_PUBLIC_OCCUPANCY_CRITICAL_THRESHOLD',
];
const STALE_MS_ENV_KEYS = ['DASHBOARD_OCCUPANCY_STALE_MS', 'NEXT_PUBLIC_OCCUPANCY_STALE_MS'];

function firstEnvValue(env: Record<string, string | undefined>, keys: string[]) {
  for (const key of keys) {
    const value = env[key];
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

function parseFloors(raw: string | undefined): FloorConfig[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    const result = z.array(FloorSchema).safeParse(parsed);
    if (result.success) {
      return result.data;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function parseNumber(raw: string | undefined) {
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

export function resolveDashboardConfig(env: Record<string, string | undefined>): DashboardConfig {
  const candidate: DashboardConfig = {
    mallName: firstEnvValue(env, MALL_NAME_ENV_KEYS) ?? DEFAULT_DASHBOARD_CONFIG.mallName,
    mallCapacity:
      parseNumber(firstEnvValue(env, MALL_CAPACITY_ENV_KEYS)) ??
      DEFAULT_DASHBOARD_CONFIG.mallCapacity,
    floors: parseFloors(firstEnvValue(env, FLOOR_ENV_KEYS)) ?? DEFAULT_DASHBOARD_CONFIG.floors,
    attentionThreshold:
      parseNumber(firstEnvValue(env, ATTENTION_ENV_KEYS)) ??
      DEFAULT_DASHBOARD_CONFIG.attentionThreshold,
    criticalThreshold:
      parseNumber(firstEnvValue(env, CRITICAL_ENV_KEYS)) ??
      DEFAULT_DASHBOARD_CONFIG.criticalThreshold,
    staleMs: parseNumber(firstEnvValue(env, STALE_MS_ENV_KEYS)) ?? DEFAULT_DASHBOARD_CONFIG.staleMs,
  };

  const validated = DashboardConfigSchema.safeParse(candidate);
  if (validated.success) {
    return validated.data;
  }
  return DEFAULT_DASHBOARD_CONFIG;
}
