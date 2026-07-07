import { z } from 'zod';

import { IdSchema } from './ids';

export const AgentCapabilitiesSchema = z
  .object({
    codecs: z.array(z.string()).optional(),
    webrtc: z
      .object({
        stun: z.boolean().default(true),
        turn: z.boolean().default(false),
      })
      .optional(),
  })
  .optional();

export const AgentSchema = z.object({
  id: IdSchema,
  name: z.string().min(1),
  siteId: IdSchema,
  lastSeen: z.number().int(),
  capabilities: AgentCapabilitiesSchema,
  version: z.string().optional(),
  capacity: z.number().int().nonnegative().optional(),
});

export type AgentModel = z.infer<typeof AgentSchema>;
