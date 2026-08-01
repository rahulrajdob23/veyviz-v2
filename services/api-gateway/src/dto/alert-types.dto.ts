import { z } from 'zod';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all ~36 modules — about 4 MB resident per pod the gateway never uses.
import {
  AlertTypeDefinitionSchema,
  AlertTypeScopeSchema,
} from '@veyviz/shared/dist/domain/alert-type';
import { AlertThresholdsSchema } from '@veyviz/shared/dist/domain/enums';
import { IdSchema } from '@veyviz/shared/dist/domain/ids';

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
