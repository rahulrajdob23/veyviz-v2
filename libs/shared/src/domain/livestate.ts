import { z } from 'zod';

import { LiveStatusSchema } from './enums';
import { IdSchema } from './ids';

export const LiveStateSchema = z.object({
  cameraId: IdSchema,
  status: LiveStatusSchema,
  fps: z.number().nonnegative().default(0),
  alertsInLastMin: z.number().nonnegative().default(0),
});

export type LiveStateModel = z.infer<typeof LiveStateSchema>;
