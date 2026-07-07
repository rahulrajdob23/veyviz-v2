import { z } from 'zod';

import { IdSchema } from './ids';

export const SiteSchema = z.object({
  id: IdSchema,
  name: z.string().min(1),
  groupId: z.string().optional(),
});

export type SiteModel = z.infer<typeof SiteSchema>;
