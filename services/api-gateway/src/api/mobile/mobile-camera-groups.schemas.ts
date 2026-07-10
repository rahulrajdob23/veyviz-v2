import { z } from 'zod';

const ScopeIdSchema = z.string().trim().min(1).max(200);
const BoundedLimitSchema = z
  .preprocess(
    (value) =>
      typeof value === 'string' && value.trim() ? Number(value) : value,
    z.number().finite().int().min(1).max(200),
  )
  .default(200);

export const MobileCameraGroupsQuerySchema = z
  .object({
    siteId: ScopeIdSchema.optional(),
    floorId: ScopeIdSchema.optional(),
    zoneId: ScopeIdSchema.optional(),
    q: z.string().trim().min(1).max(120).optional(),
    limit: BoundedLimitSchema,
  })
  .strict();

export type MobileCameraGroupsQuery = z.infer<
  typeof MobileCameraGroupsQuerySchema
>;
