import { z } from 'zod';

export const TopologySyncEntityTypeSchema = z.enum([
  'site',
  'zone',
  'camera',
  'cameraCalibration',
  'aiRuleCriteria',
]);

const IncludeMeasurementConfigSchema = z.enum(['true','false']).transform(value => value === 'true').optional();
export const TopologySyncSnapshotQuerySchema = z.object({includeMeasurementConfig: IncludeMeasurementConfigSchema});
export type TopologySyncSnapshotQuery = z.infer<typeof TopologySyncSnapshotQuerySchema>;

export const TopologySyncChangesQuerySchema = z.object({
  includeMeasurementConfig: IncludeMeasurementConfigSchema,
  after: z
    .string()
    .trim()
    .regex(/^\d+$/)
    .refine(
      (value) => Number.isSafeInteger(Number(value)),
      'cursor exceeds safe integer range',
    )
    .optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  entityTypes: z
    .preprocess((value) => {
      if (Array.isArray(value)) {
        return value;
      }
      if (typeof value === 'string' && value.trim()) {
        return value
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean);
      }
      return undefined;
    }, z.array(TopologySyncEntityTypeSchema).optional())
    .optional(),
});

export type TopologySyncChangesQuery = z.infer<
  typeof TopologySyncChangesQuerySchema
>;
