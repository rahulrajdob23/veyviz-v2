import { z } from 'zod';

import { IdSchema } from './ids';

export const ZoneBoundsSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().min(0).max(1),
  height: z.number().min(0).max(1),
});

export const CameraSampleSchema = z.object({
  ts: z.number().int(),
  value: z.number().nonnegative(),
});

export const CameraOccupancySchema = z.object({
  cameraId: IdSchema,
  agentId: IdSchema,
  floorId: IdSchema,
  zoneId: IdSchema.optional(),
  name: z.string(),
  peopleCount: z.number().nonnegative(),
  overcrowd: z.boolean().optional(),
  series: z.array(CameraSampleSchema).optional(),
});

export const ZoneOccupancySchema = z.object({
  zoneId: IdSchema,
  floorId: IdSchema,
  name: z.string(),
  bounds: ZoneBoundsSchema.optional(),
  peopleCount: z.number().nonnegative(),
  cameras: z.array(CameraOccupancySchema),
  series: z.array(CameraSampleSchema).optional(),
});

export const FloorOccupancySchema = z.object({
  floorId: IdSchema,
  name: z.string(),
  capacity: z.number().nonnegative(),
  peopleCount: z.number().nonnegative(),
  camerasLive: z.number().int().nonnegative(),
  camerasTotal: z.number().int().nonnegative(),
  zones: z.array(ZoneOccupancySchema),
  series: z.array(CameraSampleSchema).optional(),
});

export const MallOccupancySnapshotSchema = z.object({
  ts: z.number().int(),
  workspaceName: z.string().optional(),
  mallName: z.string(),
  mallCapacity: z.number().nonnegative(),
  peopleCount: z.number().nonnegative(),
  camerasOnline: z.number().int().nonnegative(),
  camerasTotal: z.number().int().nonnegative(),
  floors: z.array(FloorOccupancySchema),
  hourSeries: z.array(CameraSampleSchema).optional(),
});

export const TenantScopedMallOccupancySnapshotSchema = MallOccupancySnapshotSchema.extend({
  tenantId: IdSchema,
});

export type ZoneBounds = z.infer<typeof ZoneBoundsSchema>;
export type CameraSample = z.infer<typeof CameraSampleSchema>;
export type CameraOccupancy = z.infer<typeof CameraOccupancySchema>;
export type ZoneOccupancy = z.infer<typeof ZoneOccupancySchema>;
export type FloorOccupancy = z.infer<typeof FloorOccupancySchema>;
export type MallOccupancySnapshot = z.infer<typeof MallOccupancySnapshotSchema>;
export type TenantScopedMallOccupancySnapshot = z.infer<
  typeof TenantScopedMallOccupancySnapshotSchema
>;
