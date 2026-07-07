import { z } from 'zod';

import { IdSchema } from './ids';
import { ZoneBoundsSchema } from './dashboard';

export const ZoneSchema = z.object({
  id: IdSchema,
  floorId: IdSchema,
  name: z.string().min(1),
  bounds: ZoneBoundsSchema,
});

export type ZoneModel = z.infer<typeof ZoneSchema>;
