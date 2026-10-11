import { z } from 'zod';

import { IdSchema } from './ids';
import { IanaTimezoneSchema } from './timezone';

export const SiteSchema = z.object({
  id: IdSchema,
  name: z.string().min(1),
  groupId: z.string().optional(),
  status: z.enum(['active', 'archived']).optional(),
  archivedAt: z.string().datetime().optional(),
  archivedBy: z.string().min(1).optional(),
  archiveRuntime: z.object({ state: z.enum(['pending', 'applied']), generation: z.number().int().nonnegative().optional() }).optional(),
  // A site's own day. Everything a mobile screen calls "today" is anchored to
  // this; without it the server falls back to the device and then to UTC.
  timezone: IanaTimezoneSchema.optional(),
});

export type SiteModel = z.infer<typeof SiteSchema>;
