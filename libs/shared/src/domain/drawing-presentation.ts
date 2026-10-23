import { z } from 'zod';

/** Internal owner read. Callers must select authorized cameras before requesting names. */
export const DRAWING_PRESENTATION_LIST = 'drawing-presentation.list' as const;
export const DRAWING_PRESENTATION_BATCH_LIMIT = 100;

const identifier = z.string().min(1).max(512).refine((value) => value === value.trim());

export const DrawingPresentationRequestSchema = z.object({
  tenantId: identifier,
  registryIds: z.array(identifier).min(1).max(DRAWING_PRESENTATION_BATCH_LIMIT),
}).strict();

export const DrawingPresentationResponseSchema = z.object({
  tenantId: identifier,
  items: z.array(z.object({
    registryId: identifier,
    siteId: identifier,
    rules: z.array(z.object({
      ruleId: identifier,
      name: z.string().optional(),
      geometryId: identifier.optional(),
    })),
    geometries: z.array(z.object({
      geometryId: identifier,
      name: z.string().optional(),
    })),
  })).max(DRAWING_PRESENTATION_BATCH_LIMIT),
});

export type DrawingPresentationRequest = z.infer<typeof DrawingPresentationRequestSchema>;
export type DrawingPresentationResponse = z.infer<typeof DrawingPresentationResponseSchema>;
