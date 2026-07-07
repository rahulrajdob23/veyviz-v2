import { z } from 'zod';

import { IdSchema } from './ids';

export const GroupSchema = z.object({
  id: IdSchema,
  name: z.string().min(1),
});

export type GroupModel = z.infer<typeof GroupSchema>;
