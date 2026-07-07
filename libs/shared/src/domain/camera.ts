import { z } from 'zod';

import { IdSchema } from './ids';

export const CameraHealthSchema = z
  .object({
    status: z.enum(['healthy', 'warning', 'critical']).default('healthy'),
    lastStreamUp: z.number().int().optional(),
  })
  .optional();

export const CameraAiRuleIntentSchema = z.enum([
  'entry_line',
  'exit_line',
  'passage_line',
  'count_zone',
  'queue_zone',
  'dwell_zone',
  'restricted_zone',
  'lpr_gate',
]);

export const CameraAiRuleIntentsSchema = z.array(CameraAiRuleIntentSchema).default([]);

export const CameraSchema = z.object({
  id: IdSchema,
  agentId: IdSchema,
  cameraId: IdSchema,
  zoneId: IdSchema.optional(),
  siteId: IdSchema,
  name: z.string().min(1),
  labels: z.array(z.string()).default([]),
  permitted: z.boolean().default(true),
  floorLabel: z.string().optional(),
  zoneLabel: z.string().optional(),
  health: CameraHealthSchema,
  rtspUrl: z.string().min(1),
  lnprEnabled: z.boolean().optional(),
  gateControlEnabled: z.boolean().optional(),
  lprFlowRole: z.enum(['entry', 'exit', 'bidirectional']).optional(),
  enabledAiRuleIntents: CameraAiRuleIntentsSchema.optional(),
});

export type CameraModel = z.infer<typeof CameraSchema>;
