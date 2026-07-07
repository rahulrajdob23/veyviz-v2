import { z } from 'zod';
import {
  AlertTypeDefinitionSchema,
  AlertThresholdsSchema,
  AlertTypeScopeSchema,
} from '@veyviz/shared';
import { IdSchema } from '@veyviz/shared';

const PartialScopeSchema = AlertTypeScopeSchema.optional();

export const AlertTypeCreateSchema = AlertTypeDefinitionSchema.omit({
  id: true,
}).extend({
  thresholds: AlertThresholdsSchema.optional(),
  scope: PartialScopeSchema,
});

export type AlertTypeCreateInput = z.infer<typeof AlertTypeCreateSchema>;

export const AlertTypeUpdateSchema = AlertTypeDefinitionSchema.partial().extend(
  {
    thresholds: AlertThresholdsSchema.optional(),
    scope: PartialScopeSchema,
  },
);

export type AlertTypeUpdateInput = z.infer<typeof AlertTypeUpdateSchema>;

export const AlertTypeIdParamSchema = z.object({
  id: IdSchema,
});

export const AlertTypeLoadDefaultsSchema = z.object({
  category: z.enum(['operational', 'suspicious', 'all']).default('all'),
});

export type AlertTypeLoadDefaultsInput = z.infer<
  typeof AlertTypeLoadDefaultsSchema
>;
