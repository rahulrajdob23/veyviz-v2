import { z } from 'zod';

const floorName = z.string().min(1).max(128).refine(
  value => value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value),
);
export const FloorIdentityCreateBodySchema = z.object({
  name: floorName,
  expectedRevision: z.number().int().min(0).max(255),
  commandId: z.string().uuid(),
}).strict();
export type FloorIdentityCreateBody = z.infer<typeof FloorIdentityCreateBodySchema>;
export const FloorIdentitySchema = z.object({ id: z.string().uuid(), name: floorName }).strict();
export const StoredFloorIdentitySchema = FloorIdentitySchema.extend({
  commandId: z.string().uuid(),
  createdBy: z.string().min(1).max(256),
  expectedRevision: z.number().int().min(0).max(255),
  createdRevision: z.number().int().min(1).max(256),
}).strict();
export const FloorIdentityReadSchema = z.object({
  revision: z.number().int().min(0).max(256),
  floors: z.array(FloorIdentitySchema).max(256),
}).strict();
